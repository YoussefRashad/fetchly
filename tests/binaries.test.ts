import { createWorkFolder } from '../src/main/workFolder';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { createWriteStream as CreateWriteStream, rmSync as RmSync } from 'node:fs';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ARIA2_ZIP_SHA256, Binaries, ChecksumMismatch, installFailure, InstallVerificationError, SOURCES } from '../src/main/binaries';
import type { BinName } from '../src/shared/types';
import { sleep, waitFor } from './wait';
import { makeZip } from './zip';

/** Lets a spec make the file written out of an archive (`<name>.exe.new`) fail with a given error code. */
const archiveFault = vi.hoisted(() => ({ code: null as string | null }));
/** While `on`, removing an install's partial files (`<name>.download`, `<name>.exe.new`) throws; `attempts` counts those removals. */
const cleanupFault = vi.hoisted(() => ({ on: false, attempts: 0 }));

vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, execFile: vi.fn() };
});

const noIdentity = vi.hoisted(() => ({ stage: '', missing: '' }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    fstatSync: (fd: number, options: { bigint: true }) => {
      const info = actual.fstatSync(fd, options);
      if (noIdentity.stage === 'file creation' && info.isFile()) {
        Object.assign(info, { [noIdentity.missing]: 0n });
      }
      return info;
    },
    lstatSync: (path: string, options: { bigint: true }) => {
      const info = actual.lstatSync(path, options);
      if ((noIdentity.stage === 'creation' && info.isDirectory() && path.includes('install-')) ||
          (noIdentity.stage === 'verification' && info.isFile() && path.endsWith('.download'))) {
        Object.assign(info, { [noIdentity.missing]: 0n });
      }
      return info;
    },
    createWriteStream: (...args: Parameters<typeof CreateWriteStream>) => {
      if (archiveFault.code !== null && String(args[0]).endsWith('.exe.new')) return failingWrite(archiveFault.code)(String(args[0]));
      return actual.createWriteStream(...args);
    },
    rmSync: (...args: Parameters<typeof RmSync>) => {
      if (cleanupFault.on && /\.(download|exe\.new)$/u.test(String(args[0]))) {
        cleanupFault.attempts += 1;
        throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
      }
      return actual.rmSync(...args);
    },
  };
});

/** A write stream that fails on its first write with `code`. */
function failingWrite(code: string, message = 'write failed'): (path: string) => Writable {
  return () =>
    new Writable({
      write(_chunk, _enc, cb) {
        cb(Object.assign(new Error(message), { code }));
      },
    });
}

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

const YT = Buffer.from('yt-dlp binary v2');
const FFMPEG_ZIP = makeZip({
  'ffmpeg-master-latest-win64-gpl/bin/ffmpeg.exe': 'ffmpeg binary',
  'ffmpeg-master-latest-win64-gpl/bin/ffprobe.exe': 'ffprobe binary',
  'ffmpeg-master-latest-win64-gpl/LICENSE.txt': 'license',
});
const ARIA_ZIP = makeZip({
  'aria2-1.37.0-win-64bit-build1/aria2c.exe': 'aria2 binary',
  'aria2-1.37.0-win-64bit-build1/README.html': 'readme',
});

let binDir: string;
let served: Map<string, Buffer | number>;
let fetched: string[];
/** URLs whose first answer is this status, once. */
let failOnce = new Map<string, number>();
/** URLs whose body breaks after its first chunk. */
let cutOff = new Set<string>();
/** While set, a request for `url` is answered only after `open` resolves. */
let hold: { url: string; open: Promise<void> } | null = null;

/** Holds every request for `url` until the returned function is called. */
function holdUrl(url: string): () => void {
  let release!: () => void;
  hold = { url, open: new Promise<void>((r) => (release = r)) };
  return release;
}

const fetchStub = (async (input: Parameters<typeof fetch>[0]) => {
  const url = String(input);
  fetched.push(url);
  if (hold?.url === url) await hold.open;
  const once = failOnce.get(url);
  if (once !== undefined) {
    failOnce.delete(url);
    return new Response('error', { status: once });
  }
  const body = served.get(url);
  if (body === undefined) return new Response('missing', { status: 404 });
  if (typeof body === 'number') return new Response('error', { status: body });
  if (cutOff.has(url)) {
    const firstChunk = new Uint8Array(body.subarray(0, 4));
    let sent = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent) return controller.error(new Error('socket hang up'));
        sent = true;
        controller.enqueue(firstChunk);
      },
    });
    return new Response(stream, { status: 200, headers: { 'content-length': String(body.length) } });
  }
  return new Response(new Uint8Array(body), { status: 200, headers: { 'content-length': String(body.length) } });
}) as typeof fetch;

function make(over: { aria2Sha256?: string; createWrite?: (path: string) => Writable } = {}): Binaries {
  return new Binaries(binDir, {
    fetchImpl: fetchStub,
    versionOf: async (name, file) => name === 'yt-dlp'
      ? (readFileSync(file).equals(YT) ? '2026.01.01' : '2026.01.02') : `${name} 1.0`,
    aria2Sha256: over.aria2Sha256 ?? sha(ARIA_ZIP),
    ...(over.createWrite ? { createWrite: over.createWrite } : {}),
  });
}

function serveAll(): void {
  served.set(SOURCES['yt-dlp'].url, YT);
  served.set(SOURCES['yt-dlp'].checksumsUrl as string, Buffer.from(`${sha('other')}  yt-dlp\n${sha(YT)}  yt-dlp.exe\n`));
  served.set(SOURCES.ffmpeg.url, FFMPEG_ZIP);
  served.set(
    SOURCES.ffmpeg.checksumsUrl as string,
    Buffer.from(`${sha(FFMPEG_ZIP)} *ffmpeg-master-latest-win64-gpl.zip\n${sha('x')}  ffmpeg-master-latest-linux64-gpl.tar.xz\n`),
  );
  served.set(SOURCES.aria2c.url, ARIA_ZIP);
}

const leftovers = () => readdirSync(binDir).filter((n) => !/^(yt-dlp|ffmpeg|aria2c)\.exe$/.test(n));

function onlyStage(): string {
  const dirs = readdirSync(binDir, { withFileTypes: true }).filter(entry => entry.isDirectory());
  expect(dirs).toHaveLength(1);
  return join(binDir, dirs[0]!.name);
}

