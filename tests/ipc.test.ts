import { ChecksumMismatch, InstallVerificationError } from '../src/main/binaries';
import { ERROR_TEXT } from '../src/shared/errors';
import { cookie } from './logins/fixtures';
import { existsSync, lstatSync, statSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, writeSync } from 'node:fs';
import { testScratch } from './testScratch';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toolReason } from '../src/main/appReason';
import { classifyAdd } from '../src/renderer/src/model/pasteBatch';
import type { Engine } from '../src/main/engines/engine';
import { createHandlers, type Handlers, type HandlerDeps } from '../src/main/ipc';
import { Queue, type QueueAdd } from '../src/main/jobs/queue';
import { ACTIVE } from '../src/main/jobs/state';
import { Store } from '../src/main/jobs/store';
import * as naming from '../src/main/naming';
import * as folders from '../src/main/reservedDir';
import { InvalidUrl, ProbeError, validateUrl as realValidateUrl } from '../src/main/probe';
import { settingsWriter } from '../src/main/settingsWriter';
import { parseProbe } from '../src/main/ytdlp/parse';
import type { AddRequest, EngineStatus, GroupVerb, Job, JobVerb, ProbeResult, Quality, Result, Settings, Snapshot } from '../src/shared/types';
import { appText, makeJob, makeSettings, unfixedFolders } from './helpers';
import { makeIpcServerFixture, type IpcFixture } from './server/fakes';

// A recursive mkdir on an existing junction leaves no directory entry to observe.
vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, statSync: vi.fn(fs.statSync), lstatSync: vi.fn(fs.lstatSync), readdirSync: vi.fn(fs.readdirSync), mkdirSync: vi.fn(fs.mkdirSync),
    existsSync: vi.fn(fs.existsSync), openSync: vi.fn(fs.openSync), writeSync: vi.fn(fs.writeSync) };
});

let dir: string;
/** A1 fixture: the pairing store, the server and the port-change dialog that HandlerDeps now needs. */
let ipcServer: IpcFixture;
let added: QueueAdd[];
let verbs: [string, JobVerb | GroupVerb][];
let snapshot: Snapshot;
let settings: Settings;
let savedSettings: Settings[];
let queueSettings: Settings[];
let opened: string[];
/** The file names the user was asked about before opening, and the answer the fake gives. */
let askedToOpen: string[];
let openAnswer: boolean;
let shown: string[];
let probeImpl: (url: string) => Promise<ProbeResult>;
let probed: string[];
let queueReady: boolean;
let installed: number;
let installFails: boolean;
/** The engine status the fake host reports (9.3). */
let engine: EngineStatus;
let saveError: string | null;
/** What the fake queue answers to job() and group(). */
let verbResult: Result<null>;
let confirmed: number;
let retries: number;
/** What the fake host does when the window asks to retry. */
let retryImpl: () => Promise<void>;
/** What the fake afterInstall does besides counting. */
let afterInstallImpl: () => Promise<void>;

/** What the A1 fixture's fake server reports (status.server in the status answers). */
const LISTENING = { state: 'listening', port: 38917 } as const;

const media: ProbeResult = { kind: 'media', title: 'Talk', thumbnail: null, heights: [1080] };
const list: ProbeResult = {
  kind: 'playlist',
  title: 'Course',
  entries: [
    { index: 1, url: 'https://example.com/v/1', title: 'One', unavailable: false, reason: null },
    { index: 2, url: 'https://example.com/v/2', title: 'Two', unavailable: false, reason: null },
  ],
};

function deps(): HandlerDeps {
  return {
    queue: () =>
      queueReady
        ? {
            add: (r) => added.push(r),
            job: async (id, verb) => {
              verbs.push([id, verb]);
              return verbResult;
            },
            group: async (id, verb) => {
              verbs.push([id, verb]);
              return verbResult;
            },
            retryFailed: async () => {
              verbs.push(['all', 'retry']);
              return verbResult;
            },
            confirmStraysGone: () => void (confirmed += 1),
            snapshot: () => snapshot,
            setSettings: (s) => queueSettings.push(s),
          }
        : null,
    status: () => ({ engine, saveError, server: ipcServer.state.current }),
    ...ipcServer.deps,
    retryEngines: async () => {
      retries += 1;
      await retryImpl();
    },
    getSettings: () => settings,
    saveSettings: (s) => {
      settings = s;
      savedSettings.push(s);
    },
    validateUrl: (raw) => {
      if (!raw.trim().startsWith('http')) throw new InvalidUrl();
      return raw.trim();
    },
    probe: (url) => {
      probed.push(url);
      return probeImpl(url);
    },
    binaries: {
      status: async () => [{ name: 'yt-dlp', installed: true, version: '1' }],
      ensureAll: async (onProgress) => {
        if (installFails) throw new Error('could not download ffmpeg: server answered 404');
        onProgress('ffmpeg', 100);
      },
      updateYtDlp: async () => '2026.11.01',
    },
    onInstallProgress: () => undefined,
    afterInstall: async () => {
      installed += 1;
      await afterInstallImpl();
    },
    pickFolder: async () => 'D:\\Picked',
    openPath: async (p) => void opened.push(p),
    confirmOpenRunnable: async (name) => {
      askedToOpen.push(name);
      return openAnswer;
    },
    showItem: (p) => void shown.push(p),
    startupNotice: async () => 'jobs.json.corrupt-1',
    oneShot: { hold: () => undefined },
    handoff: { take: () => null, shown: () => false, declined: () => false, close: () => false, peek: () => null, added: () => false },
  };
}

const request = (over: Partial<AddRequest> = {}): AddRequest => ({
  folderChoice: { mode: 'manual', confirmed: true },
  url: 'https://example.com/v',
  probe: media,
  quality: { kind: 'best' },
  subtitleLangs: [],
  dir,
  selectedIndexes: null,
  ...over,
});

beforeEach(() => {
  dir = testScratch('ipc');
  ipcServer = makeIpcServerFixture();
  added = [];
  verbs = [];
  snapshot = { jobs: [], groups: [] };
  settings = makeSettings({ downloadDir: dir });
  savedSettings = [];
  queueSettings = [];
  opened = [];
  askedToOpen = [];
  openAnswer = false;
  shown = [];
  probeImpl = async () => media;
  probed = [];
  queueReady = true;
  installed = 0;
  installFails = false;
  engine = { state: 'ready' };
  saveError = null;
  verbResult = { ok: true, value: null };
  confirmed = 0;
  retries = 0;
  retryImpl = async () => undefined;
  afterInstallImpl = async () => undefined;
});

describe('Smart Folder and Scheduler settings', () => {
  const daily = { startMinute: 1380, endMinute: 240 };
  const speed = { ...daily, capKbps: 2048 };
  const rule = (target: string) => ({ enabled: true, kind: 'extension' as const, value: 'zip', dir: target });

  it('retains the latest saved fields on omitted input, including across Dock changes, and allows explicit clearing', async () => {
    const h = createHandlers(deps());
    const legacy: Partial<Settings> = { ...settings };
    delete legacy.folderRules;
    delete legacy.speedWindow;
    delete legacy.startWindow;
    const expected = { folderRules: [rule(dir)], speedWindow: speed, startWindow: daily };
    const sent = { ...settings, ...expected, extra: 'unknown', folderRules: [{ ...rule(dir), value: '.ZiP', extra: 'unknown' }] };
    expect(await h.setSettings(sent)).toMatchObject({ ok: true, value: expected });
    expect(settings).not.toHaveProperty('extra');
    expect(settings.folderRules).toEqual(expected.folderRules);
    expect(await h.setDockSpeed(5120)).toMatchObject({ ok: true, value: expected });
    expect(await h.setSettings({ ...legacy, speedLimitKbps: 5120 } as Settings)).toMatchObject({ ok: true, value: expected });
    expect(await h.getSettings()).toMatchObject({ ...expected, speedLimitKbps: 5120 });
    expect(await h.setSettings({ ...settings, folderRules: [], speedWindow: null, startWindow: null })).toMatchObject({ ok: true });
    expect(settings).toMatchObject({ folderRules: [], speedWindow: null, startWindow: null });
  });

  it('rejects invalid rules and windows before pairing, writing, or moving the listener', async () => {
    const d = deps();
    const clear = vi.spyOn(d.pairing, 'clear');
    const h = createHandlers(d);
    for (const bad of [{ folderRules: undefined }, { folderRules: [{ ...rule(dir), value: '*.zip' }] },
      { speedWindow: { ...speed, capKbps: 0 } }, { startWindow: speed }, { startWindow: daily, autoResumeOnStart: true }]) {
      expect(await h.setSettings({ ...settings, serverPort: 40100, ...bad } as Settings)).toEqual(BAD);
    }
    expect(clear).not.toHaveBeenCalled();
    expect(ipcServer.log).toEqual([]);
    expect(savedSettings).toEqual([]);
  });

  it('checks enabled destinations on creation, edit and re-enable while allowing unrelated edits, disable and removal offline', async () => {
    const offline = rule(join(dir, 'missing'));
    const reservedDir = join(dir, 'reserved');
    const h = createHandlers({ ...deps(), reservedDir, appDataDir: dir });
    for (const name of ['missing', 'reserved', 'bin']) {
      const target = join(dir, name);
      if (name !== 'missing') mkdirSync(target);
      expect(await h.setSettings({ ...settings, folderRules: [rule(target)], serverPort: 40100 }))
        .toMatchObject({ ok: false, code: 'chooseFolder' });
    }
    expect(ipcServer.log).toEqual([]);
    expect(savedSettings).toEqual([]);
    expect(existsSync(offline.dir)).toBe(false);
    settings.folderRules = [offline];
    expect(await h.setSettings({ ...settings, theme: 'dark' })).toMatchObject({ ok: true });
    expect(await h.setSettings({ ...settings, folderRules: [offline, { ...offline }] })).toMatchObject({ ok: false, code: 'chooseFolder' });
    expect(await h.setSettings({ ...settings, folderRules: [{ ...offline, value: 'rar' }] })).toMatchObject({ ok: false });
    expect(await h.setSettings({ ...settings, folderRules: [{ ...offline, enabled: false }] })).toMatchObject({ ok: true });
    expect(await h.setSettings({ ...settings, folderRules: [offline] })).toMatchObject({ ok: false });
    expect(await h.setSettings({ ...settings, folderRules: [] })).toMatchObject({ ok: true });
  });

  it('saves a literal default folder and routes a matched file to the exact Smart Folder', async () => {
    const downloadDir = join(dir, 'أرشيف 100% $5');
    const target = join(dir, 'price$1 %TEMP% $HOME');
    mkdirSync(target);
    const h = createHandlers({ ...deps(), reservedDir: join(dir, 'reserved'), appDataDir: dir });
    const paths = { downloadDir, folderRules: [rule(target)] };
    expect(await h.setSettings({ ...settings, ...paths })).toMatchObject({ ok: true, value: paths });
    const folderChoice = { mode: 'suggested', confirmed: true } as const;
    const matched = request({ dir: target, folderChoice, probe: { kind: 'file', fileName: 'Clip.zip', size: 1, resumable: true } });
    const fallback = request({ dir: downloadDir, folderChoice });
    expect(await h.previewFolder(matched)).toMatchObject({ ok: true, value: { dir: target, ruleIndex: 0 } });
    expect(await h.previewFolder(fallback)).toMatchObject({ ok: true, value: { dir: downloadDir, ruleIndex: null } });
    expect(await h.add(matched)).toEqual(ACCEPTED);
    expect(await h.add(fallback)).toEqual(ACCEPTED);
    expect(added.map(job => job.dir)).toEqual([target, downloadDir]);
    expect(readdirSync(target)).toEqual([]);
    expect(readdirSync(downloadDir)).toEqual([]);
  });

  it('rejects an aria2 substitution in the default or a rule even if disabled', async () => {
    const target = join(dir, '100% ${HOME}');
    const h = createHandlers({ ...deps(), reservedDir: join(dir, 'reserved'), appDataDir: dir });
    expect(await h.setSettings({ ...settings, downloadDir: target })).toMatchObject({ ok: false, code: 'chooseFolder' });
    for (const enabled of [false, true]) {
      expect(await h.setSettings({ ...settings, folderRules: [{ ...rule(target), enabled }] })).toEqual(BAD);
    }
    expect(savedSettings).toEqual([]);
    expect(existsSync(target)).toBe(false);
  });

  it('retains pairing if a new target disappears while the port-change question is open', async () => {
    const d = deps();
    const target = join(dir, 'removed');
    mkdirSync(target);
    vi.spyOn(d.pairing, 'list').mockReturnValue([{ id: 'example', label: 'Browser', pairedAt: 0 }]);
    const clear = vi.spyOn(d.pairing, 'clear');
    const cancel = vi.spyOn(d.pairing, 'cancel');
    const h = createHandlers({ ...d, confirmPortChange: async () => {
      rmSync(target, { recursive: true });
      return true;
    } });
    expect(await h.setSettings({ ...settings, folderRules: [rule(target)], serverPort: 40100 }))
      .toMatchObject({ ok: false, code: 'chooseFolder' });
    expect(clear).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    expect(savedSettings).toEqual([]);
    expect(ipcServer.ensureCalls).toEqual([]);
  });
});

describe('Smart Folder write access', () => {
  beforeEach(() => { vi.mocked(openSync).mockClear(); });
  afterEach(() => {
    vi.mocked(openSync).mockReset();
    vi.mocked(writeSync).mockReset();
  });
  const host = () => ({ enabled: true, kind: 'host' as const, value: 'example.com', dir });
  const suggested = { mode: 'suggested', confirmed: true } as const;
  const denied = () => { throw Object.assign(Error('denied'), { code: 'EACCES' }); };

  it('verifies create permission on Save without saving or resetting pairing on denial', async () => {
    const h = createHandlers(deps());
    vi.mocked(openSync).mockImplementationOnce(denied);
    expect(await h.setSettings({ ...settings, folderRules: [host()], serverPort: 40100 }))
      .toMatchObject({ ok: false, code: 'chooseFolder' });
    expect(savedSettings).toEqual([]);
    expect(ipcServer.log).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
  });

  it.each([media, list])('checks the actual matched $kind folder on Add but never during preview', async probe => {
    const h = createHandlers({ ...deps(), reservedDir: join(dir, 'reserved') });
    settings.folderRules = [host()];
    const req = request({ probe, folderChoice: suggested });
    expect(await h.previewFolder(req)).toMatchObject({ ok: true });
    expect(openSync).not.toHaveBeenCalled();
    vi.mocked(openSync).mockImplementationOnce(denied);
    expect(await h.add(req)).toMatchObject({ ok: false, code: 'cannotWriteFolder' });
    const path = vi.mocked(openSync).mock.calls[0]![0] as string;
    const actual = probe.kind === 'playlist' ? join(dir, 'Course') : dir;
    expect(dirname(path)).toBe(realpathSync.native(actual));
    expect(added).toEqual([]);
    expect(await h.add(req)).toEqual(ACCEPTED);
    expect(readdirSync(actual)).toEqual([]);
    expect(vi.mocked(openSync).mock.calls[1]![0]).not.toBe(path);
  });

  it('never overwrites or removes a collision at exclusive open', async () => {
    const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
    vi.mocked(openSync).mockImplementationOnce((path, flags, mode) => {
      fs.writeFileSync(path, 'original');
      return fs.openSync(path, flags, mode);
    });
    expect(await createHandlers(deps()).setSettings({ ...settings, folderRules: [host()] })).toMatchObject({ ok: false });
    const path = vi.mocked(openSync).mock.calls[0]![0];
    expect(readFileSync(path, 'utf8')).toBe('original');
  });

  it('cleans up its own test file on a write failure', async () => {
    vi.mocked(writeSync).mockImplementationOnce(denied);
    expect(await createHandlers(deps()).setSettings({ ...settings, folderRules: [host()] })).toMatchObject({ ok: false });
    expect(readdirSync(dir)).toEqual([]);
  });

  it('leaves a replacement file alone and refuses the rule', async () => {
    const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
    vi.mocked(writeSync).mockImplementationOnce(() => {
      const path = vi.mocked(openSync).mock.calls[0]![0];
      fs.renameSync(path, join(dir, 'moved'));
      fs.writeFileSync(path, 'replacement');
      return 1;
    });
    expect(await createHandlers(deps()).setSettings({ ...settings, folderRules: [host()] })).toMatchObject({ ok: false });
    const path = vi.mocked(openSync).mock.calls[0]![0];
    expect(readFileSync(path, 'utf8')).toBe('replacement');
  });
});

describe('Smart Folders at Add', () => {
  afterEach(() => {
    vi.mocked(readdirSync).mockReset();
  });
  const suggested = { mode: 'suggested', confirmed: true } as const;
  const choose = { ok: false, code: 'chooseFolder' };
  const host = (target: string) => ({ enabled: true, kind: 'host' as const, value: 'example.com', dir: target });

  it('rejects missing or malformed choices and enforces the live confirmation setting in both modes', async () => {
    const h = createHandlers(deps());
    for (const folderChoice of [undefined, null, true, {}, { mode: 'other', confirmed: true }, { mode: 'manual', confirmed: 1 },
      { mode: 'constructor', confirmed: true }, { mode: ['manual'], confirmed: true }]) {
      expect(await h.add({ ...request(), folderChoice } as AddRequest)).toEqual(BAD);
    }
    settings.askEveryTime = true;
    for (const mode of ['manual', 'suggested'] as const) {
      expect(await h.add(request({ folderChoice: { mode, confirmed: false } }))).toMatchObject(choose);
    }
    expect(added).toEqual([]);
    expect(await h.add(request({ folderChoice: suggested }))).toEqual(ACCEPTED);
    expect(added[0]).not.toHaveProperty('folderChoice');
  });

  it('saves a canonical channel ID and rechecks the exact suggestion on Add', async () => {
    const h = createHandlers({ ...deps(), reservedDir: join(dir, 'reserved') });
    const channelId = 'UCAbcdefghijklmnopqr_01A';
    const target = join(dir, 'channel');
    mkdirSync(target);
    const rule = { enabled: true, kind: 'channel' as const, value: channelId, dir: target };
    expect(await h.setSettings({ ...settings, folderRules: [{ ...rule, value: 'https://www.youtube.com/channel/' + channelId }] }))
      .toMatchObject({ ok: true, value: { folderRules: [rule] } });
    const probe = { ...media, channelId };
    const req = request({ url: 'https://youtu.be/abcdefghijk', probe, folderChoice: suggested, dir: target });
    expect(await h.previewFolder(req)).toMatchObject({ ok: true, value: { dir: target, matched: { kind: 'channel', value: channelId } } });
    for (const malformed of [{ ...media, channelId: '@fake' }, { ...list, channelId: 'https://youtube.com/channel/' + channelId },
      { kind: 'file' as const, fileName: 'clip.zip', size: 12, resumable: false, channelId }]) {
      const bad = { ...req, probe: malformed };
      expect(await h.previewFolder(bad)).toEqual(BAD);
      expect(await h.add(bad)).toEqual(BAD);
    }
    expect(await h.add({ ...req, probe: media })).toMatchObject(choose);
    expect(await h.add({ ...req, url: 'https://example.com/v' })).toMatchObject(choose);
    expect(added).toEqual([]);
    expect(await h.add(req)).toEqual(ACCEPTED);
    expect(added[0]?.dir).toBe(target);
  });

  it('blocks stale suggestions and refuses to recreate a matched drive while a safe manual selection still wins', async () => {
    const h = createHandlers({ ...deps(), reservedDir: join(dir, 'reserved') });
    const target = join(dir, 'matched');
    mkdirSync(target);
    settings.folderRules = [host(target)];
    const req = request({ folderChoice: suggested, dir: target });
    expect(await h.previewFolder(req)).toMatchObject({ ok: true, value: { dir: target } });
    settings.folderRules = [];
    expect(await h.add(req)).toMatchObject(choose);
    settings.folderRules = [host(target)];
    rmSync(target, { recursive: true });
    expect(await h.add(req)).toMatchObject(choose);
    expect(existsSync(target)).toBe(false);
    expect(added).toEqual([]);
    expect(await h.add(request())).toEqual(ACCEPTED);
    expect(added[0]?.dir).toBe(dir);
  });

  it('resolves the active browser offer again, keeps it on a refusal and consumes it once on success', async () => {
    const d = deps();
    const target = join(dir, 'browser');
    mkdirSync(target);
    settings.folderRules = [{ ...host(target), value: 'browser.example' }];
    const stored = { url: 'https://browser.example/list', probe: list, userAgent: null, referer: null, oneShotCookies: null };
    let active = true;
    const h = createHandlers({
      ...d, reservedDir: join(dir, 'reserved'),
      handoff: { ...d.handoff, peek: id => id === 'live' && active ? stored : null, added: () => { active = false; return true; } },
    });
    const req = request({ folderChoice: suggested, handoffId: 'live' });
    expect(await h.add(req)).toMatchObject(choose);
    expect(added).toEqual([]);
    expect(active).toBe(true);
    const corrected = { ...req, dir: target };
    expect(await h.add(corrected)).toEqual(ACCEPTED);
    expect(added[0]).toMatchObject({ dir: target, url: stored.url, probe: list });
    expect(existsSync(join(target, 'Course'))).toBe(true);
    expect(await h.add(corrected)).toMatchObject({ ok: false, code: 'linkProblem' });
    expect(added).toHaveLength(1);
  });

  it('refuses a reserved playlist child even when the suggested base exists', async () => {
    settings.folderRules = [host(dir)];
    const reservedDir = join(dir, 'Course');
    const h = createHandlers({ ...deps(), reservedDir });
    expect(await h.add(request({ folderChoice: suggested, probe: list }))).toMatchObject(choose);
    expect(added).toEqual([]);
    expect(existsSync(reservedDir)).toBe(false);
  });

  it('does not recreate a matched base lost between checking it and making the playlist child', async () => {
    const base = join(dir, 'lost');
    mkdirSync(base);
    settings.folderRules = [host(base)];
    const h = createHandlers({ ...deps(), reservedDir: join(dir, 'reserved') });
    const make = folders.makeDownloadDir;
    const spy = vi.spyOn(folders, 'makeDownloadDir').mockImplementation((folder, ...rest) => {
      if (folder === join(base, 'Course')) rmSync(base, { recursive: true });
      return make(folder, ...rest);
    });
    try {
      const result = await h.add(request({ dir: base, folderChoice: suggested, probe: list }));
      expect(existsSync(base)).toBe(false);
      expect(result).toMatchObject(choose);
      expect(added).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it('refuses a playlist child replaced after checking its write access', async () => {
    const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
    const child = join(dir, 'Course');
    const h = createHandlers({ ...deps(), reservedDir: join(dir, 'reserved') });
    settings.folderRules = [host(dir)];
    vi.mocked(readdirSync).mockImplementation(((folder: string) => {
      const names = fs.readdirSync(folder);
      if (folder === child) {
        fs.renameSync(child, join(dir, 'previous'));
        fs.mkdirSync(child);
      }
      return names;
    }) as typeof readdirSync);
    expect(await h.add(request({ folderChoice: suggested, probe: list }))).toMatchObject(choose);
    expect(added).toEqual([]);
  });

  it.each(['manual', 'suggested'] as const)('rechecks a %s junction swapped into the tools folder after listing', async mode => {
    const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
    const appDataDir = join(dir, 'app');
    const tools = join(appDataDir, 'bin');
    const safe = join(dir, 'safe');
    const alias = join(dir, 'alias');
    mkdirSync(tools, { recursive: true });
    mkdirSync(safe);
    symlinkSync(safe, alias, 'junction');
    settings.folderRules = [host(alias)];
    const h = createHandlers({ ...deps(), appDataDir, reservedDir: join(appDataDir, 'tmp') });
    let swapped = false;
    vi.mocked(readdirSync).mockImplementation(((folder: string) => {
      const names = actual.readdirSync(folder);
      if (folder === alias && !swapped) {
        actual.rmdirSync(alias);
        actual.symlinkSync(tools, alias, 'junction');
        swapped = true;
      }
      return names;
    }) as typeof readdirSync);
    expect(await h.add(request({ dir: alias, folderChoice: { mode, confirmed: true } }))).toMatchObject(choose);
    expect(swapped).toBe(true);
    expect(added).toEqual([]);
  });
});

describe('Dock speed presets', () => {
  it('requires a folder before saving settings or a speed preset when startup could not resolve Downloads', async () => {
    settings = { ...settings, downloadDir: '' };
    const h = createHandlers(deps());
    expect(await h.setDockSpeed(2048)).toMatchObject({ ok: false, code: 'chooseFolder' });
    expect(await h.setSettings(settings)).toMatchObject({ ok: false, code: 'chooseFolder' });
    expect(await h.add(request({ dir: '' }))).toMatchObject({ ok: false, code: 'chooseFolder' });
    expect(savedSettings).toEqual([]);
    expect(queueSettings).toEqual([]);
    expect(await h.setSettings({ ...settings, downloadDir: dir })).toMatchObject({ ok: true });
    expect(await h.setDockSpeed(2048)).toMatchObject({ ok: true, value: { downloadDir: dir, speedLimitKbps: 2048 } });
  });

  it('checks exact arguments and accepts only numeric presets', async () => {
    const h = createHandlers(deps());
    for (const args of [[], [null], [false], [1], [-1], [2048.1], ['2048'], [NaN], [Infinity], [2048, undefined]]) {
      expect(await h.setDockSpeed(...args)).toMatchObject({ ok: false, code: 'badRequest' });
    }
    expect(savedSettings).toEqual([]);
    expect(queueSettings).toEqual([]);
  });

  it('uses live settings and writes each changed speed once without calling pairing or ensure', async () => {
    const d = deps();
    const pairing = [vi.spyOn(d.pairing, 'list'), vi.spyOn(d.pairing, 'clear'), vi.spyOn(d.pairing, 'cancel')];
    const h = createHandlers(d);
    settings = { ...settings, speedLimitKbps: 987, language: 'ar', theme: 'dark' };
    const expected = [2048, 5120, 10240, 0].map(speedLimitKbps => ({ ...settings, speedLimitKbps }));
    for (const next of expected) {
      expect(await h.setDockSpeed(next.speedLimitKbps)).toEqual({ ok: true, value: next });
      expect(await h.setDockSpeed(next.speedLimitKbps)).toEqual({ ok: true, value: next });
    }
    expect(savedSettings).toEqual(expected);
    expect(queueSettings).toEqual(expected);
    for (const spy of pairing) expect(spy).not.toHaveBeenCalled();
    expect(ipcServer.log).toEqual([]);
  });

  it('shares the busy guard with normal saves in both directions', async () => {
    const h = createHandlers(deps());
    const normal = h.setSettings(settings);
    expect(await h.setDockSpeed(2048)).toMatchObject({ ok: false, code: 'settingsBusy' });
    await normal;
    const speed = h.setDockSpeed(2048);
    const overlap = h.setDockSpeed(5120);
    const other = h.setSettings(settings);
    expect(await overlap).toMatchObject({ ok: false, code: 'settingsBusy' });
    expect(await other).toMatchObject({ ok: false, code: 'settingsBusy' });
    expect(await speed).toMatchObject({ ok: true });
    expect(settings.speedLimitKbps).toBe(2048);
  });

  it('publishes only after writing, retaining the old folder and port after a failed normal save', async () => {
    const old = settings;
    const write = vi.fn((s: Settings) => { savedSettings.push(s); });
    write.mockImplementationOnce(() => { throw new Error('write'); });
    const refresh = vi.fn();
    const saveSettings = settingsWriter(write, s => { settings = s; }, refresh);
    const h = createHandlers({ ...deps(), saveSettings });
    expect(await h.setSettings({ ...old, downloadDir: join(dir, 'other'), serverPort: 40100 })).toMatchObject({ ok: false });
    expect(settings).toEqual(old);
    write.mockImplementationOnce(() => { throw new Error('private path'); });
    const failed = await h.setDockSpeed(2048);
    expect(failed).toMatchObject({ ok: false });
    expect(JSON.stringify(failed)).not.toContain('private path');
    expect(settings).toEqual(old);
    expect(queueSettings).toEqual([]);
    expect(await h.setDockSpeed(2048)).toMatchObject({ ok: true });
    expect(savedSettings).toEqual([{ ...old, speedLimitKbps: 2048 }]);
    expect(settings).toEqual(savedSettings[0]);
    expect(refresh).not.toHaveBeenCalled();
    expect(await h.setSettings(settings)).toMatchObject({ ok: true });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('reports a saved-but-not-applied warning without exposing errors or replaying the change', async () => {
    const d = deps();
    const q = d.queue()!;
    q.setSettings = vi.fn(() => { throw new Error('private detail'); });
    const h = createHandlers({ ...d, queue: () => q });
    const result = await h.setDockSpeed(5120);
    expect(result).toMatchObject({ ok: true, value: { speedLimitKbps: 5120 }, warning: { code: 'savedNotApplied' } });
    expect(JSON.stringify(result)).not.toContain('private detail');
    expect(savedSettings).toEqual([settings]);
    expect(q.setSettings).toHaveBeenCalledOnce();
  });
});

describe('Window link checks', () => {
  const link = 'https://www.youtube.com/watch?v=AbC0123_X-y';
  it('reuses only successful media metadata, then expires it', async () => {
    const time = vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      const api = createHandlers(deps());
      await api.probe(link, 1);
      await api.probe(link, 2);
      expect(probed).toEqual([link]);
      time.mockReturnValue(62000);
      await api.probe(link, 3);
      expect(probed).toEqual([link, link]);
    } finally { time.mockRestore(); }
  });

  it.each([link + '&list=example', link + '&token=example', link.replace('www.youtube.com', 'example.invalid'),
    link.replace('https://', 'https://user@'), link + '#example', link.replace('https:', 'http:')])(
    'does not reuse other links %s', async url => {
      const api = createHandlers(deps());
      await api.probe(url, 1);
      await api.probe(url, 2);
      expect(probed).toEqual([url, url]);
    },
  );

  it('never caches failures, file or playlist results', async () => {
    const api = createHandlers(deps());
    probeImpl = vi.fn().mockRejectedValueOnce(new ProbeError(appText('private')))
      .mockResolvedValueOnce(list).mockResolvedValueOnce({ kind: 'file', fileName: 'a', resumable: false, size: 1 })
      .mockResolvedValueOnce(media);
    for (let i = 1; i <= 4; i++) await api.probe(link, i);
    expect(probed).toHaveLength(4);
  });

  it('a late cancel cannot stop a newer request or seed the cache', async () => {
    const signals: AbortSignal[] = [];
    const replies: ((r: ProbeResult) => void)[] = [];
    const api = createHandlers({ ...deps(), probe: (_url, signal) => {
      signals.push(signal!);
      return new Promise(resolve => replies.push(resolve));
    } });
    const old = api.probe(link, 4);
    const next = api.probe(link, 5);
    await api.cancelProbe(4);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
    await api.cancelProbe(5);
    replies.forEach(resolve => resolve(media));
    expect((await old).ok).toBe(false);
    expect((await next).ok).toBe(false);
    const retry = api.probe(link, 6);
    expect(replies).toHaveLength(3);
    replies[2]!(media);
    expect((await retry).ok).toBe(true);
  });

  it('rejects invalid identifiers before any work', async () => {
    const api = createHandlers(deps());
    for (const id of [0, -1, 1.2, NaN, Infinity, '3' as unknown as number]) {
      expect((await api.probe(link, id)).ok).toBe(false);
      expect((await api.cancelProbe(id)).ok).toBe(false);
      expect(await api.previewProbe(id)).toBeNull();
    }
    expect(probed).toHaveLength(0);
  });
});

describe('probe', () => {
  it('returns the probe result', async () => {
    expect(await createHandlers(deps()).probe(' https://example.com/v ')).toEqual({ ok: true, value: media });
  });

  it('explains what a link must look like (invalidLink)', async () => {
    expect(await createHandlers(deps()).probe('ftp://x')).toEqual({
      ok: false,
      error: 'Enter a link that starts with http:// or https://',
      code: 'invalidLink',
    });
  });

  it('passes on why a link cannot be downloaded: the reason token, coded linkProblem', async () => {
    probeImpl = async () => {
      throw new ProbeError(appText('private'));
    };
    expect(await createHandlers(deps()).probe('https://x.y')).toEqual({ ok: false, error: 'private', code: 'linkProblem' });
  });

  it('linkProblem: the probe throws ProbeError("timed out reading the link")', async () => {
    probeImpl = async () => {
      throw new ProbeError(appText('timed out reading the link'));
    };
    const res = await createHandlers(deps()).probe('https://x.y');
    expect(res).toEqual({ ok: false, error: 'timed out reading the link', code: 'linkProblem' });
    expect(res).not.toHaveProperty('detail');
  });

  it('linkProblem: a reason with a number in it ("server answered 503") travels as the token', async () => {
    probeImpl = async () => {
      throw new ProbeError(appText('server answered 503'));
    };
    expect(await createHandlers(deps()).probe('https://x.y')).toEqual({ ok: false, error: 'server answered 503', code: 'linkProblem' });
  });

  // AM3-4 (docs/plans/2026-11-25-phase2-a3-amendment-3.md): only the hand-off message to the page is filtered (safeMessage, X19). The app's own
  // add dialog still shows the raw reason, tool text included, so a ProbeError whose reason is a tool line travels as it is. Regression: nothing here changes.
  // Amendment 5 (docs/plans/2026-11-29-phase2-a3-amendment-5.md): a tool line is built through toolReason, an app text through appText.
  it.each([
    ['a yt-dlp error line', 'ERROR: [youtube] dQw4w9WgXcQ: Video unavailable'],
    ['a clean HTTP line', 'HTTP Error 404: Not Found'],
    ['a mailto link', 'mailto:reader@example.invalid'],
    ['a host, a path and a query', 'a.example/x?token=1'],
    ['a host name alone', 'a.example'],
  ])('linkProblem (AM3-4): a reason that is tool text (%s) still travels as the raw reason', async (_name, reason) => {
    probeImpl = async () => {
      throw new ProbeError(toolReason(reason));
    };
    expect(await createHandlers(deps()).probe('https://x.y')).toEqual({ ok: false, error: reason, code: 'linkProblem' });
  });

  it('never throws across the boundary: unexpected, with the message as its detail', async () => {
    probeImpl = async () => {
      throw new Error('boom');
    };
    expect(await createHandlers(deps()).probe('https://x.y')).toEqual({ ok: false, error: 'Something went wrong: boom', code: 'unexpected', detail: 'boom' });
  });

  it('unexpected: a thrown value that is not an Error is written with String(), and is the detail', async () => {
    probeImpl = async () => {
      throw 'plain text';
    };
    expect(await createHandlers(deps()).probe('https://x.y')).toEqual({
      ok: false,
      error: 'Something went wrong: plain text',
      code: 'unexpected',
      detail: 'plain text',
    });
  });

  it('rejects a value that is not text (invalidLink)', async () => {
    expect(await createHandlers(deps()).probe(42 as unknown as string)).toEqual(INVALID_URL);
    expect(probed).toEqual([]);
  });
});

describe('add', () => {
  it('keeps the renderer validation exceptions before the queue mutation', async () => {
    writeFileSync(join(dir, 'blocker'), 'a file');
    const h = createHandlers(deps());
    const cases: [string, Partial<AddRequest>][] = [
      ['badRequest', { quality: null }],
      ['invalidLink', { url: 'invalid' }],
      ['chooseFolder', { dir: 'relative' }],
      ['subtitleLangs', { subtitleLangs: ['-x'] }],
      ['selectOne', { probe: list, selectedIndexes: [] }],
      ['cannotWriteFolder', { dir: join(dir, 'blocker', 'sub') }],
    ];
    for (const [code, change] of cases) {
      const result = await h.add(request(change));
      expect(result).toMatchObject({ ok: false, code });
      expect(classifyAdd(result)).toBe('validation');
      expect(added).toHaveLength(0);
    }
    queueReady = false;
    for (const state of [{ state: 'starting' }, { state: 'notInstalled' }, START_FAILED] as const) {
      engine = state;
      expect(classifyAdd(await h.add(request()))).toBe('validation');
      expect(added).toHaveLength(0);
    }
    engine = { state: 'ready' };
    queueReady = true;
    const queue = deps().queue()!;
    const lost = createHandlers({ ...deps(), queue: () => ({
      ...queue,
      add(value) {
        queue.add(value);
        throw new Error('synthetic failure after insertion');
      },
    }) });
    expect(classifyAdd(await lost.add(request()))).toBe('uncertain');
    expect(added).toHaveLength(1);
  });

  it('queues a valid request', async () => {
    expect(await createHandlers(deps()).add(request())).toEqual({ ok: true, value: null });
    expect(added).toHaveLength(1);
  });

  it('creates the download folder when it is missing', async () => {
    const target = join(dir, 'new', 'deep');
    await createHandlers(deps()).add(request({ dir: target }));
    expect(existsSync(target)).toBe(true);
    expect(added).toHaveLength(1);
  });

  it('refuses a relative folder (chooseFolder)', async () => {
    expect(await createHandlers(deps()).add(request({ dir: 'downloads' }))).toEqual({ ok: false, error: 'Choose a download folder', code: 'chooseFolder' });
    expect(added).toEqual([]);
  });

  it('reports a folder that cannot be created', async () => {
    writeFileSync(join(dir, 'blocker'), 'a file, not a folder');
    const res = await createHandlers(deps()).add(request({ dir: join(dir, 'blocker', 'sub') }));
    expect(res).toEqual({ ok: false, error: 'cannot write to folder', code: 'cannotWriteFolder' });
    expect(added).toEqual([]);
  });

  it('asks for at least one playlist item', async () => {
    const res = await createHandlers(deps()).add(request({ probe: list, selectedIndexes: [] }));
    expect(res).toEqual({ ok: false, error: 'Select at least one item', code: 'selectOne' });
  });

  it('refuses a selection that is not in the playlist', async () => {
    expect(await createHandlers(deps()).add(request({ probe: list, selectedIndexes: [1, 7] }))).toEqual(BAD);
    expect(added).toEqual([]);
  });

  it('accepts a playlist with everything selected', async () => {
    expect(await createHandlers(deps()).add(request({ probe: list, selectedIndexes: [1, 2] }))).toMatchObject({ ok: true });
  });

  it.each([
    ['a non-http link', { url: 'file:///C:/x' }],
    ['a media request without a usable quality', { quality: { kind: 'max', height: 999 } as never }],
    ['a subtitle language that is not a language code', { subtitleLangs: ['en', '--exec calc'] }],
    ['a playlist entry with a non-http link', { probe: { ...list, entries: [{ index: 1, url: 'file:///x', title: 'x', unavailable: false, reason: null }] } }],
    ['a file name that carries a path', { probe: { kind: 'file', fileName: '..\\evil.exe', size: 1, resumable: true } as ProbeResult, quality: null }],
  ])('refuses %s', async (_name, over) => {
    expect(await createHandlers(deps()).add(request(over))).toMatchObject({ ok: false });
    expect(added).toEqual([]);
  });

  it('refuses malformed input instead of throwing (badRequest): a non-object request, and one without a text url', async () => {
    expect(await createHandlers(deps()).add(null as unknown as AddRequest)).toEqual(BAD);
    expect(await createHandlers(deps()).add({} as AddRequest)).toEqual(BAD);
    expect(await createHandlers(deps()).add('https://example.com/v' as unknown as AddRequest)).toEqual(BAD);
    expect(await createHandlers(deps()).add({ ...request(), url: 5 } as unknown as AddRequest)).toEqual(BAD);
    expect(added).toEqual([]);
  });

  it('says so when the download tools are not installed yet (toolsNotInstalled)', async () => {
    queueReady = false;
    engine = { state: 'notInstalled' };
    expect(await createHandlers(deps()).add(request())).toEqual({ ok: false, error: 'Install the download tools first', code: 'toolsNotInstalled' });
  });
});

/**
 * What a coded failure answers (Task D, item 2): the English text of today, its code and, for a detail code, its detail.
 * The answer of a fixed code carries no detail.
 */
function failure(error: string, code: string, detail?: string): Record<string, unknown> {
  return detail === undefined ? { ok: false, error, code } : { ok: false, error, code, detail };
}

/** What a refused request answers: the window cannot add what the stored list would reject (A4). */
const BAD = failure('That request is not valid', 'badRequest');
const INVALID_URL = failure('Enter a link that starts with http:// or https://', 'invalidLink');
const ACCEPTED = { ok: true, value: null };

/** Stands for "the key is not there at all". */
const MISSING = Symbol('missing');

function shaped(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out = { ...base };
  for (const [key, value] of Object.entries(over)) {
    if (value === MISSING) delete out[key];
    else out[key] = value;
  }
  return out;
}

const fileRequest = (over: Record<string, unknown> = {}): AddRequest =>
  request({ probe: shaped({ kind: 'file', fileName: 'report.pdf', size: 10, resumable: true }, over) as unknown as ProbeResult, quality: null });

const mediaRequest = (over: Record<string, unknown> = {}): AddRequest =>
  request({ probe: shaped({ kind: 'media', title: 'Talk', thumbnail: null, heights: [1080] }, over) as unknown as ProbeResult });

const entryOf = (over: Record<string, unknown> = {}) =>
  shaped({ index: 1, url: 'https://example.com/v/1', title: 'One', unavailable: false, reason: null }, over);

const listRequest = (entries: unknown[], selectedIndexes: number[] | null = null): AddRequest =>
  request({ probe: { kind: 'playlist', title: 'Course', entries } as unknown as ProbeResult, selectedIndexes });

describe('add refuses what the stored list would reject (A4)', () => {
  describe('file probe', () => {
    it('refuses a device name, a stream name, a trailing dot and an over-long name as file name', async () => {
      const h = createHandlers(deps());
      for (const fileName of ['CON', 'report.txt:payload', 'a.', 'a'.repeat(151)]) {
        expect(await h.add(fileRequest({ fileName })), `file name ${fileName.slice(0, 20)}`).toEqual(BAD);
      }
      expect(added).toEqual([]);
      expect(await h.add(fileRequest({ fileName: 'report (2).pdf' }))).toEqual(ACCEPTED);
      expect(added).toHaveLength(1);
    });

    it.each<[string, unknown]>([
      ['an empty name', ''],
      ['a name that is not text', 5],
      ['a missing name', MISSING],
      ['null', null],
      ['a single dot', '.'],
      ['two dots', '..'],
      ['a device name with an extension', 'NUL.txt'],
      ['a device name in lower case', 'com1'],
      ['a name with a slash', 'a/b.pdf'],
      ['a name with a backslash', 'dir\\a.pdf'],
      ['a name with a colon', 'a:b.pdf'],
      ['a name with a forbidden character', 'a*b.pdf'],
      ['a name with a control character', 'a\u0000b.pdf'],
      ['a name with a trailing space', 'a.pdf '],
      ['a name with a double space', 'a  b.pdf'],
      ['an extension of 17 characters', `a.${'e'.repeat(17)}`],
      ['a name of 151 characters with an extension', `${'a'.repeat(147)}.zip`],
    ])('refuses %s as file name', async (_name, fileName) => {
      expect(await createHandlers(deps()).add(fileRequest({ fileName }))).toEqual(BAD);
      expect(added).toEqual([]);
    });

    it.each([
      ['a name of 150 characters', 'a'.repeat(150)],
      ['a name of 150 characters with an extension', `${'a'.repeat(146)}.zip`],
      ['an extension of 16 characters', `a.${'e'.repeat(16)}`],
      ['a name with spaces and brackets', 'My report (final) 2.pdf'],
      ['an Arabic name', 'ملف.pdf'],
    ])('accepts %s as file name', async (_name, fileName) => {
      expect(await createHandlers(deps()).add(fileRequest({ fileName }))).toEqual(ACCEPTED);
      expect(added).toHaveLength(1);
    });

    it('refuses a file probe with a size that is not a number', async () => {
      const h = createHandlers(deps());
      const sizes: [string, unknown][] = [
        ['text', '10'],
        ['NaN', Number.NaN],
        ['Infinity', Number.POSITIVE_INFINITY],
        ['-Infinity', Number.NEGATIVE_INFINITY],
        ['-1', -1],
        ['an object', {}],
        ['true', true],
        ['missing', MISSING],
      ];
      for (const [label, size] of sizes) {
        expect(await h.add(fileRequest({ size })), `size ${label}`).toEqual(BAD);
      }
      expect(await h.add(fileRequest({ resumable: MISSING })), 'resumable missing').toEqual(BAD);
      expect(added).toEqual([]);
    });

    it.each([null, 0, 1, 123_456_789])('accepts a file probe with the size %s', async (size) => {
      expect(await createHandlers(deps()).add(fileRequest({ size }))).toEqual(ACCEPTED);
      expect(added).toHaveLength(1);
    });

    it.each<[string, unknown]>([
      ['text', 'yes'],
      ['1', 1],
      ['0', 0],
      ['null', null],
      ['an object', {}],
      ['missing', MISSING],
    ])('refuses a file probe whose resumable flag is %s', async (_name, resumable) => {
      expect(await createHandlers(deps()).add(fileRequest({ resumable }))).toEqual(BAD);
      expect(added).toEqual([]);
    });

    it.each([true, false])('accepts a file probe whose resumable flag is %s', async (resumable) => {
      expect(await createHandlers(deps()).add(fileRequest({ resumable }))).toEqual(ACCEPTED);
    });
  });

  describe('media probe', () => {
    it('refuses heights that are not numbers', async () => {
      const h = createHandlers(deps());
      const heights: [string, unknown][] = [
        ['text entries', ['1080']],
        ['a null entry', [1080, null]],
        ['an object entry', [{}]],
        ['NaN', [1080, Number.NaN]],
        ['Infinity', [Number.POSITIVE_INFINITY]],
        ['-Infinity', [Number.NEGATIVE_INFINITY]],
        ['zero', [0]],
        ['a negative number', [-720]],
        ['text instead of a list', '1080'],
        ['a number instead of a list', 1080],
        ['null', null],
        ['an object instead of a list', { 0: 1080 }],
        ['missing', MISSING],
        ['101 numbers', Array.from({ length: 101 }, () => 720)],
      ];
      for (const [label, value] of heights) {
        expect(await h.add(mediaRequest({ heights: value })), `heights ${label}`).toEqual(BAD);
      }
      expect(added).toEqual([]);
    });

    it.each([
      ['an empty list', []],
      ['one height', [1080]],
      ['several heights', [2160, 1080, 720, 360]],
      ['a fraction', [1080.5]],
      ['exactly 100 numbers', Array.from({ length: 100 }, () => 720)],
    ])('accepts a media probe with %s', async (_name, heights) => {
      expect(await createHandlers(deps()).add(mediaRequest({ heights }))).toEqual(ACCEPTED);
      expect(added).toHaveLength(1);
    });

    it.each<[string, unknown]>([
      ['a number', 5],
      ['null', null],
      ['an object', {}],
      ['missing', MISSING],
    ])('refuses a media probe whose title is %s', async (_name, title) => {
      expect(await createHandlers(deps()).add(mediaRequest({ title }))).toEqual(BAD);
      expect(added).toEqual([]);
    });

    it('accepts a media probe with an empty title', async () => {
      expect(await createHandlers(deps()).add(mediaRequest({ title: '' }))).toEqual(ACCEPTED);
    });
  });

  describe('playlist probe', () => {
    it('refuses an unavailable entry without a reason and an available one with a reason', async () => {
      const h = createHandlers(deps());
      const entries: [string, Record<string, unknown>][] = [
        ['unavailable with a null reason', entryOf({ unavailable: true, reason: null })],
        ['unavailable with a missing reason', entryOf({ unavailable: true, reason: MISSING })],
        ['unavailable with a reason that is not an EntryReason', entryOf({ unavailable: true, reason: 'gone' })],
        ['unavailable with a reason that is not text', entryOf({ unavailable: true, reason: 5 })],
        ['available with the reason private', entryOf({ unavailable: false, reason: 'private' })],
        ['available with the reason removed', entryOf({ unavailable: false, reason: 'removed' })],
        ['available with the reason unavailable', entryOf({ unavailable: false, reason: 'unavailable' })],
        ['available with a reason that is not an EntryReason', entryOf({ unavailable: false, reason: 'gone' })],
        ['available with a missing reason', entryOf({ unavailable: false, reason: MISSING })],
      ];
      for (const [label, entry] of entries) {
        expect(await h.add(listRequest([entry, entryOf({ index: 2, url: 'https://example.com/v/2' })])), label).toEqual(BAD);
      }
      expect(added).toEqual([]);
    });

    it.each(['private', 'removed', 'unavailable'] as const)('accepts an unavailable entry with the reason %s, whatever its url says', async (reason) => {
      const h = createHandlers(deps());
      for (const url of ['', 'abc123', 'file:///C:/x']) {
        const entries = [entryOf(), entryOf({ index: 2, url, unavailable: true, reason })];
        expect(await h.add(listRequest(entries)), `url ${url}`).toEqual(ACCEPTED);
      }
      expect(added).toHaveLength(3);
    });

    it.each<[string, unknown]>([
      ['null', null],
      ['a number', 5],
      ['missing', MISSING],
    ])('refuses an unavailable entry whose url is %s', async (_name, url) => {
      const entries = [entryOf(), entryOf({ index: 2, url, unavailable: true, reason: 'private' })];
      expect(await createHandlers(deps()).add(listRequest(entries))).toEqual(BAD);
      expect(added).toEqual([]);
    });

    it.each([
      ['an empty url', ''],
      ['a bare id', 'abc123'],
      ['a file link', 'file:///x'],
    ])('refuses an available entry with %s', async (_name, url) => {
      expect(await createHandlers(deps()).add(listRequest([entryOf({ url })]))).toEqual(BAD);
      expect(added).toEqual([]);
    });

    it.each<[string, unknown]>([
      ['text', 'yes'],
      ['1', 1],
      ['0', 0],
      ['null', null],
      ['missing', MISSING],
    ])('refuses an entry whose unavailable flag is %s', async (_name, unavailable) => {
      expect(await createHandlers(deps()).add(listRequest([entryOf({ unavailable })]))).toEqual(BAD);
      expect(added).toEqual([]);
    });

    it.each<[string, unknown]>([
      ['a number', 5],
      ['null', null],
      ['missing', MISSING],
    ])('refuses an entry whose title is %s', async (_name, title) => {
      expect(await createHandlers(deps()).add(listRequest([entryOf({ title })]))).toEqual(BAD);
      expect(added).toEqual([]);
    });

    it('refuses duplicate playlist positions', async () => {
      const h = createHandlers(deps());
      const one = entryOf({ index: 1 });
      const again = entryOf({ index: 1, url: 'https://example.com/v/9', title: 'Nine' });
      expect(await h.add(listRequest([one, again])), 'two available entries').toEqual(BAD);
      expect(await h.add(listRequest([one, entryOf({ index: 1, url: '', unavailable: true, reason: 'removed' })])), 'an unavailable one repeating an available one').toEqual(BAD);
      expect(
        await h.add(listRequest([entryOf({ index: 3, url: '', unavailable: true, reason: 'private' }), entryOf({ index: 3, url: '', unavailable: true, reason: 'private' })])),
        'two unavailable entries',
      ).toEqual(BAD);
      expect(await h.add(listRequest([one, entryOf({ index: 2, url: 'https://example.com/v/2' }), again], [1, 2])), 'with a selection').toEqual(BAD);
      expect(added).toEqual([]);
      expect(await h.add(listRequest([one, entryOf({ index: 2, url: 'https://example.com/v/2' })]))).toEqual(ACCEPTED);
    });

    it('refuses a playlist position that is not a whole number', async () => {
      const h = createHandlers(deps());
      const positions: [string, unknown][] = [
        ['0', 0],
        ['-1', -1],
        ['a fraction', 1.5],
        ['NaN', Number.NaN],
        ['Infinity', Number.POSITIVE_INFINITY],
        ['-Infinity', Number.NEGATIVE_INFINITY],
        ['text', '1'],
        ['null', null],
        ['an object', {}],
        ['missing', MISSING],
      ];
      for (const [label, index] of positions) {
        expect(await h.add(listRequest([entryOf({ index })])), `position ${label}`).toEqual(BAD);
      }
      expect(added).toEqual([]);
      expect(await h.add(listRequest([entryOf({ index: 1 })]))).toEqual(ACCEPTED);
      expect(await h.add(listRequest([entryOf({ index: 7 })]))).toEqual(ACCEPTED);
    });

    it('refuses an unavailable entry at position 0 as well', async () => {
      const entries = [entryOf(), entryOf({ index: 0, url: '', unavailable: true, reason: 'private' })];
      expect(await createHandlers(deps()).add(listRequest(entries))).toEqual(BAD);
    });

    it.each([
      ['a title that is not text', { kind: 'playlist', title: 5, entries: [] }],
      ['entries that are not a list', { kind: 'playlist', title: 'Course', entries: 'x' }],
      ['an entry that is not an object', { kind: 'playlist', title: 'Course', entries: [null] }],
      ['an unknown kind', { kind: 'torrent', title: 'x' }],
      ['no kind', { title: 'x' }],
    ])('refuses a playlist or probe with %s', async (_name, probe) => {
      expect(await createHandlers(deps()).add(request({ probe: probe as unknown as ProbeResult }))).toEqual(BAD);
      expect(added).toEqual([]);
    });
  });
});

const LANGUAGE_MESSAGE = 'Subtitle languages must be codes like en or ar';
const LANGUAGE_ANSWER = failure(LANGUAGE_MESSAGE, 'subtitleLangs');

/** An array of this length with only the given positions set: the others are holes, not undefined. */
function holey<T>(length: number, set: Record<number, T> = {}): T[] {
  const list = new Array<T>(length);
  for (const [position, value] of Object.entries(set)) list[Number(position)] = value;
  return list;
}

const threeEntries = () => [1, 2, 3].map((i) => entryOf({ index: i, url: `https://example.com/v/${i}`, title: `Item ${i}` }));

/** One of the four arrays that come from the window, with a request built around it. */
interface WindowArray {
  name: string;
  /** The request that carries `list` where this array belongs. */
  make: (list: unknown[]) => AddRequest;
  /** A valid element for place `i` (0-based). */
  valid: (i: number) => unknown;
  /** The longest list the handler lets through, when it has a limit. */
  max: number | null;
  /** What a refused request answers. */
  answer: unknown;
}

const WINDOW_ARRAYS: WindowArray[] = [
  { name: 'subtitleLangs', make: (list) => request({ subtitleLangs: list as string[] }), valid: (i) => ['en', 'ar', 'de'][i] ?? 'fr', max: 10, answer: LANGUAGE_ANSWER },
  { name: 'probe.heights', make: (list) => mediaRequest({ heights: list }), valid: () => 1080, max: 100, answer: BAD },
  {
    name: 'probe.entries',
    make: (list) => listRequest(list),
    valid: (i) => entryOf({ index: i + 1, url: `https://example.com/v/${i + 1}`, title: `Item ${i + 1}` }),
    max: null,
    answer: BAD,
  },
  { name: 'selectedIndexes', make: (list) => listRequest(threeEntries(), list as number[]), valid: (i) => i + 1, max: null, answer: BAD },
];

/** Every way a list can have a hole, built for one array; `max` adds the edge of its length limit. */
function holeyShapes(a: WindowArray): [string, unknown[]][] {
  const shapes: [string, unknown[]][] = [
    ['Array(1)', new Array<unknown>(1)],
    ['Array(2)', new Array<unknown>(2)],
    ['a valid value and then a hole', holey<unknown>(2, { 0: a.valid(0) })],
    ['a hole and then a valid value', holey<unknown>(2, { 1: a.valid(1) })],
    ['a hole between valid values', holey<unknown>(3, { 0: a.valid(0), 2: a.valid(2) })],
  ];
  if (a.max !== null) {
    const body = Object.fromEntries(Array.from({ length: a.max - 1 }, (_, i) => [i, a.valid(i)]));
    shapes.push(['the longest list with a hole in the last place', holey<unknown>(a.max, body)]);
    shapes.push(['the longest list made only of holes', new Array<unknown>(a.max)]);
  }
  return shapes;
}

describe('add checks every place of the arrays from the window (B2)', () => {
  const target = () => join(dir, 'new', 'deep');

  const REFUSED = WINDOW_ARRAYS.flatMap((a) =>
    holeyShapes(a).flatMap(([shape, list]) =>
      [false, true].map((cloned) => [a.name, shape, cloned ? 'after a structured clone (as it arrives over IPC)' : 'as given', a, list, cloned] as const),
    ),
  );

  it.each(REFUSED)('refuses %s with %s, %s: nothing is added and no folder is made', async (_array, _shape, _how, a, list, cloned) => {
    const req = { ...a.make(cloned ? structuredClone(list) : list), dir: target() };
    expect(await createHandlers(deps()).add(req)).toEqual(a.answer);
    expect(added).toEqual([]);
    expect(existsSync(target())).toBe(false);
  });

  it.each(WINDOW_ARRAYS.map((a) => [a.name, a] as const))('refuses %s with an undefined in it, which is not a hole but is just as wrong', async (_name, a) => {
    const req = { ...a.make([a.valid(0), undefined]), dir: target() };
    expect(await createHandlers(deps()).add(req)).toEqual(a.answer);
    expect(added).toEqual([]);
    expect(existsSync(target())).toBe(false);
  });

  it.each(WINDOW_ARRAYS.map((a) => [a.name, a] as const))('still accepts %s without a hole, and makes the folder', async (_name, a) => {
    const req = { ...a.make([a.valid(0), a.valid(2)]), dir: target() };
    expect(await createHandlers(deps()).add(req)).toEqual(ACCEPTED);
    expect(added).toHaveLength(1);
    expect(existsSync(target())).toBe(true);
  });

  it.each([
    ['Array(1)', new Array<string>(1)],
    ['a valid code and then a hole', holey(2, { 0: 'en' })],
    ['a hole and then a valid code', holey(2, { 1: 'en' })],
    ['a hole between valid codes', holey(3, { 0: 'en', 2: 'ar' })],
    ['ten places with a hole in the last one', holey(10, Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i, 'en'])))],
  ])('refuses new settings whose subtitleLangs is %s, whole and after a structured clone', async (_name, langs) => {
    const h = createHandlers(deps());
    for (const list of [langs, structuredClone(langs)]) {
      expect(await h.setSettings(makeSettings({ downloadDir: dir, subtitleLangs: list }))).toEqual(LANGUAGE_ANSWER);
    }
    expect(savedSettings).toEqual([]);
    expect(queueSettings).toEqual([]);
  });

  it('still saves new settings with a subtitleLangs that has no hole', async () => {
    const res = await createHandlers(deps()).setSettings(makeSettings({ downloadDir: dir, subtitleLangs: structuredClone(['en', 'ar']) }));
    expect(res).toMatchObject({ ok: true, value: { subtitleLangs: ['en', 'ar'] } });
    expect(savedSettings).toHaveLength(1);
    expect(queueSettings).toHaveLength(1);
  });
});

describe('add accepts what parseProbe returns (B3)', () => {
  const output = (count: number) => JSON.stringify({ title: 'Talk', formats: Array.from({ length: count }, (_, i) => ({ height: i + 1 })) });
  const expectedHeights = (count: number) => Array.from({ length: Math.min(count, 100) }, (_, i) => count - i);

  it.each([0, 1, 99, 100, 101, 150, 1000])('answers ok for the real probe output of %d distinct heights, and passes on at most 100 of them', async (count) => {
    const probe = parseProbe(output(count));
    expect(await createHandlers(deps()).add(request({ probe }))).toEqual(ACCEPTED);
    expect(added).toHaveLength(1);
    const sent = added[0]?.probe;
    expect(sent?.kind === 'media' && sent.heights).toEqual(expectedHeights(count));
  });

  it('answers ok for the same probe after a structured clone', async () => {
    const probe = structuredClone(parseProbe(output(101)));
    expect(await createHandlers(deps()).add(request({ probe }))).toEqual(ACCEPTED);
  });

  it('still refuses a list of 101 heights that was not made by parseProbe', async () => {
    const heights = Array.from({ length: 101 }, (_, i) => 101 - i);
    expect(await createHandlers(deps()).add(mediaRequest({ heights }))).toEqual(BAD);
    expect(added).toEqual([]);
  });
});

/** The fake engines of the queue specs. */
class FakeEngine implements Engine {
  started: Job[] = [];
  on(): void {
    return; // these specs never make an engine report anything
  }
  start(job: Job): void {
    this.started.push(job);
  }
  async stop(): Promise<void> {
    return;
  }
  async discard(): Promise<void> {
    return;
  }
  async setRateLimit(): Promise<boolean> {
    return true;
  }
}

describe('what add accepts loads again from disk', () => {
  const DOWNLOADS = 'C:\\Users\\me\\Downloads';
  let dataDir: string;

  beforeEach(() => {
    dataDir = testScratch('ipc-data');
  });

  const hostile = `CON ${'x'.repeat(500)}. `;
  const takenName = `${'a'.repeat(146)}.zip`;
  const placeholders = () => [
    entryOf({ index: 1, url: 'https://example.com/v/1', title: 'One' }),
    entryOf({ index: 2, url: '', title: 'Two', unavailable: true, reason: 'private' }),
    entryOf({ index: 3, url: 'abc123', title: 'Three', unavailable: true, reason: 'removed' }),
    entryOf({ index: 4, url: 'https://example.com/v/4', title: 'Four' }),
  ];

  const cases: [string, () => void, () => AddRequest][] = [
    ['a video', () => undefined, () => request()],
    ['a video with a very long, awkward title', () => undefined, () => mediaRequest({ title: hostile, heights: [] })],
    ['a video with a quality and subtitles', () => undefined, () => request({ quality: { kind: 'max', height: 720 }, subtitleLangs: ['en', 'pt-BR'] })],
    ['a file', () => undefined, () => fileRequest()],
    ['a file whose name is taken in the folder', () => writeFileSync(join(dir, takenName), 'old'), () => fileRequest({ fileName: takenName })],
    ['a playlist with a placeholder without a link and one with a bare id', () => undefined, () => listRequest(placeholders())],
    ['a playlist with some items selected', () => undefined, () => listRequest(placeholders(), [4])],
  ];

  it.each(cases)('%s', async (_name, prepare, make) => {
    prepare();
    const store = new Store(dataDir, DOWNLOADS);
    const queue = new Queue({
      store,
      media: new FakeEngine(),
      file: new FakeEngine(),
      initial: { jobs: [], groups: [] },
      settings: makeSettings({ downloadDir: dir }),
      straysCleared: true,
      extrasFor: () => null,
      setTimer: () => undefined,
    });
    const handlers = createHandlers({ ...deps(), queue: () => queue });

    expect(await handlers.add(make())).toEqual(ACCEPTED);

    const inQueue = queue.snapshot();
    expect(inQueue.jobs.length).toBeGreaterThan(0);
    const { snapshot, recoveredCorrupt } = new Store(dataDir, DOWNLOADS).load();
    expect(recoveredCorrupt).toBeNull();
    expect(snapshot.groups).toEqual(inQueue.groups);
    // What a load does to a job found running: paused, no speed, no eta, cut off.
    const found = inQueue.jobs.map((j): Job => (ACTIVE.has(j.state) ? { ...j, state: 'paused', speed: 0, eta: null, interrupted: true } : j));
    expect(snapshot.jobs).toEqual(found);
  });

  it('keeps the placeholders of a playlist with their own urls', async () => {
    const store = new Store(dataDir, DOWNLOADS);
    const queue = new Queue({
      store,
      media: new FakeEngine(),
      file: new FakeEngine(),
      initial: { jobs: [], groups: [] },
      settings: makeSettings({ downloadDir: dir }),
      straysCleared: true,
      extrasFor: () => null,
      setTimer: () => undefined,
    });
    await createHandlers({ ...deps(), queue: () => queue }).add(listRequest(placeholders()));
    const { snapshot } = new Store(dataDir, DOWNLOADS).load();
    expect(snapshot.jobs.filter((j) => j.state === 'skipped').map((j) => [j.index, j.url])).toEqual([
      [2, ''],
      [3, 'abc123'],
    ]);
  });
});

describe('add refuses an array with a hole and leaves the real queue and its file as they were (B2)', () => {
  const DOWNLOADS = 'C:\\Users\\me\\Downloads';
  let dataDir: string;

  beforeEach(() => {
    dataDir = testScratch('ipc-data');
  });

  const CASES: [string, () => AddRequest, unknown][] = [
    ['a playlist with a valid entry and then a hole', () => listRequest(holey<unknown>(2, { 0: entryOf() })), BAD],
    ['a playlist with a hole and then a valid entry', () => listRequest(holey<unknown>(2, { 1: entryOf({ index: 2, url: 'https://example.com/v/2' }) })), BAD],
    ['a playlist that is one hole', () => listRequest(new Array<unknown>(1)), BAD],
    ['a selection that is one hole', () => listRequest(threeEntries(), new Array<number>(1)), BAD],
    ['a selection of a valid position and then a hole', () => listRequest(threeEntries(), holey(2, { 0: 1 })), BAD],
    ['a video whose subtitle languages are one hole', () => request({ subtitleLangs: new Array<string>(1) }), LANGUAGE_ANSWER],
    ['a video with a valid language and then a hole', () => request({ subtitleLangs: holey(2, { 0: 'en' }) }), LANGUAGE_ANSWER],
    ['a video whose heights are one hole', () => mediaRequest({ heights: new Array<number>(1) }), BAD],
    ['a video with a valid height and then a hole', () => mediaRequest({ heights: holey(2, { 0: 1080 }) }), BAD],
  ];

  it.each(CASES)('%s: refused, and the snapshot, the saves and jobs.json stay unchanged', async (_name, make, answer) => {
    const store = new Store(dataDir, DOWNLOADS);
    const save = vi.spyOn(store, 'saveSnapshot'); // it still calls the real Store
    const queue = new Queue({
      store,
      media: new FakeEngine(),
      file: new FakeEngine(),
      initial: { jobs: [], groups: [] },
      settings: makeSettings({ downloadDir: dir }),
      straysCleared: true,
      extrasFor: () => null,
      setTimer: () => undefined,
    });
    const handlers = createHandlers({ ...deps(), queue: () => queue });
    expect(await handlers.add(request())).toEqual(ACCEPTED); // a job to protect

    const before = queue.snapshot();
    const savesBefore = save.mock.calls.length;
    const fileBefore = readFileSync(join(dataDir, 'jobs.json'), 'utf8');

    expect(await handlers.add(make())).toEqual(answer);

    expect(queue.snapshot()).toEqual(before);
    expect(save.mock.calls.length).toBe(savesBefore);
    expect(readFileSync(join(dataDir, 'jobs.json'), 'utf8')).toBe(fileBefore);

    // The next good request works, and the list still loads: nothing poisoned the next save.
    expect(await handlers.add(request({ url: 'https://example.com/other' }))).toEqual(ACCEPTED);
    const { snapshot: loaded, recoveredCorrupt } = new Store(dataDir, DOWNLOADS).load();
    expect(recoveredCorrupt).toBeNull();
    expect(loaded.jobs).toHaveLength(before.jobs.length + 1);
  });
});

describe('reviewRecovery', () => {
  it('accepts only an available review, with no arguments and one native dialog at a time', async () => {
    const d = deps();
    let calls = 0;
    const h = createHandlers({
      ...d, status: () => ({ ...d.status(), recovery: 'available' }),
      reviewRecovery: async () => { calls += 1; },
    });
    for (const arg of [undefined, [], 'x', false, {}]) expect(await h.reviewRecovery(arg)).toEqual(BAD);
    expect(calls).toBe(0);
    expect(await Promise.all([h.reviewRecovery(), h.reviewRecovery()])).toEqual([ACCEPTED, BAD]);
    expect(calls).toBe(1);
    expect(await h.reviewRecovery()).toEqual(ACCEPTED);
    expect(calls).toBe(2);
    expect(await createHandlers(d).reviewRecovery()).toEqual(BAD);
    const unavailable = createHandlers({
      ...d, status: () => ({ ...d.status(), recovery: 'unavailable' }),
      reviewRecovery: async () => { calls += 1; },
    });
    expect(await unavailable.reviewRecovery()).toEqual(BAD);
    expect(calls).toBe(2);
  });

  it('keeps native failure details private and releases the busy guard', async () => {
    const d = deps();
    let first = true;
    const h = createHandlers({
      ...d, status: () => ({ ...d.status(), recovery: 'available' }),
      reviewRecovery: async () => {
        if (first) { first = false; throw new Error('private fixture'); }
      },
    });
    const error = await h.reviewRecovery();
    expect(error).toMatchObject({ ok: false });
    expect(JSON.stringify(error)).not.toContain('private fixture');
    expect(await h.reviewRecovery()).toEqual(ACCEPTED);
  });
});

describe('job and group actions', () => {
  it('retryFailed asks the queue once, rejecting all supplied arguments', async () => {
    const h = createHandlers(deps());
    for (const arg of [undefined, [], 'x', false, {}]) expect(await h.retryFailed(arg)).toEqual(BAD);
    expect(verbs).toEqual([]);
    expect(await h.retryFailed()).toEqual(ACCEPTED);
    expect(verbs).toEqual([['all', 'retry']]);
  });
  it('forwards a known verb', async () => {
    const h = createHandlers(deps());
    expect(await h.job('j1', 'pause')).toEqual({ ok: true, value: null });
    expect(await h.group('g1', 'cancel')).toEqual({ ok: true, value: null });
    expect(verbs).toEqual([
      ['j1', 'pause'],
      ['g1', 'cancel'],
    ]);
  });

  it('refuses an unknown verb', async () => {
    const h = createHandlers(deps());
    expect(await h.job('j1', 'explode' as JobVerb)).toEqual(BAD);
    expect(await h.group('g1', 'remove' as GroupVerb)).toEqual(BAD);
    expect(await h.job(7 as unknown as string, 'pause')).toEqual(BAD);
    expect(await h.group(7 as unknown as string, 'pause')).toEqual(BAD);
    expect(verbs).toEqual([]);
  });

  it('gives an empty snapshot before the queue exists', async () => {
    queueReady = false;
    expect(await createHandlers(deps()).snapshot()).toEqual({ jobs: [], groups: [] });
  });
});

describe('settings', () => {
  it('clamps, saves and applies new settings', async () => {
    const res = await createHandlers(deps()).setSettings(makeSettings({ downloadDir: dir, maxConcurrent: 99 }));
    expect(res).toMatchObject({ ok: true, value: { maxConcurrent: 8 } });
    expect(savedSettings[0]?.maxConcurrent).toBe(8);
    expect(queueSettings[0]?.maxConcurrent).toBe(8);
  });

  it('refuses a relative download folder (chooseFolder)', async () => {
    expect(await createHandlers(deps()).setSettings(makeSettings({ downloadDir: 'here' }))).toEqual(failure('Choose a download folder', 'chooseFolder'));
    expect(savedSettings).toEqual([]);
  });

  it('refuses a broken default quality (badRequest) or subtitle list (subtitleLangs)', async () => {
    const h = createHandlers(deps());
    expect(await h.setSettings(makeSettings({ downloadDir: dir, defaultQuality: { kind: 'nope' } as never }))).toEqual(BAD);
    expect(await h.setSettings(makeSettings({ downloadDir: dir, subtitleLangs: ['-x'] }))).toEqual(LANGUAGE_ANSWER);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a number', 42],
    ['text', 'settings'],
    ['true', true],
  ])('refuses settings that are not an object (%s) with badRequest, and saves nothing', async (_name, sent) => {
    expect(await createHandlers(deps()).setSettings(sent as unknown as Settings)).toEqual(BAD);
    expect(savedSettings).toEqual([]);
    expect(queueSettings).toEqual([]);
  });

  it('saves settings even before the queue exists', async () => {
    queueReady = false;
    expect(await createHandlers(deps()).setSettings(makeSettings({ downloadDir: dir }))).toMatchObject({ ok: true });
    expect(savedSettings).toHaveLength(1);
  });

  describe('language and theme', () => {
    const LANGUAGES = ['system', 'en', 'ar'] as const;
    const THEMES = ['system', 'light', 'dark'] as const;

    it.each(LANGUAGES.flatMap((language) => THEMES.map((theme) => [language, theme] as const)))(
      'keeps the language %s and the theme %s in the save, the queue and the answer',
      async (language, theme) => {
        const res = await createHandlers(deps()).setSettings(makeSettings({ downloadDir: dir, language, theme }));
        expect(res).toMatchObject({ ok: true, value: { language, theme } });
        expect(savedSettings).toHaveLength(1);
        expect(savedSettings[0]).toMatchObject({ language, theme });
        expect(queueSettings[0]).toMatchObject({ language, theme });
      },
    );

    // Not named BAD: that name is the badRequest failure of the module (the answers below).
    const BAD_VALUES: [string, unknown][] = [
      ['missing', undefined],
      ['null', null],
      ['a number', 1],
      ['true', true],
      ['empty text', ''],
      ['an array', ['ar']],
      ['an object', { value: 'ar' }],
      ['unknown', 'auto'],
    ];
    const BAD_LANGUAGE: [string, unknown][] = [...BAD_VALUES, ['wrong case', 'AR'], ['wrong case', 'System'], ['unknown', 'fr'], ['a theme value', 'dark']];
    const BAD_THEME: [string, unknown][] = [...BAD_VALUES, ['wrong case', 'Dark'], ['wrong case', 'System'], ['a language value', 'ar']];

    it.each(BAD_LANGUAGE)('refuses a language that is %s (%j) and saves nothing', async (_what, bad) => {
      const sent = { ...makeSettings({ downloadDir: dir, theme: 'dark' }), language: bad } as Record<string, unknown>;
      if (bad === undefined) delete sent['language'];
      expect(await createHandlers(deps()).setSettings(sent as unknown as Settings)).toEqual(BAD);
      expect(savedSettings).toEqual([]);
      expect(queueSettings).toEqual([]);
    });

    it.each(BAD_THEME)('refuses a theme that is %s (%j) and saves nothing', async (_what, bad) => {
      const sent = { ...makeSettings({ downloadDir: dir, language: 'ar' }), theme: bad } as Record<string, unknown>;
      if (bad === undefined) delete sent['theme'];
      expect(await createHandlers(deps()).setSettings(sent as unknown as Settings)).toEqual(BAD);
      expect(savedSettings).toEqual([]);
      expect(queueSettings).toEqual([]);
    });

    it('refuses before it looks at the other fields', async () => {
      const sent = { ...makeSettings({ downloadDir: 'relative' }), language: 'xx' } as unknown as Settings;
      expect(await createHandlers(deps()).setSettings(sent)).toEqual(BAD);
    });
  });
});

describe('opening files', () => {
  const doneJob = () => makeJob({ id: 'j1', state: 'done', dir, fileName: 'Talk.mp4' });

  it('opens the finished file of a job', async () => {
    writeFileSync(join(dir, 'Talk.mp4'), 'video');
    snapshot = { jobs: [doneJob()], groups: [] };
    expect(await createHandlers(deps()).openFile('j1')).toEqual({ ok: true, value: null });
    expect(opened).toEqual([join(dir, 'Talk.mp4')]);
    expect(askedToOpen).toEqual([]);
  });

  describe('a file that can run a program', () => {
    const runnable = (fileName: string) => {
      writeFileSync(join(dir, fileName), 'x');
      snapshot = { jobs: [makeJob({ id: 'j1', state: 'done', dir, fileName })], groups: [] };
    };

    it.each(['setup.exe', 'Invoice.pdf.lnk', 'site.url', 'run.HTA', 'disk.iso', 'tool.exe.'])('asks before opening %s, and opens nothing on Cancel', async (name) => {
      runnable(name);
      openAnswer = false;
      expect(await createHandlers(deps()).openFile('j1')).toEqual({ ok: true, value: null });
      expect(askedToOpen).toEqual([name]);
      expect(opened).toEqual([]);
    });

    it('opens it once the user says Open', async () => {
      runnable('setup.exe');
      openAnswer = true;
      expect(await createHandlers(deps()).openFile('j1')).toEqual({ ok: true, value: null });
      expect(askedToOpen).toEqual(['setup.exe']);
      expect(opened).toEqual([join(dir, 'setup.exe')]);
    });

    it('does not ask about a file that is gone', async () => {
      snapshot = { jobs: [makeJob({ id: 'j1', state: 'done', dir, fileName: 'setup.exe' })], groups: [] };
      expect(await createHandlers(deps()).openFile('j1')).toEqual({ ok: false, error: 'The file is no longer there', code: 'fileGone' });
      expect(askedToOpen).toEqual([]);
    });

    it('turns a failing question into an error, opening nothing', async () => {
      runnable('setup.exe');
      const d = deps();
      d.confirmOpenRunnable = async () => {
        throw new Error('no window');
      };
      expect(await createHandlers(d).openFile('j1')).toEqual({ ok: false, error: 'Something went wrong: no window', code: 'unexpected', detail: 'no window' });
      expect(opened).toEqual([]);
    });

    it('never asks before showing it in its folder', async () => {
      runnable('setup.exe');
      await createHandlers(deps()).openFolder('j1');
      expect(shown).toEqual([join(dir, 'setup.exe')]);
      expect(askedToOpen).toEqual([]);
    });
  });

  it('says so when the file is gone (fileGone)', async () => {
    snapshot = { jobs: [doneJob()], groups: [] };
    expect(await createHandlers(deps()).openFile('j1')).toEqual({ ok: false, error: 'The file is no longer there', code: 'fileGone' });
    expect(opened).toEqual([]);
  });

  it('does not open anything for an unfinished or unknown job (notFinished)', async () => {
    snapshot = { jobs: [makeJob({ id: 'j2', state: 'downloading', dir })], groups: [] };
    const h = createHandlers(deps());
    expect(await h.openFile('j2')).toEqual({ ok: false, error: 'This download is not finished', code: 'notFinished' });
    expect(await h.openFile('nope')).toEqual({ ok: false, error: 'This download is not finished', code: 'notFinished' });
    snapshot = { jobs: [makeJob({ id: 'j3', state: 'done', dir, fileName: null })], groups: [] };
    expect(await h.openFile('j3')).toEqual({ ok: false, error: 'This download is not finished', code: 'notFinished' });
    expect(opened).toEqual([]);
  });

  it('shows the finished file in its folder', async () => {
    writeFileSync(join(dir, 'Talk.mp4'), 'video');
    snapshot = { jobs: [doneJob()], groups: [] };
    await createHandlers(deps()).openFolder('j1');
    expect(shown).toEqual([join(dir, 'Talk.mp4')]);
  });

  it('opens the folder itself when there is no finished file yet', async () => {
    snapshot = { jobs: [makeJob({ id: 'j2', state: 'downloading', dir })], groups: [] };
    expect(await createHandlers(deps()).openFolder('j2')).toEqual({ ok: true, value: null });
    expect(opened).toEqual([dir]);
  });

  it.each(['paused', 'done'] as const)('never shell-opens a file in place of a %s folder', async state => {
    const target = join(dir, 'Setup.exe');
    snapshot = { jobs: [makeJob({ id: 'j2', state, dir: target, fileName: state === 'done' ? 'missing.mp4' : null })], groups: [] };
    writeFileSync(target, 'inert test file');
    expect(await createHandlers(deps()).openFolder('j2')).toMatchObject({ ok: false, code: 'folderGone' });
    expect(opened).toEqual([]);
    expect(shown).toEqual([]);
    expect(askedToOpen).toEqual([]);
  });

  it('refuses an inaccessible folder before any shell operation', async () => {
    snapshot = { jobs: [makeJob({ id: 'locked', state: 'paused', dir })], groups: [] };
    vi.mocked(statSync).mockImplementationOnce(() => { throw Object.assign(Error('unavailable'), { code: 'EACCES' }); });
    expect(await createHandlers(deps()).openFolder('locked')).toMatchObject({ ok: false, code: 'folderGone' });
    expect([...opened, ...shown, ...askedToOpen]).toEqual([]);
  });

  it('opens a directory junction even when the completed leaf has gone', async () => {
    const folder = join(dir, 'folder');
    const alias = join(dir, 'alias');
    mkdirSync(folder);
    symlinkSync(folder, alias, 'junction');
    snapshot = { jobs: [{ ...doneJob(), dir: alias }], groups: [] };
    expect(await createHandlers(deps()).openFolder('j1')).toEqual({ ok: true, value: null });
    expect(opened).toEqual([alias]);
    expect(shown).toEqual([]);
  });

  it('says so when the folder is gone (folderGone)', async () => {
    snapshot = { jobs: [makeJob({ id: 'j2', state: 'paused', dir: join(dir, 'gone') })], groups: [] };
    expect(await createHandlers(deps()).openFolder('j2')).toEqual({ ok: false, error: 'The folder is no longer there', code: 'folderGone' });
  });

  it('openFolder of a job that does not exist is a bad request (badRequest)', async () => {
    expect(await createHandlers(deps()).openFolder('nope')).toEqual(BAD);
    expect(opened).toEqual([]);
    expect(shown).toEqual([]);
  });
});

describe('download tools', () => {
  it('installs and then starts the engines', async () => {
    expect(await createHandlers(deps()).installBinaries()).toEqual({ ok: true, value: null });
    expect(installed).toBe(1);
  });

  it('reports a failed install and does not start the engines', async () => {
    installFails = true;
    const res = await createHandlers(deps()).installBinaries();
    expect(res).toEqual({ ok: false, code: 'installFailed', error: ERROR_TEXT.installFailed });
    expect(installed).toBe(0);
  });

  it('serializes all update actions and returns guarded envelopes even on concurrent calls', async () => {
    const h = createHandlers({ ...deps(), updates: {
      checkUpdates: async () => ({ portable: { state: 'empty' }, support: false, incomplete: false }),
      downloadPortable: async () => 'unavailable',
      updateComponents: async () => 'busy',
    } });
    const pending = h.updateYtDlp();
    expect(await h.checkUpdates()).toMatchObject({ ok: false, code: 'updateBusy' });
    await pending;
    expect(await h.checkUpdates()).toMatchObject({ ok: true, value: { support: false } });
    expect(await h.downloadPortable()).toEqual({ ok: true, value: 'unavailable' });
    expect(await h.updateComponents()).toEqual({ ok: true, value: 'busy' });
    expect(await createHandlers(deps()).checkUpdates()).toMatchObject({ ok: false });
  });

  it('reports a tool in use and a failed download without exposing private diagnostics', async () => {
    const { MaintenanceBusy } = await import('../src/main/binaries');
    const d = deps();
    const h = createHandlers(d);
    d.binaries.updateYtDlp = async () => { throw new MaintenanceBusy(); };
    expect(await h.updateYtDlp()).toMatchObject({ ok: false, code: 'updateBusy' });
    d.binaries.updateYtDlp = async () => { throw new Error('private diagnostic'); };
    const result = await h.updateYtDlp();
    expect(result).toMatchObject({ ok: false, code: 'updateFailed' });
    expect(JSON.stringify(result)).not.toContain('private');
  });

  it('updates yt-dlp and returns the version', async () => {
    expect(await createHandlers(deps()).updateYtDlp()).toEqual({ ok: true, value: '2026.11.01' });
  });

  it('passes the startup notice on', async () => {
    expect(await createHandlers(deps()).startupNotice()).toBe('jobs.json.corrupt-1');
  });
});

const INSTALL_TEXT = 'Install the download tools first';
const STARTING_TEXT = 'The download tools are still starting';
const START_FAILED: EngineStatus = {
  state: 'error',
  message: 'The download tools could not be started: spawn aria2c ENOENT',
  code: 'toolsStartFailed',
  detail: 'spawn aria2c ENOENT',
};
const SERVICE_STOPPED: EngineStatus = { state: 'error', message: 'The file download service stopped', code: 'fileServiceStopped' };
const READY: EngineStatus = { state: 'ready' };
/** What a handler answers while the engine status has no queue behind it: the status text, its code and its detail. */
const NOT_INSTALLED_ANSWER = failure(INSTALL_TEXT, 'toolsNotInstalled');
const STARTING_ANSWER = failure(STARTING_TEXT, 'toolsStarting');
const START_FAILED_ANSWER = failure('The download tools could not be started: spawn aria2c ENOENT', 'toolsStartFailed', 'spawn aria2c ENOENT');
const SERVICE_STOPPED_ANSWER = failure('The file download service stopped', 'fileServiceStopped');

/** Every engine status a window can meet, and the failure a handler answers when the status has no queue behind it. */
const NO_QUEUE: [string, EngineStatus, Record<string, unknown>][] = [
  ['notInstalled', { state: 'notInstalled' }, NOT_INSTALLED_ANSWER],
  ['starting', { state: 'starting' }, STARTING_ANSWER],
  ['error after a failed start', START_FAILED, START_FAILED_ANSWER],
  ['error after an aria2 exit', SERVICE_STOPPED, SERVICE_STOPPED_ANSWER],
];

/** The handlers that need a queue. */
const NEEDS_A_QUEUE: [string, (h: Handlers) => Promise<Result<null>>][] = [
  ['add', (h) => h.add(request())],
  ['job', (h) => h.job('j1', 'pause')],
  ['group', (h) => h.group('g1', 'pause')],
  ['retryFailed', (h) => h.retryFailed()],
  ['confirmStraysGone', (h) => h.confirmStraysGone()],
];

const flushPromises = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** U+0000-U+001F and U+007F: what C3 keeps out of a link. */
const CONTROL_CODES: number[] = [...Array.from({ length: 0x20 }, (_, i) => i), 0x7f];
const codeLabel = (code: number): string => `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
const chr = (code: number): string => String.fromCharCode(code);

function circular(): Record<string, unknown> {
  const o: Record<string, unknown> = { deep: 1 };
  o['self'] = o;
  return o;
}

/** Every kind of Quality, as the window sends it and as it must come out. */
const KINDS: [string, Record<string, unknown>, Quality][] = [
  ['best', { kind: 'best' }, { kind: 'best' }],
  ['max', { kind: 'max', height: 720 }, { kind: 'max', height: 720 }],
  ['audio', { kind: 'audio', format: 'mp3' }, { kind: 'audio', format: 'mp3' }],
];

/** An extra key a window could send: it may not be writable as JSON, or it just does not belong. */
const EXTRAS: [string, (q: Record<string, unknown>) => unknown][] = [
  ['a bigint', () => 1n],
  ['a circular object', () => circular()],
  ['the quality itself', (q) => q],
  ['text', () => 'x'],
  ['a nested object', () => ({ a: { b: 1 } })],
  ['undefined', () => undefined],
];

function withExtra(base: Record<string, unknown>, make: (q: Record<string, unknown>) => unknown): Record<string, unknown> {
  const quality: Record<string, unknown> = { ...base };
  quality['extra'] = make(quality);
  return quality;
}

/** One row per kind and per extra: the kind, the extra, the base, the extra's maker, what must come out. */
const QUALITY_ROWS = KINDS.flatMap(([kind, base, declared]) => EXTRAS.map(([extra, make]) => [kind, extra, base, make, declared] as const));

describe('job and group results (9.3)', () => {
  const groupCases = { pause: true, resume: true, cancel: true, retry: true } satisfies Record<GroupVerb, true>;
  const jobCases = { ...groupCases, remove: true, removeWithFile: true } satisfies Record<JobVerb, true>;
  const GROUP_VERBS_ALL = Object.keys(groupCases) as GroupVerb[];
  const JOB_VERBS_ALL = Object.keys(jobCases) as JobVerb[];

  it('passes on why a verb failed', async () => {
    verbResult = { ok: false, error: 'x' };
    const h = createHandlers(deps());
    expect(await h.job('j1', 'pause')).toEqual({ ok: false, error: 'x' });
    expect(await h.group('g1', 'cancel')).toEqual({ ok: false, error: 'x' });
  });

  it.each(JOB_VERBS_ALL)('passes on a failed job verb %s with its own text', async (verb) => {
    verbResult = { ok: false, error: `could not ${verb}: the download did not stop` };
    expect(await createHandlers(deps()).job('j1', verb)).toEqual({ ok: false, error: `could not ${verb}: the download did not stop` });
    expect(verbs).toEqual([['j1', verb]]);
  });

  it.each(GROUP_VERBS_ALL)('passes on a failed group verb %s with its own text', async (verb) => {
    verbResult = { ok: false, error: `could not ${verb}: the download did not stop` };
    expect(await createHandlers(deps()).group('g1', verb)).toEqual({ ok: false, error: `could not ${verb}: the download did not stop` });
    expect(verbs).toEqual([['g1', verb]]);
  });

  it('passes on the text and the code of a queue that is closing (closing)', async () => {
    verbResult = { ok: false, error: 'Fetchly is closing', code: 'closing' };
    expect(await createHandlers(deps()).job('j1', 'resume')).toEqual({ ok: false, error: 'Fetchly is closing', code: 'closing' });
  });

  it('passes on the code and the detail of a queue failure untouched', async () => {
    verbResult = { ok: false, error: 'Could not delete the file: EBUSY', code: 'deleteFailed', detail: 'EBUSY' };
    const h = createHandlers(deps());
    expect(await h.job('j1', 'removeWithFile')).toEqual({ ok: false, error: 'Could not delete the file: EBUSY', code: 'deleteFailed', detail: 'EBUSY' });
    expect(await h.group('g1', 'cancel')).toEqual({ ok: false, error: 'Could not delete the file: EBUSY', code: 'deleteFailed', detail: 'EBUSY' });
  });

  it.each(JOB_VERBS_ALL)('answers ok for a job verb %s that worked', async (verb) => {
    expect(await createHandlers(deps()).job('j1', verb)).toEqual({ ok: true, value: null });
  });

  it.each(GROUP_VERBS_ALL)('answers ok for a group verb %s that worked', async (verb) => {
    expect(await createHandlers(deps()).group('g1', verb)).toEqual({ ok: true, value: null });
  });

  it('does not turn a failed result into ok because the queue answered', async () => {
    const h = createHandlers(deps());
    verbResult = { ok: false, error: 'first' };
    expect(await h.job('j1', 'pause')).toMatchObject({ ok: false });
    verbResult = { ok: true, value: null };
    expect(await h.job('j1', 'pause')).toMatchObject({ ok: true });
    verbResult = { ok: false, error: 'second' };
    expect(await h.group('g1', 'pause')).toEqual({ ok: false, error: 'second' });
  });

  it('still never throws across the boundary when the queue itself throws', async () => {
    const throwing = { ...deps(), queue: () => ({ add: () => undefined, job: async () => Promise.reject(new Error('boom')), group: async () => Promise.reject(new Error('boom')), retryFailed: async () => Promise.reject(new Error('boom')), confirmStraysGone: () => undefined, snapshot: () => snapshot, setSettings: () => undefined }) };
    const h = createHandlers(throwing);
    expect(await h.job('j1', 'pause')).toEqual({ ok: false, error: 'Something went wrong: boom', code: 'unexpected', detail: 'boom' });
    expect(await h.group('g1', 'pause')).toEqual({ ok: false, error: 'Something went wrong: boom', code: 'unexpected', detail: 'boom' });
  });
});

describe('without a queue the handlers say why (9.3)', () => {
  it('reports the start error instead of asking to install', async () => {
    queueReady = false;
    const h = createHandlers(deps());
    engine = START_FAILED;
    expect(await h.add(request())).toEqual({
      ok: false,
      error: 'The download tools could not be started: spawn aria2c ENOENT',
      code: 'toolsStartFailed',
      detail: 'spawn aria2c ENOENT',
    });
    engine = { state: 'starting' };
    expect(await h.add(request())).toEqual({ ok: false, error: 'The download tools are still starting', code: 'toolsStarting' });
    engine = { state: 'notInstalled' };
    expect(await h.add(request())).toEqual({ ok: false, error: 'Install the download tools first', code: 'toolsNotInstalled' });
  });

  it.each(NEEDS_A_QUEUE.flatMap(([handler, run]) => NO_QUEUE.map(([state, status, text]) => [handler, state, run, status, text] as const)))(
    '%s answers the status text while the engine is %s',
    async (_handler, _state, run, status, answer) => {
      queueReady = false;
      engine = status;
      expect(await run(createHandlers(deps()))).toEqual(answer);
      expect(added).toEqual([]);
      expect(verbs).toEqual([]);
      expect(confirmed).toBe(0);
    },
  );

  it.each(NEEDS_A_QUEUE)('%s reads the status again on every call', async (_handler, run) => {
    queueReady = false;
    const h = createHandlers(deps());
    for (const [, status, answer] of [...NO_QUEUE, ...[...NO_QUEUE].reverse()]) {
      engine = status;
      expect(await run(h), String(answer['error'])).toEqual(answer);
    }
  });

  it('does not make the download folder when there is no queue', async () => {
    queueReady = false;
    engine = { state: 'starting' };
    const target = join(dir, 'new', 'deep');
    expect(await createHandlers(deps()).add(request({ dir: target }))).toEqual(STARTING_ANSWER);
    expect(existsSync(target)).toBe(false);
    expect(probed).toEqual([]);
  });

  it.each([
    ['notInstalled', { state: 'notInstalled' }],
    ['starting', { state: 'starting' }],
    ['ready', READY],
    ['error after a failed start', START_FAILED],
    ['error after an aria2 exit', SERVICE_STOPPED],
  ] as [string, EngineStatus][])('with a queue every handler works while the engine is %s', async (_state, status) => {
    engine = status;
    const h = createHandlers(deps());
    expect(await h.add(request())).toEqual(ACCEPTED);
    expect(await h.job('j1', 'pause')).toEqual(ACCEPTED);
    expect(await h.group('g1', 'resume')).toEqual(ACCEPTED);
    expect(await h.confirmStraysGone()).toEqual(ACCEPTED);
    expect(added).toHaveLength(1);
    expect(verbs).toEqual([
      ['j1', 'pause'],
      ['g1', 'resume'],
    ]);
    expect(confirmed).toBe(1);
  });

  it('keeps browser headers in main when the renderer reads the queue', async () => {
    const headers = { referer: 'https://example.org/private', userAgent: 'Browser/1' };
    snapshot = { jobs: [makeJob(headers)], groups: [] };
    const result = await createHandlers(deps()).snapshot();
    expect(result.jobs[0]).toMatchObject({ referer: null, userAgent: null });
    expect(snapshot.jobs[0]).toMatchObject(headers);
  });

  it('does not need a queue to probe, to read settings or to show the snapshot', async () => {
    queueReady = false;
    engine = { state: 'notInstalled' };
    const h = createHandlers(deps());
    expect(await h.probe('https://example.com/v')).toEqual({ ok: true, value: media });
    expect(await h.getSettings()).toBe(settings);
    expect(await h.snapshot()).toEqual({ jobs: [], groups: [] });
  });
});

describe('status, retryEngines and confirmStraysGone (9.3)', () => {
  const ENGINES: [string, EngineStatus][] = [
    ['notInstalled', { state: 'notInstalled' }],
    ['starting', { state: 'starting' }],
    ['ready', READY],
    ['error', START_FAILED],
    ['error after an aria2 exit', SERVICE_STOPPED],
  ];
  const SAVE_ERRORS: [string, string | null][] = [
    ['no save error', null],
    ['a save error', 'could not save the download list: EACCES: permission denied'],
  ];

  it.each(ENGINES.flatMap(([name, status]) => SAVE_ERRORS.map(([label, error]) => [name, label, status, error] as const)))(
    'status returns the engine state and the save error: %s, %s',
    async (_engine, _label, status, error) => {
      engine = status;
      saveError = error;
      expect(await createHandlers(deps()).status()).toStrictEqual({ engine: status, saveError: error, server: LISTENING });
    },
  );

  it('status answers with or without a queue', async () => {
    engine = START_FAILED;
    saveError = 'could not save the download list: disk full';
    for (const ready of [true, false]) {
      queueReady = ready;
      expect(await createHandlers(deps()).status()).toStrictEqual({
        engine: START_FAILED,
        saveError: 'could not save the download list: disk full',
        server: LISTENING,
      });
    }
  });

  it('status follows the engine and the save error as they change', async () => {
    const h = createHandlers(deps());
    expect(await h.status()).toStrictEqual({ engine: READY, saveError: null, server: LISTENING });
    engine = SERVICE_STOPPED;
    expect(await h.status()).toStrictEqual({ engine: SERVICE_STOPPED, saveError: null, server: LISTENING });
    saveError = 'could not save the download list: disk full';
    expect(await h.status()).toStrictEqual({
      engine: SERVICE_STOPPED,
      saveError: 'could not save the download list: disk full',
      server: LISTENING,
    });
    engine = READY;
    saveError = null;
    expect(await h.status()).toStrictEqual({ engine: READY, saveError: null, server: LISTENING });
  });

  describe('retryEngines calls the host and answers by the status afterwards', () => {
    const AFTER: [string, EngineStatus, Record<string, unknown>][] = [
      ['ready', READY, { ok: true, value: null }],
      [
        'error',
        { state: 'error', message: 'The download tools could not be started: port in use', code: 'toolsStartFailed', detail: 'port in use' },
        failure('The download tools could not be started: port in use', 'toolsStartFailed', 'port in use'),
      ],
      ['error after an aria2 exit', SERVICE_STOPPED, failure('The file download service stopped', 'fileServiceStopped')],
      ['starting', { state: 'starting' }, STARTING_ANSWER],
      ['notInstalled', { state: 'notInstalled' }, NOT_INSTALLED_ANSWER],
    ];

    it.each(AFTER)('the status afterwards is %s', async (_name, after, expected) => {
      engine = SERVICE_STOPPED;
      retryImpl = async () => {
        engine = after;
      };
      expect(await createHandlers(deps()).retryEngines()).toEqual(expected);
      expect(retries).toBe(1);
    });

    it('answers ok when the engines were ready already and stay ready', async () => {
      expect(await createHandlers(deps()).retryEngines()).toEqual({ ok: true, value: null });
      expect(retries).toBe(1);
    });

    it('does not answer ok because of the status from before the call', async () => {
      engine = READY;
      retryImpl = async () => {
        engine = START_FAILED;
      };
      expect(await createHandlers(deps()).retryEngines()).toEqual(START_FAILED_ANSWER);
    });

    it('waits for the host before it answers', async () => {
      let finish: () => void = () => undefined;
      retryImpl = () =>
        new Promise<void>((resolve) => {
          finish = () => {
            engine = READY;
            resolve();
          };
        });
      engine = SERVICE_STOPPED;
      let answer: Result<null> | null = null;
      const pending = createHandlers(deps())
        .retryEngines()
        .then((r) => {
          answer = r;
        });
      await flushPromises();
      expect(retries).toBe(1);
      expect(answer).toBeNull();
      finish();
      await pending;
      expect(answer).toEqual({ ok: true, value: null });
    });

    it('calls the host once for every click', async () => {
      const h = createHandlers(deps());
      await h.retryEngines();
      await h.retryEngines();
      expect(retries).toBe(2);
    });

    it('works with a queue and without one', async () => {
      for (const ready of [true, false]) {
        queueReady = ready;
        retries = 0;
        expect(await createHandlers(deps()).retryEngines()).toEqual({ ok: true, value: null });
        expect(retries).toBe(1);
      }
    });
  });

  describe('confirmStraysGone', () => {
    it('confirmStraysGone calls the queue', async () => {
      const h = createHandlers(deps());
      expect(await h.confirmStraysGone()).toEqual({ ok: true, value: null });
      expect(confirmed).toBe(1);
      expect(await h.confirmStraysGone()).toEqual({ ok: true, value: null });
      expect(confirmed).toBe(2);
    });

    it.each(NO_QUEUE)('fails with the status text and code when there is no queue: %s', async (_name, status, answer) => {
      queueReady = false;
      engine = status;
      expect(await createHandlers(deps()).confirmStraysGone()).toEqual(answer);
      expect(confirmed).toBe(0);
    });
  });

  describe('installBinaries reports an engine start error', () => {
    it('uses a stable localized verification error for setup and updates', async () => {
      const d = deps();
      const reject = async (): Promise<never> => { throw new InstallVerificationError('staging detail'); };
      const h = createHandlers({ ...d, binaries: { ...d.binaries, ensureAll: reject, updateYtDlp: reject } });
      for (const res of [await h.installBinaries(), await h.updateYtDlp()]) {
        expect(res).toMatchObject({ ok: false, code: 'installVerification' });
        expect(JSON.stringify(res)).not.toContain('staging detail');
      }
    });

    it.each([
      [new ChecksumMismatch('ffmpeg'), 'installVerification'],
      [Object.assign(new Error('private path'), { code: 'ENOSPC' }), 'installSpace'],
      [new Error('private detail', { cause: Object.assign(new Error('private path'), { code: 'EACCES' }) }), 'installAccess'],
      [Object.assign(new Error('private path'), { code: 'EPERM' }), 'installAccess'],
      [new Error('private EPERM ENOSPC'), 'installFailed'],
    ] as const)('returns a fixed setup error for %s', async (error, code) => {
      const d = deps();
      d.binaries.ensureAll = async () => { throw error; };
      expect(await createHandlers(d).installBinaries()).toEqual({ ok: false, error: ERROR_TEXT[code], code });
      expect(installed).toBe(0);
    });

    it('does not relay diagnostics when starting the engine throws', async () => {
      afterInstallImpl = async () => { throw new Error('private path'); };
      expect(await createHandlers(deps()).installBinaries()).toEqual({ ok: false, code: 'installEngine', error: ERROR_TEXT.installEngine });
    });

    it('answers with a fixed error when afterInstall leaves the status at error', async () => {
      afterInstallImpl = async () => {
        engine = START_FAILED;
      };
      expect(await createHandlers(deps()).installBinaries()).toEqual({
        ok: false,
        error: ERROR_TEXT.installEngine,
        code: 'installEngine',
      });
      expect(installed).toBe(1);
    });

    it.each([
      ['ready', READY],
      ['starting', { state: 'starting' }],
      ['notInstalled', { state: 'notInstalled' }],
    ] as [string, EngineStatus][])('answers ok when the status after afterInstall is %s', async (_name, after) => {
      afterInstallImpl = async () => {
        engine = after;
      };
      expect(await createHandlers(deps()).installBinaries()).toEqual({ ok: true, value: null });
    });

    it('reads the status after afterInstall, not before', async () => {
      engine = START_FAILED;
      afterInstallImpl = async () => {
        engine = READY;
      };
      expect(await createHandlers(deps()).installBinaries()).toEqual({ ok: true, value: null });
    });

    it('reports an engine failure when the service stops', async () => {
      afterInstallImpl = async () => {
        engine = SERVICE_STOPPED;
      };
      expect(await createHandlers(deps()).installBinaries()).toEqual({ ok: false, error: ERROR_TEXT.installEngine, code: 'installEngine' });
    });

    it('prioritizes a setup failure over an existing engine error', async () => {
      installFails = true;
      engine = START_FAILED;
      const res = await createHandlers(deps()).installBinaries();
      expect(res).toEqual({ ok: false, code: 'installFailed', error: ERROR_TEXT.installFailed });
      expect(installed).toBe(0);
    });
  });
});

/** The real Queue and Store of the round-trip specs, behind the real handlers. */
const REAL_DOWNLOADS = 'C:\\Users\\me\\Downloads';

/** What a load does to a job found running: paused, no speed, no eta, cut off. */
const asLoaded = (j: Job): Job => (ACTIVE.has(j.state) ? { ...j, state: 'paused', speed: 0, eta: null, interrupted: true } : j);

describe('with the real handlers, Queue and Store (C1, C2, C3)', () => {
  let realData: string;

  beforeEach(() => {
    realData = testScratch('ipc-real');
  });

  function real(over: Partial<HandlerDeps> = {}) {
    const store = new Store(realData, REAL_DOWNLOADS);
    const saves = vi.spyOn(store, 'saveSnapshot'); // it still calls the real Store
    const queue = new Queue({
      store,
      media: new FakeEngine(),
      file: new FakeEngine(),
      initial: { jobs: [], groups: [] },
      settings: makeSettings({ downloadDir: dir }),
      straysCleared: true,
      extrasFor: () => null,
      setTimer: () => undefined,
    });
    const saveErrors: (string | null)[] = [];
    queue.onSaveState((e) => saveErrors.push(e));
    const handlers = createHandlers({ ...deps(), queue: () => queue, saveSettings: (s) => store.saveSettings(s), ...over });
    return { store, saves, queue, handlers, saveErrors };
  }

  const reload = () => new Store(realData, REAL_DOWNLOADS).load();

  it('creates the effective playlist folder and queues every item there', async () => {
    const destination = join(realData, 'أرشيف $TEMP %TEMP%');
    const folder = join(destination, '100% Hits $5');
    const { handlers, queue } = real({ reservedDir: join(realData, 'tmp') });
    const add = vi.spyOn(queue, 'add');
    expect(await handlers.add(request({ dir: destination, probe: { ...list, title: '100% Hits $5' } }))).toEqual(ACCEPTED);
    expect(add).toHaveBeenCalledTimes(1);
    expect(readdirSync(destination)).toEqual(['100% Hits $5']);
    const { jobs, groups } = queue.snapshot();
    expect(groups.map(group => group.dir)).toEqual([folder]);
    expect(jobs.map(job => job.dir)).toEqual([folder, folder]);
    const loaded = reload();
    expect(loaded.recoveredCorrupt).toBeNull();
    expect(loaded.snapshot.groups.map(group => group.dir)).toEqual([folder]);
    expect(loaded.snapshot.jobs.map(job => job.dir)).toEqual([folder, folder]);
  });

  describe('C1: the loader checks a url the way IPC does', () => {
    const ITEM_URLS: [string, string][] = [
      ['a leading space', ' https://example.com/item'],
      ['a trailing space', 'https://example.com/item '],
      ['a trailing byte order mark', 'https://example.com/item\uFEFF'],
      ['a leading byte order mark', '\uFEFFhttps://example.com/item'],
      ['a leading non-breaking space', '\u00a0https://example.com/item'],
      ['a trailing non-breaking space', 'https://example.com/item\u00a0'],
      ['a non-breaking space right after the host', 'https://example.com\u00a0'],
      ['an ideographic space right after the host', 'https://example.com\u3000'],
      ['marks and spaces on both sides', '\uFEFF https://example.com/item \uFEFF'],
      ['line and paragraph separators', '\u2028https://example.com/item\u2029'],
      ['ideographic spaces', '\u3000https://example.com/item\u3000'],
      ['a tab and a newline at the edges', '\thttps://example.com/item\n'],
    ];

    it.each(ITEM_URLS)('a playlist whose available entry has %s reloads with recoveredCorrupt null and the same url', async (_name, url) => {
      const h = real({ validateUrl: realValidateUrl });
      const entries = [entryOf({ index: 1, url, title: 'One' }), entryOf({ index: 2, url: 'https://example.com/v/2', title: 'Two' })];
      expect(await h.handlers.add(listRequest(entries))).toEqual(ACCEPTED);
      const inQueue = h.queue.snapshot();
      expect(inQueue.jobs.find((j) => j.index === 1)?.url).toBe(url);
      const { snapshot, recoveredCorrupt } = reload();
      expect(recoveredCorrupt).toBeNull();
      expect(readdirSync(realData).filter((f) => f.includes('.corrupt-'))).toEqual([]);
      expect(snapshot.jobs.find((j) => j.index === 1)?.url).toBe(url);
      expect(snapshot.jobs).toEqual(inQueue.jobs.map(asLoaded));
      expect(snapshot.groups).toEqual(inQueue.groups);
    });

    it('does the same with the validator of these specs', async () => {
      const h = real();
      const url = 'https://example.com/item\uFEFF';
      expect(await h.handlers.add(listRequest([entryOf({ index: 1, url }), entryOf({ index: 2, url: 'https://example.com/v/2' })]))).toEqual(ACCEPTED);
      const { snapshot, recoveredCorrupt } = reload();
      expect(recoveredCorrupt).toBeNull();
      expect(snapshot.jobs.find((j) => j.index === 1)?.url).toBe(url);
    });

    it.each(ITEM_URLS)('a single link with %s is added trimmed and reloads', async (_name, url) => {
      const h = real({ validateUrl: realValidateUrl });
      expect(await h.handlers.add(request({ url }))).toEqual(ACCEPTED);
      const { snapshot, recoveredCorrupt } = reload();
      expect(recoveredCorrupt).toBeNull();
      expect(snapshot.jobs).toHaveLength(1);
      expect(snapshot.jobs[0]?.url).toBe(url.trim());
    });

    it('keeps the placeholders of a playlist next to such an entry', async () => {
      const h = real({ validateUrl: realValidateUrl });
      const url = '\u00a0https://example.com/item\uFEFF';
      await h.handlers.add(listRequest([entryOf({ index: 1, url }), entryOf({ index: 2, url: '', unavailable: true, reason: 'private' }), entryOf({ index: 3, url: 'abc123', unavailable: true, reason: 'removed' })]));
      const { snapshot, recoveredCorrupt } = reload();
      expect(recoveredCorrupt).toBeNull();
      expect(snapshot.jobs.map((j) => [j.index, j.url, j.state === 'skipped'])).toEqual([
        [1, url, false],
        [2, '', true],
        [3, 'abc123', true],
      ]);
    });
  });

  describe('C2: quality is rebuilt before it leaves IPC', () => {
    it.each(QUALITY_ROWS)('an add whose %s quality carries %s answers ok, a second add saves too, and a reload shows both jobs', async (_kind, _extra, base, make, declared) => {
      const h = real();
      const bad = withExtra(base, make) as unknown as Quality;
      expect(await h.handlers.add(request({ quality: bad }))).toEqual(ACCEPTED);
      const savesAfterFirst = h.saves.mock.calls.length;
      expect(await h.handlers.add(request({ url: 'https://example.com/second', quality: { kind: 'best' } }))).toEqual(ACCEPTED);
      expect(h.saves.mock.calls.length).toBeGreaterThan(savesAfterFirst);
      expect(h.saveErrors).toEqual([null]); // no save ever failed

      const { snapshot, recoveredCorrupt } = reload();
      expect(recoveredCorrupt).toBeNull();
      expect(snapshot.jobs).toHaveLength(2);
      expect(snapshot.jobs.map((j) => j.quality)).toStrictEqual([declared, { kind: 'best' }]);
      expect(snapshot.jobs).toEqual(h.queue.snapshot().jobs.map(asLoaded));
    });

    it.each(QUALITY_ROWS)('a second add with the same %s quality and %s also saves', async (_kind, _extra, base, make, declared) => {
      const h = real();
      expect(await h.handlers.add(request({ quality: withExtra(base, make) as unknown as Quality }))).toEqual(ACCEPTED);
      expect(await h.handlers.add(request({ url: 'https://example.com/second', quality: withExtra(base, make) as unknown as Quality }))).toEqual(ACCEPTED);
      expect(h.saveErrors).toEqual([null]);
      const { snapshot, recoveredCorrupt } = reload();
      expect(recoveredCorrupt).toBeNull();
      expect(snapshot.jobs.map((j) => j.quality)).toStrictEqual([declared, declared]);
    });

    it.each(QUALITY_ROWS)('a playlist whose %s quality carries %s is saved and reloads', async (_kind, _extra, base, make, declared) => {
      const h = real();
      const req = { ...listRequest([entryOf({ index: 1 }), entryOf({ index: 2, url: 'https://example.com/v/2' })]), quality: withExtra(base, make) as unknown as Quality };
      expect(await h.handlers.add(req)).toEqual(ACCEPTED);
      expect(h.saveErrors).toEqual([null]);
      const { snapshot, recoveredCorrupt } = reload();
      expect(recoveredCorrupt).toBeNull();
      expect(snapshot.jobs.map((j) => j.quality)).toStrictEqual([declared, declared]);
    });

    it('a file add with a junk quality saves no quality at all', async () => {
      const h = real();
      const req = { ...fileRequest(), quality: { kind: 'best', extra: 1n } as unknown as Quality };
      expect(await h.handlers.add(req)).toEqual(ACCEPTED);
      expect(h.saveErrors).toEqual([null]);
      const { snapshot, recoveredCorrupt } = reload();
      expect(recoveredCorrupt).toBeNull();
      expect(snapshot.jobs.map((j) => j.quality)).toEqual([null]);
    });

    it.each(QUALITY_ROWS)('setSettings with a %s default quality that carries %s saves through the real Store', async (_kind, _extra, base, make, declared) => {
      const h = real();
      const res = await h.handlers.setSettings(makeSettings({ downloadDir: dir, defaultQuality: withExtra(base, make) as unknown as Quality }));
      expect(res).toMatchObject({ ok: true });
      expect(h.saveErrors).toEqual([null]);
      const loaded = reload();
      expect(loaded.settings.defaultQuality).toStrictEqual(declared);
      expect(loaded.settings).toStrictEqual({ ...makeSettings({ downloadDir: dir }), defaultQuality: declared });
    });
  });

  describe('C3: a url with a control character never reaches the queue or a spawn', () => {
    const REFUSED_REAL: [string, () => AddRequest, unknown][] = [
      ['a url with a NUL', () => request({ url: 'https://example.com/a\u0000b' }), INVALID_URL],
      ['a url with U+001F', () => request({ url: 'https://example.com/a\u001fb' }), INVALID_URL],
      ['a url with U+007F', () => request({ url: 'https://example.com/a\u007fb' }), INVALID_URL],
      ['a url that ends in a NUL', () => request({ url: 'https://example.com/a\u0000' }), INVALID_URL],
      ['a file request with a NUL in its url', () => ({ ...fileRequest(), url: 'https://example.com/a\u0000b.pdf' }), INVALID_URL],
      ['a playlist whose available entry has a NUL', () => listRequest([entryOf({ url: 'https://example.com/v/1\u0000' }), entryOf({ index: 2, url: 'https://example.com/v/2' })]), BAD],
      ['a playlist whose last available entry has U+001F', () => listRequest([entryOf(), entryOf({ index: 2, url: 'https://example.com/v/2\u001f' })]), BAD],
      ['a playlist whose available entry has U+007F', () => listRequest([entryOf({ url: 'https://example.com/\u007fv/1' }), entryOf({ index: 2, url: 'https://example.com/v/2' })]), BAD],
      ['a playlist whose NUL entry is not selected', () => listRequest([entryOf({ url: 'https://example.com/v/1\u0000' }), entryOf({ index: 2, url: 'https://example.com/v/2' })], [2]), BAD],
    ];

    it.each(REFUSED_REAL)('%s is refused, and the snapshot, the saves and jobs.json stay unchanged', async (_name, make, answer) => {
      const h = real();
      expect(await h.handlers.add(request())).toEqual(ACCEPTED); // a job to protect
      const before = h.queue.snapshot();
      const savesBefore = h.saves.mock.calls.length;
      const fileBefore = readFileSync(join(realData, 'jobs.json'), 'utf8');
      const target = join(dir, 'new', 'deep');

      expect(await h.handlers.add({ ...make(), dir: target })).toEqual(answer);

      expect(h.queue.snapshot()).toEqual(before);
      expect(h.saves.mock.calls.length).toBe(savesBefore);
      expect(readFileSync(join(realData, 'jobs.json'), 'utf8')).toBe(fileBefore);
      expect(existsSync(target)).toBe(false);
      expect(h.saveErrors).toEqual([null]);

      // The next good request works, and the list still loads.
      expect(await h.handlers.add(request({ url: 'https://example.com/other' }))).toEqual(ACCEPTED);
      const { snapshot: loaded, recoveredCorrupt } = reload();
      expect(recoveredCorrupt).toBeNull();
      expect(loaded.jobs).toHaveLength(before.jobs.length + 1);
    });

    it('accepts a placeholder whose url holds any control character, and round-trips it', async () => {
      const h = real({ validateUrl: realValidateUrl });
      const entries = [
        entryOf({ index: 1 }),
        ...CONTROL_CODES.map((code, i) => entryOf({ index: i + 2, url: `abc${String.fromCharCode(code)}def`, title: `Hidden ${i + 2}`, unavailable: true, reason: 'private' })),
      ];
      expect(await h.handlers.add(listRequest(entries))).toEqual(ACCEPTED);
      const inQueue = h.queue.snapshot();
      const { snapshot, recoveredCorrupt } = reload();
      expect(recoveredCorrupt).toBeNull();
      expect(snapshot.jobs).toEqual(inQueue.jobs.map(asLoaded));
      const skipped = snapshot.jobs.filter((j) => j.state === 'skipped');
      expect(skipped.map((j) => j.url)).toEqual(CONTROL_CODES.map((code) => `abc${String.fromCharCode(code)}def`));
    });

    it('accepts a link with a tab and a newline only at its edges, and round-trips it', async () => {
      const h = real({ validateUrl: realValidateUrl });
      expect(await h.handlers.add(request({ url: '\thttps://example.com/x\n' }))).toEqual(ACCEPTED);
      const { snapshot, recoveredCorrupt } = reload();
      expect(recoveredCorrupt).toBeNull();
      expect(snapshot.jobs[0]?.url).toBe('https://example.com/x');
    });
  });
});

describe('C2: quality is rebuilt before it leaves IPC (handlers with fakes)', () => {
  it.each(QUALITY_ROWS)('a %s quality with %s: queue.add receives the declared fields only', async (_kind, _extra, base, make, declared) => {
    const bad = withExtra(base, make);
    expect(await createHandlers(deps()).add(request({ quality: bad as unknown as Quality }))).toEqual(ACCEPTED);
    expect(added).toHaveLength(1);
    expect(added[0]?.quality).toStrictEqual(declared);
    expect(added[0]?.quality).not.toBe(bad);
    expect(added[0]).toStrictEqual({ listings: new Map([[dir, []]]), url: 'https://example.com/v', probe: media, quality: declared, subtitleLangs: [], dir, selectedIndexes: null, referer: null, userAgent: null, oneShotLogin: false });
  });

  it.each(QUALITY_ROWS)('a %s quality with %s on a playlist request: queue.add receives the declared fields only', async (_kind, _extra, base, make, declared) => {
    const bad = withExtra(base, make) as unknown as Quality;
    expect(await createHandlers(deps()).add({ ...listRequest([entryOf()]), quality: bad })).toEqual(ACCEPTED);
    expect(added[0]?.quality).toStrictEqual(declared);
  });

  it.each(QUALITY_ROWS)('a file probe never forwards a quality, even when the request carries a %s quality with %s', async (_kind, _extra, base, make) => {
    const bad = withExtra(base, make) as unknown as Quality;
    expect(await createHandlers(deps()).add({ ...fileRequest(), quality: bad })).toEqual(ACCEPTED);
    expect(added[0]?.quality).toBeNull();
  });

  it('forwards a clean quality as an equal object, not the one it was given', async () => {
    const quality: Quality = { kind: 'max', height: 1080 };
    await createHandlers(deps()).add(request({ quality }));
    expect(added[0]?.quality).toStrictEqual({ kind: 'max', height: 1080 });
    expect(added[0]?.quality).not.toBe(quality);
  });

  it.each([
    ['best with the fields of the other kinds', { kind: 'best', height: 720, format: 'mp3' }, { kind: 'best' }],
    ['max with the format of audio', { kind: 'max', height: 1080, format: 'mp3' }, { kind: 'max', height: 1080 }],
    ['audio with the height of max', { kind: 'audio', format: 'm4a', height: 1080 }, { kind: 'audio', format: 'm4a' }],
  ])('drops the fields of other kinds: %s', async (_name, sent, declared) => {
    expect(await createHandlers(deps()).add(request({ quality: sent as unknown as Quality }))).toEqual(ACCEPTED);
    expect(added[0]?.quality).toStrictEqual(declared);
    const res = await createHandlers(deps()).setSettings(makeSettings({ downloadDir: dir, defaultQuality: sent as unknown as Quality }));
    expect(res.ok && res.value.defaultQuality).toStrictEqual(declared);
    expect(savedSettings[0]?.defaultQuality).toStrictEqual(declared);
    expect(queueSettings[0]?.defaultQuality).toStrictEqual(declared);
  });

  it('still refuses a quality that is not one', async () => {
    expect(await createHandlers(deps()).add(request({ quality: { kind: 'max', height: 999, extra: 1n } as never }))).toEqual(BAD);
    expect(added).toEqual([]);
  });

  it.each(QUALITY_ROWS)('setSettings with a %s default quality that carries %s: saveSettings, queue.setSettings and the answer carry the declared fields only', async (_kind, _extra, base, make, declared) => {
    const bad = withExtra(base, make) as unknown as Quality;
    const res = await createHandlers(deps()).setSettings(makeSettings({ downloadDir: dir, defaultQuality: bad }));
    const expected = { ...makeSettings({ downloadDir: dir }), defaultQuality: declared };
    expect(res).toEqual({ ok: true, value: expected });
    expect(savedSettings).toHaveLength(1);
    expect(queueSettings).toHaveLength(1);
    expect(savedSettings[0]).toStrictEqual(expected);
    expect(queueSettings[0]).toStrictEqual(expected);
    expect(res.ok && res.value).toStrictEqual(expected);
    expect(savedSettings[0]?.defaultQuality).not.toBe(bad);
    expect(queueSettings[0]?.defaultQuality).not.toBe(bad);
    expect(() => JSON.stringify(savedSettings[0])).not.toThrow();
  });

  it('setSettings with an extra key on the settings themselves carries the declared fields only', async () => {
    const res = await createHandlers(deps()).setSettings({ ...makeSettings({ downloadDir: dir }), mystery: 1n } as Settings);
    const expected = makeSettings({ downloadDir: dir });
    expect(res).toEqual({ ok: true, value: expected });
    expect(savedSettings[0]).toStrictEqual(expected);
    expect(queueSettings[0]).toStrictEqual(expected);
  });

  it('setSettings still refuses a default quality that is not one', async () => {
    const res = await createHandlers(deps()).setSettings(makeSettings({ downloadDir: dir, defaultQuality: { kind: 'max', height: 999, extra: 1n } as never }));
    expect(res).toEqual(BAD);
    expect(savedSettings).toEqual([]);
    expect(queueSettings).toEqual([]);
  });
});

describe('C3: a url with a control character never reaches the queue or a spawn (handlers with fakes)', () => {
  const VALIDATORS: [string, Partial<HandlerDeps>][] = [
    ['the validator of these specs', {}],
    ['the real validateUrl', { validateUrl: realValidateUrl }],
  ];
  const target = () => join(dir, 'new', 'deep');

  describe.each(VALIDATORS)('with %s', (_name, over) => {
    const handlers = () => createHandlers({ ...deps(), ...over });

    it('add refuses a control character inside the url, whichever it is: nothing is added and no folder is made', async () => {
      const h = handlers();
      for (const code of CONTROL_CODES) {
        const res = await h.add(request({ url: `https://example.com/a${chr(code)}b`, dir: target() }));
        expect(res, codeLabel(code)).toEqual(INVALID_URL);
      }
      expect(added).toEqual([]);
      expect(existsSync(target())).toBe(false);
    });

    it.each([0x00, 0x1f, 0x7f])('add refuses %i wherever it sits: after the scheme, in the path, the query, the fragment and at the end', async (code) => {
      const h = handlers();
      const c = chr(code);
      const urls = [`https://${c}example.com/x`, `https://example.com/${c}x`, `https://example.com/x?q=${c}`, `https://example.com/x#${c}f`, `https://example.com/x${c}`, `${c}https://example.com/x`];
      for (const url of urls) {
        expect(await h.add(request({ url, dir: target() })), `${codeLabel(code)} in ${JSON.stringify(url)}`).toEqual(INVALID_URL);
      }
      expect(added).toEqual([]);
      expect(existsSync(target())).toBe(false);
    });

    it('add refuses a control character that trimming does not remove, even at the edges', async () => {
      const h = handlers();
      // tab, line feed, vertical tab, form feed and carriage return are whitespace: trim takes them. These are not.
      for (const code of [0x00, 0x01, 0x08, 0x0e, 0x1c, 0x1f, 0x7f]) {
        expect(await h.add(request({ url: `https://example.com/x${chr(code)}`, dir: target() })), `${codeLabel(code)} at the end`).toEqual(INVALID_URL);
      }
      expect(added).toEqual([]);
      expect(existsSync(target())).toBe(false);
    });

    it('add refuses with the same text for the two forms of a bad link', async () => {
      const h = handlers();
      const control = await h.add(request({ url: 'https://example.com/a\u0000b' }));
      const scheme = await h.add(request({ url: 'ftp://example.com/a' }));
      expect(control).toEqual(scheme);
      expect(control).toEqual(INVALID_URL);
    });

    it.each([
      ['a tab and a newline at the edges', '\thttps://example.com/x\n'],
      ['a carriage return and a line feed at both edges', '\r\nhttps://example.com/x\r\n'],
      ['a vertical tab and a form feed', '\vhttps://example.com/x\f'],
      ['spaces, tabs and controls together at the edges', ' \t https://example.com/x \v\f'],
      ['only a leading tab', '\thttps://example.com/x'],
      ['only a trailing newline', 'https://example.com/x\n'],
    ])('add still accepts a link with %s, trimmed', async (_label, url) => {
      expect(await handlers().add(request({ url, dir: target() }))).toEqual(ACCEPTED);
      expect(added).toHaveLength(1);
      expect(added[0]?.url).toBe('https://example.com/x');
      expect(existsSync(target())).toBe(true);
    });

    it.each([
      ['U+0020, the first character above the controls', 0x20],
      ['U+007E, the last one below U+007F', 0x7e],
      ['U+0080, the first one above U+007F', 0x80],
      ['U+009F, the end of the other control block', 0x9f],
      ['U+00A0, a non-breaking space', 0xa0],
    ])('add accepts %s inside the url', async (_label, code) => {
      const url = `https://example.com/a${chr(code)}b`;
      expect(await handlers().add(request({ url, dir: target() }))).toEqual(ACCEPTED);
      expect(added).toHaveLength(1);
      expect(added[0]?.url).toBe(url);
      expect(existsSync(target())).toBe(true);
    });

    it('probe refuses a control character inside the url, whichever it is: nothing is probed', async () => {
      const h = handlers();
      for (const code of CONTROL_CODES) {
        const res = await h.probe(`https://example.com/a${chr(code)}b`);
        expect(res, codeLabel(code)).toEqual(INVALID_URL);
      }
      expect(probed).toEqual([]);
    });

    it('probe with a NUL answers the InvalidUrl text, and deps.probe is not called', async () => {
      expect(await handlers().probe('https://example.com/a\u0000b')).toEqual(INVALID_URL);
      expect(await handlers().probe('https://example.com/a\u0000')).toEqual(INVALID_URL);
      expect(probed).toEqual([]);
    });

    it.each([0x1c, 0x1f, 0x7f])('probe refuses %i at the end of the url, where trimming does not remove it', async (code) => {
      expect(await handlers().probe(`https://example.com/x${chr(code)}`)).toEqual(INVALID_URL);
      expect(probed).toEqual([]);
    });

    it.each([
      ['a tab and a newline at the edges', '\thttps://example.com/x\n'],
      ['spaces and controls that trim removes', ' \r\n https://example.com/x \v\f'],
    ])('probe still accepts a link with %s, and probes it trimmed', async (_label, url) => {
      expect(await handlers().probe(url)).toEqual({ ok: true, value: media });
      expect(probed).toEqual(['https://example.com/x']);
    });

    it.each([0x20, 0x7e, 0x80, 0xa0])('probe accepts %i inside the url', async (code) => {
      const url = `https://example.com/a${chr(code)}b`;
      expect(await handlers().probe(url)).toEqual({ ok: true, value: media });
      expect(probed).toEqual([url]);
    });

    it('an available playlist entry with a control character answers BAD_REQUEST, whichever it is', async () => {
      const h = handlers();
      for (const code of CONTROL_CODES) {
        const entries = [entryOf({ url: `https://example.com/v/1${chr(code)}x` }), entryOf({ index: 2, url: 'https://example.com/v/2' })];
        expect(await h.add({ ...listRequest(entries), dir: target() }), codeLabel(code)).toEqual(BAD);
      }
      expect(added).toEqual([]);
      expect(existsSync(target())).toBe(false);
    });

    it.each([0x00, 0x1f, 0x7f])('an available entry with %i answers BAD_REQUEST wherever it is in the playlist and whether or not it is selected', async (code) => {
      const h = handlers();
      const bad = entryOf({ index: 2, url: `https://example.com/v/2${chr(code)}` });
      const good = (i: number) => entryOf({ index: i, url: `https://example.com/v/${i}` });
      const lists: [string, AddRequest][] = [
        ['first', listRequest([entryOf({ url: `https://example.com/v/1${chr(code)}` }), good(2), good(3)])],
        ['middle', listRequest([good(1), bad, good(3)])],
        ['last', listRequest([good(1), good(3), entryOf({ index: 4, url: `https://example.com/v/4${chr(code)}` })])],
        ['not selected', listRequest([good(1), bad, good(3)], [1, 3])],
        ['alone', listRequest([bad])],
      ];
      for (const [where, req] of lists) {
        expect(await h.add({ ...req, dir: target() }), where).toEqual(BAD);
      }
      expect(added).toEqual([]);
      expect(existsSync(target())).toBe(false);
    });

    it('an available entry with a control character only at its edges is accepted', async () => {
      const entries = [entryOf({ url: '\thttps://example.com/v/1\n' }), entryOf({ index: 2, url: 'https://example.com/v/2' })];
      expect(await handlers().add(listRequest(entries))).toEqual(ACCEPTED);
      expect(added).toHaveLength(1);
    });

    it('an unavailable entry still accepts any string url, whatever control characters it holds', async () => {
      const h = handlers();
      for (const code of CONTROL_CODES) {
        const url = `abc${chr(code)}def`;
        const entries = [entryOf(), entryOf({ index: 2, url, unavailable: true, reason: 'private' })];
        expect(await h.add(listRequest(entries)), codeLabel(code)).toEqual(ACCEPTED);
        const sent = added.at(-1)?.probe;
        expect(sent?.kind === 'playlist' && sent.entries[1]?.url, codeLabel(code)).toBe(url);
      }
      expect(added).toHaveLength(CONTROL_CODES.length);
    });

    it('an unavailable entry with a NUL url next to an available entry with a NUL url is still refused for the available one', async () => {
      const entries = [entryOf({ url: 'https://example.com/v/1\u0000' }), entryOf({ index: 2, url: 'a\u0000b', unavailable: true, reason: 'removed' })];
      expect(await handlers().add(listRequest(entries))).toEqual(BAD);
      expect(added).toEqual([]);
    });
  });
});