beforeEach(() => {
  binDir = join(mkdtempSync(join(tmpdir(), 'fetchly-bin-')), 'bin');
  served = new Map();
  fetched = [];
  failOnce = new Map();
  cutOff = new Set();
  hold = null;
  archiveFault.code = null;
  cleanupFault.on = false;
  cleanupFault.attempts = 0;
  serveAll();
});

describe('Binaries', () => {
  it('ships with the aria2 archive checksum pinned', () => {
    // Cross-checked on 2026-11-22: the release asset, the Scoop manifest and the winget manifest all give this value.
    expect(ARIA2_ZIP_SHA256).toBe('67d015301eef0b612191212d564c5bb0a14b5b9c4796b76454276a4d28d9b288');
  });

  it('checks aria2 against the built-in pin and rejects any other archive', async () => {
    const bins = new Binaries(binDir, { fetchImpl: fetchStub, versionOf: async () => '1' });
    // The stub serves a different archive than the real one, so the built-in pin must reject it.
    await expect(bins.ensureAll(() => undefined)).rejects.toThrow(ChecksumMismatch);
    expect(fetched).toContain(SOURCES.aria2c.url);
  });

  it('uses only https release assets', () => {
    for (const source of Object.values(SOURCES)) {
      expect(source.url).toMatch(/^https:\/\/github\.com\//);
      if (source.checksumsUrl) expect(source.checksumsUrl).toMatch(/^https:\/\/github\.com\//);
    }
  });

  // A3 (plan 3.3, spawn rule): the header-carrying starts run `exe.command` unchanged, so the path must name the program file.
  it('names the yt-dlp and aria2c programs with the .exe ending, inside the bin folder', () => {
    const bins = make();
    expect(bins.path('yt-dlp')).toBe(join(binDir, 'yt-dlp.exe'));
    expect(bins.path('aria2c')).toBe(join(binDir, 'aria2c.exe'));
    expect(bins.path('yt-dlp').endsWith('.exe')).toBe(true);
    expect(bins.path('aria2c').endsWith('.exe')).toBe(true);
  });

  it('installs all three, verified, leaving nothing else behind', async () => {
    const progress: [BinName, number][] = [];
    await make().ensureAll((name, pct) => progress.push([name, pct]));
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(YT);
    expect(readFileSync(join(binDir, 'ffmpeg.exe'), 'utf8')).toBe('ffmpeg binary');
    expect(readFileSync(join(binDir, 'aria2c.exe'), 'utf8')).toBe('aria2 binary');
    expect(leftovers()).toEqual([]);
    for (const name of ['yt-dlp', 'ffmpeg', 'aria2c'] as const) {
      expect(progress.filter(([n]) => n === name).at(-1)).toEqual([name, 100]);
    }
  });

  it('reports what is installed', async () => {
    const bins = make();
    expect(await bins.status()).toEqual([
      { name: 'yt-dlp', installed: false, version: null },
      { name: 'ffmpeg', installed: false, version: null },
      { name: 'aria2c', installed: false, version: null },
    ]);
    await bins.ensureAll(() => undefined);
    expect(await bins.status()).toEqual([
      { name: 'yt-dlp', installed: true, version: '2026.01.01' },
      { name: 'ffmpeg', installed: true, version: 'ffmpeg 1.0' },
      { name: 'aria2c', installed: true, version: 'aria2c 1.0' },
    ]);
  });

  it.each(['throw', 'reject'] as const)('keeps healthy versions when an installed tool fails to start (%s)', async (failure) => {
    await make().ensureAll(() => undefined);
    const bins = new Binaries(binDir, {
      versionOf: (name) => {
        if (name !== 'aria2c') return Promise.resolve(`${name} 1.0`);
        const err = new Error('spawn C:\\private\\aria2c.exe');
        if (failure === 'throw') throw err;
        return Promise.reject(err);
      },
    });
    await expect(bins.status()).resolves.toEqual([
      { name: 'yt-dlp', installed: true, version: 'yt-dlp 1.0' },
      { name: 'ffmpeg', installed: true, version: 'ffmpeg 1.0' },
      { name: 'aria2c', installed: true, version: null },
    ]);
  });

  it('bounds a hung version read, clears timers and allows a fresh read', async () => {
    await make().ensureAll(() => undefined);
    let hung = true;
    const bins = new Binaries(binDir, {
      versionOf: async (name) => name === 'ffmpeg' && hung ? new Promise<string>(() => undefined) : `${name} 1.0`,
    });
    vi.useFakeTimers();
    try {
      const read = bins.status();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await Promise.race([read, 'still waiting'])).toEqual([
        { name: 'yt-dlp', installed: true, version: 'yt-dlp 1.0' },
        { name: 'ffmpeg', installed: true, version: null },
        { name: 'aria2c', installed: true, version: 'aria2c 1.0' },
      ]);
      hung = false;
      expect((await bins.status())[1]?.version).toBe('ffmpeg 1.0');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('exposes only version labels, never diagnostics, paths or trailing tool output', async () => {
    await make().ensureAll(() => undefined);
    const output = {
      'yt-dlp': '2026.11.18\r\nprivate diagnostic',
      ffmpeg: 'ffmpeg version N-120000-g123abc-20261118 Copyright (c) FFmpeg developers',
      aria2c: 'aria2 version 1.37.0\nCopyright info',
    };
    const bins = new Binaries(binDir, { versionOf: async (name) => output[name] });
    expect((await bins.status()).map(tool => tool.version)).toEqual([
      '2026.11.18', 'ffmpeg version N-120000-g123abc-20261118', 'aria2 version 1.37.0',
    ]);
    output['yt-dlp'] = '2026.11.18 C:\\private\\tool.exe';
    output.ffmpeg = 'ffmpeg version invalid-message';
    output.aria2c = '   ';
    expect((await bins.status()).map(tool => tool.version)).toEqual([null, null, null]);
  });

  it('rejects an unlaunchable staged video update without exposing the diagnostic', async () => {
    const bins = new Binaries(binDir, {
      fetchImpl: fetchStub,
      versionOf: async () => { throw new Error('private diagnostic'); },
    });
    await expect(bins.updateYtDlp()).rejects.toThrow('cannot verify the new yt-dlp version');
    expect(existsSync(join(binDir, 'yt-dlp.exe'))).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it('downloads nothing when everything is already there', async () => {
    const bins = make();
    await bins.ensureAll(() => undefined);
    fetched = [];
    await bins.ensureAll(() => undefined);
    expect(fetched).toEqual([]);
  });

  it('installs only what is missing', async () => {
    const bins = make();
    await bins.ensureAll(() => undefined);
    writeFileSync(join(binDir, 'ffmpeg.exe'), 'kept');
    fetched = [];
    const { rmSync } = await import('node:fs');
    rmSync(join(binDir, 'aria2c.exe'));
    await bins.ensureAll(() => undefined);
    expect(fetched).toEqual([SOURCES.aria2c.url]);
    expect(readFileSync(join(binDir, 'ffmpeg.exe'), 'utf8')).toBe('kept');
  });

  it('rejects a yt-dlp download whose checksum does not match', async () => {
    served.set(SOURCES['yt-dlp'].url, Buffer.from('tampered'));
    await expect(make().ensureAll(() => undefined)).rejects.toThrow(ChecksumMismatch);
    expect(existsSync(join(binDir, 'yt-dlp.exe'))).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it('rejects a download whose checksum list does not mention it', async () => {
    served.set(SOURCES['yt-dlp'].checksumsUrl as string, Buffer.from(`${sha(YT)}  something-else.exe\n`));
    await expect(make().ensureAll(() => undefined)).rejects.toThrow(ChecksumMismatch);
    expect(existsSync(join(binDir, 'yt-dlp.exe'))).toBe(false);
  });

  it('rejects an ffmpeg archive whose checksum does not match', async () => {
    served.set(SOURCES.ffmpeg.url, makeZip({ 'x/bin/ffmpeg.exe': 'tampered' }));
    await expect(make().ensureAll(() => undefined)).rejects.toThrow(ChecksumMismatch);
    expect(existsSync(join(binDir, 'ffmpeg.exe'))).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it('rejects an aria2 archive that differs from the pinned one', async () => {
    await expect(make({ aria2Sha256: sha('a different build') }).ensureAll(() => undefined)).rejects.toThrow(ChecksumMismatch);
    expect(existsSync(join(binDir, 'aria2c.exe'))).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it('refuses to install aria2 when no checksum is pinned', async () => {
    await expect(make({ aria2Sha256: '' }).ensureAll(() => undefined)).rejects.toThrow(/aria2c.*not pinned/);
    expect(fetched).not.toContain(SOURCES.aria2c.url);
  });

  it('names the binary when the server refuses', async () => {
    served.set(SOURCES.ffmpeg.url, 404);
    await expect(make().ensureAll(() => undefined)).rejects.toThrow(/ffmpeg.*404/);
  });

  it('fails clearly when an archive does not contain the program', async () => {
    const zip = makeZip({ 'x/README.txt': 'nothing here' });
    served.set(SOURCES.aria2c.url, zip);
    await expect(make({ aria2Sha256: sha(zip) }).ensureAll(() => undefined)).rejects.toThrow(/aria2c\.exe/);
    expect(leftovers()).toEqual([]);
  });

  it.each([null, '2025.12.22', '2026.01.01'])('preserves yt-dlp for an unreadable or non-newer candidate %s', async version => {
    await make().ensureAll(() => undefined);
    serveYtDlp(Buffer.from('different candidate'));
    const bins = new Binaries(binDir, { fetchImpl: fetchStub,
      versionOf: async (_name, file) => file.endsWith('.candidate.exe') ? version : '2026.01.01' });
    if (version) await expect(bins.updateYtDlp()).resolves.toBe('2026.01.01');
    else await expect(bins.updateYtDlp()).rejects.toThrow('cannot verify');
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(YT);
    expect(leftovers()).toEqual([]);
  });

  it('rechecks idle status immediately before replacement', async () => {
    await make().ensureAll(() => undefined);
    serveYtDlp(Buffer.from('different candidate'));
    let idle = true;
    const bins = new Binaries(binDir, { fetchImpl: fetchStub, versionOf: async (_name, file) => {
      if (file.endsWith('.candidate.exe')) { idle = false; return '2026.01.02'; }
      return '2026.01.01';
    } });
    await expect(bins.updateYtDlp(() => idle)).rejects.toThrow(/busy/);
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(YT);
    expect(leftovers()).toEqual([]);
  });

  it('updates yt-dlp and reports the new version', async () => {
    const bins = make();
    await bins.ensureAll(() => undefined);
    const next = Buffer.from('yt-dlp binary v3');
    served.set(SOURCES['yt-dlp'].url, next);
    served.set(SOURCES['yt-dlp'].checksumsUrl as string, Buffer.from(`${sha(next)}  yt-dlp.exe\n`));
    expect(await bins.updateYtDlp()).toBe('2026.01.02');
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(next);
  });

  it('keeps the working yt-dlp when an update fails its checksum', async () => {
    const bins = make();
    await bins.ensureAll(() => undefined);
    served.set(SOURCES['yt-dlp'].url, Buffer.from('tampered'));
    await expect(bins.updateYtDlp()).rejects.toThrow(ChecksumMismatch);
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(YT);
    expect(leftovers()).toEqual([]);
  });

  it('keeps the working yt-dlp when the update server is unreachable', async () => {
    const bins = make();
    await bins.ensureAll(() => undefined);
    served.set(SOURCES['yt-dlp'].url, 503);
    await expect(bins.updateYtDlp()).rejects.toThrow(/yt-dlp.*503/);
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(YT);
  });
});

const ytAsset = () => SOURCES['yt-dlp'].url;
const ytSums = () => SOURCES['yt-dlp'].checksumsUrl as string;

/** Serves `content` as the latest yt-dlp, with a matching checksum list. */
function serveYtDlp(content: Buffer): void {
  served.set(ytAsset(), content);
  served.set(ytSums(), Buffer.from(`${sha(content)}  yt-dlp.exe\n`));
}

describe('Binaries: private staging', () => {
  it.each(['creation', 'file creation', 'verification'])('never promotes or cleans an unverified entry during %s', async stage => {
    for (const missing of ['dev', 'ino']) {
      const bins = make();
      Object.assign(noIdentity, { stage, missing });
      try {
        const attempt = bins.ensureAll(() => undefined);
        await expect(attempt).rejects.toThrow(InstallVerificationError);
        await expect(attempt).rejects.toThrow(stage === 'file creation' ? 'Cannot verify install file' : 'Cannot verify install staging entry');
      } finally {
        noIdentity.stage = '';
      }
      expect(existsSync(bins.path('yt-dlp'))).toBe(false);
      const retained = readdirSync(binDir).filter(name => name.startsWith('install-'));
      expect(retained.length).toBe(missing === 'dev' ? 1 : 2);
      if (stage !== 'creation') {
        for (const name of retained) expect(readdirSync(join(binDir, name)).some(n => n.endsWith('.download'))).toBe(true);
      }
    }
  });

  it.each(['success', 'offline', 'bad digest'])('leaves pre-existing files alone on update (%s)', async outcome => {
    mkdirSync(binDir);
    const bins = make();
    writeFileSync(bins.path('yt-dlp'), 'working');
    const names = ['yt-dlp.candidate.exe', 'yt-dlp.download', 'yt-dlp.exe.new'];
    for (const name of names) writeFileSync(join(binDir, name), 'prior ' + name);
    if (outcome === 'offline') {
      const offline = new Binaries(binDir, { versionOf: async () => '2025.01.01', fetchImpl: async () => { throw Error('offline'); } });
      await expect(offline.updateYtDlp()).rejects.toThrow(/no connection/u);
    } else if (outcome === 'bad digest') {
      served.set(ytAsset(), Buffer.from('damaged'));
      await expect(bins.updateYtDlp()).rejects.toThrow(ChecksumMismatch);
    } else {
      serveYtDlp(Buffer.from('newer'));
      const update = new Binaries(binDir, { fetchImpl: fetchStub,
        versionOf: async (_name, file) => readFileSync(file, 'utf8') === 'working' ? '2025.01.01' : '2026.01.01' });
      await expect(update.updateYtDlp()).resolves.toBe('2026.01.01');
    }
    expect(readFileSync(bins.path('yt-dlp'))).toEqual(Buffer.from(outcome === 'success' ? 'newer' : 'working'));
    expect(leftovers().sort()).toEqual(names);
    for (const name of names) expect(readFileSync(join(binDir, name), 'utf8')).toBe('prior ' + name);
  });

  it('keeps prior files for each archive when installing from zip', async () => {
    mkdirSync(binDir);
    const names = ['aria2c.candidate.exe', 'aria2c.download', 'aria2c.exe.new', 'ffmpeg.candidate.exe', 'ffmpeg.download', 'ffmpeg.exe.new'];
    for (const name of names) writeFileSync(join(binDir, name), 'prior ' + name);
    const bins = make();
    await bins.ensureAll(() => undefined);
    expect(readFileSync(bins.path('ffmpeg'), 'utf8')).toBe('ffmpeg binary');
    expect(readFileSync(bins.path('aria2c'), 'utf8')).toBe('aria2 binary');
    expect(leftovers().sort()).toEqual(names);
    for (const name of names) expect(readFileSync(join(binDir, name), 'utf8')).toBe('prior ' + name);
  });

  it.each(['yt-dlp.download', 'ffmpeg.exe.new'])('does not take or remove a collision at %s', async leaf => {
    const bins = make();
    const url = leaf === 'yt-dlp.download' ? ytAsset() : SOURCES.ffmpeg.checksumsUrl as string;
    const release = holdUrl(url);
    const install = bins.ensureAll(() => undefined).then(() => 'installed', () => 'refused');
    let stage: string;
    try {
      await waitFor(() => fetched.includes(url));
      stage = onlyStage();
      writeFileSync(join(stage, leaf), 'collision', { flag: 'wx' });
      writeFileSync(join(stage, 'other'), 'untouched');
    } finally {
      release();
      await install;
    }
    expect(await install).toBe('refused');
    expect(existsSync(bins.path(leaf === 'yt-dlp.download' ? 'yt-dlp' : 'ffmpeg'))).toBe(false);
    expect(readFileSync(join(stage, leaf), 'utf8')).toBe('collision');
    expect(readFileSync(join(stage, 'other'), 'utf8')).toBe('untouched');
  });

  it('refuses a colliding candidate name before the version check', async () => {
    const bins = make();
    await bins.ensureAll(() => undefined);
    serveYtDlp(Buffer.from('newer'));
    const release = holdUrl(ytSums());
    fetched = [];
    const update = bins.updateYtDlp().then(() => 'installed', () => 'refused');
    let file: string;
    try {
      await waitFor(() => fetched.includes(ytSums()));
      file = join(onlyStage(), 'yt-dlp.candidate.exe');
      writeFileSync(file, 'collision', { flag: 'wx' });
    } finally {
      release();
      await update;
    }
    expect(await update).toBe('refused');
    expect(readFileSync(file, 'utf8')).toBe('collision');
    expect(readFileSync(bins.path('yt-dlp'))).toEqual(YT);
  });

  it('refuses to replace a file that appeared during first installation', async () => {
    const bins = make();
    const release = holdUrl(ytAsset());
    const install = bins.ensureAll(() => undefined).then(() => 'installed', () => 'refused');
    try {
      await waitFor(() => fetched.includes(ytAsset()));
      writeFileSync(bins.path('yt-dlp'), 'prior file', { flag: 'wx' });
    } finally {
      release();
      await install;
    }
    expect(await install).toBe('refused');
    expect(readFileSync(bins.path('yt-dlp'), 'utf8')).toBe('prior file');
    expect(leftovers()).toEqual([]);
  });

  it('preserves a replacement installed during the old version probe', async () => {
    await make().ensureAll(() => undefined);
    const bins = new Binaries(binDir, { fetchImpl: fetchStub, versionOf: async (_name, file) => {
      if (file.endsWith('.candidate.exe')) return '2026.01.02';
      renameSync(file, file + '.old');
      writeFileSync(file, 'other file', { flag: 'wx' });
      return '2026.01.01';
    } });
    await expect(bins.updateYtDlp()).rejects.toThrow(/replaced/u);
    expect(readFileSync(bins.path('yt-dlp'), 'utf8')).toBe('other file');
    expect(leftovers()).toEqual(['yt-dlp.exe.old']);
  });

  it.each(['yt-dlp', 'ffmpeg'] as const)('rejects in-place changes to %s while waiting for checksums', async name => {
    const sums = SOURCES[name].checksumsUrl as string;
    const release = holdUrl(sums);
    const bins = make();
    const install = bins.ensureAll(() => undefined).catch((error: unknown) => error);
    try {
      await waitFor(() => fetched.includes(sums));
      const file = join(onlyStage(), `${name}.download`);
      const bytes = readFileSync(file);
      bytes[0] = bytes[0]! ^ 1;
      // Overwrite in place, retaining both file identity and length.
      writeFileSync(file, bytes, { flag: 'r+' });
    } finally {
      release();
      await install;
    }
    expect(await install).toBeInstanceOf(ChecksumMismatch);
    expect(existsSync(bins.path(name))).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it.each(['file', 'directory'])('refuses promotion and cleanup after replacing the %s', async kind => {
    mkdirSync(binDir);
    const bins = make();
    writeFileSync(bins.path('yt-dlp'), 'working');
    const release = holdUrl(ytSums());
    const update = bins.updateYtDlp().then(() => 'installed', () => 'refused');
    let asset: string;
    try {
      await waitFor(() => fetched.includes(ytSums()));
      const stage = onlyStage();
      asset = join(stage, 'yt-dlp.download');
      if (kind === 'file') {
        renameSync(asset, asset + '.old');
        writeFileSync(asset, 'replacement');
      } else {
        renameSync(stage, stage + '.old');
        mkdirSync(stage);
        // Preserve the file ID so a file-only check cannot catch the replacement.
        renameSync(join(stage + '.old', 'yt-dlp.download'), asset);
      }
    } finally {
      release();
      await update;
    }
    expect(await update).toBe('refused');
    expect(readFileSync(bins.path('yt-dlp'), 'utf8')).toBe('working');
    expect(readFileSync(asset)).toEqual(kind === 'file' ? Buffer.from('replacement') : YT);
  });
});

describe('Binaries: one install at a time', () => {
  it('runs two updates one after the other', async () => {
    const bins = make();
    await bins.ensureAll(() => undefined);
    const next = Buffer.from('yt-dlp binary v3');
    serveYtDlp(next);
    fetched = [];
    const release = holdUrl(ytSums());

    const u1 = bins.updateYtDlp();
    await waitFor(() => fetched.includes(ytSums()));
    const u2 = bins.updateYtDlp();
    await sleep(60);
    expect(fetched.filter((u) => u === ytAsset())).toHaveLength(1);
    expect(fetched).toEqual([ytAsset(), ytSums()]);

    release();
    await expect(Promise.all([u1, u2])).resolves.toEqual(['2026.01.02', '2026.01.02']);
    expect(fetched).toEqual([ytAsset(), ytSums(), ytAsset(), ytSums()]);
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(next);
    expect(leftovers()).toEqual([]);
  });

  it('a second install request waits and then finds everything installed', async () => {
    const bins = make();
    await Promise.all([bins.ensureAll(() => undefined), bins.ensureAll(() => undefined)]);
    for (const name of ['yt-dlp', 'ffmpeg', 'aria2c'] as const) {
      expect(fetched.filter((u) => u === SOURCES[name].url)).toHaveLength(1);
    }
    expect(leftovers()).toEqual([]);
  });

  it('a failed install does not block the next one', async () => {
    const bins = make();
    await bins.ensureAll(() => undefined);
    const next = Buffer.from('yt-dlp binary v3');
    serveYtDlp(next);
    failOnce.set(ytAsset(), 500);
    fetched = [];
    // The first request is held so that a second one that did not wait would show up in `fetched`.
    const release = holdUrl(ytAsset());

    const first = bins.updateYtDlp();
    const firstOutcome = expect(first).rejects.toThrow(/yt-dlp.*500/);
    await waitFor(() => fetched.length > 0);
    const second = bins.updateYtDlp();
    await sleep(60);
    expect(fetched).toEqual([ytAsset()]);

    release();
    await firstOutcome;
    await expect(second).resolves.toBe('2026.01.02');
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(next);
    expect(leftovers()).toEqual([]);
  });

  it('starts the next install with a clean folder after a failed one', async () => {
    const bins = make();
    await bins.ensureAll(() => undefined);
    served.set(ytAsset(), Buffer.from('tampered'));
    const first = bins.updateYtDlp();
    const firstOutcome = expect(first).rejects.toThrow(ChecksumMismatch);
    const second = bins.updateYtDlp();
    await firstOutcome;
    // The second run sees the server as it is now: still the tampered file, so it fails the same way, not on a leftover.
    await expect(second).rejects.toThrow(ChecksumMismatch);
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(YT);
    expect(leftovers()).toEqual([]);
  });

  it('does not queue status() behind an install', async () => {
    const bins = make();
    const release = holdUrl(ytAsset());
    const install = bins.ensureAll(() => undefined);
    await waitFor(() => fetched.includes(ytAsset()));
    await expect(bins.status()).resolves.toEqual([
      { name: 'yt-dlp', installed: false, version: null },
      { name: 'ffmpeg', installed: false, version: null },
      { name: 'aria2c', installed: false, version: null },
    ]);
    release();
    await install;
  });
});

describe('Binaries: failures while writing and downloading', () => {
  it('preserves the verification error for IPC when opening the staging sink fails', async () => {
    const failure = new InstallVerificationError('Cannot verify install staging entry');
    const bins = make({ createWrite: () => { throw failure; } });
    await expect(bins.ensureAll(() => undefined)).rejects.toBe(failure);
    expect(existsSync(bins.path('yt-dlp'))).toBe(false);
  });

  /** Installs everything, then makes the server offer a newer yt-dlp. */
  async function installFirst(): Promise<void> {
    await make().ensureAll(() => undefined);
    serveYtDlp(Buffer.from('yt-dlp binary v3'));
  }

  it('reports a disk-write failure and keeps the working yt-dlp', async () => {
    await installFirst();
    const bins = make({ createWrite: failingWrite('ENOSPC') });
    await expect(bins.updateYtDlp()).rejects.toThrow('could not install yt-dlp: disk full');
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(YT);
    expect(leftovers()).toEqual([]);
  });

  it('reports a folder that cannot be written', async () => {
    await installFirst();
    const bins = make({ createWrite: failingWrite('EACCES') });
    await expect(bins.updateYtDlp()).rejects.toThrow('could not install yt-dlp: cannot write to folder');
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(YT);
    expect(leftovers()).toEqual([]);
  });

  it('reports a folder that is locked by the system the same way (EPERM)', async () => {
    await installFirst();
    const bins = make({ createWrite: failingWrite('EPERM') });
    await expect(bins.updateYtDlp()).rejects.toThrow('could not install yt-dlp: cannot write to folder');
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(YT);
  });

  it('gives any other write error its own message', async () => {
    await installFirst();
    const bins = make({ createWrite: failingWrite('EIO', 'the device stopped answering') });
    await expect(bins.updateYtDlp()).rejects.toThrow('could not install yt-dlp: the device stopped answering');
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(YT);
    expect(leftovers()).toEqual([]);
  });

  it('names the binary in a first-time write failure', async () => {
    const install = make({ createWrite: failingWrite('ENOSPC') }).ensureAll(() => undefined);
    await expect(install).rejects.toThrow('could not install yt-dlp: disk full');
    await expect(install.catch(installFailure)).resolves.toBe('installSpace');
    expect(existsSync(join(binDir, 'yt-dlp.exe'))).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it('a download cut off mid-way leaves no file', async () => {
    const bins = make();
    await bins.ensureAll(() => undefined);
    serveYtDlp(Buffer.from('yt-dlp binary v3, long enough to be cut'));
    cutOff.add(SOURCES['yt-dlp'].url);
    await expect(bins.updateYtDlp()).rejects.toThrow('could not download yt-dlp: the connection was lost');
    expect(readdirSync(binDir)).not.toContain('yt-dlp.download');
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(YT);
    expect(leftovers()).toEqual([]);
  });

  it('a write error is not taken for a lost connection, and the reverse', async () => {
    // The two failures can look alike (both end the pipeline with an error); only the failing side tells them apart.
    await installFirst();
    await expect(make({ createWrite: failingWrite('EIO', 'socket hang up') }).updateYtDlp()).rejects.toThrow(
      'could not install yt-dlp: socket hang up',
    );
    cutOff.add(SOURCES['yt-dlp'].url);
    await expect(make().updateYtDlp()).rejects.toThrow('could not download yt-dlp: the connection was lost');
  });

  it('keeps the install error when removing the partial file fails too (F4)', async () => {
    const bins = make();
    await bins.ensureAll(() => undefined);
    served.set(ytAsset(), Buffer.from('tampered'));
    cleanupFault.on = true;
    const outcome = bins.updateYtDlp();
    await expect(outcome).rejects.toThrow(ChecksumMismatch);
    await expect(outcome).rejects.toThrow('the downloaded yt-dlp does not match its published checksum');
    expect(cleanupFault.attempts).toBeGreaterThan(0); // the cleanup ran and failed
    const partial = join(onlyStage(), 'yt-dlp.download');
    expect(readFileSync(partial, 'utf8')).toBe('tampered');
    expect(readFileSync(join(binDir, 'yt-dlp.exe'))).toEqual(YT);
    cleanupFault.on = false;
    serveYtDlp(YT);
    await bins.updateYtDlp();
    expect(readFileSync(partial, 'utf8')).toBe('tampered');
  });

  it.each(['ENOSPC', 'EACCES', 'EPERM'])('reports %s while taking a file out of an archive', async (code) => {
    archiveFault.code = code;
    const text = code === 'ENOSPC' ? 'disk full' : 'cannot write to folder';
    const install = make().ensureAll(() => undefined);
    await expect(install).rejects.toThrow(`could not install ffmpeg: ${text}`);
    await expect(install.catch(installFailure)).resolves.toBe(code === 'ENOSPC' ? 'installSpace' : 'installAccess');
    expect(existsSync(join(binDir, 'ffmpeg.exe'))).toBe(false);
    expect(leftovers()).toEqual([]);
  });
});

describe('Binaries: manual component maintenance', () => {
  const latest = 'https://github.com/yt-dlp/yt-dlp/releases/latest';
  const tag = 'https://github.com/yt-dlp/yt-dlp/releases/tag/';
  const versions = { 'yt-dlp': '2026.09.09', ffmpeg: 'ffmpeg version N-128970-gabcd-20261116', aria2c: 'aria2 version 1.37.0' };

  it.each([
    ['2026.10.01', 'available'], ['2026.09.09.1', 'available'], ['2026.09.09', 'current'],
    ['2026.09.08', 'current'], ['2026.02.29', 'unknown'], ['2026.11.01-rc', 'unknown'],
    ['2026.11.01?test=1', 'unknown'], ['2026.11.01/other', 'unknown'],
  ])('checks the official release tag %s without downloading any assets', async (version, expected) => {
    await make().ensureAll(() => undefined);
    const requests: string[] = [];
    const bins = new Binaries(binDir, {
      versionOf: async () => 'yt-dlp ' + versions['yt-dlp'],
      fetchImpl: async (url, init) => {
        requests.push([url, init?.method, init?.redirect].join(' '));
        return new Response(null, { status: 302, headers: { location: tag + version } });
      },
    });
    expect(requests).toEqual([]);
    expect(await bins.checkVideoUpdate()).toBe(expected);
    expect(requests).toEqual([latest + ' HEAD manual']);
    expect(readFileSync(bins.path('yt-dlp'))).toEqual(YT);
    expect(leftovers()).toEqual([]);
  });

  it('does not trust a different repo, HTTP error, missing tool or unreadable local version', async () => {
    let local: string | null = null;
    let requests = 0;
    const bins = new Binaries(binDir, {
      versionOf: async () => local,
      fetchImpl: async () => ++requests === 1
        ? Response.redirect('https://github.com/other/yt-dlp/releases/tag/2026.10.01')
        : new Response(null, { status: 503 }),
    });
    expect(await bins.checkVideoUpdate()).toBe('unknown');
    await make().ensureAll(() => undefined);
    expect(await bins.checkVideoUpdate()).toBe('unknown');
    expect(requests).toBe(0);
    local = versions['yt-dlp'];
    expect(await bins.checkVideoUpdate()).toBe('unknown');
    expect(await bins.checkVideoUpdate()).toBe('unknown');
    expect(requests).toBe(2);
  });

  it('aborts a hung release check and returns unknown even if the request ignores cancellation', async () => {
    await make().ensureAll(() => undefined);
    const aborted = vi.fn();
    const bins = new Binaries(binDir, {
      versionOf: async () => versions['yt-dlp'],
      fetchImpl: async (_url, opts) => {
        opts?.signal?.addEventListener('abort', aborted);
        return new Promise<Response>(() => undefined);
      },
    });
    vi.useFakeTimers();
    try {
      const check = bins.checkVideoUpdate();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await Promise.race([check, 'stuck'])).toBe('unknown');
      expect(aborted).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['Mon, 16 Nov 2026 01:00:00 GMT', [], false],
    ['Tue, 17 Nov 2026 01:00:00 GMT', ['ffmpeg'], false],
    ['invalid', [], true],
  ] as const)('uses metadata only for the rolling build (%s)', async (date, names, incomplete) => {
    await make().ensureAll(() => undefined);
    const bins = new Binaries(binDir, {
      versionOf: async name => versions[name],
      fetchImpl: async (url, init) => {
        expect(init?.method).toBe('HEAD');
        return url === latest ? new Response(null, { status: 302, headers: { location: tag + versions['yt-dlp'] } })
          : new Response(null, { headers: { 'last-modified': date } });
      },
    });
    expect(await bins.checkSupport()).toEqual({ names, incomplete });
  });

  it('detects missing files and an outdated pin even when the release service is offline', async () => {
    await make().ensureAll(() => undefined);
    const bins = new Binaries(binDir, {
      versionOf: async name => name === 'aria2c' ? 'aria2 version 1.36.0' : versions[name],
      fetchImpl: async () => { throw Error('offline'); },
    });
    unlinkSync(bins.path('ffmpeg'));
    expect(await bins.checkSupport()).toEqual({ names: ['ffmpeg', 'aria2c'], incomplete: true });
    await maintenance().updateComponents(() => true, ['ffmpeg']);
    expect(existsSync(bins.path('ffmpeg'))).toBe(true);
  });

  function maintenance(local = versions, candidate: Record<BinName, string | null> = versions) {
    return new Binaries(binDir, {
      aria2Sha256: sha(ARIA_ZIP), fetchImpl: fetchStub,
      versionOf: async (name, path) => path === join(binDir, name + '.exe') ? local[name] : candidate[name],
    });
  }

  it('counts only promoted components, including missing files but skipping equal or older candidates', async () => {
    const bins = maintenance();
    await expect(bins.updateComponents()).resolves.toBe(3);
    await expect(bins.updateComponents()).resolves.toBe(0);
    const mixed = maintenance({ ...versions, 'yt-dlp': '2026.09.08', ffmpeg: 'ffmpeg version N-130001-gabc' });
    await expect(mixed.updateComponents()).resolves.toBe(1);
    await expect(mixed.updateComponents(() => true, ['ffmpeg'])).resolves.toBe(0);
  });

  it('limits progress to the requested tools, ending after the last verified replacement', async () => {
    const readings: number[] = [];
    await maintenance().updateComponents(() => true, ['yt-dlp', 'ffmpeg'], (_, pct) => readings.push(pct));
    expect(readings).toContain(50);
    expect(readings.at(-1)).toBe(100);
    expect(readings.every((x, i) => x >= 0 && x > (readings[i - 1] ?? -1))).toBe(true);
    expect(existsSync(join(binDir, 'aria2c.exe'))).toBe(false);
  });

  it('installs missing components, upgrades older ones and never replaces the running pinned version', async () => {
    const bins = maintenance({ 'yt-dlp': '2026.09.08', ffmpeg: 'ffmpeg version N-99000-gabc', aria2c: 'aria2 version 1.36.0' });
    await bins.updateComponents();
    for (const name of ['yt-dlp', 'ffmpeg', 'aria2c'] as const) writeFileSync(bins.path(name), 'old');
    fetched = [];
    await bins.updateComponents();
    expect(readFileSync(bins.path('yt-dlp'))).toEqual(YT);
    expect(readFileSync(bins.path('ffmpeg'), 'utf8')).toBe('ffmpeg binary');
    expect(readFileSync(bins.path('aria2c'), 'utf8')).toBe('aria2 binary');
    expect(fetched).toContain(SOURCES.aria2c.url);
    fetched = [];
    await maintenance().updateComponents();
    expect(fetched).not.toContain(SOURCES.aria2c.url);
    expect(leftovers()).toEqual([]);
  });

  it('keeps newer versions for all three tools', async () => {
    const bins = maintenance({ 'yt-dlp': '2026.10.01', ffmpeg: 'ffmpeg version N-130001-gabc', aria2c: 'aria2 version 1.38.0' });
    await bins.ensureAll(() => undefined);
    fetched = [];
    for (const name of ['yt-dlp', 'ffmpeg', 'aria2c'] as const) writeFileSync(bins.path(name), 'newer');
    await bins.updateComponents();
    for (const name of ['yt-dlp', 'ffmpeg', 'aria2c'] as const) expect(readFileSync(bins.path(name), 'utf8')).toBe('newer');
    expect(fetched).not.toContain(SOURCES.aria2c.url);
    expect(leftovers()).toEqual([]);
  });

  it('preserves a working version when a replacement cannot start', async () => {
    await make().ensureAll(() => undefined);
    const bins = maintenance(versions, { ...versions, 'yt-dlp': null });
    serveYtDlp(Buffer.from('broken'));
    await expect(bins.updateComponents()).rejects.toThrow(/yt-dlp/);
    expect(readFileSync(bins.path('yt-dlp'))).toEqual(YT);
    expect(leftovers()).toEqual([]);
  });

  it('applies deadlines to both asset and checksum requests, including their bodies', async () => {
    const timers: AbortController[] = [];
    const deadlines = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const timer = new AbortController();
      timers.push(timer);
      return timer.signal;
    });
    try {
      const requests: (AbortSignal | null | undefined)[] = [];
      const bins = new Binaries(binDir, {
        fetchImpl: async (url, options) => {
          requests.push(options?.signal);
          return fetchStub(url, options);
        },
        versionOf: async name => versions[name],
        aria2Sha256: sha(ARIA_ZIP),
      });
      await bins.updateComponents();
      expect(requests).toHaveLength(5);
      expect(requests.every(signal => signal instanceof AbortSignal)).toBe(true);
      expect(deadlines.mock.calls.map(([ms]) => ms)).toEqual([900_000, 30_000, 900_000, 30_000, 900_000]);
      // Each fetch combines its own timeout with the shared quit signal.
      timers.forEach((timer, i) => {
        expect(requests[i]?.aborted).toBe(false);
        timer.abort();
        expect(requests[i]?.aborted).toBe(true);
      });
    } finally {
      deadlines.mockRestore();
    }
  });

  it('aborts a stalled transfer on quit and drains staging before shutdown resolves', async () => {
    await make().ensureAll(() => undefined);
    let requests = 0;
    const bins = new Binaries(binDir, {
      versionOf: async name => versions[name],
      fetchImpl: async (_url, options) => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          requests++;
          options?.signal?.addEventListener('abort', () => controller.error(new Error('quit')));
          controller.enqueue(new Uint8Array([1, 2, 3]));
        },
      })),
    });
    const tasks = Promise.allSettled([bins.updateComponents(), bins.updateYtDlp()]);
    await waitFor(() => leftovers().length === 1 && requests === 1);
    await bins.shutdown();
    expect(leftovers()).toEqual([]);
    expect((await tasks).map(r => r.status)).toEqual(['rejected', 'rejected']);
    expect(requests).toBe(1);
    expect(readFileSync(bins.path('yt-dlp'))).toEqual(YT);
    await expect(bins.ensureAll(() => undefined)).rejects.toThrow();
  });

  it('keeps the working executable when a body stalls past the asset deadline', async () => {
    await make().ensureAll(() => undefined);
    const expired = new AbortController();
    const deadline = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(expired.signal);
    try {
      const bins = new Binaries(binDir, {
        versionOf: async name => versions[name],
        fetchImpl: async (_url, options) => new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            options?.signal?.addEventListener('abort', () => controller.error(new Error('timeout')));
            controller.enqueue(new Uint8Array([1, 2, 3]));
            setImmediate(() => expired.abort());
          },
        })),
      });
      await expect(bins.updateComponents()).rejects.toThrow(/connection was lost/);
      expect(readFileSync(bins.path('yt-dlp'))).toEqual(YT);
      expect(leftovers()).toEqual([]);
    } finally {
      deadline.mockRestore();
    }
  });

  it('does not replace a working FFmpeg if the new archive fails verification', async () => {
    const bins = maintenance();
    await bins.ensureAll(() => undefined);
    served.set(SOURCES.ffmpeg.url, Buffer.from('corrupt zip'));
    await expect(bins.updateComponents()).rejects.toThrow(ChecksumMismatch);
    expect(readFileSync(bins.path('ffmpeg'), 'utf8')).toBe('ffmpeg binary');
    expect(leftovers()).toEqual([]);
  });

  it('rejects a replacement of unknown age and preserves the original FFmpeg', async () => {
    const bins = maintenance({ ...versions, ffmpeg: 'ffmpeg version 8.0' });
    await bins.ensureAll(() => undefined);
    writeFileSync(bins.path('ffmpeg'), 'other build');
    await expect(bins.updateComponents()).rejects.toThrow(/cannot compare/);
    expect(readFileSync(bins.path('ffmpeg'), 'utf8')).toBe('other build');
    expect(leftovers()).toEqual([]);
  });

  it('never installs an unverified pinned archive during maintenance', async () => {
    const bins = new Binaries(binDir, { fetchImpl: fetchStub, versionOf: async name => versions[name] });
    await expect(bins.updateComponents()).rejects.toThrow(ChecksumMismatch);
    expect(existsSync(bins.path('aria2c'))).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it('rejects tampered assets before executing them and serializes with other installs', async () => {
    await make().ensureAll(() => undefined);
    const checked: string[] = [];
    const bins = new Binaries(binDir, { fetchImpl: fetchStub, versionOf: async (name, path) => {
      checked.push(path);
      return versions[name];
    } });
    fetched = [];
    const release = holdUrl(ytSums());
    served.set(ytAsset(), Buffer.from('tampered'));
    const update = bins.updateComponents();
    await waitFor(() => fetched.includes(ytSums()));
    let finished = false;
    const next = bins.ensureAll(() => undefined).then(() => { finished = true; });
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(finished).toBe(false);
    release();
    await expect(update).rejects.toThrow(ChecksumMismatch);
    await next;
    expect(checked).toEqual([bins.path('yt-dlp')]);
    expect(readFileSync(bins.path('yt-dlp'))).toEqual(YT);
    expect(leftovers()).toEqual([]);
  });
});

describe('installed version working directory', () => {
  it('rejects a replaced work folder before the version process can run', async () => {
    mkdirSync(binDir);
    const get = createWorkFolder(dirname(binDir));
    const path = get();
    renameSync(path, path + '-old');
    mkdirSync(path);
    const bins = new Binaries(binDir, { getWorkFolder: get });
    writeFileSync(bins.path('yt-dlp'), 'inert');
    const exec = vi.mocked(execFile).mockReset().mockImplementation(() => { throw Error('unexpected exec'); });
    expect((await bins.status()).find(item => item.name === 'yt-dlp')?.version).toBeNull();
    expect(exec).not.toHaveBeenCalled();
  });

  it.each([undefined, '', 'parent'])('disables plugins only for yt-dlp with inherited value %s', async value => {
    vi.stubEnv('YTDLP_NO_PLUGINS', value);
    try {
      mkdirSync(binDir);
      const bins = new Binaries(binDir, { getWorkFolder: () => binDir });
      const names = ['yt-dlp', 'ffmpeg', 'aria2c'] as const;
      for (const name of names) writeFileSync(bins.path(name), 'inert');
      const seen = new Map<string, string | undefined>();
      vi.mocked(execFile).mockReset().mockImplementation(((path: string, _args: string[], opts: { env?: NodeJS.ProcessEnv }, cb: (err: null, stdout: string) => void) => {
        seen.set(path, (opts.env ?? process.env).YTDLP_NO_PLUGINS);
        cb(null, 'ok');
      }) as typeof execFile);
      await bins.status();
      expect(seen).toEqual(new Map(names.map(name => [bins.path(name), name === 'yt-dlp' ? '1' : value])));
      expect(process.env.YTDLP_NO_PLUGINS).toBe(value);
    } finally { vi.unstubAllEnvs(); }
  });
  it.each([false, true])('checks each installed binary through execFile with getter failure=%s', async failed => {
    const cwd = mkdtempSync(join(dirname(binDir), 'ytdlp-work-'));
    mkdirSync(binDir);
    const getWorkFolder = vi.fn(() => {
      if (failed) throw Error('unavailable');
      return cwd;
    });
    const bins = new Binaries(binDir, { getWorkFolder });
    const names = ['yt-dlp', 'ffmpeg', 'aria2c'] as const;
    for (const name of names) writeFileSync(bins.path(name), 'inert');
    const exec = vi.mocked(execFile).mockReset();
    const fake = join(dirname(binDir), 'version.cjs');
    writeFileSync(fake, "if (process.cwd() !== process.argv[2]) process.exit(1); console.log('1.0'); console.log('second line');");
    const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process');
    exec.mockImplementation(((_path: string, args: string[], opts: object, cb: (err: Error | null, stdout: string) => void) =>
      actual.execFile(process.execPath, [fake, cwd, ...args], opts, cb)) as typeof execFile);
    expect(await bins.status()).toEqual(names.map(name => ({ name, installed: true, version: failed ? null : '1.0' })));
    expect(getWorkFolder).toHaveBeenCalledTimes(3);
    expect(exec.mock.calls.map(([path, args, opts]) => [path, args, opts])).toEqual(failed ? [] :
      names.map(name => [bins.path(name), [name === 'ffmpeg' ? '-version' : '--version'], expect.objectContaining({ cwd })]));
  });
});