/**
 * M1 (A3, plan 3.2): the `add` rebuild in ipc.ts passes referer null, userAgent null and oneShotLogin false.
 * Nothing the window sends can change them (M2 adds the hand-off path later; this is "handoffId absent").
 */
describe('a pasted-link add passes referer null, userAgent null and oneShotLogin false (A3, M1)', () => {
  const NEUTRAL = { referer: null, userAgent: null, oneShotLogin: false };
  const NEW_KEYS = ['referer', 'userAgent', 'oneShotLogin'] as const;
  const gone = () => entryOf({ index: 2, url: '', unavailable: true, reason: 'private' });

  const REQUESTS: [string, () => AddRequest][] = [
    ['a video', () => request()],
    ['a video with a quality and subtitles', () => request({ quality: { kind: 'max', height: 720 }, subtitleLangs: ['en'] })],
    ['a file', () => fileRequest()],
    ['a playlist', () => listRequest([entryOf(), entryOf({ index: 2, url: 'https://example.com/v/2' })])],
    ['a playlist with a selection', () => listRequest(threeEntries(), [1, 3])],
    ['a playlist with an unavailable entry', () => listRequest([entryOf(), gone()])],
  ];

  it.each(REQUESTS)('%s: queue.add gets null, null and false, as own keys', async (_name, make) => {
    expect(await createHandlers(deps()).add(make())).toEqual(ACCEPTED);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject(NEUTRAL);
    for (const key of NEW_KEYS) expect(Object.hasOwn(added[0] as object, key), key).toBe(true);
  });

  it('hands queue.add exactly the checked fields and the main process listings', async () => {
    expect(await createHandlers(deps()).add(request())).toEqual(ACCEPTED);
    expect(added[0]).toStrictEqual({ listings: new Map([[dir, []]]),
      url: 'https://example.com/v',
      probe: media,
      quality: { kind: 'best' },
      subtitleLangs: [],
      dir,
      selectedIndexes: null,
      referer: null,
      userAgent: null,
      oneShotLogin: false,
    });
  });

  it('hands queue.add the same three values for a playlist, with the selection it checked', async () => {
    expect(await createHandlers(deps()).add(listRequest(threeEntries(), [1, 3]))).toEqual(ACCEPTED);
    expect(added[0]).toMatchObject({ ...NEUTRAL, selectedIndexes: [1, 3] });
  });

  it.each([
    ['a Referer', { referer: 'https://evil.example/p' }],
    ['a User-Agent', { userAgent: 'Evil/1.0' }],
    ['oneShotLogin true', { oneShotLogin: true }],
    ['all three', { referer: 'https://evil.example/p', userAgent: 'Evil/1.0', oneShotLogin: true }],
    ['a Referer with a query', { referer: 'https://evil.example/p?token=1' }],
    ['a User-Agent with a line break', { userAgent: 'Evil\r\nX-Injected: 1' }],
  ])('ignores %s in the request from the window: only main supplies these', async (_name, extra) => {
    const h = createHandlers(deps());
    expect(await h.add({ ...request(), ...extra } as AddRequest)).toEqual(ACCEPTED);
    expect(await h.add({ ...fileRequest(), ...extra } as AddRequest)).toEqual(ACCEPTED);
    expect(await h.add({ ...listRequest([entryOf()]), ...extra } as AddRequest)).toEqual(ACCEPTED);
    expect(added).toHaveLength(3);
    for (const req of added) expect(req).toMatchObject(NEUTRAL);
  });

  it('adds nothing, and passes nothing, when the request is refused', async () => {
    expect(await createHandlers(deps()).add({ ...request({ dir: 'downloads' }), oneShotLogin: true } as AddRequest)).toMatchObject({ ok: false });
    expect(added).toEqual([]);
  });

  describe('with the real Queue and Store', () => {
    const DOWNLOADS = 'C:\\Users\\me\\Downloads';
    let dataDir: string;

    beforeEach(() => {
      dataDir = testScratch('ipc-m1');
    });

    it('stores null, null and false on a video, a file and every playlist item, and the saved file loads again', async () => {
      const queue = new Queue({
        store: new Store(dataDir, DOWNLOADS),
        media: new FakeEngine(),
        file: new FakeEngine(),
        initial: { jobs: [], groups: [] },
        settings: makeSettings({ downloadDir: dir }),
        straysCleared: true,
        extrasFor: () => null,
        setTimer: () => undefined,
      });
      const h = createHandlers({ ...deps(), queue: () => queue });
      const hostile = { referer: 'https://evil.example/p', userAgent: 'Evil/1.0', oneShotLogin: true };
      expect(await h.add({ ...request(), ...hostile } as AddRequest)).toEqual(ACCEPTED);
      expect(await h.add({ ...fileRequest(), ...hostile } as AddRequest)).toEqual(ACCEPTED);
      expect(await h.add({ ...listRequest([entryOf(), gone()]), ...hostile } as AddRequest)).toEqual(ACCEPTED);

      const inQueue = queue.snapshot();
      expect(inQueue.jobs).toHaveLength(4);
      for (const job of inQueue.jobs) expect(job, job.id).toMatchObject(NEUTRAL);

      const { snapshot, recoveredCorrupt } = new Store(dataDir, DOWNLOADS).load();
      expect(recoveredCorrupt).toBeNull();
      expect(snapshot.jobs.map((j) => j.id)).toEqual(inQueue.jobs.map((j) => j.id));
      for (const job of snapshot.jobs) expect(job, job.id).toMatchObject(NEUTRAL);
      const text = readFileSync(join(dataDir, 'jobs.json'), 'utf8');
      expect(text).not.toContain('evil.example');
      expect(text).not.toContain('Evil/1.0');
    });
  });
});

/**
 * M2 (A3, plan 4.5 X9): `add` with a `handoffId`. This block, tests/ipcHandoff.test.ts and the `add` hunk of ipc.ts are diff M2.
 *
 * TEST CONTRACT: HandlerDeps gains `handoff`, the slot of src/main/handoff.ts (ipc.ts uses peek and added here); a failure for an
 * id that is not live and shown is { ok: false, error: <the text below>, code: 'linkProblem' } (a reason, src/shared/errors.ts).
 * The slot here is a stub that records what it was asked, so these cases pin what ipc.ts asks it and when; the behaviour against
 * the real slot is tests/ipcHandoff.test.ts.
 *
 * Enumeration, by the type of `handoffId`: absent, undefined and null (the path of M1; the slot is never asked), a string that is
 * live, a string that is not (including the empty one), and every other value (0, false, 5, true, NaN, {}, [], a wrapped live
 * id): malformed.
 */
describe('add with a handoffId (A3, M2)', () => {
  const HANDOFF_GONE_TEXT = 'This link from the browser is no longer open. Send it again from the browser.';
  const GONE = failure(HANDOFF_GONE_TEXT, 'linkProblem');
  const LIVE = 'L'.repeat(22);
  const STORED_PROBE: ProbeResult = { kind: 'media', title: 'Stored', thumbnail: null, heights: [720] };
  const stored = { oneShotCookies: null, url: 'https://stored.example/watch', probe: STORED_PROBE, referer: 'https://stored.example/p', userAgent: 'Stored/1.0' };
  const NEUTRAL = { referer: null, userAgent: null, oneShotLogin: false };

  /** A slot that knows one live shown id and records every call, in order, with how many jobs the queue held at that moment. */
  function stubSlot(live: string | null = LIVE, oneShotCookies: (typeof cookie)[] | null = null) {
    const calls: { name: string; arg: unknown; queued: number }[] = [];
    const note = (name: string, arg: unknown): void => void calls.push({ name, arg, queued: added.length });
    return {
      calls,
      peek: (id: unknown) => {
        note('peek', id);
        return live !== null && id === live ? { ...stored, oneShotCookies } : null;
      },
      added: (id: unknown) => {
        note('added', id);
        return live !== null && id === live;
      },
      take: () => {
        note('take', undefined);
        return live === null ? null : { handoffId: live, url: stored.url, probe: STORED_PROBE };
      },
      shown: (id: unknown) => {
        note('shown', id);
        return live !== null && id === live;
      },
      declined: (id: unknown) => {
        note('declined', id);
        return live !== null && id === live;
      },
      close: (id: unknown) => {
        note('close', id);
        return live !== null && id === live;
      },
    };
  }
  describe('destination listings at Add', () => {
    const denied = failure('Choose a download folder', 'chooseFolder');
    function setup(probe: ProbeResult, prepareChild: boolean, signed = false) {
      const engine = new FakeEngine();
      const store = new Store(dir, dir);
      const save = vi.spyOn(store, 'saveSnapshot').mockImplementation(() => undefined);
      const mark = vi.fn();
      const queue = new Queue({
        store, media: engine, file: engine, initial: { jobs: [], groups: [] },
        settings: makeSettings(), straysCleared: true, extrasFor: () => null, markDownloaded: mark,
      });
      save.mockClear(); // The constructor saves once, before the Add under test.
      const add = vi.spyOn(queue, 'add');
      const slot = stubSlot();
      const hold = vi.fn();
      let shown = true;
      const handoff = {
        ...slot, peek: (id: string) => id === LIVE && shown ? { ...stored, probe, oneShotCookies: signed ? [cookie] : null } : null,
        added: () => { shown = false; return true; },
      };
      const ipc = createHandlers({
        ...deps(), queue: () => queue, handoff, oneShot: { hold },
        ...(prepareChild && { reservedDir: join(dir, 'reserved') }),
      } as unknown as HandlerDeps);
      const submit = () => ipc.add({ ...request(), handoffId: LIVE, listings: new Map([[dir, []]]) } as AddRequest);
      const unchanged = () => {
        expect(queue.snapshot()).toEqual({ jobs: [], groups: [] });
        expect(engine.started).toEqual([]);
        for (const fn of [save, mark, hold]) expect(fn).not.toHaveBeenCalled();
        expect(handoff.peek(LIVE)).not.toBeNull();
      };
      return { add, queue, submit, unchanged };
    }

    afterEach(() => {
      vi.mocked(readdirSync).mockReset();
      vi.mocked(lstatSync).mockReset();
    });

    it.each([
      [true, false, 'ENOENT'], [false, false, 'ENOENT'], [true, true, 'ENOENT'],
      [true, false, 'EACCES'], [false, false, 'EACCES'], [true, true, 'EACCES'], [false, true, 'EACCES'],
    ] as const)('refuses failed listing with reserved=%s child=%s code=%s', async (prepared, child, code) => {
      const { add, submit, unchanged } = setup(child ? list : media, prepared, !child);
      const target = child ? join(dir, 'Course') : dir;
      const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
      let existed: boolean | undefined;
      vi.mocked(readdirSync).mockImplementation(((p: string) => {
        if (p !== target) return actual.readdirSync(p);
        existed = existsSync(target);
        throw Object.assign(Error('lookup'), { code });
      }) as typeof readdirSync);
      expect(await submit()).toEqual(denied);
      expect(existed).toBe(!child || prepared);
      expect(add).not.toHaveBeenCalled();
      unchanged();
      vi.mocked(readdirSync).mockReset();
      expect(await submit()).toEqual(ACCEPTED);
    });

    it.each(['ENOENT', 'EACCES'])('can retry a playlist handoff after parent listing %s', async code => {
      const { add, submit, unchanged } = setup(list, true);
      const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
      vi.mocked(readdirSync).mockImplementation(((p: string) => {
        if (p === dir) throw Object.assign(Error('parent'), { code });
        return actual.readdirSync(p);
      }) as typeof readdirSync);
      expect(await submit()).toEqual(denied);
      expect(add).not.toHaveBeenCalled();
      unchanged();
      vi.mocked(readdirSync).mockReset();
      expect(await submit()).toEqual(ACCEPTED);
    });

    it('only allows a missing child when it was intentionally left uncreated', async () => {
      const { submit, add } = setup(list, false);
      expect(await submit()).toEqual(ACCEPTED);
      expect(add.mock.calls[0]?.[0]).toMatchObject({ listings: new Map([[dir, []], [join(dir, 'Course'), []]]) });
      expect(existsSync(join(dir, 'Course'))).toBe(false);
    });

    it.each([false, true])('allocates only from the captured directory entries, playlist=%s', async playlist => {
      const { submit, queue } = setup(playlist ? list : media, true);
      const folder = playlist ? join(dir, 'Course') : dir;
      const title = playlist ? '01 - One' : 'Talk';
      const paths: string[] = [];
      vi.mocked(readdirSync).mockImplementation(((p: string) => {
        if (paths.includes(p)) throw Error('second read');
        paths.push(p);
        return p === folder ? [title + '.mp4'] : [];
      }) as typeof readdirSync);
      expect(await submit()).toEqual(ACCEPTED);
      expect(paths).toEqual(playlist ? [dir, folder] : [dir]);
      expect(queue.snapshot().jobs[0]?.baseName).toBe(title + ' (2)');
    });

    it.each([1, 2])('fails closed on candidate %i before a one-shot hold', async nth => {
      const { submit, unchanged } = setup(fileRequest().probe, false, true);
      const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
      const seen: string[] = [];
      vi.mocked(lstatSync).mockImplementation(((p: string, opts: { bigint: true }) => {
        if (!p.endsWith('.pdf')) return actual.lstatSync(p, opts);
        seen.push(p);
        if (seen.length === nth) throw Object.assign(Error('denied'), { code: 'EACCES' });
        if (seen.length > nth) throw Object.assign(Error('stop'), { code: 'ENOENT' });
        return actual.lstatSync(dir, opts);
      }) as typeof lstatSync);
      expect(await submit()).toEqual(denied);
      expect(seen).toEqual([join(dir, 'report.pdf'), join(dir, 'report (2).pdf')].slice(0, nth));
      unchanged();
    });
  });

  const MISSING_COOKIE_FIELD = Symbol('missing stored field');
  it.each([MISSING_COOKIE_FIELD, undefined, null, [], { length: 1 }, [cookie]])('C19 derives one-shot only from a nonempty stored array %#', async value => {
    const d = deps();
    const q = d.queue()!;
    const add = vi.fn< typeof q.add >();
    const hold = vi.fn();
    const slot = stubSlot();
    const fromPeek: Record<string, unknown> = { ...stored, oneShotCookies: value };
    if (value === MISSING_COOKIE_FIELD) delete fromPeek.oneShotCookies;
    const handlers = createHandlers({
      ...d, queue: () => ({ ...q, add }), oneShot: { hold },
      handoff: { ...slot, peek: () => fromPeek as unknown as ReturnType<typeof d.handoff.peek> },
    });
    const result = await handlers.add({ ...request(), handoffId: LIVE });
    expect(result).toEqual({ ok:true,value:null });
    const signed = Array.isArray(value) && value.length > 0;
    expect(add.mock.calls[0]?.[0]).toMatchObject({ oneShotLogin:signed });
    const callback = add.mock.calls[0]?.[1];
    if (signed) {
      expect(callback).toBeTypeOf('function');
      callback!('job1');
      expect(hold).toHaveBeenCalledExactlyOnceWith('job1',value);
    } else expect(callback).toBeUndefined();
  });
  it('C19 refuses a pass-2 playlist before mkdir and keeps the slot', async () => {
    const slot = stubSlot();
    const folder = join(dir,'uncreated');
    const d = deps();
    const handlers = createHandlers({ ...d, handoff:{ ...slot, peek:() => ({ ...stored, probe:list, oneShotCookies:[cookie] }) } });
    expect(await handlers.add({ ...request({dir:folder}), handoffId:LIVE })).toEqual(BAD);
    expect(existsSync(folder)).toBe(false);
    expect(added).toEqual([]);
    expect(slot.calls).toEqual([]);
  });
  const handlersWith = (slot: ReturnType<typeof stubSlot>) => createHandlers({ ...deps(), handoff: slot } as unknown as HandlerDeps);
  const withId = (handoffId: unknown, over: Partial<AddRequest> = {}): AddRequest => ({ ...request(over), handoffId }) as AddRequest;

  describe('A5-09 reserved download folder', () => {

    function junctionTo(name: string) {
      // A junction must name the long path: os.tmpdir() can be an 8.3 short path (CI runners too), and a junction to a
      // short path cannot be written through.
      const base = realpathSync.native(dir);
      const target = join(base, name);
      const junction = join(base, 'junction');
      mkdirSync(target);
      symlinkSync(target, junction, 'junction');
      return { target, junction };
    }

    describe('Fetchly data folder', () => {
      const chooseFolder = failure('Choose a download folder', 'chooseFolder');
      const handlersFor = (appDataDir: string) => createHandlers({
        ...deps(), reservedDir: join(appDataDir, 'tmp'), appDataDir,
      });

      it('reserves bin before creation and by identity for files, media and playlist children', async () => {
        const data = join(realpathSync.native(dir), 'data');
        const bin = join(data, 'bin');
        const parent = join(dir, 'playlist');
        const alias = join(parent, 'Course');
        mkdirSync(data);
        const handlers = handlersFor(data);
        expect(await handlers.add(request({ dir: bin }))).toEqual(chooseFolder);
        expect(existsSync(bin)).toBe(false);
        mkdirSync(bin);
        mkdirSync(parent);
        symlinkSync(bin, alias, 'junction');
        for (const req of [
          request({ dir: bin, probe: { kind: 'file', fileName: 'yt-dlp.download', size: 1, resumable: true }, quality: null }),
          request({ dir: alias }), request({ dir: parent, probe: list }), request({ dir: join(alias, 'sub') }),
        ]) {
          expect(await handlers.add(req)).toEqual(chooseFolder);
        }
        expect(readdirSync(bin)).toEqual([]);
        expect(added).toEqual([]);
        expect(await handlers.add(request({ dir: join(parent, 'bin') }))).toEqual({ ok: true, value: null });
      });

      it('checks current and previous work folders, including aliases and playlist children, before mkdir', async () => {
        const root = realpathSync.native(dir);
        const data = join(root, 'data');
        mkdirSync(data);
        const current = mkdtempSync(join(data, 'ytdlp-work-'));
        const previous = join(data, 'ytdlp-work-abc123');
        mkdirSync(previous);
        const handlers = createHandlers({ ...deps(), appDataDir: data, reservedDir: join(data, 'tmp'), getWorkFolder: () => current });
        for (const [i, work] of [current, previous].entries()) {
          const parent = join(root, 'list-' + i);
          mkdirSync(parent);
          const alias = join(parent, 'Course');
          symlinkSync(work, alias, 'junction');
          for (const req of [request({ dir: work }), request({ dir: alias }), request({ dir: parent, probe: list }),
            request({ dir: data, probe: { ...list, title: work.slice(data.length + 1) } })]) {
            vi.mocked(mkdirSync).mockClear();
            expect(await handlers.add(req)).toEqual(chooseFolder);
            expect(mkdirSync).not.toHaveBeenCalled();
          }
        }
        expect(added).toEqual([]);
      });

      it('checks only missing work-name components under the data folder or a parent alias', async () => {
        const root = realpathSync.native(dir);
        const data = join(root, 'data');
        mkdirSync(data);
        const alias = join(root, 'alias');
        symlinkSync(data, alias, 'junction');
        const work = mkdtempSync(join(data, 'ytdlp-work-'));
        const handlers = createHandlers({ ...deps(), appDataDir: data, reservedDir: join(data, 'tmp'), getWorkFolder: () => work });
        for (const parent of [data, alias]) {
          for (const suffix of ['', 'subfolder']) {
            const missing = join(parent, 'ytdlp-work-abc123', suffix);
            expect(await handlers.add(request({ dir: missing }))).toEqual(chooseFolder);
            expect(existsSync(missing)).toBe(false);
          }
        }
        writeFileSync(join(data, 'ytdlp-work-012345'), 'regular');
        mkdirSync(join(work, 'existing'));
        for (const path of [join(work, 'existing'), join(work, 'new'), join(data, 'sibling'), join(root, 'ytdlp-work-abc123')]) {
          expect(await handlers.add(request({ dir: path }))).toEqual(ACCEPTED);
          expect(added.at(-1)?.dir).toBe(path);
        }
        expect(await handlers.add(request({ dir: work }))).toEqual(chooseFolder);
      });

      it('checks the getter’s folder when a successful data listing omits it', async () => {
        const data = join(realpathSync.native(dir), 'data');
        mkdirSync(data);
        const current = mkdtempSync(join(data, 'ytdlp-work-'));
        const alias = join(dir, 'downloads');
        symlinkSync(current, alias, 'junction');
        const handlers = createHandlers({ ...deps(), appDataDir: data, getWorkFolder: () => current });
        const read = vi.mocked(readdirSync).mockReturnValue([]);
        try {
          expect(await handlers.add(request({ dir: alias }))).toEqual(chooseFolder);
          expect(added).toEqual([]);
        } finally { read.mockReset(); }
      });

      it('refuses a missing work-name component whose parent identity is unavailable', async () => {
        const data = join(dir, 'data');
        const parent = join(dir, 'unverified');
        mkdirSync(data);
        mkdirSync(parent);
        const real = folders.folderIdentity;
        const id = vi.spyOn(folders, 'folderIdentity').mockImplementation((path, fs) => path === parent ? null : real(path, fs));
        try {
          const path = join(parent, 'ytdlp-work-abc123', 'child');
          expect(await handlersFor(data).add(request({ dir: path }))).toEqual(chooseFolder);
          expect(existsSync(path)).toBe(false);
          expect(added).toEqual([]);
        } finally { id.mockRestore(); }
      });

      it('refuses Add when the data folder cannot be listed', async () => {
        const data = join(dir, 'data');
        mkdirSync(data);
        const handlers = handlersFor(data);
        const read = vi.mocked(readdirSync).mockImplementation(() => { throw Error('denied'); });
        try {
          expect(await handlers.add(request())).toEqual(chooseFolder);
          expect(added).toEqual([]);
        } finally { read.mockReset(); }
      });

      it('refuses a jobs.json.tmp playlist in the data folder and leaves the next snapshot writable', async () => {
        const handlers = handlersFor(dir);
        vi.mocked(mkdirSync).mockClear();
        expect(await handlers.add(request({ probe: { ...list, title: 'jobs.json.tmp' } }))).toEqual(chooseFolder);
        expect(mkdirSync).not.toHaveBeenCalled();
        expect(readdirSync(dir)).toEqual([]);
        expect(added).toEqual([]);

        const store = new Store(dir, dir);
        const saved = { jobs: [makeJob()], groups: [] };
        store.saveSnapshot(saved);
        expect(new Store(dir, dir).load().snapshot.jobs.map(job => job.id)).toEqual([saved.jobs[0]!.id]);
      });

      it('checks the sanitized playlist folder even when the selected folder is allowed', async () => {
        const appData = join(dir, 'Fetchly% Data');
        mkdirSync(appData);
        const handlers = handlersFor(appData);
        vi.mocked(mkdirSync).mockClear();
        expect(await handlers.add(request({ probe: { ...list, title: 'Fetchly%/Data' } }))).toEqual(chooseFolder);
        expect(mkdirSync).not.toHaveBeenCalled();
        expect(added).toEqual([]);
      });

      it.each(['.', 'settings.json.tmp/x', 'bin', 'bin/downloads'])('refuses a media download to %s under the data folder', async relative => {
        const handlers = handlersFor(dir);
        vi.mocked(mkdirSync).mockClear();
        expect(await handlers.add(request({ dir: join(dir, relative) }))).toEqual(chooseFolder);
        expect(mkdirSync).not.toHaveBeenCalled();
        expect(readdirSync(dir)).toEqual([]);
        expect(added).toEqual([]);
      });

      it.each([media, list])('queues an ordinary $kind destination', async probe => {
        const downloads = join(dir, 'Downloads');
        const handlers = handlersFor(dir);
        expect(await handlers.add(request({ dir: downloads, probe }))).toEqual(ACCEPTED);
        expect(added.map(job => [job.dir, job.probe])).toEqual([[downloads, probe]]);
      });
    });

    it.each(['sent', 'stored'])('refuses a %s playlist titled tmp in userData before creating tmp or queueing', async origin => {
      const reservedDir = join(dir, 'tmp');
      const playlist = { ...list, title: 'tmp' };
      const handoff = { ...stubSlot(), peek: () => ({ ...stored, probe: playlist }) };
      const handlers = createHandlers({ ...deps(), reservedDir, handoff });
      const req = origin === 'sent' ? request({ probe: playlist }) : withId(LIVE, { probe: media });
      expect(await handlers.add(req)).toEqual(failure('Choose a download folder', 'chooseFolder'));
      expect(existsSync(reservedDir)).toBe(false);
      expect(added).toEqual([]);
    });

    it('does not create a playlist directory over a queued filename', async () => {
      const d = deps();
      const queue = d.queue()!;
      const handlers = createHandlers({ ...d, reservedDir: join(dir, 'tmp'),
        queue: () => ({ ...queue, reservesPath: (p: string) => p === join(dir, 'Course') }) });
      expect(await handlers.add(request({ probe: list }))).toMatchObject({ ok: false, code: 'chooseFolder' });
      expect(existsSync(join(dir, 'Course'))).toBe(false);
    });

    it('returns cannotWriteFolder if the effective playlist folder cannot be created', async () => {
      const folder = join(realpathSync.native(dir), '100% Hits');
      const handlers = createHandlers({ ...deps(), reservedDir: join(dir, 'tmp') });
      const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
      vi.mocked(mkdirSync).mockImplementation((path, options) => {
        if (path === folder) throw Object.assign(Error('denied'), { code: 'EACCES' });
        return fs.mkdirSync(path, options);
      });
      try {
        const result = await handlers.add(request({ probe: { ...list, title: '100% Hits' } }));
        expect(result).toEqual(failure('cannot write to folder', 'cannotWriteFolder'));
        expect(added).toEqual([]);
        expect(existsSync(folder)).toBe(false);
      } finally {
        vi.mocked(mkdirSync).mockImplementation(fs.mkdirSync);
      }
    });

    it('queues a single video titled tmp in userData without making a playlist folder', async () => {
      const reservedDir = join(dir, 'tmp');
      const handlers = createHandlers({ ...deps(), reservedDir });
      expect(await handlers.add(request({ probe: { ...media, title: 'tmp' } }))).toEqual(ACCEPTED);
      expect(added.map(job => job.dir)).toEqual([dir]);
      expect(existsSync(reservedDir)).toBe(false);
    });

    it.each(['pasted link', 'one-shot hand-off'])('refuses a junction to the reserved folder for a %s', async origin => {
      const { target, junction } = junctionTo('tmp');
      const slot = stubSlot(LIVE, [cookie]);
      const handlers = createHandlers({ ...deps(), reservedDir: target, handoff: slot });
      const req = request({ dir: junction });
      if (origin === 'one-shot hand-off') req.handoffId = LIVE;
      vi.mocked(mkdirSync).mockClear();

      expect(await handlers.add(req)).toEqual(failure('Choose a download folder', 'chooseFolder'));
      expect(mkdirSync).not.toHaveBeenCalled();
      expect(readdirSync(dir).sort()).toEqual(['junction', 'tmp']);
      expect(readdirSync(target)).toEqual([]);
      expect(added).toEqual([]);
      expect(slot.calls).toEqual(origin === 'pasted link' ? [] : [{ name: 'peek', arg: LIVE, queued: 0 }]);
    });

    it('refuses the missing reserved folder named through a junction to its parent (closure review A5-09)', async () => {
      const { target: data, junction } = junctionTo('data');
      const reservedDir = join(data, 'tmp');
      const handlers = createHandlers({ ...deps(), reservedDir });
      vi.mocked(mkdirSync).mockClear();

      expect(existsSync(reservedDir)).toBe(false);
      expect(await handlers.add(request({ dir: join(junction, 'tmp') }))).toEqual(failure('Choose a download folder', 'chooseFolder'));
      expect(await handlers.add(request({ dir: join(junction, 'TMP', '.') }))).toEqual(failure('Choose a download folder', 'chooseFolder'));
      expect(mkdirSync).not.toHaveBeenCalled();
      expect(existsSync(reservedDir)).toBe(false);
      expect(added).toEqual([]);
    });

    it('refuses a dangling junction to the missing reserved folder as the destination (closure review S3)', async () => {
      const base = realpathSync.native(dir);
      const reservedDir = join(base, 'tmp');
      const junction = join(base, 'junction');
      symlinkSync(reservedDir, junction, 'junction');
      const handlers = createHandlers({ ...deps(), reservedDir });
      vi.mocked(mkdirSync).mockClear();

      expect(existsSync(reservedDir)).toBe(false);
      expect(await handlers.add(request({ dir: junction }))).toEqual(failure('Choose a download folder', 'chooseFolder'));
      expect(await handlers.add(request({ dir: join(junction, 'downloads') }))).toEqual(failure('Choose a download folder', 'chooseFolder'));
      expect(mkdirSync).not.toHaveBeenCalled();
      expect(existsSync(reservedDir)).toBe(false);
      expect(added).toEqual([]);
    });

    it('accepts a junction to a different folder', async () => {
      const reservedDir = join(dir, 'tmp');
      mkdirSync(reservedDir);
      const { junction } = junctionTo('downloads');
      const handlers = createHandlers({ ...deps(), reservedDir });

      expect(await handlers.add(request({ dir: junction }))).toEqual(ACCEPTED);
      expect(added.map(job => job.dir)).toEqual([junction]);
    });

    /** Runs `swap` inside the next mkdirSync call, just before the real one: a link changed between two steps. */
    async function swapDuringMkdir(swap: () => void) {
      const real = await vi.importActual<typeof import('node:fs')>('node:fs');
      vi.mocked(mkdirSync).mockClear();
      vi.mocked(mkdirSync).mockImplementationOnce((path, options) => {
        swap();
        return real.mkdirSync(path, options);
      });
      return real;
    }

    it('refuses when the junction is retargeted to the reserved folder while its subfolder is made (A5 re-review)', async () => {
      const { target: reservedDir } = junctionTo('tmp');
      const base = realpathSync.native(dir);
      const other = join(base, 'downloads');
      const swing = join(base, 'swing');
      mkdirSync(other);
      symlinkSync(other, swing, 'junction');
      const handlers = createHandlers({ ...deps(), reservedDir });
      const real = await swapDuringMkdir(() => {
        // The check saw `downloads`; the junction now names the cookie folder.
        real.rmdirSync(swing);
        real.symlinkSync(reservedDir, swing, 'junction');
      });

      expect(await handlers.add(request({ dir: join(swing, 'sub') }))).toEqual(failure('Choose a download folder', 'chooseFolder'));
      expect(vi.mocked(mkdirSync).mock.calls).toEqual([[join(other, 'sub')]]);
      expect(readdirSync(reservedDir)).toEqual([]);
      expect(added).toEqual([]);
    });

    it('refuses when the junction moves to another ordinary folder while the folder is made (A5 re-review NON-BLOCKING 3)', async () => {
      const reservedDir = join(dir, 'tmp');
      const base = realpathSync.native(dir);
      const first = join(base, 'a');
      const second = join(base, 'b');
      const swing = join(base, 'swing');
      mkdirSync(first);
      mkdirSync(second);
      mkdirSync(join(second, 'new'));
      symlinkSync(first, swing, 'junction');
      const handlers = createHandlers({ ...deps(), reservedDir });
      const real = await swapDuringMkdir(() => {
        real.rmdirSync(swing);
        real.symlinkSync(second, swing, 'junction');
      });

      expect(await handlers.add(request({ dir: join(swing, 'new') }))).toEqual(failure('Choose a download folder', 'chooseFolder'));
      expect(readdirSync(first)).toEqual(['new']);
      expect(readdirSync(second)).toEqual(['new']);
      expect(added).toEqual([]);
    });

    it('never makes the missing reserved folder when a parent junction is retargeted before mkdir (A5 re-review pass 2)', async () => {
      const base = realpathSync.native(dir);
      const data = join(base, 'data');
      const reservedDir = join(data, 'tmp');
      const other = join(base, 'other');
      const swing = join(base, 'swing');
      mkdirSync(data);
      mkdirSync(other);
      symlinkSync(other, swing, 'junction');
      const handlers = createHandlers({ ...deps(), reservedDir });
      const real = await swapDuringMkdir(() => {
        // The check saw `other\tmp`; the parent junction now names the folder that holds the missing cookie folder.
        real.rmdirSync(swing);
        real.symlinkSync(data, swing, 'junction');
      });

      expect(await handlers.add(request({ dir: join(swing, 'tmp') }))).toEqual(failure('Choose a download folder', 'chooseFolder'));
      expect(vi.mocked(mkdirSync).mock.calls).toEqual([[join(other, 'tmp')]]);
      expect(existsSync(reservedDir)).toBe(false);
      expect(added).toEqual([]);
    });

    it('never makes the missing reserved folder through a junction put where a missing folder was (A5 re-review pass 3)', async () => {
      const base = realpathSync.native(dir);
      const data = join(base, 'data');
      const reservedDir = join(data, 'tmp');
      const gap = join(base, 'gap');
      mkdirSync(data);
      const handlers = createHandlers({ ...deps(), reservedDir });
      const real = await swapDuringMkdir(() => {
        // The check saw `gap` missing; it now is a junction to the folder that holds the missing cookie folder.
        real.symlinkSync(data, gap, 'junction');
      });

      expect(await handlers.add(request({ dir: join(gap, 'tmp') }))).toEqual(failure('Choose a download folder', 'chooseFolder'));
      expect(vi.mocked(mkdirSync).mock.calls).toEqual([[gap]]);
      expect(existsSync(reservedDir)).toBe(false);
      expect(added).toEqual([]);
    });

    it('makes each missing folder on its own under a junction final path and queues the folder as sent', async () => {
      const reservedDir = join(dir, 'tmp');
      const { target, junction } = junctionTo('downloads');
      const folder = join(junction, 'New', 'Sub');
      const handlers = createHandlers({ ...deps(), reservedDir });
      vi.mocked(mkdirSync).mockClear();

      expect(await handlers.add(request({ dir: folder }))).toEqual(ACCEPTED);
      expect(vi.mocked(mkdirSync).mock.calls).toEqual([[join(target, 'New')], [join(target, 'New', 'Sub')]]);
      expect(readdirSync(join(target, 'New'))).toEqual(['Sub']);
      expect(added.map(job => job.dir)).toEqual([folder]);
    });

    it.each([
      ['a trailing space', (d: string) => `${d} `],
      ['a trailing U+0085', (d: string) => `${d}\u0085`],
      ['a trailing dot mid-path', (d: string) => join(`${d}.`, 'x')],
      ['an extended prefix', (d: string) => `\\\\?\\${d}`],
      ['an aria2 substitution', (d: string) => join(d, '${TEMP}')],
    ])('refuses a folder spelled with %s, which the engines read differently (A5 re-review B2)', async (_name, spell) => {
      const reservedDir = join(realpathSync.native(dir), 'tmp');
      mkdirSync(reservedDir);
      const handlers = createHandlers({ ...deps(), reservedDir });
      vi.mocked(mkdirSync).mockClear();

      expect(await handlers.add(request({ dir: spell(reservedDir) }))).toEqual(failure('Choose a download folder', 'chooseFolder'));
      expect(mkdirSync).not.toHaveBeenCalled();
      expect(added).toEqual([]);
    });

    it('queues a subfolder under a junction to the reserved folder', async () => {
      const { target, junction } = junctionTo('tmp');
      const folder = join(junction, 'downloads');
      const handlers = createHandlers({ ...deps(), reservedDir: target });
      // Made through its real path: some Windows temp folders refuse a write through a junction, which is not under test.
      mkdirSync(join(target, 'downloads'));

      expect(existsSync(folder)).toBe(true);
      expect(await handlers.add(request({ dir: folder }))).toEqual(ACCEPTED);
      expect(readdirSync(target)).toEqual(['downloads']);
      expect(added.map(job => job.dir)).toEqual([folder]);
    });

    describe.each(['pasted link', 'hand-off', 'one-shot hand-off'])('%s', origin => {
      it.each([
        ['different case', () => join(dir, 'TMP')],
        ['trailing backslash', () => join(dir, 'tmp') + '\\'],
        ['forward slashes', () => join(dir, 'tmp').replaceAll('\\', '/')],
        ['parent segment', () => join(dir, 'unused') + '/../tmp'],
      ] as const)('refuses the reserved folder with %s before mkdir or queue.add', async (_name, spelling) => {
        const slot = stubSlot(LIVE, origin === 'one-shot hand-off' ? [cookie] : null);
        const handlers = createHandlers({ ...deps(), reservedDir: join(dir, 'tmp'), handoff: slot });
        const req = request({ dir: spelling() });
        if (origin !== 'pasted link') req.handoffId = LIVE;

        expect(await handlers.add(req)).toEqual(failure('Choose a download folder', 'chooseFolder'));
        expect(readdirSync(dir)).toEqual([]);
        expect(added).toEqual([]);
        expect(slot.calls).toEqual(origin === 'pasted link' ? [] : [{ name: 'peek', arg: LIVE, queued: 0 }]);
      });
    });

    it.each([
      ['a subfolder', () => join(dir, 'tmp', 'downloads')],
      ['a sibling', () => join(dir, 'tmp-downloads')],
    ] as const)('accepts %s of the reserved folder', async (_name, destination) => {
      const folder = destination();
      const handlers = createHandlers({ ...deps(), reservedDir: join(dir, 'tmp') });
      expect(await handlers.add(request({ dir: folder }))).toEqual(ACCEPTED);
      expect(existsSync(folder)).toBe(true);
      expect(added.map(job => job.dir)).toEqual([folder]);
    });

    it('accepts the same folder when reservedDir is absent', async () => {
      const folder = join(dir, 'tmp');
      expect(await createHandlers(deps()).add(request({ dir: folder }))).toEqual(ACCEPTED);
      expect(existsSync(folder)).toBe(true);
      expect(added.map(job => job.dir)).toEqual([folder]);
    });
  });

  it.each([
    ['absent', undefined, true],
    ['undefined', undefined, false],
    ['null', null, false],
  ])('%s: the path of M1, queued with the window\'s url and probe and null, null, false, and the slot is never asked', async (_name, value, remove) => {
    const slot = stubSlot();
    const req = withId(value);
    if (remove) delete (req as unknown as Record<string, unknown>)['handoffId'];
    expect(await handlersWith(slot).add(req)).toEqual(ACCEPTED);
    expect(slot.calls).toEqual([]);
    expect(added[0]).toStrictEqual({ listings: new Map([[dir, []]]), url: 'https://example.com/v', probe: media, quality: { kind: 'best' }, subtitleLangs: [], dir, selectedIndexes: null, ...NEUTRAL });
  });

  it.each<[string, unknown]>([
    ['zero', 0],
    ['false', false],
    ['one', 1],
    ['a number', 5],
    ['true', true],
    ['NaN', Number.NaN],
    ['an empty object', {}],
    ['an object holding the live id', { id: LIVE }],
    ['an empty array', []],
    ['an array holding the live id', [LIVE]],
    ['a String object holding the live id', new String(LIVE)],
    ['an object whose toString is the live id', { toString: () => LIVE }],
  ])('%s is a malformed request: badRequest, nothing queued, and the slot is never asked', async (_name, value) => {
    const slot = stubSlot();
    expect(await handlersWith(slot).add(withId(value))).toEqual(BAD);
    expect(added).toEqual([]);
    expect(slot.calls).toEqual([]);
  });

  it('a pass-1 live string id: the slot is asked once with exactly that id, the stored url, probe, referer and User-Agent are queued, and oneShotLogin is false', async () => {
    const slot = stubSlot();
    const res = await handlersWith(slot).add(
      withId(LIVE, { url: 'https://window.example/other', probe: list, referer: 'https://evil.example/p', userAgent: 'Evil/1.0', oneShotLogin: true } as Partial<AddRequest>),
    );
    expect(res).toEqual(ACCEPTED);
    expect(slot.calls.filter((c) => c.name === 'peek')).toEqual([{ name: 'peek', arg: LIVE, queued: 0 }]);
    expect(added).toHaveLength(1);
    expect(added[0]).toStrictEqual({ listings: new Map([[dir, []]]),
      url: stored.url,
      probe: STORED_PROBE,
      quality: { kind: 'best' },
      subtitleLangs: [],
      dir,
      selectedIndexes: null,
      referer: stored.referer,
      userAgent: stored.userAgent,
      oneShotLogin: false,
    });
  });

  it('tells the slot after the queue took the job, once, with the same id; and asks nothing else of it', async () => {
    const slot = stubSlot();
    await handlersWith(slot).add(withId(LIVE));
    const tellings = slot.calls.filter((c) => c.name === 'added');
    expect(tellings).toEqual([{ name: 'added', arg: LIVE, queued: 1 }]); // the queue already held the job
    expect(slot.calls.map((c) => c.name).sort()).toEqual(['added', 'peek']);
  });

  it.each([
    ['the empty string', ''],
    ['a text that is not an id', 'not an id'],
    ['an id that is not live', 'X'.repeat(22)],
    ['the live id with a letter changed', `${LIVE.slice(0, -1)}x`],
    ['the live id with a space', `${LIVE} `],
  ])('a string that is not live (%s): the fixed text with code linkProblem, nothing queued, the slot is not told', async (_name, id) => {
    const slot = stubSlot();
    expect(await handlersWith(slot).add(withId(id))).toStrictEqual(GONE);
    expect(added).toEqual([]);
    expect(slot.calls.filter((c) => c.name !== 'peek')).toEqual([]);
    expect(slot.calls.filter((c) => c.name === 'peek')).toEqual([{ name: 'peek', arg: id, queued: 0 }]);
  });

  it('with no slot live at all (the slot has nothing): the fixed text', async () => {
    const slot = stubSlot(null);
    expect(await handlersWith(slot).add(withId(LIVE))).toStrictEqual(GONE);
    expect(added).toEqual([]);
  });

  it.each<[string, Partial<AddRequest>, Record<string, unknown>]>([
    ['a relative folder', { dir: 'downloads' }, failure('Choose a download folder', 'chooseFolder')],
    ['a quality that is not valid', { quality: { kind: 'max', height: 999 } as never }, BAD],
    ['no quality for a media probe', { quality: null }, BAD],
    ['a subtitle language that is not a code', { subtitleLangs: ['--exec calc'] }, failure('Subtitle languages must be codes like en or ar', 'subtitleLangs')],
  ])('a failed check (%s) queues nothing and does not tell the slot, so the slot keeps the hand-off', async (_name, over, answer) => {
    const slot = stubSlot();
    expect(await handlersWith(slot).add(withId(LIVE, over))).toEqual(answer);
    expect(added).toEqual([]);
    expect(slot.calls.filter((c) => c.name === 'added')).toEqual([]);
    // And the same id still works afterwards.
    expect(await handlersWith(slot).add(withId(LIVE))).toEqual(ACCEPTED);
    expect(added).toHaveLength(1);
  });

  it('no queue: today\'s engine text, nothing queued, and the slot is not told', async () => {
    queueReady = false;
    engine = { state: 'notInstalled' };
    const slot = stubSlot();
    expect(await handlersWith(slot).add(withId(LIVE))).toEqual(failure('Install the download tools first', 'toolsNotInstalled'));
    expect(slot.calls.filter((c) => c.name === 'added')).toEqual([]);
  });

  // D3 pin 1: `add` checks the shape (badRequest), then the queue (the engine text), then asks the slot. With no queue the engine text
  // answers before the id is looked at, and a malformed id still answers badRequest before the queue. Today's order at the top of `add`.
  it.each(NO_QUEUE)('no queue (engine %s): a string id, live or not, gets today\'s engine text, nothing is queued, and the slot is not asked at all', async (_state, status, answer) => {
    queueReady = false;
    engine = status;
    const slot = stubSlot();
    for (const id of ['X'.repeat(22), '', 'not an id', LIVE]) {
      expect(await handlersWith(slot).add(withId(id)), `the id ${JSON.stringify(id)}`).toEqual(answer);
    }
    expect(added).toEqual([]);
    expect(slot.calls).toEqual([]);
  });

  it.each<[string, unknown]>([
    ['zero', 0],
    ['false', false],
    ['a number', 5],
    ['true', true],
    ['NaN', Number.NaN],
    ['an empty object', {}],
    ['an array holding the live id', [LIVE]],
    ['a String object holding the live id', new String(LIVE)],
  ])('no queue, %s as the id: badRequest, not the engine text, nothing queued, and the slot is not asked', async (_name, value) => {
    const slot = stubSlot();
    for (const [state, status] of NO_QUEUE) {
      queueReady = false;
      engine = status;
      expect(await handlersWith(slot).add(withId(value)), `engine ${state}`).toEqual(BAD);
    }
    expect(added).toEqual([]);
    expect(slot.calls).toEqual([]);
  });

  it('a selection and a quality are checked against the stored probe, and the window\'s own probe is not consulted', async () => {
    const slot = stubSlot();
    const lying = withId(LIVE, { probe: list, selectedIndexes: [1, 2], quality: { kind: 'best' } });
    expect(await handlersWith(slot).add(lying)).toEqual(ACCEPTED);
    expect(added[0]).toMatchObject({ probe: STORED_PROBE, selectedIndexes: null });
  });

  it('nothing the window sends on a hand-off add reaches referer, userAgent or oneShotLogin (only the slot supplies these values)', async () => {
    const slot = stubSlot();
    await handlersWith(slot).add(withId(LIVE, { referer: 'https://evil.example/p?q=1', userAgent: 'Evil\r\nX: 1', oneShotLogin: true } as Partial<AddRequest>));
    expect(added[0]).toMatchObject({ referer: stored.referer, userAgent: stored.userAgent, oneShotLogin: false });
  });

  // M2-B1 (A3b review, BLOCKING). The probe a slot stores is a tool's output, and parseProbe keeps any non-empty entry url, so a bare
  // id or a non-http link reaches the stored list unless `add` checks it; parseJob then sets the whole jobs.json aside on the next
  // load. The real-queue regression of this is in tests/ipcHandoff.test.ts.
  //
  // TEST CONTRACT: once `peek` gave a stored hand-off, `add` checks the STORED probe with the same validProbe and deps.validateUrl that
  // a window-sent probe goes through (the window's own probe is still not consulted for a hand-off id). The order is: shape, queue,
  // peek, this check, then dir, quality, languages and selection. A refused stored probe answers badRequest, queues nothing and does
  // not tell the slot (no `added`), so the slot keeps the hand-off.
  describe('the stored probe is validated like a window-sent one (M2-B1)', () => {
    const item = (over: Record<string, unknown> = {}) => entryOf(over);
    const playlist = (entries: unknown[]) => ({ kind: 'playlist', title: 'Stored course', entries });
    const GOOD_MEDIA = { kind: 'media', title: 'Talk', thumbnail: null, heights: [1080] };
    const GOOD_FILE = { kind: 'file', fileName: 'report.pdf', size: 10, resumable: true };

    /** A slot whose stored probe is `probe`, whatever its type; every call is recorded as stubSlot records it. */
    function slotStoring(probe: unknown, live: string | null = LIVE) {
      const slot = stubSlot(live);
      const peekOf = slot.peek;
      return {
        ...slot,
        peek: (id: unknown) => {
          const found = peekOf(id);
          // Cast to the media probe the stub types its own as: what the stored probe really holds is the point of these cases.
          return found === null ? null : { ...found, probe: probe as Extract<ProbeResult, { kind: 'media' }> };
        },
      };
    }

    /** What no window-sent probe may hold, so a stored one may not either. Each is refused. */
    const REFUSED: [string, unknown][] = [
      ['an available entry with a bare id (the review\'s example)', playlist([item({ url: 'abc123', title: 'Item' })])],
      ['an available entry with an ftp link', playlist([item({ url: 'ftp://files.example/v/1' })])],
      ['an available entry with a javascript: link', playlist([item({ url: 'javascript:alert(1)' })])],
      ['an available entry with a file: link', playlist([item({ url: 'file:///C:/Windows/win.ini' })])],
      ['an available entry with a host and no scheme', playlist([item({ url: 'example.com/v/1' })])],
      ['an available entry with an empty link', playlist([item({ url: '' })])],
      ['an available entry whose link holds a NUL character', playlist([item({ url: 'https://example.com/v/1\u0000' })])],
      ['an available entry whose link holds a line break', playlist([item({ url: 'https://example.com/v\n/1' })])],
      ['a bad entry between good ones', playlist([item(), item({ index: 2, url: 'abc123' }), item({ index: 3, url: 'https://example.com/v/3' })])],
      ['an unavailable entry with a reason that is not one', playlist([item({ unavailable: true, reason: 'gone' })])],
      ['an available entry that carries a reason', playlist([item({ reason: 'private' })])],
      ['two entries at the same position', playlist([item(), item({ url: 'https://example.com/v/2' })])],
      ['an entry at position 0', playlist([item({ index: 0 })])],
      ['entries that are not an array', { kind: 'playlist', title: 'Stored course', entries: 'none' }],
      ['a playlist with no title', { kind: 'playlist', entries: [item()] }],
      ['a media probe with a height of 0', shaped(GOOD_MEDIA, { heights: [1080, 0] })],
      ['a media probe with a NaN height', shaped(GOOD_MEDIA, { heights: [Number.NaN] })],
      ['a media probe with a title that is not text', shaped(GOOD_MEDIA, { title: 5 })],
      ['a media probe with 101 heights', shaped(GOOD_MEDIA, { heights: Array.from({ length: 101 }, (_v, i) => i + 1) })],
      ['a file probe with a name that holds a path', shaped(GOOD_FILE, { fileName: 'dir/report.pdf' })],
      ['a file probe with a device name', shaped(GOOD_FILE, { fileName: 'CON' })],
      ['a file probe with a negative size', shaped(GOOD_FILE, { size: -1 })],
      ['a file probe whose resumable is not a boolean', shaped(GOOD_FILE, { resumable: 'yes' })],
      ['a probe of a kind that is not known', { kind: 'stream', title: 'x' }],
      ['null', null],
      ['a string', 'media'],
    ];

    it.each(REFUSED)('%s: badRequest, nothing queued, the slot is asked once and not told', async (_name, probe) => {
      const slot = slotStoring(probe);
      expect(await handlersWith(slot).add(withId(LIVE))).toEqual(BAD);
      expect(added).toEqual([]);
      expect(slot.calls).toEqual([{ name: 'peek', arg: LIVE, queued: 0 }]);
    });

    it('a refused stored probe is refused again on a second add: the slot keeps the hand-off and nothing changed', async () => {
      const slot = slotStoring(playlist([item({ url: 'abc123' })]));
      const h = handlersWith(slot);
      expect(await h.add(withId(LIVE))).toEqual(BAD);
      expect(await h.add(withId(LIVE))).toEqual(BAD);
      expect(added).toEqual([]);
      expect(slot.calls.map((c) => c.name)).toEqual(['peek', 'peek']);
    });

    // A probe that is fine must still go through, or the check would refuse every hand-off.
    const STILL_FINE: [string, unknown][] = [
      ['a media probe with no heights', shaped(GOOD_MEDIA, { heights: [] })],
      ['a file probe with an unknown size', shaped(GOOD_FILE, { size: null, resumable: false })],
      ['a playlist of available entries', playlist([item(), item({ index: 2, url: 'https://example.com/v/2' })])],
      [
        'a playlist whose unavailable entries have no link or a bare id (placeholders keep whatever the tool gave)',
        playlist([item(), item({ index: 2, url: '', unavailable: true, reason: 'private' }), item({ index: 3, url: 'abc123', unavailable: true, reason: 'removed' })]),
      ],
    ];

    it.each(STILL_FINE)('%s is still queued, exactly as stored, and the slot is told once', async (_name, probe) => {
      const slot = slotStoring(probe);
      expect(await handlersWith(slot).add(withId(LIVE))).toEqual(ACCEPTED);
      expect(added).toHaveLength(1);
      expect(added[0]?.probe).toStrictEqual(probe);
      expect(slot.calls.filter((c) => c.name === 'added')).toEqual([{ name: 'added', arg: LIVE, queued: 1 }]);
    });

    it.each<[string, unknown]>([
      ['text', 'not a probe'],
      ['null', null],
      ['a media probe with no heights', { kind: 'media', title: 'x' }],
      ['a playlist with a bare id', playlist([item({ url: 'abc123' })])],
    ])('the window\'s own probe is not what is checked (%s): a valid stored probe is queued anyway', async (_name, windowProbe) => {
      const slot = slotStoring(STORED_PROBE);
      expect(await handlersWith(slot).add(withId(LIVE, { probe: windowProbe as ProbeResult }))).toEqual(ACCEPTED);
      expect(added[0]?.probe).toStrictEqual(STORED_PROBE);
    });

    it('a stored probe that is refused is refused whatever probe the window sends with it', async () => {
      for (const windowProbe of [media, list, 'text', null]) {
        const slot = slotStoring(playlist([item({ url: 'abc123' })]));
        expect(await handlersWith(slot).add(withId(LIVE, { probe: windowProbe as ProbeResult })), JSON.stringify(windowProbe)).toEqual(BAD);
      }
      expect(added).toEqual([]);
    });

    it('uses deps.validateUrl for the entry links: a link it refuses is refused, and a link it accepts is accepted', async () => {
      const asked: string[] = [];
      const picky = (raw: string): string => {
        asked.push(raw);
        if (raw.includes('blocked')) throw new InvalidUrl();
        return raw;
      };
      const handlersFor = (probe: unknown) => createHandlers({ ...deps(), handoff: slotStoring(probe), validateUrl: picky } as unknown as HandlerDeps);
      // A fine https link the injected validator refuses.
      expect(await handlersFor(playlist([item({ url: 'https://blocked.example/v/1' })])).add(withId(LIVE))).toEqual(BAD);
      expect(asked).toContain('https://blocked.example/v/1');
      expect(added).toEqual([]);
      // A bare id the injected validator accepts: it is the judge, not a copy of it.
      asked.length = 0;
      expect(await handlersFor(playlist([item({ url: 'abc123' })])).add(withId(LIVE))).toEqual(ACCEPTED);
      expect(asked).toContain('abc123');
      expect(added).toHaveLength(1);
    });

    it('the check comes right after peek, before the folder, quality and language checks: a refused probe wins over all three', async () => {
      const slot = slotStoring(playlist([item({ url: 'abc123' })]));
      const answer = await handlersWith(slot).add(withId(LIVE, { dir: 'downloads', quality: null, subtitleLangs: ['--exec calc'] }));
      expect(answer).toEqual(BAD);
      expect(added).toEqual([]);
    });

    it('a valid stored probe still meets the later checks (the folder), so the check is not the only gate', async () => {
      const slot = slotStoring(STORED_PROBE);
      expect(await handlersWith(slot).add(withId(LIVE, { dir: 'downloads' }))).toEqual(failure('Choose a download folder', 'chooseFolder'));
    });

    it('a malformed id still answers badRequest before the slot is asked, whatever the stored probe holds', async () => {
      const slot = slotStoring(playlist([item({ url: 'abc123' })]));
      expect(await handlersWith(slot).add(withId(5))).toEqual(BAD);
      expect(slot.calls).toEqual([]);
    });

    it('no queue still answers the engine text before the slot is asked, whatever the stored probe holds', async () => {
      queueReady = false;
      engine = { state: 'notInstalled' };
      const slot = slotStoring(playlist([item({ url: 'abc123' })]));
      expect(await handlersWith(slot).add(withId(LIVE))).toEqual(failure('Install the download tools first', 'toolsNotInstalled'));
      expect(slot.calls).toEqual([]);
    });

    it('an id that is not live still answers the fixed text, not badRequest: there is no stored probe to refuse', async () => {
      const slot = slotStoring(playlist([item({ url: 'abc123' })]));
      expect(await handlersWith(slot).add(withId('X'.repeat(22)))).toStrictEqual(GONE);
      expect(added).toEqual([]);
    });
  });

  // The four handlers of the window (plan 4.1: "A non-string id answers false and changes nothing"). The real slot compares ids
  // with strict equality, so only a slot that records what it was asked shows that a non-string never reaches it.
  const idHandlers = (slot: ReturnType<typeof stubSlot>) => {
    const all = handlersWith(slot) as unknown as Record<string, (id: unknown) => Promise<unknown>>;
    return (name: string, id: unknown): Promise<unknown> => (all[name] as (id: unknown) => Promise<unknown>)(id);
  };

  it.each([
    ['handoffShown', 'shown'],
    ['handoffDeclined', 'declined'],
    ['handoffClose', 'close'],
  ])('%s asks the slot once per call with exactly the string it was given, and answers what the slot answers', async (handler, member) => {
    const slot = stubSlot();
    const call = idHandlers(slot);
    expect(await call(handler, LIVE)).toBe(true);
    expect(await call(handler, 'X'.repeat(22))).toBe(false);
    expect(await call(handler, '')).toBe(false);
    expect(slot.calls).toEqual([
      { name: member, arg: LIVE, queued: 0 },
      { name: member, arg: 'X'.repeat(22), queued: 0 },
      { name: member, arg: '', queued: 0 },
    ]);
  });

  it.each<[string, unknown]>([
    ['undefined', undefined],
    ['null', null],
    ['zero', 0],
    ['false', false],
    ['true', true],
    ['a number', 5],
    ['NaN', Number.NaN],
    ['a bigint', 10n],
    ['a symbol', Symbol('id')],
    ['an empty object', {}],
    ['an object whose toString is the live id', { toString: () => LIVE }],
    ['an empty array', []],
    ['an array holding the live id', [LIVE]],
    ['a String object holding the live id', new String(LIVE)],
    ['a function', () => LIVE],
  ])('the three id handlers answer false for %s, and the slot is never asked', async (_name, value) => {
    const slot = stubSlot();
    const call = idHandlers(slot);
    for (const handler of ['handoffShown', 'handoffDeclined', 'handoffClose']) expect(await call(handler, value), handler).toBe(false);
    expect(slot.calls).toEqual([]);
  });

  it('handoffTake answers what the slot gives (null when the slot has nothing), asks the slot only for take, and holds no referer or User-Agent', async () => {
    const live = stubSlot();
    const offer = await handlersWith(live).handoffTake();
    expect(offer).toStrictEqual({ handoffId: LIVE, url: stored.url, probe: STORED_PROBE });
    expect(live.calls.map((c) => c.name)).toEqual(['take']);
    expect(await handlersWith(stubSlot(null)).handoffTake()).toBeNull();
  });
});

describe('cleanup', () => {
  it('leaves the temp folder removable', () => {
    rmSync(dir, { recursive: true, force: true });
    expect(existsSync(dir)).toBe(false);
  });
});

describe('fixed download folder at IPC', () => {
  const choose = { ok: false, error: 'Choose a download folder', code: 'chooseFolder' };
  const file: ProbeResult = { kind: 'file', fileName: 'Clip.zip', size: 1, resumable: true };

  // Make every downstream lookup inert, including on a regression that reaches a synthetic UNC.
  function guardedAdd() {
    const reserved = vi.spyOn(folders, 'isReservedDir').mockReturnValue(false);
    const appData = vi.spyOn(folders, 'touchesAppData').mockReturnValue(false);
    const tools = vi.spyOn(folders, 'touchesToolDir').mockReturnValue(false);
    const make = vi.spyOn(folders, 'makeDownloadDir').mockReturnValue('made');
    const read = vi.mocked(readdirSync).mockClear().mockReturnValue([]);
    const mkdir = vi.mocked(mkdirSync).mockClear().mockImplementation(() => undefined);
    const handlers = createHandlers({ ...deps(), reservedDir: join(dir, 'reserved'), appDataDir: dir });
    return {
      handlers,
      assertNoWork() {
        expect(reserved).not.toHaveBeenCalled();
        expect(appData).not.toHaveBeenCalled();
        expect(tools).not.toHaveBeenCalled();
        expect(make).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
        expect(mkdir).not.toHaveBeenCalled();
        expect(added).toHaveLength(0);
      },
    };
  }

  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(mkdirSync).mockReset();
    vi.mocked(existsSync).mockReset();
    vi.mocked(readdirSync).mockReset();
  });

  describe.each([media, file])('$kind Add', probe => {
    it.each(unfixedFolders)('refuses %s before checking or making folders', async (_label, folder) => {
      const { handlers, assertNoWork } = guardedAdd();
      expect(await handlers.add(request({ dir: folder, probe }))).toEqual(choose);
      assertNoWork();
    });
  });

  it.each([
    ['shareless parent', '\\\\files'],
    ['child one unit too long', 'D:\\' + 'a'.repeat(folders.MAX_DIR_LENGTH - 7)],
  ])('refuses a playlist with %s before any lookup', async (label, parent) => {
    const { handlers, assertNoWork } = guardedAdd();
    const childName = vi.spyOn(naming, 'folderName');
    expect(await handlers.add(request({ dir: parent, probe: { ...list, title: 'Clip' } }))).toEqual(choose);
    if (label === 'shareless parent') expect(childName).not.toHaveBeenCalled();
    assertNoWork();
  });

  it('accepts a fixed folder exactly at the length limit for Add and Settings save', async () => {
    const folder = 'D:\\' + 'x'.repeat(folders.MAX_DIR_LENGTH - 3);
    const { handlers } = guardedAdd();
    expect(await handlers.add(request({ dir: folder }))).toEqual({ ok: true, value: null });
    expect(await handlers.setSettings({ ...settings, downloadDir: folder })).toMatchObject({ ok: true, value: { downloadDir: folder } });
    expect(added[0]?.dir).toBe(folder);
    expect(savedSettings[0]?.downloadDir).toBe(folder);
  });

  it('allows a playlist child exactly at the length limit', async () => {
    const { handlers } = guardedAdd();
    const parent = 'D:\\' + 'a'.repeat(folders.MAX_DIR_LENGTH - 8);
    expect(await handlers.add(request({ dir: parent, probe: { ...list, title: 'Clip' } }))).toEqual({ ok: true, value: null });
    expect(added).toHaveLength(1);
  });

  it.each(['omitted', null, 12, {}])('answers chooseFolder for malformed folder %j at Add and Settings save', async value => {
    const add = { ...request() } as Partial<AddRequest>;
    const save = { ...settings } as Partial<Settings>;
    if (value === 'omitted') {
      delete add.dir;
      delete save.downloadDir;
    } else {
      Object.assign(add, { dir: value });
      Object.assign(save, { downloadDir: value });
    }
    const { handlers, assertNoWork } = guardedAdd();
    expect(await handlers.add(add as AddRequest)).toEqual(choose);
    expect(await handlers.setSettings(save as Settings)).toEqual(choose);
    assertNoWork();
    expect(savedSettings).toEqual([]);
  });

  it.each(unfixedFolders)('refuses %s before saving or applying settings', async (_label, downloadDir) => {
    expect(await createHandlers(deps()).setSettings({ ...settings, downloadDir })).toEqual(choose);
    expect(savedSettings).toEqual([]);
    expect(queueSettings).toEqual([]);
  });

  describe.each(['media', 'file'] as const)('%s open actions', kind => {
    it.each(['done', 'paused', 'failed'] as const)('checks a %s job before filesystem or shell access', async state => {
      const exists = vi.mocked(existsSync).mockClear().mockReturnValue(true);
      const handlers = createHandlers(deps());
      for (const [, folder] of unfixedFolders) {
        const job = makeJob({ kind, dir: folder, state, fileName: 'Clip.mp4' });
        snapshot = { jobs: [job], groups: [] };
        const error = { ok: false, code: 'folderNotFixed', error: "Fetchly cannot use this download's folder" };
        expect(await handlers.openFile(job.id)).toEqual(state === 'done'
          ? error : { ok: false, code: 'notFinished', error: 'This download is not finished' });
        expect(await handlers.openFolder(job.id)).toEqual(error);
      }
      expect(exists).not.toHaveBeenCalled();
      expect(askedToOpen).toEqual([]);
      expect(opened).toEqual([]);
      expect(shown).toEqual([]);
    });
  });
});
