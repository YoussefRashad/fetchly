import { folderName } from '../../src/main/naming';
import * as folders from '../../src/main/reservedDir';
import { MediaEngine } from '../../src/main/engines/media';
import { GENERIC_FAILURE } from '../../src/main/appReason';
import { killThenSweep } from '../../src/main/logins/wiring';
import { cookie } from '../logins/fixtures';
import { usesYtdlp } from '../../src/main/jobs/queue';
import { createOneShot, oneShotSignIn } from '../../src/main/logins/oneShot';
import { FOLDER_NOT_FIXED, SIGN_IN_NOT_KEPT } from '../../src/main/extras';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { testScratch } from '../testScratch';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExtrasError, type Engine, type EngineEvent, type EngineListener, type RunExtras, type StartContext } from '../../src/main/engines/engine';
import { composeExtras, noSignIn } from '../../src/main/extras';
import { Queue, HEALTHY_GAP_MS, HEALTHY_RUN_MS, RETRY_DELAYS_MS, SAVE_RETRY_MS } from '../../src/main/jobs/queue';
import type { QueueAdd } from '../../src/main/jobs/queue';
import { Store } from '../../src/main/jobs/store';
import { parseSnapshotFile } from '../../src/main/jobs/validate';
import type { AddRequest, EntryReason, Group, Job, JobState, PlaylistEntry, Settings, Snapshot } from '../../src/shared/types';
import { makeJob, makeSettings, unfixedFolders } from '../helpers';

vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, lstatSync: vi.fn(fs.lstatSync), readdirSync: vi.fn(fs.readdirSync), existsSync: vi.fn(fs.existsSync), rmSync: vi.fn(fs.rmSync) };
});

/** What the fake engines and the fake store did, in order: 'start', 'stop' and 'save' (one entry per attempt). */
let log: string[];
/** While `on`, the fake store throws `message` instead of keeping the snapshot. */
let saveFails: { on: boolean; message: string };

class FakeEngine implements Engine {
  started: { job: Job; ctx: StartContext }[] = [];
  stopped: string[] = [];
  discarded: string[] = [];
  rateLimits: [string, number | null][] = [];
  /** While set, stop (and discard, which stops first) wait for it. */
  stopGate: Promise<void> | null = null;
  /** stop and discard reject for these jobs: the stop is not confirmed. */
  stopFails = new Set<string>();
  private listener: EngineListener = () => undefined;
  on(l: EngineListener): void {
    this.listener = l;
  }
  start(job: Job, ctx: StartContext): void {
    log.push('start');
    this.started.push({ job, ctx });
  }
  async stop(jobId: string): Promise<void> {
    log.push('stop');
    this.stopped.push(jobId);
    await this.confirmStop(jobId);
  }
  async discard(job: Job): Promise<void> {
    this.discarded.push(job.id);
    await this.confirmStop(job.id);
  }
  /** Records the call; aria2 confirms the limit. */
  async setRateLimit(jobId: string, bytesPerSec: number | null): Promise<boolean> {
    this.rateLimits.push([jobId, bytesPerSec]);
    return true;
  }
  emit(ev: EngineEvent): void {
    this.listener(ev);
  }
  private async confirmStop(jobId: string): Promise<void> {
    if (this.stopGate) await this.stopGate;
    if (this.stopFails.has(jobId)) throw new Error('the process did not end');
  }
}

interface Timer {
  fn: () => void;
  ms: number;
}

let dir: string;
let media: FakeEngine;
let file: FakeEngine;
let saves: Snapshot[];
let timers: Timer[];
let clock: number;
let wallOffset = 0;
let finished: { kind: 'job' | 'group'; title: string; failed: number; skipped: number }[];
let changes: number;

/** A queue on the fake engines and store, with no listener registered. */
function buildBare(
  settings: Partial<Settings> = {},
  initial: Snapshot = { jobs: [], groups: [] },
  straysCleared = true,
  extra: Partial<Pick<ConstructorParameters<typeof Queue>[0], 'markDownloaded' | 'extrasFor' | 'folderIdentity' | 'binDir'>> = {},
): Queue {
  const store = {
    saveSnapshot: (s: Snapshot) => {
      log.push('save');
      if (saveFails.on) throw new Error(saveFails.message);
      saves.push(structuredClone(s));
    },
  } as unknown as Store;
  return new Queue({
    store,
    media,
    file,
    initial,
    settings: makeSettings(settings),
    straysCleared,
    extrasFor: () => null,
    now: () => clock + wallOffset,
    elapsed: () => clock,
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    ...extra,
  });
}

function build(
  settings: Partial<Settings> = {},
  initial: Snapshot = { jobs: [], groups: [] },
  straysCleared = true,
  extra: Partial<Pick<ConstructorParameters<typeof Queue>[0], 'markDownloaded' | 'extrasFor' | 'folderIdentity' | 'binDir'>> = {},
): Queue {
  const queue = buildBare(settings, initial, straysCleared, extra);
  queue.onFinished((e) => finished.push(e));
  queue.onChanged(() => (changes += 1));
  return queue;
}

/** Runs and clears the pending timers with this delay. */
function fire(ms: number): void {
  const due = timers.filter((t) => t.ms === ms);
  timers = timers.filter((t) => t.ms !== ms);
  for (const t of due) t.fn();
}

function listed(where: string, title?: string): Map<string, string[]> {
  const paths = title === undefined ? [where] : [where, join(where, folderName(title))];
  return new Map(paths.map(path => [path, existsSync(path) ? readdirSync(path) : []]));
}

const video = (title = 'Talk', url = 'https://example.com/v'): QueueAdd => ({
  url, listings: listed(dir),
  probe: { kind: 'media', title, thumbnail: null, heights: [1080] },
  quality: { kind: 'max', height: 720 },
  subtitleLangs: [],
  dir,
  selectedIndexes: null,
  referer: null, userAgent: null, oneShotLogin: false,
});

const entries = (n: number, unavailable: number[] = []): PlaylistEntry[] =>
  Array.from({ length: n }, (_, i) => ({
    index: i + 1,
    url: `https://example.com/v/${i + 1}`,
    title: `Part ${i + 1}`,
    unavailable: unavailable.includes(i + 1),
    reason: unavailable.includes(i + 1) ? ('unavailable' as const) : null,
  }));

const playlist = (n: number, opts: { unavailable?: number[]; selected?: number[] | null; title?: string } = {}): QueueAdd => ({
  listings: listed(dir, opts.title ?? 'React: Course?'),
  url: 'https://example.com/list',
  probe: { kind: 'playlist', title: opts.title ?? 'React: Course?', entries: entries(n, opts.unavailable) },
  quality: { kind: 'best' },
  subtitleLangs: ['en'],
  dir,
  selectedIndexes: opts.selected ?? null,
  referer: null, userAgent: null, oneShotLogin: false,
});

const fileReq = (fileName = 'a.zip', resumable = true): QueueAdd => ({
  listings: listed(dir),
  url: 'https://example.com/a.zip',
  probe: { kind: 'file', fileName, size: 5000, resumable },
  quality: null,
  subtitleLangs: [],
  dir,
  selectedIndexes: null,
  referer: null, userAgent: null, oneShotLogin: false,
});

const states = (q: Queue) => q.snapshot().jobs.map((j) => j.state);
const jobAt = (q: Queue, i: number): Job => {
  const job = q.snapshot().jobs[i];
  if (!job) throw new Error(`no job at ${i}`);
  return job;
};
const progress = (jobId: string, bytesDone = 10): EngineEvent => ({ jobId, type: 'progress', bytesDone, bytesTotal: 100, speed: 5, eta: 18 });
const done = (jobId: string, fileName = 'x.mp4'): EngineEvent => ({ jobId, type: 'done', fileName, actualHeight: 720 });
const error = (jobId: string, reason: string, retryable: boolean, outcome: 'failed' | 'skipped' = 'failed'): EngineEvent => ({
  jobId,
  type: 'error',
  outcome,
  reason,
  retryable,
});
const tick = () => new Promise((r) => setTimeout(r, 0));

const OK = { ok: true, value: null } as const;
const PAUSE_NOT_CONFIRMED = 'Could not confirm that the download stopped. It is still listed as running; try again.';
const CANCEL_NOT_CONFIRMED = 'Could not confirm that the download stopped, so nothing was deleted. It is still in the list; try again.';
const CLOSING = 'Fetchly is closing';
const CUT_OFF =
  'This download was cut off and Fetchly could not check that its old process is gone. End yt-dlp, ffmpeg and aria2c in Task Manager, then choose "They are gone" in the banner, or restart Fetchly.';
/** What each failed verb answers (Task D, item 2): the English text of today and its code; none of these carries a detail. */
const PAUSE_FAILED = { ok: false, error: PAUSE_NOT_CONFIRMED, code: 'pauseNotConfirmed' };
const CANCEL_FAILED = { ok: false, error: CANCEL_NOT_CONFIRMED, code: 'cancelNotConfirmed' };
const CLOSING_FAILED = { ok: false, error: CLOSING, code: 'closing' };
const CUT_OFF_FAILED = { ok: false, error: CUT_OFF, code: 'cutOff' };
const DESTINATION_CONFLICT = {
  ok: false, code: 'destinationConflict',
  error: 'Another download uses the same file or its parts. Cancel the duplicate or remove it from the list without deleting the file.',
};
/** The save error a listener is told about when the store throws `reason`. */
const saveMessage = (reason: string): string => `could not save the download list: ${reason}`;
/** SAVE_RETRY_MS as the plan states it (OQ2); one spec checks the exported constant against it. */
const SAVE_RETRY = 60000;

/** Holds every stop and discard of `engine` until the returned function is called. */
function holdStops(engine: FakeEngine = media): () => void {
  let release: () => void = () => undefined;
  engine.stopGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return release;
}

/** The last save read back the way the stored list is read: null when the list would be set aside. */
const loadedLastSave = (): Snapshot | null => parseSnapshotFile(JSON.parse(JSON.stringify({ version: 1, ...saves.at(-1) })));
const ids = (q: Queue): string[] => q.snapshot().jobs.map((j) => j.id);
const groupAt = (q: Queue, i = 0): Group => {
  const group = q.snapshot().groups[i];
  if (!group) throw new Error(`no group at ${i}`);
  return group;
};
const saveAttempts = (): number => log.filter((entry) => entry === 'save').length;
/** Everything a save-state listener is told from now on (and at once), in order. */
function saveStates(q: Queue): (string | null)[] {
  const told: (string | null)[] = [];
  q.onSaveState((state) => {
    told.push(state);
  });
  return told;
}

beforeEach(() => {
  dir = testScratch('queue');
  log = [];
  saveFails = { on: false, message: 'disk full' };
  media = new FakeEngine();
  file = new FakeEngine();
  saves = [];
  timers = [];
  clock = 1_000_000;
  wallOffset = 0;
  finished = [];
  changes = 0;
});

describe('destination aliases', () => {
  function junction(): { real: string; alias: string } {
    const real = join(dir, 'real');
    const alias = join(dir, 'alias');
    mkdirSync(real);
    symlinkSync(real, alias, 'junction');
    return { real, alias };
  }

  it('bounds failed saves for playlist replacements through a junction without releasing old claims', async () => {
    const { real, alias } = junction();
    try {
      const q = build({ maxConcurrent: 1 });
      const list = (root: string) => ({
        ...playlist(20, { title: 'Course' }), dir: root, listings: listed(root, 'Course'),
      });
      q.add(list(real));
      const group = groupAt(q).id;
      await q.group(group, 'pause');
      saveFails.on = true;
      await q.group(group, 'cancel');
      log.length = 0;
      q.add(list(alias));
      expect(saveAttempts()).toBeLessThanOrEqual(2);
      expect(states(q)).toEqual(Array(20).fill('queued'));
      log.length = 0;
      q.add(fileReq());
      expect(saveAttempts()).toBeLessThanOrEqual(2);
      expect(file.started).toHaveLength(1);
      expect(media.started).toHaveLength(1);
      file.emit(done(jobAt(q, 20).id, 'a.zip'));
      saveFails.on = false;
      fire(SAVE_RETRY);
      expect(media.started.map(s => s.job.dir)).toEqual([join(real, 'Course'), join(alias, 'Course')]);
    } finally {
      unlinkSync(alias);
    }
  });

  const paused = (id: string, dir: string) => makeJob({
    id, dir, kind: 'file', quality: null, state: 'paused', interrupted: true, baseName: null, fileName: 'report.zip',
  });

  it('protects an absent file through a junction, even before recovery is confirmed', () => {
    const { real, alias } = junction();
    try {
      const q = build({}, { jobs: [paused('old', real)], groups: [] }, false);
      expect(q.reservesPath(join(alias, 'report.zip', 'child'))).toBe(true);
      q.add({ ...fileReq('report.zip'), dir: alias, listings: listed(alias) });
      expect(jobAt(q, 1).fileName).toBe('report (2).zip');
      q.add({ ...video('report'), dir: alias, listings: listed(alias) });
      expect(jobAt(q, 2).baseName).toBe('report (3)');
    } finally {
      unlinkSync(alias);
    }
  });

  it('protects playlist folders and their pending members through a junction', () => {
    const { real, alias } = junction();
    try {
      const q = build();
      q.add({ ...playlist(1, { title: 'Course' }), dir: real, listings: listed(real, 'Course') });
      q.add({ ...playlist(1, { title: 'Course' }), dir: alias, listings: listed(alias, 'Course') });
      expect(jobAt(q, 1).baseName).toBe(jobAt(q, 0).baseName + ' (2)');
      q.add({ ...video('Course'), dir: alias, listings: listed(alias) });
      expect(jobAt(q, 2).baseName).toBe('Course (2)');
    } finally {
      unlinkSync(alias);
    }
  });

  it('stops a recovered alias without discarding partial files held by another job', async () => {
    const { real, alias } = junction();
    try {
      const q = build({}, { jobs: [paused('old', real), paused('other', alias)], groups: [] });
      expect(await q.job('old', 'cancel')).toEqual(OK);
      expect(file.stopped).toEqual(['old']);
      expect(file.discarded).toEqual([]);
      expect(ids(q)).toEqual(['other']);
      expect(await q.job('other', 'cancel')).toEqual(OK);
      expect(file.discarded).toEqual(['other']);
    } finally {
      unlinkSync(alias);
    }
  });

  it('rechecks shared ownership after a junction changes during engine stop', async () => {
    const { alias } = junction();
    const other = join(dir, 'other');
    mkdirSync(other);
    const q = build({}, { jobs: [paused('old', alias), paused('other', other)], groups: [] }, true, {
      binDir: join(dir, 'bin'),
    });
    let release!: () => void;
    file.stopGate = new Promise<void>(resolve => { release = resolve; });
    const cancel = q.job('old', 'cancel');
    try {
      await tick();
      expect(file.stopped).toEqual(['old']);
      unlinkSync(alias);
      symlinkSync(other, alias, 'junction');
      release();
      expect(await cancel).toEqual(OK);
      expect(file.discarded).toEqual([]);
      expect(ids(q)).toEqual(['other']);
    } finally {
      release();
      unlinkSync(alias);
    }
  });

  it('prevents startup, resume and retry from writing another recovered claim', async () => {
    const { real, alias } = junction();
    try {
      const queued = makeJob({ ...paused('queued', real), state: 'queued', interrupted: false });
      const failed = makeJob({ ...paused('failed', alias), state: 'failed', interrupted: false });
      const q = build({}, { jobs: [queued, failed, paused('other', alias)], groups: [] });
      expect(states(q)).toEqual(['paused', 'failed', 'paused']);
      expect(await q.job('queued', 'resume')).toEqual(DESTINATION_CONFLICT);
      expect(await q.job('failed', 'retry')).toEqual(DESTINATION_CONFLICT);
      q.resumeAllPaused();
      await tick();
      expect(file.started).toHaveLength(0);
      await q.job('failed', 'remove');
      await q.job('queued', 'cancel');
      expect(await q.job('other', 'resume')).toEqual(OK);
      expect(file.started.map(({ job }) => job.id)).toEqual(['other']);
    } finally {
      unlinkSync(alias);
    }
  });

  it('refuses to delete an on-disk file also claimed by a recovered alias', async () => {
    const { real, alias } = junction();
    try {
      const finished = makeJob({ ...paused('finished', real), state: 'done', interrupted: false });
      const q = build({}, { jobs: [finished, paused('other', alias)], groups: [] });
      writeFileSync(join(real, 'report.zip'), 'owned');
      expect(await q.job('finished', 'removeWithFile')).toEqual(DESTINATION_CONFLICT);
      expect(readFileSync(join(real, 'report.zip'), 'utf8')).toBe('owned');
      expect(ids(q)).toEqual(['finished', 'other']);
    } finally {
      unlinkSync(alias);
    }
  });

  it('holds all recovered owners, including nested prefixes in either order, without holding unrelated siblings', () => {
    const { real, alias } = junction();
    try {
      const jobs = [
        makeJob({ dir: alias, baseName: 'clip.f137.part' }),
        makeJob({ dir: real, baseName: 'Clip' }),
        makeJob({ dir: real, baseName: 'CLIP.mp4' }),
        makeJob({ dir: real, baseName: 'clip' }),
        makeJob({ dir: real, baseName: 'clip', state: 'failed' }),
        makeJob({ dir, baseName: 'Clip' }),
        makeJob({ dir: alias, baseName: 'Clip2' }),
        makeJob({ dir: real, baseName: 'Clip2', state: 'skipped' }),
        makeJob({ dir: alias, baseName: 'S.part' }),
        makeJob({ dir: real, baseName: 'S.mp4' }),
        makeJob({ dir: real, baseName: 'σ' }),
        makeJob({ dir: alias, baseName: 'ς.part', state: 'failed' }),
        makeJob({ dir: alias, baseName: 'Media', state: 'paused' }),
        makeJob({ dir: real, baseName: 'Media.mkv' }),
      ];
      const q = build({ maxConcurrent: 1 }, { jobs, groups: [] });
      expect(states(q)).toEqual([
        'paused', 'paused', 'paused', 'paused', 'failed', 'probing', 'queued', 'skipped', 'queued', 'queued',
        'paused', 'failed', 'paused', 'paused',
      ]);
    } finally {
      unlinkSync(alias);
    }
  });
});

describe('adding', () => {
  it('adds a video as one queued media job with a fixed base name', () => {
    const q = build();
    q.add(video('What? A: B'));
    expect(jobAt(q, 0)).toMatchObject({
      kind: 'media',
      title: 'What? A: B',
      baseName: 'What A B',
      groupId: null,
      index: null,
      quality: { kind: 'max', height: 720 },
      dir,
    });
  });

  it('gives the same video added twice two different base names', () => {
    const q = build();
    q.add(video('Talk'));
    q.add(video('talk'));
    expect(q.snapshot().jobs.map((j) => j.baseName)).toEqual(['Talk', 'talk (2)']);
  });

  it('adds a playlist as a group in its own folder with numbered items', () => {
    const q = build();
    q.add(playlist(12));
    const { groups, jobs } = q.snapshot();
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ title: 'React: Course?', dir: join(dir, 'React Course') });
    expect(jobs).toHaveLength(12);
    expect(jobs[2]).toMatchObject({
      groupId: groups[0]?.id,
      index: 3,
      baseName: '03 - Part 3',
      dir: join(dir, 'React Course'),
      url: 'https://example.com/v/3',
      subtitleLangs: ['en'],
    });
  });

  it('pads item numbers to the size of the whole playlist, not the selection', () => {
    const q = build();
    q.add(playlist(120, { selected: [7] }));
    expect(jobAt(q, 0)).toMatchObject({ index: 7, baseName: '007 - Part 7' });
  });

  it('adds only the selected items', () => {
    const q = build();
    q.add(playlist(5, { selected: [2, 4] }));
    expect(q.snapshot().jobs.map((j) => j.index)).toEqual([2, 4]);
  });

  it('shows unavailable items as skipped from the start', () => {
    const q = build();
    q.add(playlist(4, { unavailable: [2], selected: [1, 3, 4] }));
    expect(states(q)).toEqual(['probing', 'skipped', 'probing', 'probing']);
    expect(jobAt(q, 1)).toMatchObject({ reason: 'unavailable', index: 2 });

    // B15: each placeholder keeps the reason its entry gave.
    const reasons: EntryReason[] = ['private', 'removed', 'unavailable'];
    const q2 = build();
    q2.add({
      ...playlist(4),
      listings: listed(dir, 'Reasons'),
      probe: {
        kind: 'playlist',
        title: 'Reasons',
        entries: [
          { index: 1, url: 'https://example.com/v/1', title: 'Fine', unavailable: false, reason: null },
          ...reasons.map((reason, i) => ({ index: i + 2, url: '', title: `Gone ${i + 2}`, unavailable: true, reason })),
        ],
      },
    });
    expect(states(q2)).toEqual(['probing', 'skipped', 'skipped', 'skipped']);
    expect(q2.snapshot().jobs.map((j) => j.reason)).toEqual([null, 'private', 'removed', 'unavailable']);
    expect(loadedLastSave()).not.toBeNull();
  });

  it('gives a placeholder whose entry names no reason the reason "unavailable", and a listed item no reason at all', () => {
    const q = build();
    q.add({
      ...playlist(3),
      listings: listed(dir, 'Odd'),
      probe: {
        kind: 'playlist',
        title: 'Odd',
        entries: [
          { index: 1, url: '', title: 'No reason given', unavailable: true, reason: null },
          // Inconsistent entry: a reason on an item that can be downloaded. The job is not skipped, so it has none.
          { index: 2, url: 'https://example.com/v/2', title: 'Has a reason', unavailable: false, reason: 'private' },
        ],
      },
    });
    expect(q.snapshot().jobs.map((j) => [j.state, j.reason])).toEqual([
      ['skipped', 'unavailable'],
      ['probing', null],
    ]);
  });

  it('adds a file job with its size and resume support', () => {
    const q = build();
    q.add(fileReq('a.zip', false));
    expect(jobAt(q, 0)).toMatchObject({ kind: 'file', fileName: 'a.zip', baseName: null, quality: null, bytesTotal: 5000, resumable: false });
    expect(file.started).toHaveLength(1);
    expect(media.started).toHaveLength(0);
  });

  it('gives two downloads of the same file different names', () => {
    const q = build();
    q.add(fileReq());
    q.add(fileReq());
    expect(q.snapshot().jobs.map((j) => j.fileName)).toEqual(['a.zip', 'a (2).zip']);
  });

  it('does not reuse the name of a file already on disk', () => {
    writeFileSync(join(dir, 'A.ZIP'), 'existing');
    const q = build();
    q.add(fileReq());
    expect(jobAt(q, 0).fileName).toBe('a (2).zip');
  });
});

/**
 * M1 (A3, plan 3.2): Queue.add writes referer, userAgent and oneShotLogin on a file job, a media job and every
 * playlist item. Group items inherit referer and userAgent and always get oneShotLogin false (A3-Q6). The values
 * are stored as given (the route and ipc check them); an A3 caller passes oneShotLogin false.
 */
describe('adding: referer, userAgent and oneShotLogin (A3, M1)', () => {
  /** Whatever Queue.add takes once M1 is in; AddRequest before it. */
  type QueueAddArg = Parameters<Queue['add']>[0];
  interface Fields {
    referer: string | null;
    userAgent: string | null;
    oneShotLogin: boolean;
  }
  const R = 'https://a.example/p/q';
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/158.0.0.0 Safari/537.36';
  const SET: Fields = { referer: R, userAgent: UA, oneShotLogin: false };
  const NEUTRAL: Fields = { referer: null, userAgent: null, oneShotLogin: false };
  const NEW_KEYS = ['referer', 'userAgent', 'oneShotLogin'] as const;
  const withFields = (req: Omit<AddRequest, 'folderChoice'>, fields: Fields): QueueAddArg => ({
    ...req, ...fields, listings: listed(req.dir, req.probe.kind === 'playlist' ? req.probe.title : undefined),
  });
  const members = (q: Queue): Job[] => q.snapshot().jobs.filter((j) => j.groupId !== null);

  describe('a media job', () => {
    it('writes the Referer, the User-Agent and oneShotLogin false', () => {
      const q = build();
      q.add(withFields(video(), SET));
      expect(jobAt(q, 0)).toMatchObject({ kind: 'media', ...SET });
    });

    it('writes null, null and false when that is what it is given', () => {
      const q = build();
      q.add(withFields(video(), NEUTRAL));
      expect(jobAt(q, 0)).toMatchObject(NEUTRAL);
      for (const key of NEW_KEYS) expect(Object.hasOwn(jobAt(q, 0), key), key).toBe(true);
    });

    it('stores oneShotLogin true as given on a lone job (the caller decides; A3 itself passes false)', () => {
      const q = build();
      q.add(withFields(video(), { ...SET, oneShotLogin: true }));
      expect(jobAt(q, 0).oneShotLogin).toBe(true);
    });

    it('stores each of the three under its own name', () => {
      const q = build();
      q.add(withFields(video(), { referer: R, userAgent: 'Some Agent/1.0', oneShotLogin: true }));
      expect(jobAt(q, 0)).toMatchObject({ referer: R, userAgent: 'Some Agent/1.0', oneShotLogin: true });
    });

    it('hands the engine a job that holds them', () => {
      const q = build();
      q.add(withFields(video(), SET));
      expect(media.started[0]?.job).toMatchObject({ kind: 'media', ...SET });
      expect(jobAt(q, 0).state).toBe('probing');
    });
  });

  describe('a file job', () => {
    it('writes the Referer, the User-Agent and oneShotLogin false', () => {
      const q = build();
      q.add(withFields(fileReq(), SET));
      expect(jobAt(q, 0)).toMatchObject({ kind: 'file', ...SET });
    });

    it('writes null, null and false when that is what it is given', () => {
      const q = build();
      q.add(withFields(fileReq(), NEUTRAL));
      expect(jobAt(q, 0)).toMatchObject({ kind: 'file', ...NEUTRAL });
      for (const key of NEW_KEYS) expect(Object.hasOwn(jobAt(q, 0), key), key).toBe(true);
    });

    it('stores oneShotLogin true as given on a lone file job', () => {
      const q = build();
      q.add(withFields(fileReq(), { ...SET, oneShotLogin: true }));
      expect(jobAt(q, 0).oneShotLogin).toBe(true);
    });

    it('hands the engine a job that holds them', () => {
      const q = build();
      q.add(withFields(fileReq(), SET));
      expect(file.started[0]?.job).toMatchObject({ kind: 'file', ...SET });
    });
  });

  describe('a playlist', () => {
    it('gives every item the Referer and the User-Agent of the request, and oneShotLogin false', () => {
      const q = build({ maxConcurrent: 8 });
      q.add(withFields(playlist(5), SET));
      expect(members(q)).toHaveLength(5);
      for (const job of members(q)) expect(job, `item ${job.index}`).toMatchObject(SET);
    });

    it('never gives a group item oneShotLogin true, whatever the request says', () => {
      const q = build({ maxConcurrent: 8 });
      q.add(withFields(playlist(5), { ...SET, oneShotLogin: true }));
      expect(members(q)).toHaveLength(5);
      for (const job of members(q)) expect(job.oneShotLogin, `item ${job.index}`).toBe(false);
    });

    it('gives the skipped placeholders the same, so every item of the group is alike', () => {
      const q = build({ maxConcurrent: 8 });
      q.add(withFields(playlist(4, { unavailable: [2, 4] }), { ...SET, oneShotLogin: true }));
      const items = members(q);
      expect(items.map((j) => j.state)).toEqual(['probing', 'skipped', 'probing', 'skipped']);
      for (const job of items) expect(job, `item ${job.index}`).toMatchObject({ referer: R, userAgent: UA, oneShotLogin: false });
    });

    it('does so for a selection of some items too', () => {
      const q = build({ maxConcurrent: 8 });
      q.add(withFields(playlist(6, { selected: [2, 5], unavailable: [3] }), { ...SET, oneShotLogin: true }));
      expect(members(q).map((j) => j.index)).toEqual([2, 3, 5]);
      for (const job of members(q)) expect(job, `item ${job.index}`).toMatchObject({ referer: R, userAgent: UA, oneShotLogin: false });
    });

    it('inherits null Referer and null User-Agent as null', () => {
      const q = build({ maxConcurrent: 8 });
      q.add(withFields(playlist(3), NEUTRAL));
      for (const job of members(q)) expect(job, `item ${job.index}`).toMatchObject(NEUTRAL);
    });

    it('inherits a Referer without a User-Agent, and the reverse, each alone', () => {
      const q = build({ maxConcurrent: 8 });
      q.add(withFields(playlist(2), { referer: R, userAgent: null, oneShotLogin: false }));
      q.add(withFields(playlist(2, { title: 'Other' }), { referer: null, userAgent: UA, oneShotLogin: false }));
      expect(members(q).map((j) => [j.referer, j.userAgent])).toEqual([
        [R, null],
        [R, null],
        [null, UA],
        [null, UA],
      ]);
    });

    it('hands the engine items that hold them', () => {
      const q = build({ maxConcurrent: 8 });
      q.add(withFields(playlist(3), { ...SET, oneShotLogin: true }));
      expect(media.started).toHaveLength(3);
      for (const { job } of media.started) expect(job).toMatchObject(SET);
    });

    it('leaves the group itself with its own five fields', () => {
      const q = build();
      q.add(withFields(playlist(3), { ...SET, oneShotLogin: true }));
      expect(Object.keys(groupAt(q)).sort()).toEqual(['createdAt', 'dir', 'id', 'title', 'url']);
    });
  });

  describe('no group item has oneShotLogin true, across adds', () => {
    it('a lone job with oneShotLogin true keeps it, and the playlist added after it still gets false', () => {
      const q = build({ maxConcurrent: 8 });
      q.add(withFields(video('Lone'), { ...SET, oneShotLogin: true }));
      q.add(withFields(playlist(3), { ...SET, oneShotLogin: true }));
      const { jobs } = q.snapshot();
      expect(jobs[0]).toMatchObject({ groupId: null, oneShotLogin: true });
      expect(jobs.filter((j) => j.groupId !== null).map((j) => j.oneShotLogin)).toEqual([false, false, false]);
    });

    it('a lone job added after a playlist is not changed by it', () => {
      const q = build({ maxConcurrent: 8 });
      q.add(withFields(playlist(2), { ...SET, oneShotLogin: true }));
      q.add(withFields(fileReq(), { referer: null, userAgent: null, oneShotLogin: true }));
      const jobs = q.snapshot().jobs;
      expect(jobs.map((j) => [j.groupId === null ? 'lone' : 'group', j.oneShotLogin])).toEqual([
        ['group', false],
        ['group', false],
        ['lone', true],
      ]);
    });
  });

  describe('the list on disk', () => {
    it('saves the three fields of every job and the saved list loads again to the same jobs', () => {
      const q = build({ maxConcurrent: 8 });
      q.add(withFields(video(), SET));
      q.add(withFields(fileReq(), { ...SET, oneShotLogin: true }));
      q.add(withFields(playlist(3, { unavailable: [2] }), { ...SET, oneShotLogin: true }));
      const last = saves.at(-1);
      expect(last?.jobs).toHaveLength(5);
      for (const job of last?.jobs ?? []) {
        for (const key of NEW_KEYS) expect(Object.hasOwn(job, key), `${job.id} ${key}`).toBe(true);
      }
      expect(loadedLastSave()).not.toBeNull();
      expect(loadedLastSave()?.jobs).toEqual(q.snapshot().jobs);
    });

    it('saves null, null and false for a job added with them', () => {
      const q = build();
      q.add(withFields(video(), NEUTRAL));
      expect(loadedLastSave()?.jobs[0]).toMatchObject(NEUTRAL);
    });
  });

  describe('a job keeps the three fields through its life', () => {
    it('through progress, pause, resume and a retry wait', async () => {
      const q = build();
      q.add(withFields(video(), { ...SET, oneShotLogin: true }));
      const id = jobAt(q, 0).id;
      const holds = (): void => expect(jobAt(q, 0), jobAt(q, 0).state).toMatchObject({ ...SET, oneShotLogin: true });

      media.emit(progress(id));
      holds();
      expect(await q.job(id, 'pause')).toEqual(OK);
      holds();
      expect(await q.job(id, 'resume')).toEqual(OK);
      holds();
      media.emit(error(id, 'connection reset', true));
      expect(jobAt(q, 0).state).toBe('queued');
      holds();
      fire(RETRY_DELAYS_MS[0] as number);
      holds();
      expect(media.started.at(-1)?.job).toMatchObject({ ...SET, oneShotLogin: true });
      expect(loadedLastSave()?.jobs[0]).toMatchObject({ ...SET, oneShotLogin: true });
    });
  });
});

describe('scheduling', () => {
  it('runs at most maxConcurrent jobs across all groups', () => {
    const q = build({ maxConcurrent: 3 });
    q.add(playlist(3, { title: 'A' }));
    q.add(playlist(2, { title: 'B' }));
    expect(states(q)).toEqual(['probing', 'probing', 'probing', 'queued', 'queued']);
    expect(media.started).toHaveLength(3);
  });

  it('starts the next job when one finishes', () => {
    const q = build({ maxConcurrent: 3 });
    q.add(playlist(5));
    media.emit(done(jobAt(q, 0).id));
    expect(states(q)).toEqual(['done', 'probing', 'probing', 'probing', 'queued']);
  });

  it('moves a job to downloading on its first progress and records the numbers', () => {
    const q = build();
    q.add(video());
    media.emit(progress(jobAt(q, 0).id, 40));
    expect(jobAt(q, 0)).toMatchObject({ state: 'downloading', bytesDone: 40, bytesTotal: 100, speed: 5, eta: 18 });
  });

  it('follows merging and done, recording the file', () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit(progress(id));
    media.emit({ jobId: id, type: 'merging' });
    media.emit({ jobId: id, type: 'merging' });
    expect(jobAt(q, 0).state).toBe('merging');
    media.emit({ jobId: id, type: 'done', fileName: 'Talk.mp4', actualHeight: 720, finalBytes: 9876 });
    expect(jobAt(q, 0)).toMatchObject({ state: 'done', fileName: 'Talk.mp4', actualHeight: 720, finalBytes: 9876 });
    expect(loadedLastSave()?.jobs[0]).toMatchObject({ finalBytes: 9876 });
  });

  describe('marking finished downloads as from the internet', () => {
    it('marks the finished file with its full path and link, before the window hears it is done', () => {
      const marks: [string, string, string][] = [];
      let queue: Queue | null = null;
      const q = buildBare({}, undefined, true, {
        markDownloaded: (path, url) => void marks.push([path, url, queue?.snapshot().jobs[0]?.state ?? 'none']),
      });
      queue = q;
      q.add(fileReq('setup.exe'));
      const id = jobAt(q, 0).id;
      file.emit(progress(id));
      file.emit(done(id, 'setup.exe'));
      // The job was still listed as downloading while the mark was written.
      expect(marks).toEqual([[join(dir, 'setup.exe'), 'https://example.com/a.zip', 'downloading']]);
      expect(jobAt(q, 0).state).toBe('done');
    });

    it('marks a finished video in its playlist folder', () => {
      const marks: string[] = [];
      const q = buildBare({ maxConcurrent: 1 }, undefined, true, { markDownloaded: (path) => void marks.push(path) });
      q.add(playlist(1));
      const job = jobAt(q, 0);
      media.emit(done(job.id, '01 - Part 1.mp4'));
      expect(marks).toEqual([join(job.dir, '01 - Part 1.mp4')]);
    });

    it('still finishes the download when the mark cannot be written', () => {
      const q = buildBare({}, undefined, true, {
        markDownloaded: () => {
          throw new Error('EINVAL');
        },
      });
      q.add(video());
      media.emit(done(jobAt(q, 0).id, 'Talk.mp4'));
      expect(jobAt(q, 0)).toMatchObject({ state: 'done', fileName: 'Talk.mp4' });
    });

    it('marks nothing for a download that failed or finished without a usable file', () => {
      const marks: string[] = [];
      const q = buildBare({}, undefined, true, { markDownloaded: (path) => void marks.push(path) });
      q.add(video('One'));
      q.add(video('Two'));
      media.emit(error(jobAt(q, 0).id, 'gone', false));
      media.emit({ jobId: jobAt(q, 1).id, type: 'done', fileName: ' . ', actualHeight: null });
      expect(states(q)).toEqual(['failed', 'failed']);
      expect(marks).toEqual([]);
    });
  });

  it('splits the speed limit between the slots, the same share for a video and a file', () => {
    const q = build({ speedLimitKbps: 900, maxConcurrent: 3 });
    q.add(video());
    q.add(fileReq());
    expect(media.started[0]?.ctx.rateLimitBytes).toBe(307200);
    expect(file.started[0]?.ctx.rateLimitBytes).toBe(307200);
  });

  it('starts both kinds unlimited when there is no speed limit', () => {
    const q = build({ speedLimitKbps: 0 });
    q.add(video());
    q.add(fileReq());
    expect(media.started[0]?.ctx.rateLimitBytes).toBeNull();
    expect(file.started[0]?.ctx.rateLimitBytes).toBeNull();
  });

  it('applies new settings: more slots start the jobs that were waiting', () => {
    const q = build({ maxConcurrent: 1 });
    q.add(playlist(3));
    expect(media.started).toHaveLength(1);
    q.setSettings(makeSettings({ maxConcurrent: 3 }));
    expect(media.started).toHaveLength(3);
    expect(states(q)).toEqual(['probing', 'probing', 'probing']);
  });

  it('lowering the slot count kills nothing and starts nothing until below the new limit', () => {
    const q = build({ maxConcurrent: 3 });
    q.add(playlist(5));
    q.setSettings(makeSettings({ maxConcurrent: 1 }));
    expect(media.stopped).toEqual([]);
    media.emit(done(jobAt(q, 0).id));
    media.emit(done(jobAt(q, 1).id));
    expect(media.started).toHaveLength(3);
    media.emit(done(jobAt(q, 2).id));
    expect(media.started).toHaveLength(4);
  });

  it('ignores an engine event for a job that is not running', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    await q.job(id, 'pause');
    media.emit(progress(id));
    media.emit(done(id));
    media.emit(done('unknown-id'));
    expect(jobAt(q, 0).state).toBe('paused');
  });
});

describe('pause and resume', () => {
  it('pausing an active job stops its engine, frees the slot and starts the next', async () => {
    const q = build({ maxConcurrent: 1 });
    q.add(playlist(2));
    const first = jobAt(q, 0).id;
    media.emit(progress(first));
    await q.job(first, 'pause');
    expect(media.stopped).toEqual([first]);
    expect(states(q)).toEqual(['paused', 'probing']);
    expect(jobAt(q, 0)).toMatchObject({ bytesDone: 10, speed: 0 });
  });

  it('resume queues the job instead of starting it past the limit', async () => {
    const q = build({ maxConcurrent: 1 });
    q.add(playlist(2));
    const first = jobAt(q, 0).id;
    await q.job(first, 'pause');
    await q.job(first, 'resume');
    expect(states(q)).toEqual(['queued', 'probing']);
  });

  it('a resumed job starts again when a slot is free', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    await q.job(id, 'pause');
    await q.job(id, 'resume');
    expect(jobAt(q, 0).state).toBe('probing');
    expect(media.started).toHaveLength(2);
  });

  it('pausing a queued job does not touch the engine', async () => {
    const q = build({ maxConcurrent: 1 });
    q.add(playlist(2));
    await q.job(jobAt(q, 1).id, 'pause');
    expect(media.stopped).toEqual([]);
    expect(states(q)).toEqual(['probing', 'paused']);
  });

  it('ignores a verb that does not apply instead of throwing', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit(done(id));
    await q.job(id, 'pause');
    await q.job(id, 'resume');
    await q.job(id, 'retry');
    await q.job('unknown-id', 'pause');
    expect(jobAt(q, 0).state).toBe('done');
  });

  it('resumeAllPaused queues every paused job', async () => {
    const paused = (id: string): Job => ({ ...structuredClone(seed), id, baseName: id, state: 'paused' });
    const seedQueue = build();
    seedQueue.add(video());
    const seed = jobAt(seedQueue, 0);
    media = new FakeEngine();
    const q = build({ maxConcurrent: 1 }, { jobs: [paused('a'), paused('b')], groups: [] });
    expect(media.started).toHaveLength(0);
    q.resumeAllPaused();
    await tick(); // a verb starts on a later microtask
    expect(states(q)).toEqual(['probing', 'queued']);
  });

  it('pauseAll stops everything that is running or waiting', async () => {
    const q = build({ maxConcurrent: 1 });
    q.add(playlist(3));
    await q.pauseAll();
    expect(states(q)).toEqual(['paused', 'paused', 'paused']);
    expect(media.stopped).toHaveLength(1);
  });
});

describe('failures', () => {
  it('retries a retryable failure after a delay, without holding a slot', () => {
    const q = build({ maxConcurrent: 1 });
    q.add(playlist(2));
    const first = jobAt(q, 0).id;
    media.emit(error(first, 'HTTP Error 503', true));
    expect(jobAt(q, 0)).toMatchObject({ state: 'queued', reason: 'retrying (1/3)', attempts: 1 });
    expect(jobAt(q, 1).state).toBe('probing'); // the slot went to the next job
    expect(timers.map((t) => t.ms)).toContain(5000);
    media.emit(done(jobAt(q, 1).id));
    expect(jobAt(q, 0).state).toBe('queued'); // still waiting for its delay
    fire(5000);
    expect(jobAt(q, 0).state).toBe('probing');
  });

  it('uses growing delays and gives up after the third retry', () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    for (const delay of RETRY_DELAYS_MS) {
      media.emit(error(id, 'HTTP Error 503', true));
      expect(timers.map((t) => t.ms)).toContain(delay);
      fire(delay);
    }
    expect(RETRY_DELAYS_MS).toEqual([5000, 20000, 60000]);
    media.emit(error(id, 'HTTP Error 503', true));
    expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: 'HTTP Error 503', attempts: 3 });
    expect(media.started).toHaveLength(4);
  });

  it.each(['disk full', 'cannot write to folder', 'login required'])('fails at once on "%s"', (reason) => {
    const q = build();
    q.add(video());
    media.emit(error(jobAt(q, 0).id, reason, false));
    expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason });
    expect(timers.filter((t) => t.ms >= 5000)).toEqual([]);
  });

  it('a skipped item does not stop its siblings', () => {
    const q = build();
    q.add(playlist(3));
    media.emit(error(jobAt(q, 0).id, 'private', false, 'skipped'));
    expect(states(q)).toEqual(['skipped', 'probing', 'probing']);
    expect(jobAt(q, 0).reason).toBe('private');
  });

  it('pausing a job that waits for its retry cancels the retry', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit(error(id, 'HTTP Error 503', true));
    await q.job(id, 'pause');
    fire(5000);
    expect(jobAt(q, 0).state).toBe('paused');
    expect(media.started).toHaveLength(1);
  });

  it('manual retry of a failed job starts it afresh', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit(error(id, 'disk full', false));
    await q.job(id, 'retry');
    expect(jobAt(q, 0)).toMatchObject({ state: 'probing', reason: null, attempts: 0 });
  });
});

describe('automatic retries come back', () => {
  /** Puts the job on its last automatic retry, running again. */
  const spend = (id: string, engine: typeof media) => {
    for (const delay of RETRY_DELAYS_MS) {
      engine.emit(error(id, 'HTTP Error 503', true));
      fire(delay);
    }
    expect(jobAt(q, 0)).toMatchObject({ state: 'probing', attempts: 3 });
  };
  /** Byte counts that change every `step` ms for `total` ms. The first one only begins the run. */
  const run = (id: string, engine: typeof media, total: number, step = 30_000) => {
    let bytes = 1;
    engine.emit(progress(id, bytes));
    for (let at = step; at <= total; at += step) {
      clock += step;
      bytes += 1;
      engine.emit(progress(id, bytes));
    }
  };
  let q: Queue;
  let id: string;
  const start = (request: QueueAdd) => {
    q = build();
    q.add(request);
    id = jobAt(q, 0).id;
  };

  it('after a pause and a resume by hand', async () => {
    start(video());
    spend(id, media);
    await q.job(id, 'pause');
    await q.job(id, 'resume');
    media.emit(error(id, 'HTTP Error 503', true));
    expect(jobAt(q, 0)).toMatchObject({ state: 'queued', attempts: 1 });
  });

  it('after ten minutes of steady progress, and not one move earlier', () => {
    start(video());
    spend(id, media);
    run(id, media, HEALTHY_RUN_MS - 30_000);
    expect(jobAt(q, 0).attempts).toBe(3);
    clock += 30_000;
    media.emit(progress(id, 99));
    expect(jobAt(q, 0).attempts).toBe(0);
    media.emit(error(id, 'HTTP Error 503', true));
    expect(jobAt(q, 0)).toMatchObject({ state: 'queued', attempts: 1 });
  });

  it.each(['media', 'file'] as const)('exhausts retries when %s replays the same eleven minutes of bytes', async kind => {
    const engine = kind === 'media' ? media : file;
    start(kind === 'media' ? video() : fileReq());
    const delays: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      run(id, engine, 11 * 60_000);
      // A second yt-dlp stream may reset the displayed count just before failure.
      if (kind === 'media') engine.emit(progress(id, 0));
      engine.emit(error(id, 'HTTP Error 503', true));
      if (jobAt(q, 0).state === 'failed') break;
      const delay = timers.find(t => RETRY_DELAYS_MS.includes(t.ms))!.ms;
      delays.push(delay);
      fire(delay);
    }
    expect(delays).toEqual([5000, 20000, 60000]);
    expect(engine.started).toHaveLength(4);
    expect(jobAt(q, 0)).toMatchObject({ state: 'failed', attempts: 3, reason: 'HTTP Error 503' });
    expect(await q.job(id, 'retry')).toEqual(OK);
    expect(jobAt(q, 0)).toMatchObject({ state: 'probing', attempts: 0 });
  });

  it('counts only the time spent advancing past the previous peak after a replay', () => {
    start(video());
    media.emit(progress(id, 20));
    media.emit(progress(id, 0));
    spend(id, media);
    run(id, media, HEALTHY_RUN_MS); // only the final count (21) is new
    expect(jobAt(q, 0).attempts).toBe(3);
    expect(jobAt(q, 0).bytesDone).toBe(21);
    for (let bytes = 22; bytes <= 41; bytes += 1) {
      clock += 30_000;
      media.emit(progress(id, bytes));
    }
    expect(jobAt(q, 0).attempts).toBe(0);
  });

  it('does not replenish retries when a recovered job only replays previously saved bytes', () => {
    const job = makeJob({ dir, state: 'queued', bytesDone: 23, attempts: 3 });
    q = build({}, { jobs: [job], groups: [] });
    run(job.id, media, 11 * 60_000);
    expect(jobAt(q, 0).attempts).toBe(3);
  });

  it('retains the byte peak through a speed restart', async () => {
    start(video());
    spend(id, media);
    media.emit(progress(id, 23));
    media.emit(progress(id, 0));
    q.setSettings(makeSettings({ speedLimitKbps: 300 }));
    await tick();
    expect(media.stopped).toEqual([id]);
    expect(media.started).toHaveLength(5);
    run(id, media, 11 * 60_000);
    expect(jobAt(q, 0).attempts).toBe(3);
  });

  it('breaks a healthy run when the counter goes backwards even briefly', () => {
    start(video());
    spend(id, media);
    run(id, media, HEALTHY_RUN_MS - 30_000);
    media.emit(progress(id, 0));
    expect(jobAt(q, 0).bytesDone).toBe(0);
    clock += 30_000;
    media.emit(progress(id, 21));
    expect(jobAt(q, 0).attempts).toBe(3);
  });

  it('measures a healthy run independently of wall clock changes', () => {
    start(video());
    spend(id, media);
    run(id, media, HEALTHY_RUN_MS - 60_000);
    wallOffset += 3_600_000;
    clock += 30_000;
    media.emit(progress(id, 97));
    expect(jobAt(q, 0).attempts).toBe(3);
    wallOffset -= 7_200_000;
    clock += 30_000;
    media.emit(progress(id, 99));
    expect(jobAt(q, 0).attempts).toBe(0);
  });

  it('not when the byte count stands still', () => {
    start(video());
    spend(id, media);
    for (let at = 0; at <= HEALTHY_RUN_MS * 2; at += 30_000) {
      clock += 30_000;
      media.emit(progress(id, 10));
    }
    expect(jobAt(q, 0).attempts).toBe(3);
  });

  it.each([[HEALTHY_GAP_MS, 0], [HEALTHY_GAP_MS + 1, 3]])('a gap of %d ms between two moves leaves %d attempts', (gap, attempts) => {
    start(video());
    spend(id, media);
    run(id, media, HEALTHY_RUN_MS - HEALTHY_GAP_MS);
    clock += gap;
    media.emit(progress(id, 99));
    expect(jobAt(q, 0).attempts).toBe(attempts);
  });

  it('time before a restart does not count', () => {
    start(video());
    run(id, media, HEALTHY_RUN_MS - 30_000);
    media.emit(error(id, 'HTTP Error 503', true));
    fire(RETRY_DELAYS_MS[0]!);
    run(id, media, 30_000);
    expect(jobAt(q, 0).attempts).toBe(1);
  });

  it('never by progress for a download that cannot resume: it restarts from zero and would go on for ever', () => {
    start(fileReq('a.zip', false));
    spend(id, file);
    run(id, file, HEALTHY_RUN_MS * 3);
    expect(jobAt(q, 0).attempts).toBe(3);
    file.emit(error(id, 'HTTP Error 503', true));
    expect(jobAt(q, 0).state).toBe('failed');
  });
});

describe('the byte count of a restart', () => {
  it.each([7, 0])('saves the verified file size %d even when the probe differs', finalBytes => {
    const q = build();
    q.add(fileReq('a.zip', false));
    file.emit({ jobId: jobAt(q, 0).id, type: 'done', fileName: 'a.zip', actualHeight: null, finalBytes });
    expect(loadedLastSave()?.jobs[0]).toMatchObject({ bytesDone: finalBytes, bytesTotal: finalBytes });
  });
  it.each([[true, 10], [false, 0]])('resumable %s: the engine gets %d', async (resumable, bytesDone) => {
    const q = build();
    q.add(fileReq('a.zip', resumable));
    const id = jobAt(q, 0).id;
    file.emit(progress(id, 10));
    await q.job(id, 'pause');
    expect(jobAt(q, 0).bytesDone).toBe(10);
    await q.job(id, 'resume');
    expect(jobAt(q, 0)).toMatchObject({ state: 'probing', bytesDone });
    expect(file.started.at(-1)?.job).toMatchObject({ bytesDone });
    expect(loadedLastSave()?.jobs[0]?.bytesDone).toBe(bytesDone);
  });
});

describe('retryFailed', () => {
  it('retries 1000 failures across standalone and playlist rows with one save even on a double click', async () => {
    const jobs = Array.from({ length: 1000 }, (_, i) => makeJob({
      dir, id: 'f' + i, baseName: 'name' + i, state: 'failed', attempts: 2,
      groupId: i % 2 ? 'g' : null, index: i % 2 ? i : null,
    }));
    jobs.push(makeJob({ dir, baseName: 'paused', state: 'paused' }), makeJob({ dir, baseName: 'done', state: 'done' }));
    const q = build({ maxConcurrent: 1 }, {
      jobs, groups: [{ id: 'g', title: 'g', createdAt: 1, url: 'https://example.com/g', dir }],
    });
    q.add(fileReq()); // keep the only slot occupied so starts cannot add more saves
    saves.length = changes = 0;
    expect(await Promise.all([q.retryFailed(), q.retryFailed()])).toEqual([OK, OK]);
    expect(states(q).slice(0, 1000)).toEqual(Array(1000).fill('queued'));
    expect(states(q).slice(1000, 1002)).toEqual(['paused', 'done']);
    expect(await q.retryFailed()).toEqual(OK);
    expect(saves).toHaveLength(1);
    expect(changes).toBe(1);
    expect(saves[0]).toEqual(q.snapshot());
  });

  it('returns the first destination error and still retries independent failures', async () => {
    const q = build({}, { groups: [], jobs: [
      makeJob({ dir, state: 'failed' }), makeJob({ dir, state: 'paused' }),
      makeJob({ dir, state: 'failed', baseName: 'other' }),
    ] });
    expect(await q.retryFailed()).toMatchObject({ ok: false, code: 'destinationConflict' });
    expect(states(q)).toEqual(['failed', 'paused', 'probing']);
    await q.shutdown();
    expect(await q.retryFailed()).toEqual(CLOSING_FAILED);
  });

  it('does not restart a failure removed on its chain before the batch can act', async () => {
    const q = build({}, { groups: [], jobs: [makeJob({ dir, id: 'old', state: 'failed' })] });
    expect(await Promise.all([q.job('old', 'remove'), q.retryFailed()])).toEqual([OK, OK]);
    expect(q.snapshot().jobs).toEqual([]);
    expect(media.started).toEqual([]);
  });
});

describe('group retry', () => {
  it('retries the failed members only', async () => {
    const q = build({ maxConcurrent: 5 });
    q.add(playlist(5, { unavailable: [5] }));
    const ids = q.snapshot().jobs.map((j) => j.id);
    media.emit(done(ids[0]!));
    media.emit(error(ids[1]!, 'disk full', false));
    media.emit(error(ids[2]!, 'disk full', false));
    await q.job(ids[3]!, 'pause');
    const before = media.started.length;
    expect(await q.group(jobAt(q, 0).groupId!, 'retry')).toEqual(OK);
    expect(states(q)).toEqual(['done', 'probing', 'probing', 'paused', 'skipped']);
    expect(media.started).toHaveLength(before + 2);
  });

  it('does nothing when no member failed', async () => {
    const q = build();
    q.add(playlist(2));
    expect(await q.group(jobAt(q, 0).groupId!, 'retry')).toEqual(OK);
    expect(media.started).toHaveLength(2);
  });
});

describe('a finished download that names no file (A9)', () => {
  const REASON = 'finished without a file';

  it.each([
    ['media', 'probing'],
    ['media', 'downloading'],
    ['media', 'merging'],
    ['file', 'probing'],
    ['file', 'downloading'],
  ] as const)('fails a %s job that was %s at once, with no retry and no empty name saved', (kind, state) => {
    const q = build();
    q.add(kind === 'media' ? video() : fileReq());
    const engine = kind === 'media' ? media : file;
    const id = jobAt(q, 0).id;
    if (state === 'downloading') engine.emit(progress(id));
    if (state === 'merging') {
      media.emit(progress(id));
      media.emit({ jobId: id, type: 'merging' });
    }
    expect(jobAt(q, 0).state).toBe(state);
    const nameBefore = jobAt(q, 0).fileName;

    engine.emit({ jobId: id, type: 'done', fileName: '', actualHeight: null });

    expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: REASON, fileName: nameBefore, speed: 0, eta: null });
    expect(timers.filter((t) => t.ms >= 5000)).toEqual([]);
    fire(5000);
    fire(20000);
    fire(60000);
    expect(jobAt(q, 0).state).toBe('failed');
    expect(engine.started).toHaveLength(1);
    expect(finished).toEqual([{ kind: 'job', title: jobAt(q, 0).title, failed: 1, skipped: 0 }]);
    expect(saves.flatMap((s) => s.jobs).filter((j) => j.fileName === '')).toEqual([]);
    expect(saves.at(-1)?.jobs[0]).toMatchObject({ state: 'failed', reason: REASON });
    expect(parseSnapshotFile(JSON.parse(JSON.stringify(saves.at(-1))))).not.toBeNull();
  });

  it('does not depend on the height the engine reports', () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit({ jobId: id, type: 'done', fileName: '', actualHeight: 720 });
    expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: REASON });
    expect(parseSnapshotFile(JSON.parse(JSON.stringify(saves.at(-1))))).not.toBeNull();
  });

  it.each([0, 1, 2])('is not retried even when the job has %d retries behind it and some left', (retries) => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    for (const delay of RETRY_DELAYS_MS.slice(0, retries)) {
      media.emit(error(id, 'HTTP Error 503', true));
      fire(delay);
    }
    expect(jobAt(q, 0)).toMatchObject({ state: 'probing', attempts: retries });
    media.emit({ jobId: id, type: 'done', fileName: '', actualHeight: null });
    expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: REASON });
    expect(timers.filter((t) => t.ms >= 5000)).toEqual([]);
    expect(media.started).toHaveLength(retries + 1);
    expect(parseSnapshotFile(JSON.parse(JSON.stringify(saves.at(-1))))).not.toBeNull();
  });

  it('counts as a failure in the summary of its group', () => {
    const q = build();
    q.add(playlist(2));
    const [first, second] = [jobAt(q, 0).id, jobAt(q, 1).id];
    media.emit({ jobId: first, type: 'done', fileName: '', actualHeight: 720 });
    expect(finished).toEqual([]); // the other item is still running
    media.emit(done(second));
    expect(finished).toEqual([{ kind: 'group', title: 'React: Course?', failed: 1, skipped: 0 }]);
    expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: REASON });
    expect(jobAt(q, 1).state).toBe('done');
    expect(parseSnapshotFile(JSON.parse(JSON.stringify(saves.at(-1))))).not.toBeNull();
  });

  it('can be retried by hand like any other failure', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit({ jobId: id, type: 'done', fileName: '', actualHeight: null });
    await q.job(id, 'retry');
    expect(jobAt(q, 0)).toMatchObject({ state: 'probing', reason: null, attempts: 0 });
    expect(media.started).toHaveLength(2);
  });

  it('leaves a normal finish alone', () => {
    const q = build();
    q.add(video());
    media.emit(done(jobAt(q, 0).id, 'Talk.mp4'));
    expect(jobAt(q, 0)).toMatchObject({ state: 'done', fileName: 'Talk.mp4', reason: null });
  });
});

describe('the name a done event may save (B1)', () => {
  const REASON = 'finished without a file';

  /** A done event as a tool may send it: the name is whatever it printed, and not always a string. */
  const doneNamed = (jobId: string, fileName: unknown): EngineEvent => ({ jobId, type: 'done', fileName, actualHeight: 720 }) as unknown as EngineEvent;

  /** The stored list must load again whatever the last save holds. */
  const lastSaveLoads = (): void => {
    expect(parseSnapshotFile(JSON.parse(JSON.stringify(saves.at(-1))))).not.toBeNull();
  };

  const UNUSABLE: [string, unknown][] = [
    ['two dots', '..'],
    ['one dot', '.'],
    ['three dots', '...'],
    ['four dots', '....'],
    ['dots and spaces', '. . .'],
    ['spaces only', '   '],
    ['one space', ' '],
    ['a non-breaking space', ' '],
    ['an ideographic space', '　'],
    ['a colon', 'a:b'],
    ['an alternate data stream', 'report.txt:payload'],
    ['a backslash', 'a\\b'],
    ['a path up', '..\\evil.exe'],
    ['a slash', 'a/b'],
    ['a leading slash', '/a.mp4'],
    ['a null character', 'a\u0000b'],
    ['a tab', 'a\tb'],
    ['a newline', 'a\nb'],
    ['a unit separator', 'a\u001fb'],
    ['a delete character', 'a\u007fb'],
    ['an empty name', ''],
    ['undefined', undefined],
    ['null', null],
    ['a number', 5],
    ['true', true],
    ['a list', ['Talk.mp4']],
    ['an object', { name: 'Talk.mp4' }],
  ];
  const KINDS = ['media', 'file'] as const;

  it.each(KINDS.flatMap((kind) => UNUSABLE.map(([label, value]) => [kind, label, value] as const)))(
    'fails a %s job that finishes with %s as its name: no retry, no timer, name kept',
    (kind, _label, value) => {
      const q = build();
      q.add(kind === 'media' ? video() : fileReq());
      const engine = kind === 'media' ? media : file;
      const id = jobAt(q, 0).id;
      engine.emit(progress(id));
      expect(jobAt(q, 0).state).toBe('downloading');
      const nameBefore = jobAt(q, 0).fileName;

      engine.emit(doneNamed(id, value));

      expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: REASON, fileName: nameBefore, speed: 0, eta: null });
      expect(timers).toEqual([]);
      fire(5000);
      fire(20000);
      fire(60000);
      expect(jobAt(q, 0).state).toBe('failed');
      expect(engine.started).toHaveLength(1);
      expect(finished).toEqual([{ kind: 'job', title: jobAt(q, 0).title, failed: 1, skipped: 0 }]);
      if (typeof value === 'string') expect(saves.flatMap((s) => s.jobs).filter((j) => j.fileName === value)).toEqual([]);
      expect(saves.at(-1)?.jobs[0]).toMatchObject({ state: 'failed', reason: REASON, fileName: nameBefore });
      lastSaveLoads();
    },
  );

  it.each([
    ['media', 'probing', '..'],
    ['media', 'merging', '..'],
    ['media', 'probing', '...'],
    ['media', 'merging', 'a:b'],
    ['file', 'probing', '...'],
    ['file', 'downloading', 'a:b'],
  ] as const)('fails a %s job that was %s when it finished with the name %j', (kind, state, name) => {
    const q = build();
    q.add(kind === 'media' ? video() : fileReq());
    const engine = kind === 'media' ? media : file;
    const id = jobAt(q, 0).id;
    if (state !== 'probing') engine.emit(progress(id));
    if (state === 'merging') media.emit({ jobId: id, type: 'merging' });
    expect(jobAt(q, 0).state).toBe(state);
    const nameBefore = jobAt(q, 0).fileName;
    engine.emit(doneNamed(id, name));
    expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: REASON, fileName: nameBefore });
    expect(timers).toEqual([]);
    lastSaveLoads();
  });

  it.each([0, 1, 2])('is not retried even when the job has %d retries behind it and some left', (retries) => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    for (const delay of RETRY_DELAYS_MS.slice(0, retries)) {
      media.emit(error(id, 'HTTP Error 503', true));
      fire(delay);
    }
    expect(jobAt(q, 0)).toMatchObject({ state: 'probing', attempts: retries });
    media.emit(doneNamed(id, '...'));
    expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: REASON });
    expect(timers).toEqual([]);
    expect(media.started).toHaveLength(retries + 1);
    lastSaveLoads();
  });

  it.each([
    ['two dots', '..'],
    ['a colon', 'a:b'],
    ['an empty name', ''],
    ['spaces only', '   '],
    ['not a string', undefined],
  ])('keeps the file name a media job already had when it finishes with %s', (_label, value) => {
    const old = makeJob({ id: 'old', state: 'queued', fileName: 'Old.mp4', dir, baseName: 'Old' });
    const q = build({}, { jobs: [old], groups: [] });
    expect(jobAt(q, 0).state).toBe('probing');
    media.emit(doneNamed('old', value));
    expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: REASON, fileName: 'Old.mp4' });
    expect(timers).toEqual([]);
    expect(saves.at(-1)?.jobs[0]).toMatchObject({ state: 'failed', fileName: 'Old.mp4' });
    lastSaveLoads();
  });

  it('fails an old file job named "..." when the file engine echoes the name back', () => {
    const old = makeJob({ id: 'old-file', kind: 'file', state: 'queued', quality: null, baseName: null, fileName: '...', dir, title: 'old', bytesTotal: 5000 });
    // Ruling 4a: the old list loads as it is; only the new done event is refused.
    expect(parseSnapshotFile(JSON.parse(JSON.stringify({ version: 1, jobs: [old], groups: [] })))).not.toBeNull();
    const q = build({}, { jobs: [old], groups: [] });
    expect(jobAt(q, 0).state).toBe('probing');
    file.emit({ jobId: 'old-file', type: 'done', fileName: '...', actualHeight: null });
    expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: REASON, fileName: '...' });
    expect(timers).toEqual([]);
    expect(finished).toEqual([{ kind: 'job', title: 'old', failed: 1, skipped: 0 }]);
    lastSaveLoads();
  });

  it('counts a refused name as a failure in the summary of its group', () => {
    const q = build();
    q.add(playlist(2));
    const [first, second] = [jobAt(q, 0).id, jobAt(q, 1).id];
    media.emit(doneNamed(first, 'a:b'));
    expect(finished).toEqual([]); // the other item is still running
    media.emit(done(second, 'Part 2.mp4'));
    expect(finished).toEqual([{ kind: 'group', title: 'React: Course?', failed: 1, skipped: 0 }]);
    expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: REASON, fileName: null });
    expect(jobAt(q, 1)).toMatchObject({ state: 'done', fileName: 'Part 2.mp4' });
    expect(timers).toEqual([]);
    lastSaveLoads();
  });

  it('can be retried by hand like any other failure', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit(doneNamed(id, '..'));
    await q.job(id, 'retry');
    expect(jobAt(q, 0)).toMatchObject({ state: 'probing', reason: null, attempts: 0 });
    expect(media.started).toHaveLength(2);
  });

  const USABLE = [
    'Talk.mp4 ',
    'Talk.mp4',
    'a.',
    '.a',
    ' a',
    'a..b',
    '...a',
    'a...',
    'My talk (final) 2.mp4',
    'ملف.mp4',
    'a'.repeat(300),
  ];

  it.each(KINDS.flatMap((kind) => USABLE.map((name) => [kind, name] as const)))('still completes a %s job named %j, exactly as given', (kind, name) => {
    const q = build();
    q.add(kind === 'media' ? video() : fileReq());
    const engine = kind === 'media' ? media : file;
    const id = jobAt(q, 0).id;
    engine.emit(progress(id));
    engine.emit({ jobId: id, type: 'done', fileName: name, actualHeight: null });
    expect(jobAt(q, 0)).toMatchObject({ state: 'done', fileName: name, reason: null });
    expect(finished).toEqual([{ kind: 'job', title: jobAt(q, 0).title, failed: 0, skipped: 0 }]);
    expect(saves.at(-1)?.jobs[0]).toMatchObject({ state: 'done', fileName: name });
    expect(parseSnapshotFile(JSON.parse(JSON.stringify(saves.at(-1))))?.jobs[0]?.fileName).toBe(name);
  });
});

describe('Queue.add keeps no array rule of its own (B2, spec 7.8)', () => {
  const heightsThenHole = new Array<number>(2);
  heightsThenHole[0] = 1080;
  const ROWS: [string, unknown[]][] = [
    ['NaN', [Number.NaN]],
    ['a negative height', [-720]],
    ['zero', [0]],
    ['Infinity', [Number.POSITIVE_INFINITY]],
    ['text', ['1080']],
    ['a null entry', [1080, null]],
    ['a hole', new Array<number>(1)],
    ['a valid height and then a hole', heightsThenHole],
    ['101 heights', Array.from({ length: 101 }, (_, i) => i + 1)],
  ];

  it.each(ROWS)('still adds a video whose probe lists heights with %s: the checks are the handler\'s', (_label, heights) => {
    const q = build();
    const req = { ...video(), probe: { kind: 'media', title: 'Talk', thumbnail: null, heights } } as unknown as QueueAdd;
    expect(() => q.add(req)).not.toThrow();
    expect(q.snapshot().jobs).toHaveLength(1);
    expect(jobAt(q, 0)).toMatchObject({ kind: 'media', state: 'probing', title: 'Talk' });
  });
});

describe('cancel and remove', () => {
  it('cancel discards the partial data and removes the job', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    await q.job(id, 'cancel');
    expect(media.discarded).toEqual([id]);
    expect(q.snapshot().jobs).toEqual([]);
  });

  it('cancel of a file job goes to the file engine', async () => {
    const q = build();
    q.add(fileReq());
    const id = jobAt(q, 0).id;
    await q.job(id, 'cancel');
    expect(file.discarded).toEqual([id]);
  });

  it('cancel does nothing to a finished job', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit(done(id));
    await q.job(id, 'cancel');
    expect(media.discarded).toEqual([]);
    expect(q.snapshot().jobs).toHaveLength(1);
  });

  it('remove takes a finished job off the list and keeps its file', async () => {
    writeFileSync(join(dir, 'Talk.mp4'), 'video');
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit(done(id, 'Talk.mp4'));
    await q.job(id, 'remove');
    expect(q.snapshot().jobs).toEqual([]);
    expect(existsSync(join(dir, 'Talk.mp4'))).toBe(true);
  });

  it('remove does nothing to a job that is still in progress', async () => {
    const q = build();
    q.add(video());
    await q.job(jobAt(q, 0).id, 'remove');
    expect(q.snapshot().jobs).toHaveLength(1);
  });

  it('removeWithFile deletes the file of a finished job', async () => {
    writeFileSync(join(dir, 'Talk.mp4'), 'video');
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit(done(id, 'Talk.mp4'));
    await q.job(id, 'removeWithFile');
    expect(existsSync(join(dir, 'Talk.mp4'))).toBe(false);
    expect(q.snapshot().jobs).toEqual([]);
  });

  it('removeWithFile on a failed job deletes nothing', async () => {
    writeFileSync(join(dir, 'Talk.mp4'), 'someone else');
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit(error(id, 'disk full', false));
    await q.job(id, 'removeWithFile');
    expect(existsSync(join(dir, 'Talk.mp4'))).toBe(true);
    expect(q.snapshot().jobs).toEqual([]);
  });

  it('removes a group when its last job is removed', async () => {
    const q = build();
    q.add(playlist(1));
    await q.job(jobAt(q, 0).id, 'cancel');
    expect(q.snapshot().groups).toEqual([]);
  });
});

describe('groups', () => {
  it('pauses and resumes all members that can be', async () => {
    const q = build({ maxConcurrent: 2 });
    q.add(playlist(4));
    const gid = q.snapshot().groups[0]?.id as string;
    media.emit(done(jobAt(q, 0).id));
    await q.group(gid, 'pause');
    expect(states(q)).toEqual(['done', 'paused', 'paused', 'paused']);
    await q.group(gid, 'resume');
    expect(states(q)).toEqual(['done', 'probing', 'probing', 'queued']);
  });

  it('cancel discards unfinished members, keeps finished files and removes the group', async () => {
    const q = build();
    q.add(playlist(3));
    const gid = q.snapshot().groups[0]?.id as string;
    const [a, b, c] = q.snapshot().jobs.map((j) => j.id);
    media.emit(done(a as string));
    await q.group(gid, 'cancel');
    expect(media.discarded.sort()).toEqual([b, c].sort());
    expect(q.snapshot()).toEqual({ jobs: [], groups: [] });
  });

  it('announces a finished playlist once, with its counts', () => {
    const q = build();
    q.add(playlist(4, { unavailable: [4], selected: [1, 2, 3] }));
    const ids = q.snapshot().jobs.map((j) => j.id);
    media.emit(done(ids[0] as string));
    media.emit(error(ids[1] as string, 'disk full', false));
    expect(finished).toEqual([]);
    media.emit(done(ids[2] as string));
    expect(finished).toEqual([{ kind: 'group', title: 'React: Course?', failed: 1, skipped: 1 }]);
  });

  it('does not announce a playlist that still has a paused item', async () => {
    const q = build();
    q.add(playlist(2));
    const ids = q.snapshot().jobs.map((j) => j.id);
    await q.job(ids[1] as string, 'pause');
    media.emit(done(ids[0] as string));
    expect(finished).toEqual([]);
  });

  it('announces a lone job when it is done or has finally failed, not while it retries', () => {
    const q = build();
    q.add(video('One'));
    q.add(video('Two'));
    const [one, two] = q.snapshot().jobs.map((j) => j.id);
    media.emit(done(one as string));
    media.emit(error(two as string, 'HTTP Error 503', true));
    expect(finished).toEqual([{ kind: 'job', title: 'One', failed: 0, skipped: 0 }]);
    media.emit(error(two as string, 'ignored: not running', false));
    fire(5000);
    media.emit(error(two as string, 'disk full', false));
    expect(finished[1]).toEqual({ kind: 'job', title: 'Two', failed: 1, skipped: 0 });
  });
});

describe('persistence and notifications', () => {
  /** A job as the last save holds it: these are the numbers that would be written to disk. */
  const savedJob = (id: string): Job => {
    const job = saves.at(-1)?.jobs.find((j) => j.id === id);
    if (!job) throw new Error(`no saved job ${id}`);
    return job;
  };
  const meters = (j: Job) => ({ bytesDone: j.bytesDone, bytesTotal: j.bytesTotal, speed: j.speed, eta: j.eta, actualHeight: j.actualHeight });
  /** No saved meter is negative or NaN. */
  const expectSound = (j: Job): void => {
    for (const [name, value] of Object.entries(meters(j))) {
      if (value === null) continue;
      expect(Number.isFinite(value), `${name} is finite`).toBe(true);
      expect(value, `${name} is not negative`).toBeGreaterThanOrEqual(0);
    }
  };

  it('never saves a number the stored list would reject', () => {
    const q = build();
    q.add(video());
    q.add(fileReq());
    const [v, f] = [jobAt(q, 0).id, jobAt(q, 1).id];
    media.emit({ jobId: v, type: 'progress', bytesDone: Number.NaN, bytesTotal: -5, speed: Number.NaN, eta: Number.POSITIVE_INFINITY });
    file.emit({ jobId: f, type: 'progress', bytesDone: -1, bytesTotal: Number.NaN, speed: -3, eta: -2 });

    // After a bad number: bytesDone and bytesTotal keep their previous value, speed is 0, eta and actualHeight are null.
    expect(meters(savedJob(v))).toEqual({ bytesDone: 0, bytesTotal: null, speed: 0, eta: null, actualHeight: null });
    expect(meters(savedJob(f))).toEqual({ bytesDone: 0, bytesTotal: 5000, speed: 0, eta: null, actualHeight: null }); // 5000 is the size the probe gave
    expectSound(savedJob(v));
    expectSound(savedJob(f));
    expect(parseSnapshotFile(JSON.parse(JSON.stringify(saves.at(-1))))).not.toBeNull();

    media.emit({ jobId: v, type: 'done', fileName: 'Talk.mp4', actualHeight: Number.POSITIVE_INFINITY });
    file.emit({ jobId: f, type: 'done', fileName: 'a.zip', actualHeight: 0 });

    // A finished job takes bytesDone from bytesTotal, so a bad total would have leaked into it here.
    expect(meters(savedJob(v))).toEqual({ bytesDone: 0, bytesTotal: null, speed: 0, eta: null, actualHeight: null });
    expect(meters(savedJob(f))).toEqual({ bytesDone: 5000, bytesTotal: 5000, speed: 0, eta: null, actualHeight: null });
    expectSound(savedJob(v));
    expectSound(savedJob(f));
    expect(saves.at(-1)?.jobs.map((j) => j.state)).toEqual(['done', 'done']);
    expect(parseSnapshotFile(JSON.parse(JSON.stringify(saves.at(-1))))).not.toBeNull();
  });

  describe('one bad meter at a time (N1)', () => {
    const GOOD = { bytesDone: 10, bytesTotal: 100, speed: 5, eta: 18 };
    const NEXT = { bytesDone: 20, bytesTotal: 200, speed: 7, eta: 9 };
    const FIELDS = ['bytesDone', 'bytesTotal', 'speed', 'eta'] as const;
    /** What a meter becomes when its new number is bad: the old count stays, speed falls to 0, eta to null. */
    const KEPT: Record<(typeof FIELDS)[number], number | null> = { bytesDone: GOOD.bytesDone, bytesTotal: GOOD.bytesTotal, speed: 0, eta: null };
    const BAD_NUMBERS = [Number.NaN, -1, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    const KINDS = ['media', 'file'] as const;

    // A media total that is not a count clears the old total; every other bad meter keeps what it had.
    const clearsTotal = (kind: (typeof KINDS)[number], field: (typeof FIELDS)[number]) => kind === 'media' && field === 'bytesTotal';
    const CASES = KINDS.flatMap((kind) =>
      FIELDS.flatMap((field) =>
        BAD_NUMBERS.map(
          (bad) =>
            [
              `a ${kind} job ${clearsTotal(kind, field) ? 'clears its total' : 'keeps what it had'} when ${field} becomes ${String(bad)} and takes the other new numbers`,
              kind,
              field,
              bad,
            ] as const,
        ),
      ),
    );

    it.each(CASES)(
      '%s',
      (_name, kind, field, bad) => {
        const q = build();
        q.add(kind === 'media' ? video() : fileReq());
        const engine = kind === 'media' ? media : file;
        const id = jobAt(q, 0).id;
        engine.emit({ jobId: id, type: 'progress', ...GOOD });
        clock += 5001; // plain progress is saved at most every five seconds
        const next = { ...NEXT, [field]: bad } as typeof NEXT;
        engine.emit({ jobId: id, type: 'progress', ...next });

        // A media total that is not a count is an unknown total, and an unknown media total clears the old one.
        const kept = clearsTotal(kind, field) ? null : KEPT[field];
        const expected = { ...NEXT, [field]: kept, actualHeight: null };
        expect(meters(savedJob(id))).toEqual(expected);
        expectSound(savedJob(id));
        expect(parseSnapshotFile(JSON.parse(JSON.stringify(saves.at(-1))))).not.toBeNull();
      },
    );

    it.each(KINDS.flatMap((kind) => [0, -720, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY].map((bad) => [kind, bad] as const)))(
      'a %s job that finishes with the height %s saves no height',
      (kind, bad) => {
        const q = build();
        q.add(kind === 'media' ? video() : fileReq());
        const engine = kind === 'media' ? media : file;
        const id = jobAt(q, 0).id;
        engine.emit(progress(id));
        engine.emit({ jobId: id, type: 'done', fileName: 'Talk.mp4', actualHeight: bad });
        expect(savedJob(id)).toMatchObject({ state: 'done', actualHeight: null });
        expectSound(savedJob(id));
      },
    );

    it.each([720, 1, 2160])('keeps the real height %s of a finished job', (height) => {
      const q = build();
      q.add(video());
      const id = jobAt(q, 0).id;
      media.emit(progress(id));
      media.emit({ jobId: id, type: 'done', fileName: 'Talk.mp4', actualHeight: height });
      expect(savedJob(id)).toMatchObject({ state: 'done', actualHeight: height });
    });
  });

  it('saves on every state change', () => {
    const q = build();
    q.add(video());
    const before = saves.length;
    expect(before).toBeGreaterThan(0);
    media.emit(progress(jobAt(q, 0).id));
    expect(saves.length).toBe(before + 1); // probing -> downloading
    expect(saves.at(-1)?.jobs[0]?.state).toBe('downloading');
    media.emit(done(jobAt(q, 0).id));
    expect(saves.at(-1)?.jobs[0]?.state).toBe('done');
  });

  it('saves plain progress at most every five seconds', () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit(progress(id, 10));
    const before = saves.length;
    media.emit(progress(id, 20));
    media.emit(progress(id, 30));
    expect(saves.length).toBe(before);
    clock += 5001;
    media.emit(progress(id, 40));
    expect(saves.length).toBe(before + 1);
    expect(saves.at(-1)?.jobs[0]?.bytesDone).toBe(40);
  });

  it('throttles change notifications for progress and always delivers the last one', () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit(progress(id, 10));
    const before = changes;
    media.emit(progress(id, 20));
    media.emit(progress(id, 30));
    expect(changes).toBe(before);
    fire(250);
    expect(changes).toBe(before + 1);
    expect(jobAt(q, 0).bytesDone).toBe(30);
  });

  it('a notify timer armed before shutdown tells nobody when it fires after it (F4)', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit(progress(id, 10)); // the first progress is a state change: notified at once
    media.emit(progress(id, 20)); // within the notify period: the timer is armed
    expect(timers.filter((t) => t.ms === 250)).toHaveLength(1);
    await q.shutdown();
    const before = changes;
    fire(250);
    expect(changes).toBe(before);
  });

  it('hands out snapshots that cannot corrupt its state', () => {
    const q = build();
    q.add(video());
    const snap = q.snapshot();
    snap.jobs.length = 0;
    expect(q.snapshot().jobs).toHaveLength(1);
  });

});

describe('verbs per job in order, with a result (7.1)', () => {
  const VERBS = ['pause', 'resume', 'cancel', 'retry', 'remove', 'removeWithFile'] as const;
  const GROUP_VERBS = ['pause', 'resume', 'cancel'] as const;
  type Verb = (typeof VERBS)[number];

  /** A queue with one job (at `id`) in the given state. For 'queued' a second job holds the only slot. */
  function reach(state: JobState): { q: Queue; id: string } {
    if (state === 'paused') {
      const q = build({}, { jobs: [makeJob({ id: 'p', state: 'paused', dir, baseName: 'p' })], groups: [] });
      return { q, id: 'p' };
    }
    const q = build({ maxConcurrent: state === 'queued' ? 1 : 3 });
    q.add(video('One'));
    if (state === 'queued') q.add(video('Two'));
    const index = state === 'queued' ? 1 : 0;
    const id = jobAt(q, index).id;
    if (state === 'downloading' || state === 'merging') media.emit(progress(id));
    if (state === 'merging') media.emit({ jobId: id, type: 'merging' });
    if (state === 'done') media.emit(done(id));
    if (state === 'failed') media.emit(error(id, 'disk full', false));
    if (state === 'skipped') media.emit(error(id, 'private', false, 'skipped'));
    expect(jobAt(q, index).state).toBe(state);
    return { q, id };
  }

  it('a second pause during a pending stop waits for it', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    const release = holdStops();
    const p1 = q.job(id, 'pause');
    const p2 = q.job(id, 'pause');
    await tick();
    expect(jobAt(q, 0).state).toBe('probing');
    expect(media.stopped).toEqual([id]);
    release();
    expect(await Promise.all([p1, p2])).toEqual([OK, OK]);
    expect(jobAt(q, 0).state).toBe('paused');
    expect(media.stopped).toEqual([id]);
  });

  it('a resume issued during a pending pause runs after it', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    const release = holdStops();
    const p1 = q.job(id, 'pause');
    const p2 = q.job(id, 'resume');
    await tick();
    expect(jobAt(q, 0).state).toBe('probing');
    expect(media.started).toHaveLength(1);
    release();
    expect(await Promise.all([p1, p2])).toEqual([OK, OK]);
    // stop, then the saves of the two transitions, then the start of the resumed job.
    expect(log.slice(log.lastIndexOf('stop')).join(',')).toMatch(/^stop(,save)+,start$/);
    expect(jobAt(q, 0).state).toBe('probing');
    expect(media.started).toHaveLength(2);
  });

  it('a cancel issued during a pending pause removes the job after the stop', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    const release = holdStops();
    const p1 = q.job(id, 'pause');
    const p2 = q.job(id, 'cancel');
    await tick();
    expect(media.discarded).toEqual([]);
    expect(q.snapshot().jobs).toHaveLength(1);
    release();
    expect(await Promise.all([p1, p2])).toEqual([OK, OK]);
    expect(media.stopped).toEqual([id]);
    expect(media.discarded).toEqual([id]);
    expect(q.snapshot().jobs).toEqual([]);
  });

  it('a verb issued during a pending cancel finds the row gone and does nothing', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    const release = holdStops();
    const cancel = q.job(id, 'cancel');
    const retry = q.job(id, 'retry');
    await tick();
    release();
    expect(await Promise.all([cancel, retry])).toEqual([OK, OK]);
    expect(q.snapshot().jobs).toEqual([]);
    expect(media.started).toHaveLength(1);
  });

  it.each(VERBS)('a %s for a job that was removed meanwhile does nothing', async (verb) => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit(done(id));
    const first = q.job(id, 'remove');
    const second = q.job(id, verb);
    expect(await first).toEqual(OK);
    await expect(second).resolves.toEqual(OK);
    expect(q.snapshot().jobs).toEqual([]);
    expect(media.stopped).toEqual([]);
    expect(media.discarded).toEqual([]);
    expect(media.started).toHaveLength(1);
  });

  it.each(VERBS)('a %s for a job that never existed answers ok and does nothing', async (verb) => {
    const q = build();
    q.add(video());
    const before = q.snapshot();
    expect(await q.job('unknown-id', verb)).toEqual(OK);
    expect(q.snapshot()).toEqual(before);
    expect(media.stopped).toEqual([]);
    expect(media.discarded).toEqual([]);
  });

  it.each(GROUP_VERBS)('a group %s for a group that was removed meanwhile does nothing', async (verb) => {
    const q = build();
    q.add(playlist(1));
    const gid = groupAt(q).id;
    media.emit(done(jobAt(q, 0).id));
    await q.job(jobAt(q, 0).id, 'remove');
    expect(q.snapshot().groups).toEqual([]);
    expect(await q.group(gid, verb)).toEqual(OK);
    expect(media.stopped).toEqual([]);
    expect(media.discarded).toEqual([]);
  });

  const NO_FIT: [JobState, Verb][] = [
    ['queued', 'resume'],
    ['queued', 'retry'],
    ['queued', 'remove'],
    ['queued', 'removeWithFile'],
    ['probing', 'resume'],
    ['probing', 'retry'],
    ['probing', 'remove'],
    ['probing', 'removeWithFile'],
    ['downloading', 'resume'],
    ['downloading', 'retry'],
    ['downloading', 'remove'],
    ['downloading', 'removeWithFile'],
    ['merging', 'pause'],
    ['merging', 'resume'],
    ['merging', 'retry'],
    ['merging', 'remove'],
    ['merging', 'removeWithFile'],
    ['paused', 'pause'],
    ['paused', 'retry'],
    ['paused', 'remove'],
    ['paused', 'removeWithFile'],
    ['done', 'pause'],
    ['done', 'resume'],
    ['done', 'retry'],
    ['done', 'cancel'],
    ['failed', 'pause'],
    ['failed', 'resume'],
    ['skipped', 'pause'],
    ['skipped', 'resume'],
    ['skipped', 'retry'],
  ];

  it.each(NO_FIT)('a verb that does not fit the state answers ok and changes nothing: a %s job, %s', async (state, verb) => {
    const { q, id } = reach(state);
    const before = q.snapshot();
    const engineCalls = (): number[] => [media, file].flatMap((e) => [e.started.length, e.stopped.length, e.discarded.length]);
    const callsBefore = engineCalls();
    expect(await q.job(id, verb)).toEqual(OK);
    expect(q.snapshot()).toEqual(before);
    expect(engineCalls()).toEqual(callsBefore);
  });

  describe('a verb never starts in the tick it is enqueued', () => {
    const ROWS: [Verb, JobState, (q: Queue) => string, string, string][] = [
      ['pause', 'probing', () => String(media.stopped.length), '0', '1'],
      ['cancel', 'probing', () => String(media.discarded.length), '0', '1'],
      ['resume', 'paused', (q) => jobAt(q, 0).state, 'paused', 'probing'],
      ['retry', 'failed', (q) => jobAt(q, 0).state, 'failed', 'probing'],
      ['remove', 'done', (q) => String(q.snapshot().jobs.length), '1', '0'],
      ['removeWithFile', 'done', () => String(existsSync(join(dir, 'x.mp4'))), 'true', 'false'],
    ];

    it.each(ROWS)('%s on a %s job', async (verb, state, observe, before, after) => {
      writeFileSync(join(dir, 'x.mp4'), 'video');
      const { q, id } = reach(state);
      const pending = q.job(id, verb);
      expect(observe(q)).toBe(before);
      expect(await pending).toEqual(OK);
      expect(observe(q)).toBe(after);
    });

    it('a group verb', async () => {
      const q = build();
      q.add(playlist(2));
      const pending = q.group(groupAt(q).id, 'pause');
      expect(media.stopped).toEqual([]);
      expect(await pending).toEqual(OK);
      expect(media.stopped).toHaveLength(2);
    });

    it('pauseAll', async () => {
      const q = build();
      q.add(playlist(2));
      const pending = q.pauseAll();
      expect(media.stopped).toEqual([]);
      await pending;
      expect(media.stopped).toHaveLength(2);
    });
  });

  it('every verb answers ok with null when it does its work', async () => {
    writeFileSync(join(dir, 'x.mp4'), 'video');
    const q = build();
    q.add(video('Active'));
    q.add(video('Failing'));
    q.add(video('Finished'));
    q.add(video('Finished too'));
    const [active, failing, finishedOne, finishedTwo] = ids(q) as [string, string, string, string];
    media.emit(error(failing, 'disk full', false));
    media.emit(done(finishedOne));
    media.emit(done(finishedTwo));
    expect(await q.job(active, 'pause')).toEqual(OK);
    expect(await q.job(active, 'resume')).toEqual(OK);
    expect(await q.job(failing, 'retry')).toEqual(OK);
    expect(await q.job(finishedOne, 'remove')).toEqual(OK);
    expect(await q.job(finishedTwo, 'removeWithFile')).toEqual(OK);
    expect(await q.job(active, 'cancel')).toEqual(OK);
    expect(ids(q)).toEqual([failing]);
  });

  it('a verb for another job is not delayed by a pending stop', async () => {
    const q = build();
    q.add(video());
    q.add(fileReq());
    const [v, f] = ids(q) as [string, string];
    const release = holdStops(media);
    const slow = q.job(v, 'pause');
    const outcome = await Promise.race([q.job(f, 'pause'), tick().then(() => 'delayed')]);
    expect(outcome).toEqual(OK);
    expect(states(q)).toEqual(['probing', 'paused']);
    release();
    await slow;
    expect(states(q)).toEqual(['paused', 'paused']);
  });

  it('a verb for a job that is not stopping is not delayed by a pending stop of another job of the same engine', async () => {
    const q = build({ maxConcurrent: 1 });
    q.add(video('Running'));
    q.add(video('Waiting'));
    const [running, waiting] = ids(q) as [string, string];
    const release = holdStops(media);
    const slow = q.job(running, 'pause');
    const outcome = await Promise.race([q.job(waiting, 'pause'), tick().then(() => 'delayed')]);
    expect(outcome).toEqual(OK);
    expect(jobAt(q, 1).state).toBe('paused');
    expect(jobAt(q, 0).state).toBe('probing');
    release();
    await slow;
  });

  it('a group verb waits behind a pending verb of one of its members', async () => {
    const q = build();
    q.add(playlist(2));
    const [a, b] = ids(q) as [string, string];
    const gid = groupAt(q).id;
    const release = holdStops();
    const single = q.job(a, 'pause');
    const group = q.group(gid, 'pause');
    await tick();
    expect([...media.stopped].sort()).toEqual([a, b].sort()); // b at once, a once
    release();
    expect(await group).toEqual(OK);
    await single;
    expect(states(q)).toEqual(['paused', 'paused']);
    expect(media.stopped).toHaveLength(2);
  });

  it('pauseAll waits behind a pending verb of one of the jobs', async () => {
    const q = build({ maxConcurrent: 1 });
    q.add(playlist(2));
    const [a] = ids(q) as [string, string];
    const release = holdStops();
    const single = q.job(a, 'pause');
    const all = q.pauseAll();
    await tick();
    expect(media.stopped).toEqual([a]);
    expect(jobAt(q, 1).state).toBe('paused'); // a job without a process is not held back
    release();
    await Promise.all([single, all]);
    expect(states(q)).toEqual(['paused', 'paused']);
    expect(media.stopped).toEqual([a]);
    expect(media.started).toHaveLength(1);
  });
});

describe('a stop that is not confirmed (7.2)', () => {
  const KINDS = ['media', 'file'] as const;
  type Kind = (typeof KINDS)[number];
  const engineOf = (kind: Kind): FakeEngine => (kind === 'media' ? media : file);
  const request = (kind: Kind, n: number): QueueAdd => (kind === 'media' ? video(`Video ${n}`) : fileReq(`file${n}.zip`));

  /** maxConcurrent 1 and two jobs of the kind: the first runs and holds the only slot, the second waits. */
  function twoJobs(kind: Kind): { q: Queue; first: string; second: string } {
    const q = build({ maxConcurrent: 1 });
    q.add(request(kind, 1));
    q.add(request(kind, 2));
    return { q, first: jobAt(q, 0).id, second: jobAt(q, 1).id };
  }

  it('pause reports failure and keeps the slot when the stop is not confirmed', async () => {
    const { q, first } = twoJobs('media');
    media.stopFails.add(first);
    expect(await q.job(first, 'pause')).toEqual(PAUSE_FAILED);
    expect(states(q)).toEqual(['probing', 'queued']);
    expect(media.started).toHaveLength(1);
  });

  it('pause reports failure and keeps the slot when the stop of a file download is not confirmed', async () => {
    const { q, first } = twoJobs('file');
    file.stopFails.add(first);
    expect(await q.job(first, 'pause')).toEqual(PAUSE_FAILED);
    expect(states(q)).toEqual(['probing', 'queued']);
    expect(file.started).toHaveLength(1);
  });

  it.each(KINDS.flatMap((kind) => (['probing', 'downloading'] as const).map((state) => [kind, state] as const)))(
    'a failed pause leaves a %s job that is %s exactly as it was, and its events still count',
    async (kind, state) => {
      const { q, first } = twoJobs(kind);
      const engine = engineOf(kind);
      if (state === 'downloading') engine.emit(progress(first, 40));
      const before = jobAt(q, 0);
      engine.stopFails.add(first);
      expect((await q.job(first, 'pause')).ok).toBe(false);
      expect(jobAt(q, 0)).toEqual(before);
      // The engine keeps reporting a job whose stop was not confirmed, and the job is still active, so the events apply.
      engine.emit(progress(first, 70));
      expect(jobAt(q, 0)).toMatchObject({ state: 'downloading', bytesDone: 70 });
      engine.emit(done(first, 'x.bin'));
      expect(states(q)).toEqual(['done', 'probing']);
    },
  );

  it.each(KINDS)('a pause that failed can be tried again once the engine can stop the %s job', async (kind) => {
    const { q, first } = twoJobs(kind);
    const engine = engineOf(kind);
    engine.stopFails.add(first);
    expect((await q.job(first, 'pause')).ok).toBe(false);
    engine.stopFails.delete(first);
    expect(await q.job(first, 'pause')).toEqual(OK);
    expect(states(q)).toEqual(['paused', 'probing']); // now the slot is free
  });

  it('cancel keeps the row when the stop is not confirmed', async () => {
    const { q, first } = twoJobs('media');
    media.stopFails.add(first);
    expect(await q.job(first, 'cancel')).toEqual(CANCEL_FAILED);
    expect(media.discarded).toEqual([first]);
    expect(states(q)).toEqual(['probing', 'queued']); // the row stays and so does the slot
    expect(media.started).toHaveLength(1);
  });

  it('cancel keeps the row when the stop of a file download is not confirmed', async () => {
    const { q, first } = twoJobs('file');
    file.stopFails.add(first);
    expect(await q.job(first, 'cancel')).toEqual(CANCEL_FAILED);
    expect(file.discarded).toEqual([first]);
    expect(states(q)).toEqual(['probing', 'queued']);
    expect(file.started).toHaveLength(1);
  });

  it.each(KINDS)('a cancel that failed can be tried again once the engine can stop the %s job', async (kind) => {
    const { q, first, second } = twoJobs(kind);
    const engine = engineOf(kind);
    engine.stopFails.add(first);
    expect((await q.job(first, 'cancel')).ok).toBe(false);
    engine.stopFails.delete(first);
    expect(await q.job(first, 'cancel')).toEqual(OK);
    expect(ids(q)).toEqual([second]);
    expect(states(q)).toEqual(['probing']);
  });

  it('a group pause pauses the members it can and reports the one it could not', async () => {
    const q = build();
    q.add(playlist(3));
    const [a, b, c] = ids(q) as [string, string, string];
    media.stopFails.add(b);
    expect(await q.group(groupAt(q).id, 'pause')).toEqual(PAUSE_FAILED);
    expect(states(q)).toEqual(['paused', 'probing', 'paused']);
    expect([...media.stopped].sort()).toEqual([a, b, c].sort()); // every member was tried
  });

  it('a group pause where every member could not be stopped reports the error and keeps them all running', async () => {
    const q = build();
    q.add(playlist(2));
    for (const id of ids(q)) media.stopFails.add(id);
    expect(await q.group(groupAt(q).id, 'pause')).toEqual(PAUSE_FAILED);
    expect(states(q)).toEqual(['probing', 'probing']);
  });

  it('a group verb answers ok when every member could do it', async () => {
    const q = build();
    q.add(playlist(2));
    const gid = groupAt(q).id;
    expect(await q.group(gid, 'pause')).toEqual(OK);
    expect(await q.group(gid, 'resume')).toEqual(OK);
    expect(await q.group(gid, 'cancel')).toEqual(OK);
  });

  it('pauseAll does not reject when a stop is not confirmed, and that job keeps its slot', async () => {
    const q = build({ maxConcurrent: 1 });
    q.add(playlist(3));
    const [a] = ids(q) as [string, string, string];
    media.stopFails.add(a);
    await q.pauseAll();
    expect(states(q)).toEqual(['probing', 'paused', 'paused']);
    expect(media.started).toHaveLength(1);
  });

  it('a group cancel keeps the group while a member could not be cancelled', async () => {
    const q = build();
    q.add(playlist(2));
    const [a, b] = ids(q) as [string, string];
    const gid = groupAt(q).id;
    media.stopFails.add(b);
    expect(await q.group(gid, 'cancel')).toEqual(CANCEL_FAILED);
    expect(media.discarded.sort()).toEqual([a, b].sort()); // every member was tried
    expect(ids(q)).toEqual([b]);
    expect(jobAt(q, 0).groupId).toBe(gid);
    expect(q.snapshot().groups.map((g) => g.id)).toEqual([gid]);
    expect(saves.at(-1)?.groups.map((g) => g.id)).toEqual([gid]);
    expect(loadedLastSave()).not.toBeNull();
  });

  it('a group cancel keeps the group and every row when no member could be cancelled', async () => {
    const q = build();
    q.add(playlist(2));
    for (const id of ids(q)) media.stopFails.add(id);
    expect((await q.group(groupAt(q).id, 'cancel')).ok).toBe(false);
    expect(q.snapshot().jobs).toHaveLength(2);
    expect(q.snapshot().groups).toHaveLength(1);
    expect(loadedLastSave()).not.toBeNull();
  });

  it('a group cancel removes the finished members rows and keeps the group for the member that stays', async () => {
    const q = build();
    q.add(playlist(3));
    const [a, b, c] = ids(q) as [string, string, string];
    media.emit(done(a));
    media.stopFails.add(c);
    expect((await q.group(groupAt(q).id, 'cancel')).ok).toBe(false);
    expect(ids(q)).toEqual([c]);
    expect(q.snapshot().groups).toHaveLength(1);
    expect(media.discarded.sort()).toEqual([b, c].sort());
    expect(loadedLastSave()).not.toBeNull();
  });

  it('a group cancel that failed can be repeated, and then the group goes with its last member', async () => {
    const q = build();
    q.add(playlist(2));
    const [, b] = ids(q) as [string, string];
    const gid = groupAt(q).id;
    media.stopFails.add(b);
    expect((await q.group(gid, 'cancel')).ok).toBe(false);
    media.stopFails.delete(b);
    expect(await q.group(gid, 'cancel')).toEqual(OK);
    expect(q.snapshot()).toEqual({ jobs: [], groups: [] });
    expect(saves.at(-1)).toEqual({ jobs: [], groups: [] });
  });

  it('a job cancel that failed for the last member of a group keeps the group too', async () => {
    const q = build();
    q.add(playlist(1));
    const only = jobAt(q, 0).id;
    media.stopFails.add(only);
    expect((await q.job(only, 'cancel')).ok).toBe(false);
    expect(q.snapshot().groups).toHaveLength(1);
    expect(loadedLastSave()).not.toBeNull();
  });
});

describe('the retry wait token (7.3)', () => {
  const KINDS = ['media', 'file'] as const;
  const request = (kind: (typeof KINDS)[number]): QueueAdd => (kind === 'media' ? video() : fileReq());
  const retryable = (id: string): EngineEvent => error(id, 'HTTP Error 503', true);

  /** A second wait of 20 s, left by a pause. The resume starts the count over, so the next wait is one of 5 s. */
  const twoWaits = async (kind: (typeof KINDS)[number]) => {
    const engine = kind === 'media' ? media : file;
    const q = build();
    q.add(request(kind));
    const id = jobAt(q, 0).id;
    engine.emit(retryable(id));
    fire(5000);
    engine.emit(retryable(id));
    expect(jobAt(q, 0)).toMatchObject({ state: 'queued', attempts: 2 });
    await q.job(id, 'pause');
    await q.job(id, 'resume');
    expect(engine.started).toHaveLength(3);
    engine.emit(retryable(id));
    expect(jobAt(q, 0)).toMatchObject({ state: 'queued', attempts: 1 });
    expect(timers.map((t) => t.ms)).toEqual(expect.arrayContaining([20000, 5000]));
    return { q, engine };
  };

  it.each(KINDS)('an old retry timer cannot release a newer wait (%s)', async (kind) => {
    const { q, engine } = await twoWaits(kind);
    fire(20000); // the timer of the older wait
    expect(jobAt(q, 0).state).toBe('queued');
    expect(engine.started).toHaveLength(3);
    fire(5000);
    expect(jobAt(q, 0).state).toBe('probing');
    expect(engine.started).toHaveLength(4);
  });

  it.each(KINDS)('an old retry timer that fires last does not start the job again (%s)', async (kind) => {
    const { q, engine } = await twoWaits(kind);
    fire(5000); // the newer timer first: the job starts
    expect(jobAt(q, 0).state).toBe('probing');
    expect(engine.started).toHaveLength(4);
    fire(20000);
    expect(jobAt(q, 0).state).toBe('probing');
    expect(engine.started).toHaveLength(4);
  });

  it.each(KINDS)('the timer of the current wait still releases it (%s)', (kind) => {
    const engine = kind === 'media' ? media : file;
    const q = build();
    q.add(request(kind));
    engine.emit(retryable(jobAt(q, 0).id));
    expect(jobAt(q, 0).state).toBe('queued');
    fire(5000);
    expect(jobAt(q, 0).state).toBe('probing');
    expect(engine.started).toHaveLength(2);
  });

  it.each(KINDS)('a retry timer firing after cancel does nothing (%s)', async (kind) => {
    const engine = kind === 'media' ? media : file;
    const q = build();
    q.add(request(kind));
    const id = jobAt(q, 0).id;
    engine.emit(retryable(id));
    expect(await q.job(id, 'cancel')).toEqual(OK);
    expect(() => fire(5000)).not.toThrow();
    expect(engine.started).toHaveLength(1);
    expect(q.snapshot().jobs).toEqual([]);
  });
});

describe('transition, save, then start; save failures (7.4)', () => {
  const KINDS = ['media', 'file'] as const;
  type Kind = (typeof KINDS)[number];
  const request = (kind: Kind): QueueAdd => (kind === 'media' ? video() : fileReq());
  const retryTimers = (): Timer[] => timers.filter((t) => t.ms === SAVE_RETRY);

  /** What the last save held for the starting job at the moment each start of `engine` happened. */
  function watchStarts(engine: FakeEngine): (JobState | undefined)[] {
    const seen: (JobState | undefined)[] = [];
    const original = engine.start.bind(engine);
    engine.start = (job, ctx) => {
      seen.push(saves.at(-1)?.jobs.find((j) => j.id === job.id)?.state);
      original(job, ctx);
    };
    return seen;
  }

  it('writes the started state before starting the engine', () => {
    const q = build();
    log.length = 0;
    q.add(video());
    expect(log).toContain('start');
    expect(log.slice(0, log.indexOf('start')).at(-1)).toBe('save');
    expect(saves.at(-1)?.jobs[0]).toMatchObject({ state: 'probing' });
  });

  describe('whatever starts a job has saved it as started first', () => {
    it('batches retries of 100 failed members while another job occupies the only slot', async () => {
      const q = build({ maxConcurrent: 1 });
      q.add(playlist(100));
      const gid = groupAt(q).id;
      for (const job of q.snapshot().jobs) media.emit(error(job.id, 'failed', false));
      expect(states(q)).toEqual(Array(100).fill('failed'));
      q.add(fileReq());
      saves.length = changes = 0;
      expect((await q.group(gid, 'retry')).ok).toBe(true);
      expect(states(q).slice(0, 100)).toEqual(Array(100).fill('queued'));
      expect(saves).toHaveLength(1);
      expect(changes).toBe(1);
      expect(saves[0]).toEqual(q.snapshot());
    });

    it.each(['group', 'all'] as const)('batches large %s actions and persists each admission before launch', async scope => {
      const q = build({ maxConcurrent: 3 });
      const seen = watchStarts(media);
      q.add(playlist(100));
      const gid = groupAt(q).id;
      const checkBatch = (limit: number) => {
        expect(saves.length).toBeGreaterThan(0);
        expect(saves.length).toBeLessThanOrEqual(limit);
        expect(changes).toBe(saves.length);
        expect(saves.at(-1)).toEqual(q.snapshot());
        saves.length = changes = 0;
      };
      saves.length = changes = 0;
      if (scope === 'group') await q.group(gid, 'pause');
      else await q.pauseAll();
      expect(states(q)).toEqual(Array(100).fill('paused'));
      checkBatch(2); // queued rows, then confirmed engine stops
      if (scope === 'group') await q.group(gid, 'resume');
      else { q.resumeAllPaused(); await tick(); }
      expect(seen).toEqual(Array(6).fill('probing'));
      checkBatch(1);
      await q.group(gid, 'cancel');
      expect(q.snapshot()).toEqual({ jobs: [], groups: [] });
      checkBatch(2);
    });

    it('a new video', () => {
      const q = build();
      const seen = watchStarts(media);
      q.add(video());
      expect(seen).toEqual(['probing']);
    });

    it('a new file download', () => {
      const q = build();
      const seen = watchStarts(file);
      q.add(fileReq());
      expect(seen).toEqual(['probing']);
    });

    it('a waiting job that takes the slot of a finished one', () => {
      const q = build({ maxConcurrent: 1 });
      const seen = watchStarts(media);
      q.add(playlist(2));
      media.emit(done(jobAt(q, 0).id));
      expect(seen).toEqual(['probing', 'probing']);
    });

    it('a resumed job', async () => {
      const q = build();
      const seen = watchStarts(media);
      q.add(video());
      await q.job(jobAt(q, 0).id, 'pause');
      await q.job(jobAt(q, 0).id, 'resume');
      expect(seen).toEqual(['probing', 'probing']);
    });

    it('a job paused earlier that resumeAllPaused resumes', async () => {
      const q = build({}, { jobs: [makeJob({ id: 'p', state: 'paused', dir, baseName: 'p' })], groups: [] });
      const seen = watchStarts(media);
      q.resumeAllPaused();
      await tick();
      expect(seen).toEqual(['probing']);
    });

    it('a retried job', async () => {
      const q = build();
      const seen = watchStarts(media);
      q.add(video());
      media.emit(error(jobAt(q, 0).id, 'disk full', false));
      await q.job(jobAt(q, 0).id, 'retry');
      expect(seen).toEqual(['probing', 'probing']);
    });

    it('a job whose retry delay is over', () => {
      const q = build();
      const seen = watchStarts(media);
      q.add(video());
      media.emit(error(jobAt(q, 0).id, 'HTTP Error 503', true));
      fire(5000);
      expect(seen).toEqual(['probing', 'probing']);
    });

    it('a job that a new slot count lets in', () => {
      const q = build({ maxConcurrent: 1 });
      const seen = watchStarts(media);
      q.add(playlist(2));
      q.setSettings(makeSettings({ maxConcurrent: 2 }));
      expect(seen).toEqual(['probing', 'probing']);
    });

    it('a video restarted for a new speed limit', async () => {
      const q = build();
      const seen = watchStarts(media);
      q.add(video());
      q.setSettings(makeSettings({ speedLimitKbps: 300 }));
      await tick();
      expect(seen).toEqual(['probing', 'probing']);
    });
  });

  describe('a save that fails', () => {
    it.each(['group', 'all'] as const)('bounds failed %s resume saves and admits independent work past 100 held rows', async scope => {
      const q = build({ maxConcurrent: 1 });
      q.add(playlist(100));
      const gid = groupAt(q).id;
      await q.group(gid, 'pause');
      const first = jobAt(q, 0).id;
      const seen = watchStarts(media);
      saveFails.on = true;
      log.length = changes = 0;
      if (scope === 'group') await q.group(gid, 'resume');
      else { q.resumeAllPaused(); await tick(); }
      expect(saveAttempts()).toBe(1);
      expect(changes).toBe(1);
      expect(states(q)).toEqual(Array(100).fill('queued'));
      expect(seen).toEqual([]);
      log.length = 0;
      fire(SAVE_RETRY);
      expect(saveAttempts()).toBe(1);
      expect(seen).toEqual([]);
      log.length = 0;
      q.add(fileReq());
      expect(saveAttempts()).toBeLessThanOrEqual(2);
      expect(file.started.map(s => s.job.id)).toEqual([jobAt(q, 100).id]);
      file.emit(done(jobAt(q, 100).id, 'a.zip'));
      expect(seen).toEqual([]);
      expect(retryTimers()).toHaveLength(1);
      saveFails.on = false;
      fire(SAVE_RETRY);
      expect(seen).toEqual(['probing']);
      expect(jobAt(q, 0)).toMatchObject({ id: first, state: 'probing' });
    });

    it.each([1, 3])('holds a replacement while allowing independent jobs with %i slots', async maxConcurrent => {
      const q = build({ maxConcurrent }, { jobs: [makeJob({ id: 'old', state: 'paused', dir, baseName: 'Talk' })], groups: [] });
      saveFails.on = true;
      expect(await q.job('old', 'cancel')).toEqual(OK);
      q.add(video('Talk', 'https://example.com/replacement'));
      const replacement = jobAt(q, 0);
      expect(replacement.id).not.toBe('old');
      expect(replacement.baseName).toBe('Talk');
      expect(media.started).toHaveLength(0);
      expect(replacement.state).toBe('queued');
      q.add(video('Other'));
      expect(media.started.map(s => s.job.title)).toEqual(['Other']);
      if (maxConcurrent === 1) await q.job(jobAt(q, 1).id, 'pause');
      saveFails.on = false;
      fire(SAVE_RETRY);
      expect(media.started.map(s => s.job.title)).toEqual(['Other', 'Talk']);
    });

    it('honors a pause before a deferred resume can be saved', async () => {
      const q = build({}, { jobs: [makeJob({ id: 'p', state: 'paused', dir, baseName: 'p' })], groups: [] });
      saveFails.on = true;
      await q.job('p', 'resume');
      await q.job('p', 'pause');
      saveFails.on = false;
      fire(SAVE_RETRY);
      expect(media.started).toEqual([]);
      expect(saves.at(-1)?.jobs[0]?.state).toBe('paused');
    });

    it('retries deferred admission even if progress already cleared the save error', async () => {
      const q = build({ maxConcurrent: 2 }, { jobs: [makeJob({ id: 'p', state: 'paused', dir, baseName: 'p' })], groups: [] });
      q.add(video());
      const running = jobAt(q, 1).id;
      media.emit(progress(running));
      saveFails.on = true;
      await q.job('p', 'resume');
      saveFails.on = false;
      clock += 5001;
      media.emit(progress(running, 50));
      expect(saveStates(q)).toEqual([null]);
      fire(SAVE_RETRY);
      expect(media.started.map(s => s.job.id)).toEqual([running, 'p']);
      expect(saves.at(-1)?.jobs[0]?.state).toBe('probing');
    });

    it.each(['paused', 'failed'] as const)('defers a writer last saved as %s until a durable start', async state => {
      const q = build({}, { jobs: [makeJob({ id: 'p', state, dir, baseName: 'p' })], groups: [] });
      const seen = watchStarts(media);
      saveFails.on = true;
      expect(await q.job('p', state === 'paused' ? 'resume' : 'retry')).toEqual(OK);
      expect(states(q)).toEqual(['queued']);
      fire(SAVE_RETRY);
      expect(seen).toEqual([]);
      saveFails.on = false;
      fire(SAVE_RETRY);
      expect(seen).toEqual(['probing']);
      expect(states(q)).toEqual(['probing']);
    });

    it('does not stop the download and add does not throw', () => {
      const q = build();
      const told = saveStates(q);
      saveFails.on = true;
      expect(() => q.add(video())).not.toThrow();
      expect(media.started).toHaveLength(1);
      expect(jobAt(q, 0).state).toBe('probing');
      expect(told).toEqual([null, saveMessage('disk full')]);
    });

    it.each(KINDS)('does not stop a %s download either, and the window is still told', (kind) => {
      const q = build();
      saveFails.on = true;
      const before = changes;
      expect(() => q.add(request(kind))).not.toThrow();
      expect((kind === 'media' ? media : file).started).toHaveLength(1);
      expect(changes).toBeGreaterThan(before);
    });

    const EVENTS: [string, (id: string) => EngineEvent, JobState][] = [
      ['the first progress', (id) => progress(id), 'downloading'],
      ['merging', (id) => ({ jobId: id, type: 'merging' }), 'merging'],
      ['done', (id) => done(id, 'Talk.mp4'), 'done'],
      ['a retryable error', (id) => error(id, 'HTTP Error 503', true), 'queued'],
      ['a final error', (id) => error(id, 'disk full', false), 'failed'],
      ['a skip', (id) => error(id, 'private', false, 'skipped'), 'skipped'],
      ['a name that cannot be saved', (id) => ({ jobId: id, type: 'done', fileName: '..', actualHeight: null }), 'failed'],
      ['a height', (id) => ({ jobId: id, type: 'probed', sourceHeight: 1080 }), 'probing'],
    ];

    it.each(KINDS.flatMap((kind) => EVENTS.map(([label, make, state]) => [kind, label, make, state] as const)))(
      'inside an engine event is caught: a %s job, %s',
      (kind, _label, make, state) => {
        const q = build();
        q.add(request(kind));
        const id = jobAt(q, 0).id;
        saveFails.on = true;
        expect(() => (kind === 'media' ? media : file).emit(make(id))).not.toThrow();
        expect(jobAt(q, 0).state).toBe(state);
      },
    );

    it('inside a progress tick and inside a retry timer is caught', () => {
      const q = build();
      q.add(video());
      const id = jobAt(q, 0).id;
      media.emit(progress(id));
      saveFails.on = true;
      clock += 5001; // the next plain progress is due for a save
      expect(() => media.emit(progress(id, 50))).not.toThrow();
      expect(jobAt(q, 0).bytesDone).toBe(50);
      media.emit(error(id, 'HTTP Error 503', true));
      expect(() => fire(5000)).not.toThrow();
      expect(jobAt(q, 0).state).toBe('probing');
    });

    it('does not make a verb, a group verb, pauseAll, resumeAllPaused or a settings change fail', async () => {
      const q = build();
      q.add(playlist(2));
      const [a] = ids(q) as [string, string];
      saveFails.on = true;
      expect(await q.job(a, 'pause')).toEqual(OK);
      expect(await q.job(a, 'resume')).toEqual(OK);
      expect(await q.group(groupAt(q).id, 'pause')).toEqual(OK);
      await q.pauseAll();
      q.resumeAllPaused();
      expect(() => q.setSettings(makeSettings({ maxConcurrent: 2 }))).not.toThrow();
      await tick();
      expect(states(q)).toEqual(['probing', 'probing']);
    });
  });

  it('a listener is told the current state when it is added', () => {
    const q = build();
    const told: (string | null)[] = [];
    q.onSaveState((state) => {
      told.push(state);
    });
    expect(told).toEqual([null]);
  });

  it('a save that failed in the constructor reaches a listener added later', () => {
    saveFails.on = true;
    const q = build();
    const told = saveStates(q);
    expect(told).toEqual([saveMessage('disk full')]);
  });

  it('tells listeners once per message, and null after the next good save', () => {
    const q = build();
    const first = saveStates(q);
    saveFails.on = true;
    q.add(video('One')); // fails: the first message
    q.add(video('Two')); // fails with the same message: not told again
    saveFails.message = 'access denied';
    q.add(video('Three')); // a different message: told
    const second = saveStates(q); // added while the error is set: told at once
    saveFails.on = false;
    q.add(video('Four')); // a good save: null
    q.add(video('Five')); // good again: nothing new to tell
    expect(first).toEqual([null, saveMessage('disk full'), saveMessage('access denied'), null]);
    expect(second).toEqual([saveMessage('access denied'), null]);
  });

  describe('retrying the save', () => {
    it('is SAVE_RETRY_MS, 60000 ms', () => {
      expect(SAVE_RETRY_MS).toBe(60000);
    });

    it('leaves exactly one pending retry timer while saves fail, and the timer saves again', () => {
      saveFails.on = true;
      const q = build(); // the first save fails in the constructor
      expect(retryTimers()).toHaveLength(1);
      q.add(video('One'));
      q.add(video('Two')); // more failures while one timer is pending
      expect(retryTimers()).toHaveLength(1);

      const attempts = saveAttempts();
      fire(SAVE_RETRY); // the timer writes; the disk still fails
      expect(saveAttempts()).toBe(attempts + 1);
      expect(retryTimers()).toHaveLength(1); // exactly one waits again

      saveFails.on = false;
      const told = saveStates(q);
      fire(SAVE_RETRY);
      expect(saveAttempts()).toBe(attempts + 2);
      expect(saves).toHaveLength(1); // the first save that worked is the retry
      expect(saves.at(-1)?.jobs.map((j) => j.title)).toEqual(['One', 'Two']);
      expect(told).toEqual([saveMessage('disk full'), null]); // told at once when added, then when the retry worked
      expect(retryTimers()).toEqual([]);
    });

    it('tells the listeners null when the retry works', () => {
      saveFails.on = true;
      const q = build();
      const told = saveStates(q);
      saveFails.on = false;
      fire(SAVE_RETRY);
      expect(told).toEqual([saveMessage('disk full'), null]);
    });

    it('writes nothing else while the disk keeps failing and nothing changes: only the timer writes', async () => {
      saveFails.on = true;
      build();
      const attempts = saveAttempts();
      await tick();
      await tick();
      expect(saveAttempts()).toBe(attempts);
      fire(SAVE_RETRY);
      expect(saveAttempts()).toBe(attempts + 1);
    });

    it('saves the state of the moment the timer fires, not the state of the first failure', () => {
      saveFails.on = true;
      const q = build();
      q.add(video('Late'));
      saveFails.on = false;
      fire(SAVE_RETRY);
      expect(saves.at(-1)?.jobs).toHaveLength(1);
      expect(saves.at(-1)?.jobs[0]).toMatchObject({ title: 'Late', state: 'probing' });
      expect(loadedLastSave()).not.toBeNull();
    });
  });
});

const localTime = (hour: number, minute: number) => new Date(2026, 0, 12, hour, minute).getTime();
const speedWindow = { startMinute: 540, endMinute: 1020, capKbps: 2048 };

describe('remote media reservations', () => {
  it('shares even a tiny budget with files and videos and returns the slot exactly once', () => {
    const q = build({ speedLimitKbps: 1, maxConcurrent: 3 });
    q.add(fileReq());
    const remote = q.reserveRemote()!;
    expect(q.reserveRemote()).toBeNull();
    q.add(playlist(2));
    expect(states(q)).toEqual(['probing', 'probing', 'queued']);
    expect(file.started[0]?.ctx.rateLimitBytes).toBe(341);
    expect(media.started[0]?.ctx.rateLimitBytes).toBe(341);
    expect(remote.rateKbps()).toBe(341 / 1024);
    remote.release();
    expect(media.started).toHaveLength(2);
    expect(q.reserveRemote()).toBeNull();
    file.emit(done(jobAt(q, 0).id, 'a.zip'));
    const next = q.reserveRemote()!;
    remote.release();
    expect(() => remote.rateKbps()).toThrow();
    expect(next.rateKbps()).toBe(341 / 1024);
    expect(q.reserveRemote()).toBeNull();
    next.release();
  });

  it('counts a reservation while concurrency shrinks and active transfers drain', () => {
    const q = build({ maxConcurrent: 3 });
    const remote = q.reserveRemote()!;
    expect(remote.rateKbps()).toBe(0);
    q.add(fileReq());
    q.add(fileReq('b.zip'));
    q.add(video());
    q.setSettings(makeSettings({ maxConcurrent: 1, speedLimitKbps: 600 }));
    expect(remote.rateKbps()).toBe(200);
    expect(file.rateLimits.map(([, bytes]) => bytes)).toEqual([204800, 204800]);
    file.emit(done(jobAt(q, 0).id, 'a.zip'));
    expect(remote.rateKbps()).toBe(300);
    file.emit(done(jobAt(q, 1).id, 'b.zip'));
    expect(remote.rateKbps()).toBe(600);
    expect(media.started).toHaveLength(0);
    remote.release();
    expect(media.started[0]?.ctx.rateLimitBytes).toBe(614400);
  });

  it('respects the current start window and shares a scheduled speed change with a restarting video', async () => {
    clock = localTime(5, 59);
    const startWindow = { startMinute: 1320, endMinute: 360 };
    const q = build({ maxConcurrent: 2, startWindow, speedWindow });
    const remote = q.reserveRemote()!;
    q.add(playlist(2));
    clock = localTime(9, 1);
    q.refreshSchedule();
    await tick();
    expect(remote.rateKbps()).toBe(1024);
    expect(media.started.map(s => s.job.id)).toEqual([jobAt(q, 0).id, jobAt(q, 0).id]);
    expect(media.started[1]?.ctx.rateLimitBytes).toBe(1024 * 1024);
    remote.release();
    expect(q.reserveRemote()).toBeNull();
    expect(states(q)).toEqual(['probing', 'queued']);
    clock = localTime(22, 0);
    // Even before the minute callback, an older queued row gets first claim.
    expect(q.reserveRemote()).toBeNull();
    expect(states(q)).toEqual(['probing', 'probing']);
  });

  it('cannot start or continue after shutdown or wake waiting jobs on a late release', async () => {
    const q = build({ maxConcurrent: 1 });
    const remote = q.reserveRemote()!;
    q.add(fileReq());
    await q.shutdown();
    expect(() => remote.rateKbps()).toThrow();
    remote.release();
    expect(q.reserveRemote()).toBeNull();
    expect(file.started).toHaveLength(0);
  });
});

describe('scheduled starts', () => {
  const startWindow = { startMinute: 1320, endMinute: 360 };
  beforeEach(() => { clock = localTime(21, 59); });

  it('opens only the available slots and leaves manually paused jobs alone overnight', async () => {
    const q = build({ startWindow, maxConcurrent: 2 });
    q.add(playlist(6));
    await q.job(jobAt(q, 5).id, 'pause');
    expect(media.started).toEqual([]);
    const before = saves.length;
    clock = localTime(22, 0);
    q.refreshSchedule();
    q.refreshSchedule();
    expect(media.started.map(s => s.job.id)).toEqual(ids(q).slice(0, 2));
    expect(saves).toHaveLength(before + 1);
    clock = localTime(6, 0);
    media.emit(done(jobAt(q, 0).id)); // the next minute callback has not fired yet
    q.refreshSchedule();
    expect(media.stopped).toEqual([]);
    media.emit(done(jobAt(q, 1).id));
    expect(states(q)).toEqual(['done', 'done', 'queued', 'queued', 'queued', 'paused']);
    expect(media.started).toHaveLength(2);
    q.setSettings(makeSettings({ startWindow: null, maxConcurrent: 2 }));
    expect(states(q)).toEqual(['done', 'done', 'probing', 'probing', 'queued', 'paused']);
  });

  it('reserves names, honors manual resume and cancel, and skips a missed window', async () => {
    const q = build({ startWindow });
    q.add(fileReq());
    q.add(fileReq());
    expect(jobAt(q, 1).fileName).not.toEqual('a.zip');
    const first = jobAt(q, 0).id;
    await q.job(first, 'pause');
    await q.job(first, 'resume');
    clock = localTime(6, 1);
    q.refreshSchedule();
    expect(states(q)).toEqual(['queued', 'queued']);
    clock = localTime(22, 0);
    const cancel = q.job(first, 'cancel');
    q.refreshSchedule();
    expect(await cancel).toEqual(OK);
    expect(file.started.map(s => s.job.id)).toEqual(ids(q));
    expect(file.started).toHaveLength(1);
  });

  it.each(['opening', 'disabling'])('rechecks destinations that became aliases while waiting before %s', action => {
    const real = join(dir, 'real');
    const later = join(dir, 'later');
    mkdirSync(real);
    const q = build({ startWindow });
    q.add({ ...fileReq(), dir: real, listings: listed(real) });
    q.add({ ...fileReq(), dir: later, listings: listed(later) });
    expect(q.snapshot().jobs.map(j => j.fileName)).toEqual(['a.zip', 'a.zip']);
    symlinkSync(real, later, 'junction');
    try {
      if (action === 'opening') {
        clock = localTime(22, 0);
        q.refreshSchedule();
      } else q.setSettings(makeSettings({ startWindow: null }));
      expect(file.started).toHaveLength(0);
      expect(states(q)).toEqual(['paused', 'paused']);
    } finally {
      unlinkSync(later);
    }
  });

  it('still checks previously blocked destinations after disabling with all slots taken', () => {
    const real = join(dir, 'real');
    const later = join(dir, 'later');
    mkdirSync(real);
    const q = build({ startWindow, maxConcurrent: 2 });
    q.add(playlist(2));
    q.add({ ...fileReq(), dir: real, listings: listed(real) });
    q.add({ ...fileReq(), dir: later, listings: listed(later) });
    symlinkSync(real, later, 'junction');
    try {
      q.setSettings(makeSettings({ startWindow: null, maxConcurrent: 2 }));
      expect(states(q)).toEqual(['probing', 'probing', 'queued', 'queued']);
      media.emit(done(jobAt(q, 0).id));
      media.emit(done(jobAt(q, 1).id));
      expect(file.started).toHaveLength(0);
      expect(states(q)).toEqual(['done', 'done', 'paused', 'paused']);
    } finally {
      unlinkSync(later);
    }
  });

  it('does not persist an opening with only backoff-blocked work', () => {
    clock = localTime(5, 59);
    const q = build({ startWindow });
    q.add(video());
    media.emit(error(jobAt(q, 0).id, 'busy', true));
    clock = localTime(6, 0);
    q.refreshSchedule();
    const before = saves.length;
    clock = localTime(22, 0);
    q.refreshSchedule();
    expect(saves).toHaveLength(before);
    fire(5000);
    expect(media.started).toHaveLength(2);
  });

  it('requires both retry backoff and an open start window', async () => {
    clock = localTime(5, 59);
    const q = build({ startWindow });
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit(error(id, 'busy', true));
    clock = localTime(6, 0);
    fire(5000);
    expect(states(q)).toEqual(['queued']);
    clock = localTime(22, 0);
    q.refreshSchedule();
    media.emit(error(id, 'busy', true));
    clock = localTime(6, 0);
    q.refreshSchedule();
    clock = localTime(22, 0);
    q.refreshSchedule();
    expect(media.started).toHaveLength(2);
    fire(20000);
    expect(media.started).toHaveLength(3);
    clock = localTime(6, 0);
    media.emit(error(id, 'failed', false));
    await q.job(id, 'retry');
    expect(states(q)).toEqual(['queued']);
    expect(media.started).toHaveLength(3);
  });

  it('continues only a confirmed speed restart, never a retry or replacement', async () => {
    clock = localTime(5, 59);
    const q = build({ startWindow, speedWindow, maxConcurrent: 1 });
    q.add(playlist(2));
    const id = jobAt(q, 0).id;
    clock = localTime(9, 1);
    q.refreshSchedule();
    await tick();
    expect(media.started.map(s => s.job.id)).toEqual([id, id]);
    expect(media.started[1]?.ctx.rateLimitBytes).toBe(2097152);
    media.emit(error(id, 'busy', true));
    fire(5000);
    expect(states(q)).toEqual(['queued', 'queued']);
    expect(media.started).toHaveLength(2);
  });

  it('drops the restart exception when a slot disappears while stopping', async () => {
    clock = localTime(5, 59);
    const q = build({ startWindow, speedWindow, maxConcurrent: 2 });
    q.add(video());
    q.add(fileReq());
    const release = holdStops();
    clock = localTime(9, 1);
    q.refreshSchedule();
    await tick();
    q.setSettings(makeSettings({ startWindow, speedWindow, maxConcurrent: 1 }));
    release();
    await tick();
    file.emit(done(jobAt(q, 1).id, 'a.zip'));
    expect(media.started).toHaveLength(1);
    expect(states(q)).toEqual(['queued', 'done']);
  });

  it('rechecks a now-unavailable destination at launch and fills the slot with a safe job', () => {
    let blocked = false;
    const q = build({ startWindow, maxConcurrent: 1 }, undefined, true, {
      extrasFor: job => {
        if (blocked && job.title === 'unsafe') throw new ExtrasError(FOLDER_NOT_FIXED);
        return null;
      },
    });
    q.add(video('unsafe'));
    q.add(video('safe'));
    blocked = true;
    clock = localTime(22, 0);
    q.refreshSchedule();
    expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: FOLDER_NOT_FIXED });
    expect(media.started.map(s => s.job.title)).toEqual(['safe']);
  });
});

describe('scheduled speed budget', () => {
  it('limits the first restored launch before wiring, and a new one ahead of the timer', () => {
    clock = localTime(9, 1);
    const q = buildBare({ speedWindow, maxConcurrent: 2 }, { jobs: [makeJob({ dir })], groups: [] });
    expect(media.started[0]?.ctx.rateLimitBytes).toBe(1048576);
    expect(media.started[0]?.ctx.settings.speedLimitKbps).toBe(0);
    clock = localTime(17, 0);
    q.add(fileReq());
    expect(file.started[0]?.ctx.rateLimitBytes).toBeNull();
  });

  it('applies a crossed boundary once and never replays a missed window', async () => {
    clock = localTime(8, 59);
    const q = build({ speedWindow, maxConcurrent: 2 });
    q.add(video());
    q.add(fileReq());
    const before = saves.length;
    clock = localTime(17, 1);
    q.refreshSchedule();
    await tick();
    expect(media.stopped).toEqual([]);
    expect(file.rateLimits).toEqual([]);
    expect(saves).toHaveLength(before);
    clock = localTime(9, 1);
    q.refreshSchedule();
    q.refreshSchedule();
    await tick();
    expect(media.stopped).toEqual([jobAt(q, 0).id]);
    expect(media.started.map(s => s.ctx.rateLimitBytes)).toEqual([null, 1048576]);
    expect(file.rateLimits).toEqual([[jobAt(q, 1).id, 1048576]]);
    expect(saves).toHaveLength(before + 1);
  });

  it.each([
    [120, 180, 3, []], // spring gap skips the whole window
    [120, 181, 3, [1048576]],
    [60, 120, 1, []], // both occurrences inside the window
    [90, 120, 1, [null]],
  ] as const)('samples 01:59 to %i–%i on a jump to hour %i', (startMinute, endMinute, hour, limits) => {
    clock = localTime(1, 59);
    const q = build({ speedWindow: { startMinute, endMinute, capKbps: 2048 }, maxConcurrent: 2 });
    q.add(fileReq());
    clock = localTime(hour, 0);
    q.refreshSchedule();
    expect(file.rateLimits.map(([, value]) => value)).toEqual(limits);
  });

  it('tracks the latest base and retries unconfirmed rates only on an explicit save', async () => {
    clock = localTime(9, 0);
    const q = build({ speedWindow, maxConcurrent: 1 });
    q.add(fileReq());
    const send = vi.spyOn(file, 'setRateLimit').mockResolvedValueOnce(false);
    const settings = makeSettings({ speedWindow, maxConcurrent: 1, speedLimitKbps: 512 });
    q.setSettings(settings);
    await tick();
    clock = localTime(17, 0);
    q.refreshSchedule();
    expect(send).toHaveBeenCalledTimes(1);
    q.setSettings(settings);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(jobAt(q, 0).id, 524288);
  });

  it.each(['pause', 'group pause', 'pause all', 'cancel'] as const)(
    'does not launch again when %s arrives during an unresolved stop',
    async verb => {
      clock = localTime(8, 59);
      const q = build({ speedWindow, maxConcurrent: 1 });
      q.add(playlist(1));
      const id = jobAt(q, 0).id;
      const release = holdStops();
      clock = localTime(9, 0);
      q.refreshSchedule();
      await tick();
      expect(media.stopped).toEqual([id]);
      const pending = verb === 'group pause' ? q.group(groupAt(q).id, 'pause')
        : verb === 'pause all' ? q.pauseAll() : q.job(id, verb);
      release();
      await pending;
      expect(states(q)).toEqual(verb === 'cancel' ? [] : ['paused']);
      expect(media.started).toHaveLength(1);
    },
  );

  it('retunes signed-in files once at the latest cap and skips merging jobs', async () => {
    clock = localTime(8, 59);
    const q = build({ speedWindow, maxConcurrent: 2 });
    q.add({ ...fileReq(), oneShotLogin: true });
    q.add(video());
    media.emit({ type: 'merging', jobId: jobAt(q, 1).id });
    const release = holdStops();
    clock = localTime(9, 0);
    q.refreshSchedule();
    await tick();
    q.setSettings(makeSettings({ speedWindow, speedLimitKbps: 512, maxConcurrent: 2 }));
    release();
    await tick();
    expect(media.stopped).toEqual([jobAt(q, 0).id]);
    expect(media.started.map(s => s.ctx.rateLimitBytes)).toEqual([null, null, 262144]);
    expect(file.rateLimits).toEqual([]);
  });

  it('leaves the original writer on stop failure and does not relaunch during quit', async () => {
    clock = localTime(8, 59);
    const q = build({ speedWindow });
    q.add(video());
    const id = jobAt(q, 0).id;
    media.stopFails.add(id);
    clock = localTime(9, 0);
    q.refreshSchedule();
    await tick();
    q.refreshSchedule();
    await tick();
    expect(media.stopped).toEqual([id]);
    expect(states(q)).toEqual(['probing']);
    media.stopFails.clear();
    const release = holdStops();
    q.setSettings(makeSettings({ speedWindow }));
    await tick();
    const quit = q.shutdown();
    release();
    await quit;
    clock = localTime(17, 10);
    q.refreshSchedule();
    await tick();
    expect(states(q)).toEqual(['paused']);
    expect(media.started).toHaveLength(1);
  });
});

describe('one speed budget (7.5)', () => {
  /** Applies the speed limit and slot count; every other setting keeps the helper's default. */
  const set = (q: Queue, kbps: number, max = 3): void => q.setSettings(makeSettings({ speedLimitKbps: kbps, maxConcurrent: max }));
  const limitsOf = (engine: FakeEngine): (number | null | undefined)[] => engine.started.map((s) => s.ctx.rateLimitBytes);

  it('a new limit restarts videos that are downloading and re-limits files', async () => {
    const q = build();
    q.add(video());
    q.add(fileReq());
    const [v, f] = ids(q) as [string, string];
    media.emit(progress(v, 40));
    file.emit(progress(f, 10));
    set(q, 300);
    await tick();
    expect(media.stopped).toEqual([v]);
    expect(media.started).toHaveLength(2);
    expect(media.started[1]?.ctx.rateLimitBytes).toBe(102400);
    expect(media.started[1]?.job.bytesDone).toBe(40);
    expect(jobAt(q, 0)).toMatchObject({ state: 'probing', bytesDone: 40, attempts: 0, reason: null });
    expect(file.rateLimits).toEqual([[f, 102400]]);
    expect(file.stopped).toEqual([]);
    expect(file.started).toHaveLength(1);
  });

  it.each(['probing', 'downloading'] as const)('a new limit restarts a video that is %s, and not in the tick it was set', async (state) => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    if (state === 'downloading') media.emit(progress(id, 40));
    set(q, 300);
    expect(media.stopped).toEqual([]);
    await tick();
    expect(media.stopped).toEqual([id]);
    expect(media.started).toHaveLength(2);
    expect(media.started[1]?.ctx.rateLimitBytes).toBe(102400);
  });

  it('leaves a merging job alone when the limit changes', async () => {
    const q = build();
    q.add(video('Merging'));
    q.add(video('Downloading'));
    const [m, d] = ids(q) as [string, string];
    media.emit(progress(m));
    media.emit({ jobId: m, type: 'merging' });
    media.emit(progress(d));
    set(q, 300);
    await tick();
    expect(media.stopped).toEqual([d]); // the merging video is not touched
    expect(jobAt(q, 0).state).toBe('merging');
    expect(media.started).toHaveLength(3);
    expect(media.started.filter((s) => s.job.id === m)).toHaveLength(1);
  });

  it('lowering the slot count with three active changes no limit', async () => {
    const q = build({ speedLimitKbps: 900, maxConcurrent: 3 });
    q.add(video('A'));
    q.add(video('B'));
    q.add(fileReq());
    expect(limitsOf(media)).toEqual([307200, 307200]);
    expect(limitsOf(file)).toEqual([307200]);
    set(q, 900, 1);
    await tick();
    expect(media.stopped).toEqual([]);
    expect(file.stopped).toEqual([]);
    expect(file.rateLimits).toEqual([]);
    expect(media.started).toHaveLength(2);
  });

  it('raising the slot count lowers the running job to its new share', async () => {
    const q = build({ speedLimitKbps: 900, maxConcurrent: 1 });
    q.add(video('A'));
    const id = jobAt(q, 0).id;
    expect(media.started[0]?.ctx.rateLimitBytes).toBe(921600);
    set(q, 900, 3);
    await tick();
    expect(media.stopped).toEqual([id]);
    expect(media.started[1]?.ctx.rateLimitBytes).toBe(307200);
    q.add(video('B'));
    q.add(video('C'));
    expect(limitsOf(media).slice(1)).toEqual([307200, 307200, 307200]);
    expect(media.started).toHaveLength(4);
  });

  it('raising the slot count lowers a running file download through the file engine', async () => {
    const q = build({ speedLimitKbps: 900, maxConcurrent: 1 });
    q.add(fileReq());
    const id = jobAt(q, 0).id;
    expect(file.started[0]?.ctx.rateLimitBytes).toBe(921600);
    set(q, 900, 3);
    await tick();
    expect(file.rateLimits).toEqual([[id, 307200]]);
    expect(file.stopped).toEqual([]);
    expect(file.started).toHaveLength(1);
    q.add(fileReq());
    expect(file.started[1]?.ctx.rateLimitBytes).toBe(307200);
  });

  it('divides by the number of active jobs when more run than the slot count allows', async () => {
    const q = build({ speedLimitKbps: 900, maxConcurrent: 3 });
    q.add(fileReq());
    q.add(fileReq());
    q.add(fileReq());
    set(q, 600, 2); // three still run: the divisor stays three, not two
    await tick();
    expect(file.rateLimits.map(([, n]) => n)).toEqual([204800, 204800, 204800]);
    expect(new Set(file.rateLimits.map(([id]) => id)).size).toBe(3);
  });

  it('does not raise the share of the running jobs when the active count merely drops', async () => {
    const q = build({ speedLimitKbps: 900, maxConcurrent: 3 });
    q.add(video('A'));
    q.add(video('B'));
    q.add(fileReq());
    const [a] = ids(q) as [string, string, string];
    media.emit(done(a));
    await tick();
    expect(media.stopped).toEqual([]);
    expect(file.rateLimits).toEqual([]);
    q.add(video('D')); // a later start still gets the share of three
    expect(media.started.at(-1)?.ctx.rateLimitBytes).toBe(307200);
  });

  it('lowering the slot count and then finishing jobs does not raise the share of the jobs still running', async () => {
    const q = build({ speedLimitKbps: 900, maxConcurrent: 3 });
    q.add(video('A'));
    q.add(video('B'));
    q.add(fileReq());
    const [a, b, f] = ids(q) as [string, string, string];
    set(q, 900, 1); // three still run: the share stays 307200
    media.emit(done(a)); // dividing by the two that are left would give each 460800
    media.emit(done(b)); // dividing by the one that is left would give 921600
    await tick();
    expect(media.stopped).toEqual([]);
    expect(file.rateLimits).toEqual([]);
    expect(media.started).toHaveLength(2);
    file.emit(done(f, 'a.zip'));
    q.add(video('C')); // alone, with one slot: it gets the whole limit
    expect(media.started.at(-1)?.ctx.rateLimitBytes).toBe(921600);
  });

  it('two quick limit changes restart a video once', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    const release = holdStops();
    set(q, 300);
    set(q, 600);
    await tick();
    expect(media.stopped).toEqual([id]); // one stop is pending; the second change waits behind it
    release();
    await tick();
    expect(media.stopped).toEqual([id]);
    expect(media.started).toHaveLength(2);
    expect(media.started[1]?.ctx.rateLimitBytes).toBe(204800); // the share of 600, not of 300
    expect(jobAt(q, 0).state).toBe('probing');
  });

  it('a limit changed and changed back restarts nothing', async () => {
    const q = build({ speedLimitKbps: 600 });
    q.add(video());
    q.add(fileReq());
    set(q, 300);
    set(q, 600);
    await tick();
    expect(media.stopped).toEqual([]);
    expect(media.started).toHaveLength(1);
    // The file download ends up with the limit it started with.
    const effective = file.rateLimits.at(-1)?.[1] ?? file.started[0]?.ctx.rateLimitBytes;
    expect(effective).toBe(204800);
    expect(file.stopped).toEqual([]);
  });

  it('a pause issued during a limit restart wins', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    const release = holdStops();
    set(q, 300);
    const pause = q.job(id, 'pause');
    await tick();
    release();
    expect(await pause).toEqual(OK);
    expect(jobAt(q, 0).state).toBe('paused');
  });

  it('a limit restart that is queued behind a pause finds the video paused and does nothing', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    const release = holdStops();
    const pause = q.job(id, 'pause');
    await tick();
    set(q, 300);
    release();
    await pause;
    await tick();
    expect(jobAt(q, 0).state).toBe('paused');
    expect(media.stopped).toEqual([id]);
    expect(media.started).toHaveLength(1);
  });

  it('a limit restart whose stop is not confirmed leaves the video running', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.stopFails.add(id);
    set(q, 300);
    await tick();
    expect(jobAt(q, 0).state).toBe('probing');
    expect(media.started).toHaveLength(1);
    expect(media.stopped).toEqual([id]);
    expect(finished).toEqual([]);
  });

  it('the next settings change tries the restart again', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.stopFails.add(id);
    set(q, 300);
    await tick();
    media.stopFails.delete(id);
    set(q, 600);
    await tick();
    expect(media.stopped).toEqual([id, id]);
    expect(media.started).toHaveLength(2);
    expect(media.started[1]?.ctx.rateLimitBytes).toBe(204800);
  });

  it('takes a limit away from running jobs too', async () => {
    const q = build({ speedLimitKbps: 300 });
    q.add(video());
    q.add(fileReq());
    const [v, f] = ids(q) as [string, string];
    set(q, 0);
    await tick();
    expect(media.stopped).toEqual([v]);
    expect(media.started[1]?.ctx.rateLimitBytes).toBeNull();
    expect(file.rateLimits).toEqual([[f, null]]);
  });

  it('does nothing more when the same settings arrive again after they were applied', async () => {
    const q = build();
    q.add(video());
    q.add(fileReq());
    set(q, 300);
    await tick();
    set(q, 300);
    await tick();
    expect(media.stopped).toHaveLength(1);
    expect(media.started).toHaveLength(2);
    expect(file.rateLimits).toHaveLength(1);
  });

  it.each([
    [900, 3, 307200],
    [200, 3, 68266], // 68266.67: cut down, not rounded
    [100, 3, 34133],
    [1, 8, 128],
    [8, 8, 1024],
    [Number.MAX_SAFE_INTEGER, 2, 4_611_686_018_427_387_392],
    [1e308, 2, 4_611_686_018_427_387_392], // a legacy value must never yield Infinity
    [0.0001, 3, 1], // never 0: a limit of 0 bytes means no limit to the engines
  ])('a limit of %s KB/s over %s slots gives each job %s bytes/s, to both engines', (kbps, slots, bytes) => {
    const q = build({ speedLimitKbps: kbps, maxConcurrent: slots });
    q.add(video());
    q.add(fileReq());
    expect(media.started[0]?.ctx.rateLimitBytes).toBe(bytes);
    expect(file.started[0]?.ctx.rateLimitBytes).toBe(bytes);
  });

  it('a resumed job starts at the share of the settings of that moment', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    await q.job(id, 'pause');
    set(q, 300);
    await tick();
    expect(media.stopped).toEqual([id]); // only the pause: a paused job is not restarted
    await q.job(id, 'resume');
    expect(media.started[1]?.ctx.rateLimitBytes).toBe(102400);
  });

  it('survives a failing setRateLimit', async () => {
    file.setRateLimit = async () => {
      throw new Error('aria2 down');
    };
    const q = build();
    q.add(fileReq());
    const id = jobAt(q, 0).id;
    set(q, 100);
    await tick();
    expect(jobAt(q, 0).state).toBe('probing');
    file.emit(done(id, 'a.zip'));
    expect(jobAt(q, 0).state).toBe('done');
  });

  describe('a limit counts as sent only when aria2 confirms it (F3)', () => {
    const FAILURES: [string, () => Promise<boolean>][] = [
      ['resolves false', () => Promise.resolve(false)],
      ['rejects', () => Promise.reject(new Error('aria2 down'))],
      [
        'throws synchronously',
        () => {
          throw new Error('aria2 down');
        },
      ],
    ];

    it.each(FAILURES)('an identical save sends the limit again when setRateLimit %s', async (_name, answer) => {
      const q = build();
      q.add(fileReq());
      const id = jobAt(q, 0).id;
      const calls: [string, number | null][] = [];
      file.setRateLimit = (jobId, n) => {
        calls.push([jobId, n]);
        return answer();
      };
      set(q, 300);
      await tick();
      expect(calls).toEqual([[id, 102400]]);
      set(q, 300);
      await tick();
      expect(calls).toEqual([
        [id, 102400],
        [id, 102400],
      ]);
      expect(jobAt(q, 0).state).toBe('probing');
    });

    it('a value other than true counts as not confirmed', async () => {
      const q = build();
      q.add(fileReq());
      const id = jobAt(q, 0).id;
      const calls: [string, number | null][] = [];
      file.setRateLimit = (jobId, n) => {
        calls.push([jobId, n]);
        return Promise.resolve(undefined as unknown as boolean);
      };
      set(q, 300);
      await tick();
      set(q, 300);
      await tick();
      expect(calls).toEqual([
        [id, 102400],
        [id, 102400],
      ]);
    });

    it('an identical save does not resend a limit aria2 confirmed', async () => {
      const q = build();
      q.add(fileReq());
      const id = jobAt(q, 0).id;
      set(q, 300);
      await tick();
      set(q, 300);
      await tick();
      set(q, 300);
      await tick();
      expect(file.rateLimits).toEqual([[id, 102400]]);
    });

    it('a late failure does not wipe a newer confirmation of the same value after two edits', async () => {
      const q = build();
      q.add(fileReq());
      let failFirst: (ok: boolean) => void = () => undefined;
      const send = vi.spyOn(file, 'setRateLimit').mockImplementationOnce(() => new Promise(resolve => { failFirst = resolve; }));
      set(q, 300);
      set(q, 600);
      set(q, 300);
      await tick();
      failFirst(false);
      await tick();
      set(q, 300);
      expect(send).toHaveBeenCalledTimes(3);
    });

    it('a late failure of an older limit does not wipe a newer confirmed one', async () => {
      const q = build();
      q.add(fileReq());
      const id = jobAt(q, 0).id;
      const calls: [string, number | null][] = [];
      let failFirst: (ok: boolean) => void = () => undefined;
      file.setRateLimit = (jobId, n) => {
        calls.push([jobId, n]);
        if (calls.length === 1) return new Promise<boolean>((resolve) => (failFirst = resolve));
        return Promise.resolve(true);
      };
      set(q, 300); // L1, pending
      set(q, 600); // L2, confirmed
      await tick();
      failFirst(false); // L1 fails late
      await tick();
      set(q, 600);
      await tick();
      expect(calls).toEqual([
        [id, 102400],
        [id, 204800],
      ]);
    });

    it('a failed limit is resent with the share of the settings of the next save', async () => {
      const q = build();
      q.add(fileReq());
      const id = jobAt(q, 0).id;
      const answers = [false, true];
      file.setRateLimit = async (jobId, n) => {
        file.rateLimits.push([jobId, n]);
        return answers.shift() ?? true;
      };
      set(q, 300);
      await tick();
      set(q, 600);
      await tick();
      set(q, 600);
      await tick();
      expect(file.rateLimits).toEqual([
        [id, 102400],
        [id, 204800],
      ]);
    });
  });
});

describe('shutdown (7.6)', () => {
  const VERBS = ['pause', 'resume', 'cancel', 'retry', 'remove', 'removeWithFile'] as const;
  const GROUP_VERBS = ['pause', 'resume', 'cancel'] as const;

  it('shutdown stops every active job, including one that is merging', async () => {
    const q = build();
    q.add(playlist(3));
    const [a, b, c] = ids(q) as [string, string, string];
    media.emit(progress(b));
    media.emit({ jobId: c, type: 'merging' });
    expect(states(q)).toEqual(['probing', 'downloading', 'merging']);
    await q.shutdown();
    expect(states(q)).toEqual(['paused', 'paused', 'paused']);
    expect([...media.stopped].sort()).toEqual([a, b, c].sort());
    expect(q.snapshot().jobs.map((j) => [j.speed, j.eta, j.interrupted])).toEqual([
      [0, null, false],
      [0, null, false],
      [0, null, false],
    ]);
  });

  it('shutdown stops a file download through the file engine', async () => {
    const q = build();
    q.add(fileReq());
    q.add(video());
    const [f, v] = ids(q) as [string, string];
    await q.shutdown();
    expect(file.stopped).toEqual([f]);
    expect(media.stopped).toEqual([v]);
    expect(states(q)).toEqual(['paused', 'paused']);
  });

  it('shutdown leaves queued, paused and finished jobs as they are', async () => {
    const seedJobs = [
      makeJob({ id: 'paused', state: 'paused', dir, baseName: 'paused' }),
      makeJob({ id: 'done', state: 'done', dir, baseName: 'done', fileName: 'done.mp4' }),
      makeJob({ id: 'failed', state: 'failed', dir, baseName: 'failed', reason: 'disk full' }),
      makeJob({ id: 'skipped', state: 'skipped', dir, baseName: 'skipped', reason: 'private' }),
    ];
    const q = build({ maxConcurrent: 1 }, { jobs: seedJobs, groups: [] });
    q.add(video('Running'));
    q.add(video('Waiting'));
    const [running] = ids(q).slice(4) as [string, string];
    const before = q.snapshot().jobs.slice(0, 4);
    await q.shutdown();
    expect(media.stopped).toEqual([running]);
    expect(q.snapshot().jobs.slice(0, 4)).toEqual(before);
    expect(states(q).slice(4)).toEqual(['paused', 'queued']);
    expect(q.snapshot().jobs.map((j) => j.interrupted)).toEqual([false, false, false, false, false, false]);
  });

  it('shutdown with nothing running resolves and stops nothing', async () => {
    const q = build();
    q.add(video());
    media.emit(done(jobAt(q, 0).id));
    await expect(q.shutdown()).resolves.toBeUndefined();
    expect(media.stopped).toEqual([]);
    expect(file.stopped).toEqual([]);
  });

  it('shutdown saves the jobs as cut off before the engines have stopped', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    const release = holdStops();
    let resolved = false;
    const shutting = q.shutdown().then(() => {
      resolved = true;
    });
    await tick();
    expect(media.stopped).toEqual([id]);
    expect(log.slice(0, log.indexOf('stop')).at(-1)).toBe('save'); // the cut-off save came before the stop
    expect(saves.at(-1)?.jobs[0]).toMatchObject({ state: 'paused', interrupted: true });
    expect(loadedLastSave()).not.toBeNull();
    expect(resolved).toBe(false); // shutdown waits for the stops
    release();
    await shutting;
    expect(saves.at(-1)?.jobs[0]).toMatchObject({ state: 'paused', interrupted: false });
    expect(jobAt(q, 0)).toMatchObject({ state: 'paused', interrupted: false });
  });

  it.each(['media', 'file'] as const)('a stop that fails during shutdown leaves the %s job marked as cut off and shutdown still resolves', async (kind) => {
    const q = build();
    q.add(kind === 'media' ? video() : fileReq());
    q.add(kind === 'media' ? video('Other') : fileReq('other.zip'));
    const [bad] = ids(q) as [string, string];
    (kind === 'media' ? media : file).stopFails.add(bad);
    await expect(q.shutdown()).resolves.toBeUndefined();
    expect(q.snapshot().jobs.map((j) => [j.state, j.interrupted])).toEqual([
      ['paused', true],
      ['paused', false],
    ]);
    expect(saves.at(-1)?.jobs.map((j) => j.interrupted)).toEqual([true, false]);
    expect(loadedLastSave()).not.toBeNull();
  });

  it('a stop that fails during shutdown does not keep the other jobs marked', async () => {
    const q = build();
    q.add(video('A'));
    q.add(fileReq());
    const [a] = ids(q) as [string, string];
    media.stopFails.add(a);
    await q.shutdown();
    expect(q.snapshot().jobs.map((j) => j.interrupted)).toEqual([true, false]);
  });

  describe('while closed', () => {
    it('nothing starts after shutdown', async () => {
      const q = build({ maxConcurrent: 2 });
      q.add(playlist(3));
      const [a, b] = ids(q) as [string, string, string];
      media.emit(error(b, 'HTTP Error 503', true)); // b waits for its delay; the third item takes the slot
      await q.shutdown();
      const startsAtClose = media.started.length;
      media.emit(done(a)); // a late event for a job that was stopped
      fire(5000);
      expect(media.started).toHaveLength(startsAtClose);
      expect(states(q)).toEqual(['paused', 'queued', 'paused']);
      expect(await q.job(a, 'resume')).toEqual(CLOSING_FAILED);
      expect(await q.job(b, 'resume')).toEqual(CLOSING_FAILED);
      expect(media.started).toHaveLength(startsAtClose);
    });

    it('a retry timer does nothing', async () => {
      const q = build();
      q.add(video());
      media.emit(error(jobAt(q, 0).id, 'HTTP Error 503', true));
      await q.shutdown();
      const attempts = saveAttempts();
      fire(5000);
      expect(media.started).toHaveLength(1);
      expect(jobAt(q, 0).state).toBe('queued');
      expect(saveAttempts()).toBe(attempts);
    });

    it('the save retry timer does nothing', async () => {
      saveFails.on = true;
      const q = build();
      q.add(video());
      await q.shutdown();
      saveFails.on = false;
      const attempts = saveAttempts();
      fire(SAVE_RETRY);
      expect(saveAttempts()).toBe(attempts);
    });

    it('a late engine event changes nothing', async () => {
      const q = build();
      q.add(video());
      const id = jobAt(q, 0).id;
      await q.shutdown();
      const before = q.snapshot();
      const attempts = saveAttempts();
      media.emit(progress(id));
      media.emit(done(id));
      media.emit(error(id, 'disk full', false));
      media.emit({ jobId: id, type: 'probed', sourceHeight: 720 });
      expect(q.snapshot()).toEqual(before);
      expect(saveAttempts()).toBe(attempts);
    });

    it.each(VERBS)('job() answers that Fetchly is closing for %s and changes nothing', async (verb) => {
      const q = build();
      q.add(video());
      media.emit(done(jobAt(q, 0).id));
      q.add(video('Second'));
      await q.shutdown();
      const before = q.snapshot();
      expect(await q.job(jobAt(q, 0).id, verb)).toEqual(CLOSING_FAILED);
      expect(await q.job(jobAt(q, 1).id, verb)).toEqual(CLOSING_FAILED);
      expect(q.snapshot()).toEqual(before);
      expect(media.discarded).toEqual([]);
    });

    it.each(GROUP_VERBS)('group() answers that Fetchly is closing for %s and changes nothing', async (verb) => {
      const q = build();
      q.add(playlist(2));
      const gid = groupAt(q).id;
      await q.shutdown();
      const before = q.snapshot();
      expect(await q.group(gid, verb)).toEqual(CLOSING_FAILED);
      expect(q.snapshot()).toEqual(before);
      expect(media.discarded).toEqual([]);
    });

    it('resumeAllPaused and a slot count that lets more in start nothing', async () => {
      const q = build({ maxConcurrent: 1 }, { jobs: [makeJob({ id: 'p', state: 'paused', dir, baseName: 'p' })], groups: [] });
      q.add(video('Running'));
      q.add(video('Waiting'));
      await q.shutdown();
      const starts = media.started.length;
      q.resumeAllPaused();
      q.setSettings(makeSettings({ maxConcurrent: 4 }));
      await tick();
      expect(media.started).toHaveLength(starts);
      expect(states(q)).not.toContain('probing');
    });

    it('a video added after shutdown is not started', async () => {
      const q = build();
      await q.shutdown();
      q.add(video());
      expect(media.started).toEqual([]);
    });
  });

  it('a resume waiting in the chain when shutdown starts does nothing', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    const release = holdStops();
    const pause = q.job(id, 'pause');
    const resume = q.job(id, 'resume');
    await tick();
    const shutting = q.shutdown();
    await tick();
    expect(jobAt(q, 0)).toMatchObject({ state: 'paused', interrupted: true }); // shutdown does not wait for the chain
    release();
    await shutting;
    expect(await pause).toEqual(OK); // the pause was already past its stop
    expect(await resume).toEqual(CLOSING_FAILED);
    expect(jobAt(q, 0).state).toBe('paused');
    expect(media.started).toHaveLength(1);
  });

  it.each(['resume', 'cancel', 'retry', 'remove', 'removeWithFile'] as const)(
    'a %s waiting in the chain when shutdown starts does nothing and answers that Fetchly is closing',
    async (verb) => {
      const q = build();
      q.add(video());
      const id = jobAt(q, 0).id;
      const release = holdStops();
      const pause = q.job(id, 'pause');
      const waiting = q.job(id, verb);
      await tick();
      const shutting = q.shutdown();
      release();
      await shutting;
      await pause;
      expect(await waiting).toEqual(CLOSING_FAILED);
      expect(q.snapshot().jobs).toHaveLength(1);
      expect(jobAt(q, 0).state).toBe('paused');
      expect(media.discarded).toEqual([]);
      expect(media.started).toHaveLength(1);
    },
  );

  it.each(GROUP_VERBS)('a group %s waiting in the chain when shutdown starts does nothing and answers that Fetchly is closing', async (verb) => {
    const q = build();
    q.add(playlist(2));
    const [a, b] = ids(q) as [string, string];
    const gid = groupAt(q).id;
    const release = holdStops();
    const pauses = [q.job(a, 'pause'), q.job(b, 'pause')]; // both members have a verb pending, so the group verb waits behind both
    const waiting = q.group(gid, verb);
    await tick();
    const shutting = q.shutdown();
    release();
    await shutting;
    await Promise.all(pauses);
    expect(await waiting).toEqual(CLOSING_FAILED);
    expect(q.snapshot().jobs).toHaveLength(2);
    expect(media.discarded).toEqual([]);
    expect(states(q)).toEqual(['paused', 'paused']);
  });

  it('a pause already past its stop when shutdown starts finishes: it finds the job already paused', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    const release = holdStops();
    const pause = q.job(id, 'pause');
    await tick();
    expect(media.stopped).toEqual([id]); // the pause is waiting for its stop
    const shutting = q.shutdown();
    release();
    expect(await pause).toEqual(OK);
    await shutting;
    expect(jobAt(q, 0)).toMatchObject({ state: 'paused', interrupted: false });
    expect(media.started).toHaveLength(1);
  });

  it('a cancel already in flight at shutdown still removes its row', async () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    const release = holdStops();
    const cancel = q.job(id, 'cancel');
    await tick();
    expect(media.discarded).toEqual([id]); // the cancel is waiting for its discard
    const shutting = q.shutdown();
    release();
    expect(await cancel).toEqual(OK);
    await shutting;
    expect(q.snapshot().jobs).toEqual([]);
    expect(saves.at(-1)?.jobs).toEqual([]);
    expect(loadedLastSave()).not.toBeNull();
  });
});

describe('a failing listener never stops the queue (G1)', () => {
  const thrower = (): never => {
    throw new Error('listener broke');
  };

  /** A queue with an active video and an active file download: [video id, file id]. */
  function twoActive(): { q: Queue; v: string; f: string } {
    const q = build();
    q.add(video());
    q.add(fileReq());
    const v = q.snapshot().jobs.find((j) => j.kind === 'media')?.id;
    const f = q.snapshot().jobs.find((j) => j.kind === 'file')?.id;
    if (v === undefined || f === undefined) throw new Error('no active jobs');
    expect(states(q)).toEqual(['probing', 'probing']);
    return { q, v, f };
  }

  describe('during shutdown', () => {
    it('a changed listener that always throws: shutdown resolves, each job gets its stop, saved first, then paused and not cut off', async () => {
      const { q, v, f } = twoActive();
      q.onChanged(thrower);
      const from = log.length;
      await expect(q.shutdown()).resolves.toBeUndefined();
      expect(media.stopped).toEqual([v]);
      expect(file.stopped).toEqual([f]);
      const during = log.slice(from);
      expect(during.indexOf('save')).toBeGreaterThanOrEqual(0);
      expect(during.indexOf('save')).toBeLessThan(during.indexOf('stop'));
      expect(saves.at(-1)?.jobs.map((j) => [j.id, j.state, j.interrupted])).toEqual([
        [v, 'paused', false],
        [f, 'paused', false],
      ]);
      expect(loadedLastSave()).not.toBeNull();
    });

    it('the same with one stop that fails: that job stays cut off and the other is cleared', async () => {
      const { q, v, f } = twoActive();
      q.onChanged(thrower);
      media.stopFails.add(v);
      await expect(q.shutdown()).resolves.toBeUndefined();
      expect(media.stopped).toEqual([v]);
      expect(file.stopped).toEqual([f]);
      expect(saves.at(-1)?.jobs.map((j) => [j.id, j.state, j.interrupted])).toEqual([
        [v, 'paused', true],
        [f, 'paused', false],
      ]);
      expect(q.snapshot().jobs.map((j) => j.interrupted)).toEqual([true, false]);
    });

    it('a save listener that throws on every call after registration, with the store failing: shutdown resolves and the stops are attempted', async () => {
      const { q, v, f } = twoActive();
      let registered = false;
      q.onSaveState(() => {
        if (registered) throw new Error('listener broke');
      });
      registered = true;
      saveFails.on = true;
      await expect(q.shutdown()).resolves.toBeUndefined();
      expect(media.stopped).toEqual([v]);
      expect(file.stopped).toEqual([f]);
      expect(q.snapshot().jobs.map((j) => [j.state, j.interrupted])).toEqual([
        ['paused', false],
        ['paused', false],
      ]);
    });
  });

  describe('no starving: the first listener throws and the second still gets the value', () => {
    it('changed listeners', () => {
      const q = buildBare();
      const got: Snapshot[] = [];
      q.onChanged(thrower);
      q.onChanged((s) => void got.push(s));
      q.add(video());
      expect(got).toHaveLength(1);
      expect(got[0]?.jobs).toHaveLength(1);
      expect(got[0]?.jobs[0]?.state).toBe('probing');
    });

    it('save-state listeners', () => {
      const q = buildBare();
      const got: (string | null)[] = [];
      let registered = false;
      q.onSaveState(() => {
        if (registered) throw new Error('listener broke');
      });
      registered = true;
      q.onSaveState((e) => void got.push(e));
      saveFails.on = true;
      q.add(video());
      expect(got).toEqual([null, saveMessage('disk full')]);
    });

    it('finished listeners', () => {
      const q = buildBare();
      const got: { kind: 'job' | 'group'; title: string; failed: number; skipped: number }[] = [];
      q.onFinished(thrower);
      q.onFinished((e) => void got.push(e));
      q.add(video('Talk'));
      media.emit(done(jobAt(q, 0).id));
      expect(got).toEqual([{ kind: 'job', title: 'Talk', failed: 0, skipped: 0 }]);
    });
  });

  describe('outside shutdown', () => {
    it('with a throwing changed listener, add does not throw, and the job is started and saved', () => {
      const q = build();
      q.onChanged(thrower);
      expect(() => q.add(video())).not.toThrow();
      expect(states(q)).toEqual(['probing']);
      expect(media.started).toHaveLength(1);
      expect(saves.at(-1)?.jobs.map((j) => j.state)).toEqual(['probing']);
    });

    it("with a throwing finished listener, the engine's done event does not throw, and the job is done and saved", () => {
      const q = build();
      q.onFinished(thrower);
      q.add(video());
      const id = jobAt(q, 0).id;
      expect(() => media.emit(done(id))).not.toThrow();
      expect(jobAt(q, 0).state).toBe('done');
      expect(saves.at(-1)?.jobs.map((j) => j.state)).toEqual(['done']);
    });
  });

  it('onSaveState with a listener that throws at registration still throws to the caller', () => {
    const q = build();
    expect(() =>
      q.onSaveState(() => {
        throw new Error('wiring broke');
      }),
    ).toThrow('wiring broke');
  });
});

describe('jobs cut off by a crash (7.7)', () => {
  const KINDS = ['media', 'file'] as const;
  type Kind = (typeof KINDS)[number];
  const cutOffMedia = (id: string, over: Partial<Job> = {}): Job => makeJob({ id, state: 'paused', interrupted: true, dir, baseName: id, ...over });
  const cutOffFile = (id: string, over: Partial<Job> = {}): Job =>
    makeJob({ id, kind: 'file', quality: null, baseName: null, fileName: `${id}.zip`, title: id, state: 'paused', interrupted: true, dir, bytesTotal: 5000, ...over });
  const cutOff = (kind: Kind, id: string, over: Partial<Job> = {}): Job => (kind === 'media' ? cutOffMedia(id, over) : cutOffFile(id, over));
  const seedOf = (jobs: Job[], groups: Group[] = []): Snapshot => ({ jobs, groups });
  const listGroup = (id: string): Group => ({ id, title: 'List', url: 'https://example.com/list', dir: join(dir, 'List'), createdAt: 1 });
  const interrupted = (q: Queue): boolean[] => q.snapshot().jobs.map((j) => j.interrupted);

  it('clears the flag when the check for old processes succeeded', async () => {
    const q = build({}, seedOf([cutOffMedia('m'), cutOffFile('f'), cutOffMedia('p', { interrupted: false })]), true);
    expect(interrupted(q)).toEqual([false, false, false]);
    expect(saves[0]?.jobs.map((j) => j.interrupted)).toEqual([false, false, false]); // before the first commit saved anything
    expect(states(q)).toEqual(['paused', 'paused', 'paused']);
    expect(media.started).toHaveLength(0);
    expect(await q.job('m', 'resume')).toEqual(OK);
    expect(await q.job('f', 'resume')).toEqual(OK);
    expect(states(q)).toEqual(['probing', 'probing', 'paused']);
  });

  it('clears the flag on every job, not only on paused ones', () => {
    const odd = makeJob({ id: 'odd', state: 'queued', interrupted: true, dir, baseName: 'odd' });
    const q = build({}, seedOf([odd, cutOffMedia('m')]), true);
    expect(interrupted(q)).toEqual([false, false]);
    expect(saves[0]?.jobs.map((j) => j.interrupted)).toEqual([false, false]);
  });

  it.each(KINDS)('refuses to resume a cut-off %s job when the check failed', async (kind) => {
    const q = build({}, seedOf([cutOff(kind, 'x')]), false);
    expect(await q.job('x', 'resume')).toEqual(CUT_OFF_FAILED);
    expect(jobAt(q, 0)).toMatchObject({ state: 'paused', interrupted: true });
    expect((kind === 'media' ? media : file).started).toHaveLength(0);
    expect(saves.at(-1)?.jobs[0]).toMatchObject({ state: 'paused', interrupted: true }); // the saved list still says so
  });

  it('reserves file and media destinations, including partials, without reserving playlist folders or skipped entries', () => {
    const jobs = [
      cutOffFile('archive'),
      cutOffMedia('movie'),
      cutOffMedia('placeholder', { state: 'skipped', groupId: 'g', index: 1, interrupted: false }),
    ];
    const q = build({}, seedOf(jobs, [listGroup('g')]), false);
    for (const leaf of ['Archive.ZIP', 'archive.zip.aria2', 'movie', 'MOVIE.mp4', 'movie.f137.part']) {
      expect(q.reservesPath(join(dir, leaf))).toBe(true);
    }
    expect(q.reservesPath(join(dir, 'archive.zip', 'nested', 'album'))).toBe(true);
    expect(q.reservesPath(join(dir, 'movie.mp4', 'album'))).toBe(true);
    for (const leaf of ['movie2', 'placeholder', 'List']) expect(q.reservesPath(join(dir, leaf))).toBe(false);
    expect(q.reservesPath(join(dir, 'other', 'archive.zip'))).toBe(false);
  });

  it('keeps the flag in the first save when the check failed', () => {
    build({}, seedOf([cutOffMedia('m'), cutOffFile('f')]), false);
    expect(saves[0]?.jobs.map((j) => j.interrupted)).toEqual([true, true]);
  });

  it('refuses to resume again after a refusal, and nothing about the job changed', async () => {
    const q = build({}, seedOf([cutOffMedia('m')]), false);
    const before = q.snapshot();
    await q.job('m', 'resume');
    await q.job('m', 'resume');
    expect(q.snapshot()).toEqual(before);
  });

  it('a paused job without the flag resumes although the check failed', async () => {
    const q = build({}, seedOf([cutOffMedia('m', { interrupted: false })]), false);
    expect(await q.job('m', 'resume')).toEqual(OK);
    expect(states(q)).toEqual(['probing']);
  });

  it('resumeAllPaused skips cut-off jobs and resumes the others', async () => {
    const q = build({ maxConcurrent: 3 }, seedOf([cutOffMedia('cut'), cutOffMedia('a', { interrupted: false }), cutOffFile('b', { interrupted: false })]), false);
    q.resumeAllPaused();
    await tick();
    expect(states(q)).toEqual(['paused', 'probing', 'probing']);
    expect(jobAt(q, 0).interrupted).toBe(true);
    expect(media.started.map((s) => s.job.id)).toEqual(['a']);
    expect(file.started.map((s) => s.job.id)).toEqual(['b']);
  });

  it('resumeAllPaused resumes every job when the check succeeded', async () => {
    const q = build({ maxConcurrent: 3 }, seedOf([cutOffMedia('cut'), cutOffMedia('a', { interrupted: false })]), true);
    q.resumeAllPaused();
    await tick();
    expect(states(q)).toEqual(['probing', 'probing']);
  });

  it('a group resume skips its cut-off member', async () => {
    const jobs = [
      cutOffMedia('cut', { groupId: 'g', index: 1 }),
      cutOffMedia('ok1', { groupId: 'g', index: 2, interrupted: false }),
      cutOffMedia('ok2', { groupId: 'g', index: 3, interrupted: false }),
    ];
    const q = build({}, seedOf(jobs, [listGroup('g')]), false);
    await q.group('g', 'resume');
    expect(states(q)).toEqual(['paused', 'probing', 'probing']);
    expect(jobAt(q, 0).interrupted).toBe(true);
    expect(media.started.map((s) => s.job.id)).toEqual(['ok1', 'ok2']);
  });

  it('holds restored queued group members across group and automatic resumes', async () => {
    const row = cutOffMedia('stale', { groupId: 'g', index: 1, state: 'queued', interrupted: false });
    const q = build({}, seedOf([row], [listGroup('g')]), false);
    q.resumeAllPaused();
    await q.group('g', 'resume');
    expect(await q.group('g', 'cancel')).toEqual(CUT_OFF_FAILED);
    expect(media.started).toEqual([]);
    q.confirmStraysGone();
    await q.group('g', 'resume');
    expect(media.started.map(s => s.job.id)).toEqual(['stale']);
  });

  it('after the owner confirms, the job resumes', async () => {
    const q = build({}, seedOf([cutOffMedia('m'), cutOffFile('f')]), false);
    expect((await q.job('m', 'resume')).ok).toBe(false);
    const savesBefore = saves.length;
    const changesBefore = changes;
    q.confirmStraysGone();
    expect(interrupted(q)).toEqual([false, false]); // every flag, both kinds
    expect(saves.length).toBeGreaterThan(savesBefore); // committed
    expect(saves.at(-1)?.jobs.map((j) => j.interrupted)).toEqual([false, false]);
    expect(changes).toBeGreaterThan(changesBefore);
    expect(states(q)).toEqual(['paused', 'paused']); // confirming resumes nothing by itself
    expect(media.started).toHaveLength(0);
    expect(await q.job('m', 'resume')).toEqual(OK);
    expect(await q.job('f', 'resume')).toEqual(OK);
    expect(states(q)).toEqual(['probing', 'probing']);
  });

  it('confirming when nothing is cut off changes nothing', () => {
    const q = build({}, seedOf([cutOffMedia('m', { interrupted: false })]), false);
    const before = q.snapshot();
    expect(() => q.confirmStraysGone()).not.toThrow();
    expect(q.snapshot()).toEqual(before);
  });

  it('a confirmation made while closing clears no mark: a job whose stop failed stays cut off (F1)', async () => {
    const q = build();
    q.add(video('A'));
    q.add(video('B'));
    const [a, b] = ids(q) as [string, string];
    const release = holdStops();
    media.stopFails.add(b);
    const shutting = q.shutdown();
    await tick();
    expect([...media.stopped].sort()).toEqual([a, b].sort()); // both stops are pending
    const savesBefore = saves.length;
    q.confirmStraysGone();
    expect(saves.length).toBe(savesBefore); // returned at once: nothing saved
    expect(interrupted(q)).toEqual([true, true]);
    release();
    await shutting;
    expect(saves.at(-1)?.jobs.map((j) => [j.id, j.state, j.interrupted])).toEqual([
      [a, 'paused', false],
      [b, 'paused', true],
    ]);
    expect(interrupted(q)).toEqual([false, true]);
  });

  it('a confirmation after shutdown has settled clears no mark either (F1)', async () => {
    const q = build();
    q.add(video('A'));
    const [a] = ids(q) as [string];
    media.stopFails.add(a);
    await q.shutdown();
    const savesBefore = saves.length;
    q.confirmStraysGone();
    expect(saves.length).toBe(savesBefore);
    expect(interrupted(q)).toEqual([true]);
    expect(saves.at(-1)?.jobs[0]?.interrupted).toBe(true);
  });

  it('a resume reads the flag when it runs, so a confirmation made right after it still counts', async () => {
    const q = build({}, seedOf([cutOffMedia('m')]), false);
    const resume = q.job('m', 'resume');
    q.confirmStraysGone();
    expect(await resume).toEqual(OK);
    expect(states(q)).toEqual(['probing']);
  });

  it.each(KINDS)('preserves a cut-off %s job and its partial files until confirmation', async (kind) => {
    const q = build({}, seedOf([cutOff(kind, 'x')]), false);
    const before = q.snapshot();
    const engine = kind === 'media' ? media : file;
    expect(await q.job('x', 'cancel')).toEqual(CUT_OFF_FAILED);
    expect(q.snapshot()).toEqual(before);
    expect(engine.stopped).toEqual([]);
    expect(engine.discarded).toEqual([]);
    expect(q.reservesPath(join(dir, kind === 'media' ? 'x.mp4' : 'x.zip'))).toBe(true);
    q.confirmStraysGone();
    expect(await q.job('x', 'cancel')).toEqual(OK);
    expect((kind === 'media' ? media : file).discarded).toEqual(['x']);
    expect(q.snapshot().jobs).toEqual([]);
  });

  it('preflights a group cancel before removing even a finished or safe member', async () => {
    const jobs = [
      cutOffMedia('finished', { groupId: 'g', index: 1, state: 'done', fileName: 'finished.mp4', interrupted: false }),
      cutOffMedia('ok', { groupId: 'g', index: 2, interrupted: false }),
      cutOffMedia('cut', { groupId: 'g', index: 3 }),
    ];
    const q = build({}, seedOf(jobs, [listGroup('g')]), false);
    const before = q.snapshot();
    expect(await q.group('g', 'cancel')).toEqual(CUT_OFF_FAILED);
    expect(media.discarded).toEqual([]);
    expect(q.snapshot()).toEqual(before);
    q.confirmStraysGone();
    expect(await q.group('g', 'cancel')).toEqual(OK);
    expect(q.snapshot()).toEqual({ jobs: [], groups: [] });
  });
});

describe('adding: one namespace, placeholders, real height (7.8)', () => {
  const names = (q: Queue): (string | null)[] => q.snapshot().jobs.map((j) => j.baseName ?? j.fileName);
  const videoIn = (title: string, where: string): QueueAdd => ({ ...video(title), dir: where, listings: listed(where) });
  const fileIn = (fileName: string, where: string): QueueAdd => ({ ...fileReq(fileName), dir: where, listings: listed(where) });
  const videoWith = (heights: number[]): QueueAdd => ({ ...video(), probe: { kind: 'media', title: 'Talk', thumbnail: null, heights } });
  const onDisk = (...files: string[]): void => {
    for (const name of files) writeFileSync(join(dir, name), 'existing');
  };
  /** An array with holes: a value where one is given, a hole where `undefined` is. */
  const sparse = (...values: (number | undefined)[]): number[] => {
    const list = new Array<number>(values.length);
    values.forEach((v, i) => {
      if (v !== undefined) list[i] = v;
    });
    return list;
  };

  describe('names taken from the disk', () => {
    it('a video does not take the name of a finished file left on disk', () => {
      onDisk('Talk.mp4');
      const q = build();
      q.add(video('Talk'));
      expect(jobAt(q, 0).baseName).toBe('Talk (2)');
    });

    it.each([
      [['Talk.mp4'], 'Talk (2)'],
      [['talk.MP4'], 'Talk (2)'],
      [['Talk.f137.mp4.part'], 'Talk (2)'],
      [['Talk.temp.mp4'], 'Talk (2)'],
      [['Talk'], 'Talk (2)'],
      [['Talk.mp4', 'Talk (2).mp4'], 'Talk (3)'],
      [['Talk2.mp4'], 'Talk'],
      [['Talkative.mp4'], 'Talk'],
      [['Tal.mp4'], 'Talk'],
      [[], 'Talk'],
    ])('a video called Talk next to %j on disk is named %s', (files, expected) => {
      onDisk(...files);
      const q = build();
      q.add(video('Talk'));
      expect(jobAt(q, 0).baseName).toBe(expected);
    });

    it('a stale aria2 control file blocks the name', () => {
      onDisk('a.zip.aria2');
      const q = build();
      q.add(fileReq('a.zip'));
      expect(jobAt(q, 0).fileName).toBe('a (2).zip');
    });

    it.each([
      [['a.zip'], 'a (2).zip'],
      [['A.ZIP'], 'a (2).zip'],
      [['a.zip.aria2'], 'a (2).zip'],
      [['a.zip.part'], 'a (2).zip'],
      [['a.zip', 'a (2).zip'], 'a (3).zip'],
      [['a.zipper'], 'a.zip'],
      [['a.txt'], 'a.zip'],
      [['b.zip'], 'a.zip'],
      [[], 'a.zip'],
    ])('a download of a.zip next to %j on disk is named %s', (files, expected) => {
      onDisk(...files);
      const q = build();
      q.add(fileReq('a.zip'));
      expect(jobAt(q, 0).fileName).toBe(expected);
    });

    it('a playlist item does not take a name that is on disk in its own folder', () => {
      const folder = join(dir, 'React Course');
      mkdirSync(folder);
      writeFileSync(join(folder, '01 - Part 1.mp4'), 'existing');
      const q = build();
      q.add(playlist(2));
      expect(q.snapshot().jobs.map((j) => j.baseName)).toEqual(['01 - Part 1 (2)', '02 - Part 2']);
    });

    it('a folder that does not exist yet holds no names, and adding into it does not throw', () => {
      const q = build();
      expect(() => q.add(videoIn('Talk', join(dir, 'not', 'there')))).not.toThrow();
      expect(jobAt(q, 0).baseName).toBe('Talk');
    });
  });

  describe('names taken by the listed jobs', () => {
    it('a file download and a queued video cannot share a name, in either order', () => {
      const q = build();
      q.add(video('Clip'));
      q.add(fileReq('Clip.mp4'));
      expect(names(q)).toEqual(['Clip', 'Clip (2).mp4']);

      media = new FakeEngine();
      file = new FakeEngine();
      const fresh = build();
      fresh.add(fileReq('Clip.mp4'));
      fresh.add(video('Clip'));
      expect(names(fresh)).toEqual(['Clip.mp4', 'Clip (2)']);
    });

    it("a video whose title extends another job's name gets its own name, in either order", () => {
      const q = build();
      q.add(video('Clip'));
      q.add(video('Clip.f137'));
      expect(names(q)).toEqual(['Clip', 'Clip (2).f137']);

      const reversed = build();
      reversed.add(video('Clip.f137'));
      reversed.add(video('Clip'));
      expect(names(reversed)).toEqual(['Clip.f137', 'Clip (2)']);
    });

    it('two videos with different names that merely start alike share nothing', () => {
      const q = build();
      q.add(video('Clip'));
      q.add(video('Clips'));
      q.add(video('Clip 2'));
      expect(names(q)).toEqual(['Clip', 'Clips', 'Clip 2']);
    });

    it('treats two spellings of one folder as the same folder', () => {
      const q = build();
      q.add(video('Talk'));
      q.add(videoIn('Talk', `${dir.toUpperCase()}\\`));
      q.add(videoIn('Talk', `${dir}\\sub\\..`));
      expect(names(q)).toEqual(['Talk', 'Talk (2)', 'Talk (3)']);
    });

    it('treats two spellings of one folder as the same folder for file downloads', () => {
      const q = build();
      q.add(fileReq('a.zip'));
      q.add(fileIn('a.zip', `${dir.toUpperCase()}\\`));
      expect(names(q)).toEqual(['a.zip', 'a (2).zip']);
    });

    it('does not share names between two different folders', () => {
      const q = build();
      q.add(video('Talk'));
      q.add(videoIn('Talk', join(dir, 'other')));
      q.add(fileReq('a.zip'));
      q.add(fileIn('a.zip', join(dir, 'other')));
      expect(names(q)).toEqual(['Talk', 'Talk', 'a.zip', 'a.zip']);
    });

    it.each(['done', 'failed', 'paused', 'queued'] as const)('a %s job holds its name', (state) => {
      const held = makeJob({ id: 'held', state, dir, baseName: 'Held', fileName: state === 'done' ? 'Held.mp4' : null });
      const heldFile = makeJob({ id: 'heldFile', kind: 'file', quality: null, baseName: null, fileName: 'kept.zip', title: 'kept.zip', state, dir });
      const q = build({ maxConcurrent: 1 }, { jobs: [held, heldFile], groups: [] });
      q.add(video('Held'));
      q.add(fileReq('kept.zip'));
      expect(names(q).slice(2)).toEqual(['Held (2)', 'kept (2).zip']);
    });

    it('a skipped job holds no name, neither a placeholder nor a file download', () => {
      const placeholder = makeJob({ id: 's', state: 'skipped', dir, baseName: 'Skipped', reason: 'private', url: '' });
      const skippedFile = makeJob({ id: 'sf', kind: 'file', quality: null, baseName: null, fileName: 'g.zip', title: 'g.zip', state: 'skipped', dir });
      const q = build({}, { jobs: [placeholder, skippedFile], groups: [] });
      q.add(video('Skipped'));
      q.add(fileReq('g.zip'));
      expect(names(q).slice(2)).toEqual(['Skipped', 'g.zip']);
    });

    it('a skipped placeholder does not hold a name', () => {
      const q = build();
      q.add(playlist(2, { unavailable: [1] }));
      expect(q.snapshot().jobs.map((j) => [j.state, j.baseName])).toEqual([
        ['skipped', '01 - Part 1'],
        ['probing', '02 - Part 2'],
      ]);
      q.add(playlist(2)); // the same folder: item 1 may take the placeholder's name, item 2 may not take the live job's
      expect(q.snapshot().jobs.slice(2).map((j) => j.baseName)).toEqual(['01 - Part 1', '02 - Part 2 (2)']);
    });

    it('a playlist folder holds its name against a video in the same folder', () => {
      const q = build();
      q.add(playlist(1, { title: 'React: Course?' })); // the folder is "React Course"
      q.add(video('React Course'));
      expect(names(q).slice(1)).toEqual(['React Course (2)']);
    });

    it('a playlist folder holds its name against a file download in the same folder', () => {
      const q = build();
      q.add(playlist(1, { title: 'React: Course?' }));
      q.add(fileReq('React Course.zip'));
      expect(names(q).slice(1)).toEqual(['React Course (2).zip']);
    });

    it('a playlist folder holds its name however the parent folder is spelled', () => {
      const q = build();
      q.add(playlist(1, { title: 'React: Course?' }));
      q.add(videoIn('React Course', `${dir.toUpperCase()}\\`));
      expect(names(q).slice(1)).toEqual(['React Course (2)']);
    });

    it('a playlist folder loaded with another spelling of its parent still holds its name', () => {
      const parent = dir.replace(/\\/gu, '/'); // forward slashes: the same folder
      const member = makeJob({ id: 'm', groupId: 'g', index: 1, state: 'done', dir: `${parent}/React Course`, baseName: '01 - Part 1', fileName: '01 - Part 1.mp4' });
      const group: Group = { id: 'g', title: 'React: Course?', url: 'https://example.com/list', dir: `${parent}/React Course`, createdAt: 1 };
      const q = build({}, { jobs: [member], groups: [group] });
      q.add(video('React Course'));
      expect(names(q).slice(1)).toEqual(['React Course (2)']);
    });

    it('a playlist folder holds nothing in another parent folder', () => {
      const q = build();
      q.add(playlist(1, { title: 'React: Course?' }));
      q.add(videoIn('React Course', join(dir, 'elsewhere')));
      expect(names(q).slice(1)).toEqual(['React Course']);
    });

    it('a playlist keeps its own folder name, and the item names stay distinct, when it is added twice', () => {
      const q = build();
      q.add(playlist(2));
      q.add(playlist(2));
      const { groups, jobs } = q.snapshot();
      expect(groups.map((g) => g.dir)).toEqual([join(dir, 'React Course'), join(dir, 'React Course')]);
      expect(jobs.map((j) => j.baseName)).toEqual(['01 - Part 1', '02 - Part 2', '01 - Part 1 (2)', '02 - Part 2 (2)']);
    });

    it('a playlist keeps its own folder name even when a video holds that name', () => {
      const q = build();
      q.add(video('React Course'));
      q.add(playlist(1, { title: 'React: Course?' }));
      expect(groupAt(q).dir).toBe(join(dir, 'React Course'));
    });

    it('two playlist items with the same title get different names in one add', () => {
      const q = build();
      q.add({
        ...playlist(2),
        listings: listed(dir, 'Same'),
        probe: {
          kind: 'playlist',
          title: 'Same',
          entries: [
            { index: 1, url: 'https://example.com/v/1', title: 'Same', unavailable: false, reason: null },
            { index: 2, url: 'https://example.com/v/2', title: 'Same', unavailable: false, reason: null },
            // Two entries with one index and one title: only the claims of this very call can tell them apart.
            { index: 2, url: 'https://example.com/v/3', title: 'Same', unavailable: false, reason: null },
          ],
        },
      });
      expect(q.snapshot().jobs.map((j) => j.baseName)).toEqual(['01 - Same', '02 - Same', '02 - Same (2)']);
    });

    it('three entries with one index and one title get three names in one add', () => {
      const q = build();
      q.add({
        ...playlist(2),
        listings: listed(dir, 'Dots'),
        probe: {
          kind: 'playlist',
          title: 'Dots',
          entries: [
            { index: 1, url: 'https://example.com/v/1', title: 'A', unavailable: false, reason: null },
            { index: 1, url: 'https://example.com/v/2', title: 'A', unavailable: false, reason: null },
            { index: 1, url: 'https://example.com/v/3', title: 'A', unavailable: false, reason: null },
          ],
        },
      });
      expect(q.snapshot().jobs.map((j) => j.baseName)).toEqual(['01 - A', '01 - A (2)', '01 - A (3)']);
    });
  });

  describe('the real height (Q2)', () => {
    const ROWS: [string, number[], number | null][] = [
      ['one height', [1080], 1080],
      ['two heights, the larger first', [1080, 720], 1080],
      ['three heights, the largest in the middle', [720, 2160, 1080], 2160],
      ['no height', [], null],
      ['zero, NaN and a negative number', [0, Number.NaN, -5], null],
      ['NaN and then a good height', [Number.NaN, 720], 720],
      ['Infinity and then a good height', [Number.POSITIVE_INFINITY, 480], 480],
      ['only Infinity', [Number.POSITIVE_INFINITY], null],
      ['minus Infinity and a good height', [Number.NEGATIVE_INFINITY, 360], 360],
      ['zero and one', [0, 1], 1],
      ['text', ['1080' as unknown as number], null],
      ['null and a good height', [null as unknown as number, 720], 720],
      ['a hole', sparse(undefined), null],
      ['a good height and then a hole', sparse(1080, undefined), 1080],
      ['a hole and then a good height', sparse(undefined, 1080), 1080],
    ];

    it('records the real height of a single video when it is added', () => {
      const q = build();
      q.add({ ...video(), probe: { kind: 'media', title: 'Talk', thumbnail: null, heights: [1080, 720] } });
      expect(jobAt(q, 0).sourceHeight).toBe(1080);
      expect(saves.at(-1)?.jobs[0]?.sourceHeight).toBe(1080);
    });

    it('gives playlist items and file downloads no height', () => {
      const q = build();
      q.add(playlist(2));
      q.add(fileReq());
      expect(q.snapshot().jobs.map((j) => j.sourceHeight)).toEqual([null, null, null]);
    });

    it.each(ROWS)('takes the largest height that can be stored from the probe: %s', (_label, heights, expected) => {
      const q = build();
      q.add(videoWith(heights));
      expect(jobAt(q, 0).sourceHeight).toBe(expected);
      expect(saves.at(-1)?.jobs[0]?.sourceHeight).toBe(expected);
      expect(loadedLastSave()?.jobs[0]?.sourceHeight).toBe(expected); // the stored list keeps exactly what was saved
    });

    it('ignores heights that could not be stored', () => {
      const q = build();
      q.add(videoWith([0, Number.NaN, -5]));
      q.add(videoWith([Number.NaN, 720]));
      expect(q.snapshot().jobs.map((j) => j.sourceHeight)).toEqual([null, 720]);
    });

    it('stores the height the engine found and saves it', () => {
      const q = build();
      q.add(videoWith([]));
      const id = jobAt(q, 0).id;
      const savesBefore = saves.length;
      const changesBefore = changes;
      media.emit({ jobId: id, type: 'probed', sourceHeight: 2160 });
      expect(jobAt(q, 0)).toMatchObject({ state: 'probing', sourceHeight: 2160 });
      expect(saves).toHaveLength(savesBefore + 1);
      expect(saves.at(-1)?.jobs[0]).toMatchObject({ state: 'probing', sourceHeight: 2160 });
      expect(changes).toBeGreaterThan(changesBefore);
      expect(loadedLastSave()?.jobs[0]?.sourceHeight).toBe(2160);
    });

    it('replaces the height of the probe with the height the engine found', () => {
      const q = build();
      q.add(videoWith([1080]));
      media.emit({ jobId: jobAt(q, 0).id, type: 'probed', sourceHeight: 2160 });
      expect(jobAt(q, 0).sourceHeight).toBe(2160);
    });

    it.each([1, 4320, 0.5])('stores the height %s the engine found', (height) => {
      const q = build();
      q.add(videoWith([]));
      media.emit({ jobId: jobAt(q, 0).id, type: 'probed', sourceHeight: height });
      expect(jobAt(q, 0).sourceHeight).toBe(height);
      expect(loadedLastSave()?.jobs[0]?.sourceHeight).toBe(height);
    });

    it('stores a height that arrives while the job is already downloading, and keeps its state', () => {
      const q = build();
      q.add(videoWith([]));
      const id = jobAt(q, 0).id;
      media.emit(progress(id));
      media.emit({ jobId: id, type: 'probed', sourceHeight: 720 });
      expect(jobAt(q, 0)).toMatchObject({ state: 'downloading', sourceHeight: 720 });
    });

    it('ignores a height that arrives for a job that is not running any more', async () => {
      const q = build();
      q.add(videoWith([]));
      const id = jobAt(q, 0).id;
      await q.job(id, 'pause');
      const savesBefore = saves.length;
      media.emit({ jobId: id, type: 'probed', sourceHeight: 720 });
      media.emit({ jobId: 'unknown-id', type: 'probed', sourceHeight: 720 });
      expect(jobAt(q, 0).sourceHeight).toBeNull();
      expect(saves).toHaveLength(savesBefore);
    });

    const BAD: [string, unknown][] = [
      ['0', 0],
      ['NaN', Number.NaN],
      ['-1', -1],
      ['Infinity', Number.POSITIVE_INFINITY],
      ['-Infinity', Number.NEGATIVE_INFINITY],
      ['text', '1080'],
      ['null', null],
      ['undefined', undefined],
    ];

    it.each(BAD)('never stores a height the stored list would reject: %s', (_label, bad) => {
      const q = build();
      q.add(videoWith([]));
      q.add(videoWith([1080]));
      const [unknown, known] = ids(q) as [string, string];
      const savesBefore = saves.length;
      media.emit({ jobId: unknown, type: 'probed', sourceHeight: bad } as unknown as EngineEvent);
      media.emit({ jobId: known, type: 'probed', sourceHeight: bad } as unknown as EngineEvent);
      expect(q.snapshot().jobs.map((j) => j.sourceHeight)).toEqual([null, 1080]); // nothing stored, the earlier value is kept
      expect(saves).toHaveLength(savesBefore);
      expect(loadedLastSave()).not.toBeNull();
    });
  });
});

describe('deleting the file (7.9)', () => {
  const KINDS = ['media', 'file'] as const;
  type Kind = (typeof KINDS)[number];

  /** A finished job of the kind whose file is `Talk.mp4` (or `Talk.zip`) in the download folder; the file itself is not created. */
  function finishedJob(kind: Kind): { q: Queue; id: string; name: string } {
    const q = build();
    const name = kind === 'media' ? 'Talk.mp4' : 'Talk.zip';
    q.add(kind === 'media' ? video('Talk') : fileReq(name));
    const id = jobAt(q, 0).id;
    (kind === 'media' ? media : file).emit(done(id, name));
    expect(jobAt(q, 0)).toMatchObject({ state: 'done', fileName: name });
    return { q, id, name };
  }

  it.each(['directory', 'link'])('keeps the row and refuses a %s without attempting removal', async kind => {
    const { q, id, name } = finishedJob('media');
    const target = join(dir, name);
    const outside = join(dir, 'other');
    mkdirSync(outside);
    if (kind === 'directory') mkdirSync(target);
    else symlinkSync(outside, target, 'junction');
    writeFileSync(join(target, 'inner.txt'), 'keep me');
    const rm = vi.mocked(rmSync).mockClear();
    const detail = 'The selected item is not a regular file';
    expect(await q.job(id, 'removeWithFile')).toEqual({
      ok: false, error: 'Could not delete the file: ' + detail, code: 'deleteFailed', detail,
    });
    expect(rm).not.toHaveBeenCalled();
    expect(q.snapshot().jobs.map(j => [j.id, j.state])).toEqual([[id, 'done']]);
    expect(readFileSync(join(target, 'inner.txt'), 'utf8')).toBe('keep me');
  });

  for (const [stage, operation] of [['listing', readdirSync], ['lookup', lstatSync], ['removal', rmSync]] as const) {
    it.each(['ENOENT', 'EACCES'])('handles %s during ' + stage, async code => {
      const { q, id, name } = finishedJob('file');
      const path = join(dir, name);
      writeFileSync(path, 'keep');
      const fault = vi.mocked(operation).mockImplementationOnce(() => { throw Object.assign(Error('OS detail'), { code }); });
      try {
        const result = await q.job(id, 'removeWithFile');
        expect(readFileSync(path, 'utf8')).toBe('keep');
        if (code === 'EACCES') {
          expect(result).toEqual({ ok: false, error: 'Could not delete the file: OS detail', code: 'deleteFailed', detail: 'OS detail' });
          expect(jobAt(q, 0).id).toBe(id);
          expect(await q.job(id, 'removeWithFile')).toEqual(OK);
          expect(existsSync(path)).toBe(false);
        } else expect(result).toEqual(OK);
        expect(q.snapshot().jobs).toEqual([]);
      } finally { fault.mockReset(); }
    });
  }

  it.each(['failed', 'skipped'] as const)('a %s job loses its row but never a file, even one of the name it was to get', async (state) => {
    const fileJob = makeJob({ id: 'f', kind: 'file', quality: null, baseName: null, fileName: 'a.zip', title: 'a.zip', state, reason: 'x', dir });
    const mediaJob = makeJob({ id: 'm', state, reason: 'x', dir, baseName: 'Talk', fileName: 'Talk.mp4' });
    writeFileSync(join(dir, 'a.zip'), 'someone else');
    writeFileSync(join(dir, 'Talk.mp4'), 'someone else');
    const q = build({}, { jobs: [fileJob, mediaJob], groups: [] });
    expect(await q.job('f', 'removeWithFile')).toEqual(OK);
    expect(await q.job('m', 'removeWithFile')).toEqual(OK);
    expect(q.snapshot().jobs).toEqual([]);
    expect(existsSync(join(dir, 'a.zip'))).toBe(true);
    expect(existsSync(join(dir, 'Talk.mp4'))).toBe(true);
  });

  it('a job that is not finished keeps its row and its file', async () => {
    const paused = makeJob({ id: 'p', state: 'paused', dir, baseName: 'Talk', fileName: 'Talk.mp4' });
    writeFileSync(join(dir, 'Talk.mp4'), 'partial');
    const q = build({}, { jobs: [paused], groups: [] });
    expect(await q.job('p', 'removeWithFile')).toEqual(OK);
    expect(q.snapshot().jobs).toHaveLength(1);
    expect(existsSync(join(dir, 'Talk.mp4'))).toBe(true);
  });

  it('keeps the row and reports the error when the file of a download cannot be deleted', async () => {
    const { q, id, name } = finishedJob('file');
    const target = join(dir, name);
    mkdirSync(target);
    writeFileSync(join(target, 'inner.txt'), 'keep me');
    const result = await q.job(id, 'removeWithFile');
    expect(result.ok).toBe(false);
    expect(q.snapshot().jobs).toHaveLength(1);
    expect(existsSync(join(target, 'inner.txt'))).toBe(true);
  });

  it('touches nothing else in the folder when the file cannot be deleted', async () => {
    const { q, id, name } = finishedJob('media');
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, 'inner.txt'), 'keep me');
    writeFileSync(join(dir, 'other.txt'), 'other');
    await q.job(id, 'removeWithFile');
    expect(existsSync(join(dir, 'other.txt'))).toBe(true);
    expect(existsSync(join(dir, name, 'inner.txt'))).toBe(true);
  });

  it('a group member whose file cannot be deleted stays with its group', async () => {
    const q = build();
    q.add(playlist(1));
    const id = jobAt(q, 0).id;
    media.emit(done(id, 'Part 1.mp4'));
    const target = join(jobAt(q, 0).dir, 'Part 1.mp4');
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, 'inner.txt'), 'keep me');
    expect((await q.job(id, 'removeWithFile')).ok).toBe(false);
    expect(q.snapshot().jobs).toHaveLength(1);
    expect(q.snapshot().groups).toHaveLength(1);
    expect(loadedLastSave()).not.toBeNull();
  });

  it('the row can be removed once the file no longer blocks it', async () => {
    const { q, id, name } = finishedJob('media');
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, 'inner.txt'), 'keep me');
    expect((await q.job(id, 'removeWithFile')).ok).toBe(false);
    rmSync(join(dir, name), { recursive: true });
    expect(await q.job(id, 'removeWithFile')).toEqual(OK);
    expect(q.snapshot().jobs).toEqual([]);
  });

  it.each(KINDS)('removes the row when the file of a %s job is already gone', async (kind) => {
    const { q, id } = finishedJob(kind);
    expect(await q.job(id, 'removeWithFile')).toEqual(OK);
    expect(q.snapshot().jobs).toEqual([]);
  });

  it('removes the row and the file when the file is there', async () => {
    const { q, id, name } = finishedJob('media');
    writeFileSync(join(dir, name), 'video');
    writeFileSync(join(dir, 'other.mp4'), 'someone else');
    expect(await q.job(id, 'removeWithFile')).toEqual(OK);
    expect(existsSync(join(dir, name))).toBe(false);
    expect(existsSync(join(dir, 'other.mp4'))).toBe(true);
    expect(q.snapshot().jobs).toEqual([]);
  });
});

describe('a group is announced after a cancel (7.10)', () => {
  const GROUP_TITLE = 'React: Course?';

  it('announces the playlist when its last unfinished item is cancelled', async () => {
    const q = build();
    q.add(playlist(2));
    const [a, b] = ids(q) as [string, string];
    media.emit(done(a));
    await q.job(b, 'pause');
    expect(finished).toEqual([]);
    expect(await q.job(b, 'cancel')).toEqual(OK);
    expect(finished).toEqual([{ kind: 'group', title: GROUP_TITLE, failed: 0, skipped: 0 }]);
  });

  it.each(['queued', 'probing', 'downloading', 'merging', 'paused'] as const)('announces the playlist when its last item is cancelled while it is %s', async (state) => {
    const q = build();
    q.add(playlist(2));
    const [a, b] = ids(q) as [string, string];
    media.emit(done(a));
    if (state === 'queued') media.emit(error(b, 'HTTP Error 503', true));
    if (state === 'downloading' || state === 'merging') media.emit(progress(b));
    if (state === 'merging') media.emit({ jobId: b, type: 'merging' });
    if (state === 'paused') await q.job(b, 'pause');
    expect(jobAt(q, 1).state).toBe(state);
    expect(finished).toEqual([]);
    expect(await q.job(b, 'cancel')).toEqual(OK);
    expect(finished).toEqual([{ kind: 'group', title: GROUP_TITLE, failed: 0, skipped: 0 }]);
  });

  it('does not announce when every remaining item is skipped', async () => {
    const q = build();
    q.add(playlist(3, { unavailable: [1, 2] }));
    expect(states(q)).toEqual(['skipped', 'skipped', 'probing']);
    expect(await q.job(jobAt(q, 2).id, 'cancel')).toEqual(OK);
    expect(q.snapshot().jobs).toHaveLength(2);
    expect(finished).toEqual([]);
  });

  it('announces when a remaining item failed', async () => {
    const q = build();
    q.add(playlist(3, { unavailable: [3] }));
    const [a, b] = ids(q) as [string, string, string];
    media.emit(error(b, 'disk full', false));
    expect(finished).toEqual([]); // the first item is still running
    expect(await q.job(a, 'cancel')).toEqual(OK);
    expect(finished).toEqual([{ kind: 'group', title: GROUP_TITLE, failed: 1, skipped: 1 }]);
  });

  it('announces when a remaining item is done and another was skipped', async () => {
    const q = build();
    q.add(playlist(3, { unavailable: [3] }));
    const [a, b] = ids(q) as [string, string, string];
    media.emit(done(a));
    expect(await q.job(b, 'cancel')).toEqual(OK);
    expect(finished).toEqual([{ kind: 'group', title: GROUP_TITLE, failed: 0, skipped: 1 }]);
  });

  it('does not announce while another item is still unfinished', async () => {
    const q = build();
    q.add(playlist(3));
    const [a, b, c] = ids(q) as [string, string, string];
    media.emit(done(a));
    await q.job(b, 'pause');
    expect(await q.job(c, 'cancel')).toEqual(OK);
    expect(states(q)).toEqual(['done', 'paused']);
    expect(finished).toEqual([]);
  });

  it('announces at the cancel that leaves nothing unfinished, once, and not before', async () => {
    const q = build();
    q.add(playlist(3));
    const [a, b, c] = ids(q) as [string, string, string];
    media.emit(done(a));
    await q.job(b, 'cancel'); // c is still running
    expect(finished).toEqual([]);
    await q.job(c, 'cancel');
    expect(finished).toHaveLength(1);
  });

  it.each(['failed', 'skipped'] as const)('does not announce when the cancelled item had already %s', async (outcome) => {
    const q = build();
    q.add(playlist(3));
    const [a, b, c] = ids(q) as [string, string, string];
    media.emit(done(a));
    media.emit(outcome === 'failed' ? error(b, 'disk full', false) : error(b, 'private', false, 'skipped'));
    media.emit(done(c)); // the playlist is over: announced once, by the engine event
    expect(finished).toHaveLength(1);
    await q.job(b, 'cancel');
    expect(q.snapshot().jobs).toHaveLength(2);
    expect(finished).toHaveLength(1);
  });

  it('does not announce when a finished row is removed', async () => {
    const jobs = ['a', 'b', 'c'].map((id, i) => makeJob({ id, groupId: 'g', index: i + 1, state: 'done', dir, baseName: id, fileName: `${id}.mp4` }));
    const group: Group = { id: 'g', title: GROUP_TITLE, url: 'https://example.com/list', dir, createdAt: 1 };
    const q = build({}, { jobs, groups: [group] });
    expect(await q.job('a', 'remove')).toEqual(OK);
    expect(await q.job('b', 'removeWithFile')).toEqual(OK);
    expect(ids(q)).toEqual(['c']);
    expect(finished).toEqual([]);
  });

  it('does not announce on a group cancel', async () => {
    const q = build();
    q.add(playlist(3));
    const [a] = ids(q) as [string, string, string];
    media.emit(done(a));
    expect(await q.group(groupAt(q).id, 'cancel')).toEqual(OK);
    expect(q.snapshot()).toEqual({ jobs: [], groups: [] });
    expect(finished).toEqual([]);
  });

  it('does not announce on a group cancel that removes a running item before a failed one', async () => {
    const q = build();
    q.add(playlist(2));
    const [a, b] = ids(q) as [string, string];
    media.emit(error(b, 'disk full', false)); // b has failed and stays listed until its own cancel; a still runs
    expect(finished).toEqual([]);
    expect(await q.group(groupAt(q).id, 'cancel')).toEqual(OK);
    expect(media.discarded).toContain(a);
    expect(q.snapshot()).toEqual({ jobs: [], groups: [] });
    expect(finished).toEqual([]);
  });

  it('does not announce on a group cancel that leaves a member behind', async () => {
    const q = build();
    q.add(playlist(3));
    const [a, , c] = ids(q) as [string, string, string];
    media.emit(done(a));
    media.stopFails.add(c);
    expect((await q.group(groupAt(q).id, 'cancel')).ok).toBe(false);
    expect(finished).toEqual([]);
  });

  it('cancelling the only item announces nothing', async () => {
    const q = build();
    q.add(playlist(1));
    await q.job(jobAt(q, 0).id, 'cancel');
    expect(finished).toEqual([]);
    q.add(video());
    await q.job(jobAt(q, 0).id, 'cancel');
    expect(finished).toEqual([]);
  });

  it('cancelling a lone job announces nothing', async () => {
    const q = build();
    q.add(video('One'));
    q.add(video('Two'));
    media.emit(done(jobAt(q, 0).id));
    expect(finished).toEqual([{ kind: 'job', title: 'One', failed: 0, skipped: 0 }]);
    await q.job(jobAt(q, 1).id, 'cancel');
    expect(finished).toHaveLength(1);
  });

  it('the announcement after an engine event still fires when every member ended skipped', () => {
    const q = build();
    q.add(playlist(2));
    const [a, b] = ids(q) as [string, string];
    media.emit(error(a, 'private', false, 'skipped'));
    expect(finished).toEqual([]);
    media.emit(error(b, 'removed', false, 'skipped'));
    expect(finished).toEqual([{ kind: 'group', title: GROUP_TITLE, failed: 0, skipped: 2 }]);
  });
});

describe('the total of a media download (UI spec 2b)', () => {
  const total = (q: Queue) => jobAt(q, 0).bytesTotal;

  it('clears a media total when a progress event says the total is unknown', () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit({ jobId: id, type: 'progress', bytesDone: 10, bytesTotal: 100, speed: 5, eta: 18 });
    expect(total(q)).toBe(100);
    media.emit({ jobId: id, type: 'progress', bytesDone: 20, bytesTotal: null, speed: 5, eta: null });
    expect(total(q)).toBeNull();
    expect(jobAt(q, 0).bytesDone).toBe(20);
  });

  it('takes the next stream total once it is known again', () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit({ jobId: id, type: 'progress', bytesDone: 10, bytesTotal: 100, speed: 5, eta: 18 });
    media.emit({ jobId: id, type: 'progress', bytesDone: 0, bytesTotal: null, speed: 0, eta: null });
    media.emit({ jobId: id, type: 'progress', bytesDone: 3, bytesTotal: 40, speed: 1, eta: 37 });
    expect(total(q)).toBe(40);
  });

  it('keeps a file total when a progress event says the total is unknown', () => {
    const q = build();
    q.add(fileReq());
    const id = jobAt(q, 0).id;
    expect(total(q)).toBe(5000); // the size the probe gave
    file.emit({ jobId: id, type: 'progress', bytesDone: 10, bytesTotal: null, speed: 5, eta: null });
    expect(total(q)).toBe(5000);
    file.emit({ jobId: id, type: 'progress', bytesDone: 20, bytesTotal: 6000, speed: 5, eta: null });
    file.emit({ jobId: id, type: 'progress', bytesDone: 30, bytesTotal: null, speed: 5, eta: null });
    expect(total(q)).toBe(6000);
  });

  it('a media download that finishes after an unknown total keeps its done bytes', () => {
    const q = build();
    q.add(video());
    const id = jobAt(q, 0).id;
    media.emit({ jobId: id, type: 'progress', bytesDone: 10, bytesTotal: 100, speed: 5, eta: 18 });
    media.emit({ jobId: id, type: 'progress', bytesDone: 70, bytesTotal: null, speed: 5, eta: null });
    media.emit({ jobId: id, type: 'done', fileName: 'Talk.mp4', actualHeight: 720 });
    expect(jobAt(q, 0)).toMatchObject({ state: 'done', bytesDone: 70, bytesTotal: null });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// A3 Task T3 (plan 3.4, X17, B4): `QueueDeps.extrasFor(job)` is called by `commit`, once per engine start, with the job
// after its start transition. A throw fails that job (no engine call, attempts unchanged, partial data kept, announced
// once) and the freed slot is filled by the same commit's next round: a loop, no re-entry, one notify at the end.
// ---------------------------------------------------------------------------------------------------------------------
describe('extrasFor at every engine start (A3)', () => {
  const COULD_NOT_START = 'could not start the download';
  const COOKIES_GONE = 'the sign-in sent with this link was not kept; send it again from the browser';
  const REFERER = 'https://a.example/watch';
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
  const extrasOf = (job: Job): RunExtras => ({ referer: `https://a.example/${job.id}`, userAgent: null, cookies: null });
  const RETRY_TIMERS = (): Timer[] => timers.filter((t) => RETRY_DELAYS_MS.includes(t.ms));

  /** An extrasFor that records its calls and answers a distinct object for each job. */
  function recorder(throwFor: (job: Job) => unknown = () => undefined): {
    extrasFor: (job: Job) => RunExtras;
    seen: Job[];
    answers: Map<string, RunExtras>;
  } {
    const seen: Job[] = [];
    const answers = new Map<string, RunExtras>();
    return {
      seen,
      answers,
      extrasFor: (job) => {
        seen.push(job);
        const thrown = throwFor(job);
        if (thrown !== undefined) throw thrown;
        const answer = extrasOf(job);
        answers.set(job.id, answer);
        return answer;
      },
    };
  }

  it('is called once per engine start, with the started job after its start transition, and its answer is the start’s extras', () => {
    const r = recorder();
    const q = build({}, undefined, true, { extrasFor: r.extrasFor });
    q.add(video('A'));
    q.add(fileReq('f.zip'));
    expect(r.seen).toHaveLength(2);
    expect(r.seen.map((j) => j.state)).toEqual(['probing', 'probing']);
    expect(r.seen.map((j) => j.kind)).toEqual(['media', 'file']);
    expect(r.seen[0]).toEqual(media.started[0]?.job);
    expect(r.seen[1]).toEqual(file.started[0]?.job);
    expect(media.started[0]?.ctx.extras).toBe(r.answers.get(r.seen[0]?.id ?? ''));
    expect(file.started[0]?.ctx.extras).toBe(r.answers.get(r.seen[1]?.id ?? ''));
  });

  it('hands the engine null when extrasFor answers null (not undefined)', () => {
    const q = build({}, undefined, true, { extrasFor: () => null });
    q.add(video('A'));
    q.add(fileReq('f.zip'));
    expect(media.started[0]?.ctx.extras).toBeNull();
    expect(file.started[0]?.ctx.extras).toBeNull();
  });

  it('is called for jobs that start and for no other: not for a waiting job, a skipped item or a paused one', () => {
    const r = recorder();
    const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: r.extrasFor });
    q.add(video('A'));
    q.add(video('B'));
    expect(r.seen.map((j) => j.title)).toEqual(['A']); // B waits for the slot
    media.emit(done(jobAt(q, 0).id));
    expect(r.seen.map((j) => j.title)).toEqual(['A', 'B']);

    const r2 = recorder();
    const q2 = build({}, undefined, true, { extrasFor: r2.extrasFor });
    q2.add(playlist(3, { unavailable: [2] }));
    expect(r2.seen.map((j) => j.index)).toEqual([1, 3]); // the skipped placeholder never starts
  });

  it('is not called again by progress, by a settings save or by a notify: only by a start', () => {
    const r = recorder();
    const q = build({}, undefined, true, { extrasFor: r.extrasFor });
    q.add(video('A'));
    const id = jobAt(q, 0).id;
    media.emit(progress(id));
    media.emit(progress(id, 50));
    q.setSettings(makeSettings({ maxConcurrent: 2 }));
    expect(r.seen).toHaveLength(1);
  });

  it('is called again for a resume, a retry and a retry after a failure the engine called retryable', async () => {
    const r = recorder();
    const q = build({}, undefined, true, { extrasFor: r.extrasFor });
    q.add(video('A'));
    const id = jobAt(q, 0).id;
    expect(r.seen).toHaveLength(1);

    expect(await q.job(id, 'pause')).toEqual(OK);
    expect(r.seen).toHaveLength(1); // a pause starts nothing
    expect(await q.job(id, 'resume')).toEqual(OK);
    expect(r.seen).toHaveLength(2);
    expect(r.seen[1]).toMatchObject({ id, state: 'probing' });
    expect(media.started).toHaveLength(2);

    media.emit(error(id, 'nope', false));
    expect(jobAt(q, 0).state).toBe('failed');
    expect(await q.job(id, 'retry')).toEqual(OK);
    expect(r.seen).toHaveLength(3);
    expect(media.started).toHaveLength(3);

    media.emit(error(id, 'net', true)); // the engine says: try again after a delay
    expect(r.seen).toHaveLength(3);
    fire(RETRY_DELAYS_MS[0] ?? 0);
    expect(r.seen).toHaveLength(4);
    expect(media.started).toHaveLength(4);
    for (const call of r.seen) expect(call.id).toBe(id);
  });

  describe('a throw of ExtrasError', () => {
    const throwsExtras = (): ((job: Job) => RunExtras) => () => {
      throw new ExtrasError(COOKIES_GONE);
    };

    // Factories, not requests: `dir` is made by beforeEach, after the table is built.
    it.each([
      ['a video', () => video('A'), () => media],
      ['a file', () => fileReq('f.zip'), () => file],
    ])('fails %s with its reason: no engine call, one finished event, saved', (_name, req, engineOf) => {
      const q = build({}, undefined, true, { extrasFor: throwsExtras() });
      q.add(req());
      expect(engineOf().started).toHaveLength(0);
      expect(engineOf().stopped).toEqual([]);
      expect(engineOf().discarded).toEqual([]);
      expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: COOKIES_GONE, attempts: 0, speed: 0, eta: null });
      expect(finished).toEqual([{ kind: 'job', title: jobAt(q, 0).title, failed: 1, skipped: 0 }]);
      expect(saves.at(-1)?.jobs[0]).toMatchObject({ state: 'failed', reason: COOKIES_GONE, attempts: 0 });
      expect(loadedLastSave()).not.toBeNull(); // the failed list loads again
      expect(RETRY_TIMERS()).toEqual([]); // no retry is scheduled
    });

    it('leaves attempts, bytesDone, the partial file and the retry state of the job as they were', () => {
      writeFileSync(join(dir, 'Clip.mp4.part'), 'partial');
      const job = makeJob({ id: 'p1', dir, baseName: 'Clip', title: 'Clip', state: 'queued', attempts: 2, bytesDone: 500, bytesTotal: 1000 });
      const q = build({}, { jobs: [job], groups: [] }, true, { extrasFor: throwsExtras() });
      expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: COOKIES_GONE, attempts: 2, bytesDone: 500, bytesTotal: 1000 });
      expect(media.started).toHaveLength(0);
      expect(media.discarded).toEqual([]);
      expect(existsSync(join(dir, 'Clip.mp4.part'))).toBe(true);
      expect(RETRY_TIMERS()).toEqual([]);
    });

    it('does not count as an attempt: a job the engine failed once keeps attempts 1 when the next start throws, and nothing is retried', () => {
      let broken = false;
      const q = build({}, undefined, true, {
        extrasFor: () => {
          if (broken) throw new ExtrasError(COOKIES_GONE);
          return null;
        },
      });
      q.add(video('A'));
      const id = jobAt(q, 0).id;
      broken = true;
      media.emit(error(id, 'net', true)); // retry 1 of 3 is scheduled
      expect(jobAt(q, 0)).toMatchObject({ state: 'queued', attempts: 1 });
      fire(RETRY_DELAYS_MS[0] ?? 0);
      expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: COOKIES_GONE, attempts: 1 });
      expect(media.started).toHaveLength(1);
      expect(RETRY_TIMERS()).toEqual([]);
      expect(finished.filter((f) => f.failed === 1)).toHaveLength(1);
    });

    it('fails a resumed job and a retried job the same way, each announced once', async () => {
      let broken = false;
      const q = build({}, undefined, true, {
        extrasFor: () => {
          if (broken) throw new ExtrasError(COOKIES_GONE);
          return null;
        },
      });
      q.add(video('A'));
      const id = jobAt(q, 0).id;
      expect(await q.job(id, 'pause')).toEqual(OK);
      broken = true;
      expect(await q.job(id, 'resume')).toEqual(OK);
      expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: COOKIES_GONE, attempts: 0 });
      expect(finished).toHaveLength(1);
      expect(await q.job(id, 'retry')).toEqual(OK); // retry sets attempts to 0, and the start throws again
      expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: COOKIES_GONE, attempts: 0 });
      expect(finished).toHaveLength(2);
      expect(media.started).toHaveLength(1);
      broken = false;
      expect(await q.job(id, 'retry')).toEqual(OK);
      expect(jobAt(q, 0).state).toBe('probing');
      expect(media.started).toHaveLength(2);
    });
  });

  describe('a throw of anything else', () => {
    class LookalikeError extends Error {
      readonly reason = 'SECRET-MARKER reason';
    }
    it.each<[string, unknown]>([
      ['an Error', new Error('SECRET-MARKER at D:\\SECRET-MARKER-dir\\path with https://x.example/?token=SECRET-MARKER')],
      ['a TypeError', new TypeError('SECRET-MARKER')],
      ['an Error with a reason field that is not an ExtrasError', Object.assign(new Error('SECRET-MARKER'), { reason: 'SECRET-MARKER' })],
      ['an Error subclass with a reason', new LookalikeError('SECRET-MARKER')],
      ['a string', 'SECRET-MARKER'],
      ['a plain object with a reason', { reason: 'SECRET-MARKER', message: 'SECRET-MARKER' }],
      ['null', null],
      ['a number', 42],
    ])('fails with the fixed text and forwards none of the text of the throw (%s)', (_name, thrown) => {
      const q = buildBare({}, undefined, true, {
        extrasFor: () => {
          throw thrown;
        },
      });
      const snapshots: string[] = [];
      q.onChanged((s) => snapshots.push(JSON.stringify(s)));
      q.onFinished((e) => finished.push(e));
      q.add(video('A'));
      expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: COULD_NOT_START, attempts: 0 });
      expect(media.started).toHaveLength(0);
      expect(finished).toHaveLength(1);
      const everything = JSON.stringify({ snapshots, saves, finished, now: q.snapshot() });
      expect(everything).not.toContain('SECRET-MARKER');
      expect(loadedLastSave()).not.toBeNull();
    });

    it('keeps the fixed text for every start path: a file job, a resume and a retry', async () => {
      let broken = false;
      const q = build({}, undefined, true, {
        extrasFor: () => {
          if (broken) throw new Error('SECRET-MARKER');
          return null;
        },
      });
      q.add(fileReq('f.zip'));
      const id = jobAt(q, 0).id;
      await q.job(id, 'pause');
      broken = true;
      await q.job(id, 'resume');
      expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: COULD_NOT_START });
      await q.job(id, 'retry');
      expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: COULD_NOT_START });
      expect(JSON.stringify(saves)).not.toContain('SECRET-MARKER');
    });
  });

  describe('the freed slot (a loop, not a recursion)', () => {
    it('maxConcurrent 1: the first item throws and the second starts in the same commit; the saved list shows both; one notify', () => {
      const r = recorder((job) => (job.index === 1 ? new ExtrasError('first reason') : undefined));
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: r.extrasFor });
      changes = 0;
      q.add(playlist(2));
      expect(states(q)).toEqual(['failed', 'probing']);
      expect(jobAt(q, 0)).toMatchObject({ reason: 'first reason', attempts: 0 });
      expect(media.started).toHaveLength(1);
      expect(media.started[0]?.job.index).toBe(2);
      expect(media.started[0]?.ctx.extras).toBe(r.answers.get(jobAt(q, 1).id));
      expect(saves.at(-1)?.jobs.map((j) => j.state)).toEqual(['failed', 'probing']);
      expect(changes).toBe(1);
    });

    it('maxConcurrent 1 and the first item ok: the second still waits and extrasFor was not asked about it', () => {
      const r = recorder();
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: r.extrasFor });
      q.add(playlist(2));
      expect(states(q)).toEqual(['probing', 'queued']);
      expect(r.seen.map((j) => j.index)).toEqual([1]);
    });

    it.each([1, 2, 3])('three jobs that all throw (maxConcurrent %i): all failed, commit returns, one notify, one group announcement', (maxConcurrent) => {
      const r = recorder(() => new ExtrasError('no sign-in'));
      const q = build({ maxConcurrent }, undefined, true, { extrasFor: r.extrasFor });
      changes = 0;
      q.add(playlist(3));
      expect(states(q)).toEqual(['failed', 'failed', 'failed']);
      expect(q.snapshot().jobs.map((j) => j.reason)).toEqual(['no sign-in', 'no sign-in', 'no sign-in']);
      expect(media.started).toHaveLength(0);
      expect(r.seen).toHaveLength(3);
      expect(changes).toBe(1);
      expect(finished).toEqual([{ kind: 'group', title: 'React: Course?', failed: 3, skipped: 0 }]);
      expect(saves.at(-1)?.jobs.map((j) => j.state)).toEqual(['failed', 'failed', 'failed']);
    });

    it('three stored jobs that all throw at the queue’s own start: all failed, and no slot stays held by them', () => {
      let broken = true;
      const jobs = [1, 2, 3].map((n) => makeJob({ id: `lone-${n}`, dir, baseName: `L${n}`, title: `L${n}`, state: 'queued', createdAt: n }));
      const q = build({ maxConcurrent: 1 }, { jobs, groups: [] }, true, {
        extrasFor: () => {
          if (broken) throw new ExtrasError('no sign-in');
          return null;
        },
      });
      expect(states(q)).toEqual(['failed', 'failed', 'failed']);
      expect(media.started).toHaveLength(0);
      // The slot is free: with maxConcurrent 1, a new job starts at once.
      broken = false;
      q.add(video('N'));
      expect(states(q)).toEqual(['failed', 'failed', 'failed', 'probing']);
      expect(media.started).toHaveLength(1);
    });

    it('does not grow the call stack from one round to the next: a loop, never a recursion', () => {
      const limit = Error.stackTraceLimit;
      Error.stackTraceLimit = Infinity;
      const depths: number[] = [];
      try {
        const q = build({ maxConcurrent: 1 }, undefined, true, {
          extrasFor: () => {
            depths.push((new Error().stack ?? '').split('\n').length);
            throw new ExtrasError('no sign-in');
          },
        });
        q.add(playlist(40));
      } finally {
        Error.stackTraceLimit = limit;
      }
      expect(depths).toHaveLength(40);
      expect(Math.max(...depths) - Math.min(...depths)).toBeLessThanOrEqual(4);
    });

    it.each([1, 2, 3])('two start in one round and item %i throws: the others start, each with its own extras', (bad) => {
      const r = recorder((job) => (job.index === bad ? new ExtrasError('x') : undefined));
      const q = build({ maxConcurrent: 3 }, undefined, true, { extrasFor: r.extrasFor });
      q.add(playlist(3));
      const expected = [1, 2, 3].filter((n) => n !== bad);
      expect(media.started.map((s) => s.job.index).sort()).toEqual(expected);
      for (const s of media.started) expect(s.ctx.extras).toBe(r.answers.get(s.job.id));
      expect(new Set(media.started.map((s) => s.ctx.extras)).size).toBe(2); // each its own object
      expect(q.snapshot().jobs.map((j) => (j.index === bad ? j.state : 'ok')).filter((s) => s !== 'ok')).toEqual(['failed']);
      expect(q.snapshot().jobs.filter((j) => j.state === 'probing')).toHaveLength(2);
    });

    it('a long chain of throwing starts ends without a stack overflow, with one notify', () => {
      const light = { saveSnapshot: () => undefined } as unknown as Store;
      const q = new Queue({
        store: light,
        media,
        file,
        initial: { jobs: [], groups: [] },
        settings: makeSettings({ maxConcurrent: 1 }),
        straysCleared: true,
        extrasFor: () => {
          throw new ExtrasError('no sign-in');
        },
        now: () => clock,
        setTimer: (fn, ms) => timers.push({ fn, ms }),
      });
      let notified = 0;
      q.onChanged(() => (notified += 1));
      q.onFinished((e) => finished.push(e));
      q.add(playlist(3000));
      expect(q.snapshot().jobs).toHaveLength(3000);
      expect(q.snapshot().jobs.every((j) => j.state === 'failed')).toBe(true);
      expect(notified).toBe(1);
      expect(finished).toHaveLength(1);
      expect(media.started).toHaveLength(0);
    }, 60000);
  });

  describe('with the real composition, composeExtras(noSignIn)', () => {
    it('a job stored with oneShotLogin true fails at start with the cookies-gone text, attempts unchanged, and the next queued job starts', () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: composeExtras(noSignIn) });
      q.add(video('C'));
      q.add({ ...video('A'), oneShotLogin: true, referer: REFERER, userAgent: UA });
      q.add({ ...video('B'), referer: 'https://a.example/p', userAgent: UA });
      expect(states(q)).toEqual(['probing', 'queued', 'queued']);
      media.emit(done(jobAt(q, 0).id));
      expect(states(q)).toEqual(['done', 'failed', 'probing']);
      expect(jobAt(q, 1)).toMatchObject({ reason: COOKIES_GONE, attempts: 0, oneShotLogin: true });
      expect(media.started.map((s) => s.job.title)).toEqual(['C', 'B']);
      expect(media.started[0]?.ctx.extras).toBeNull();
      expect(media.started[1]?.ctx.extras).toStrictEqual({ referer: 'https://a.example/p', userAgent: UA, cookies: null });
    });

    it('a group job stored with oneShotLogin true fails at start the same way (A3-Q16)', () => {
      const group = { id: 'g1', title: 'G', url: 'https://example.com/list', dir, createdAt: 1 };
      const job = makeJob({ id: 'g1-1', groupId: 'g1', index: 1, dir, baseName: '01 - G', title: 'G', state: 'queued', oneShotLogin: true });
      const q = build({}, { jobs: [job], groups: [group] }, true, { extrasFor: composeExtras(noSignIn) });
      expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: COOKIES_GONE, attempts: 0, oneShotLogin: true });
      expect(media.started).toHaveLength(0);
    });

    it('a job added with headers reaches the engine with them, as one RunExtras with cookies null', () => {
      const q = build({}, undefined, true, { extrasFor: composeExtras(noSignIn) });
      q.add({ ...video('H'), referer: REFERER, userAgent: UA });
      q.add({ ...fileReq('f.zip'), referer: REFERER, userAgent: null });
      expect(media.started[0]?.ctx.extras).toStrictEqual({ referer: REFERER, userAgent: UA, cookies: null });
      expect(file.started[0]?.ctx.extras).toStrictEqual({ referer: REFERER, userAgent: null, cookies: null });
    });

    it('playlist items inherit the headers and never a sign-in: they start although oneShotLogin true was passed to add', () => {
      const q = build({}, undefined, true, { extrasFor: composeExtras(noSignIn) });
      q.add({ ...playlist(2), referer: REFERER, userAgent: UA, oneShotLogin: true });
      expect(states(q)).toEqual(['probing', 'probing']);
      for (const s of media.started) expect(s.ctx.extras).toStrictEqual({ referer: REFERER, userAgent: UA, cookies: null });
      expect(q.snapshot().jobs.every((j) => !j.oneShotLogin)).toBe(true);
    });

    it('a job with no header and no sign-in starts with extras null', () => {
      const q = build({}, undefined, true, { extrasFor: composeExtras(noSignIn) });
      q.add(video('A'));
      expect(media.started[0]?.ctx.extras).toBeNull();
    });
  });

  it('calls a spy extrasFor with the job only (one argument)', () => {
    const spy = vi.fn<(job: Job) => RunExtras | null>(() => null);
    const q = build({}, undefined, true, { extrasFor: spy });
    q.add(video('A'));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// A3a review, B1: a group is announced once per state change. An engine event that ends a member (done, a final failure)
// and a job-level cancel both call `commit`, which starts the next waiting job. When that job's extras throw, `commit`
// announces the group itself (it is finished now) and returns to its caller, which announces the same group again.
// The all-extras-fail specs above never end another member in the same call, so they never saw two events.
// A later retry is unchanged: a group is announced each time it next ends (the retry specs pin that rule).
// ---------------------------------------------------------------------------------------------------------------------
describe('a group is announced once when a start fails inside the call that ended its other member (A3, B1)', () => {
  const GROUP = 'React: Course?';
  const COOKIES_GONE = 'the sign-in sent with this link was not kept; send it again from the browser';
  const COULD_NOT_START = 'could not start the download';
  const groupEvent = (failed: number, skipped = 0, title = GROUP) => ({ kind: 'group', title, failed, skipped });
  const noSignInText = (): unknown => new ExtrasError('no sign-in');

  /** An extrasFor that throws for the playlist items with these numbers and answers null for every other job. */
  const failingItems =
    (numbers: number[], thrown: () => unknown = noSignInText) =>
    (job: Job): RunExtras | null => {
      if (job.index !== null && numbers.includes(job.index)) throw thrown();
      return null;
    };

  describe('an engine event ends a member', () => {
    it.each<[string, () => unknown, string]>([
      ['an ExtrasError', noSignInText, 'no sign-in'],
      ['any other error', () => new Error('SECRET-MARKER'), COULD_NOT_START],
    ])('done: A finishes and the extras of the waiting B throw (%s): one group event', (_name, thrown, reason) => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: failingItems([2], thrown) });
      q.add(playlist(2));
      expect(states(q)).toEqual(['probing', 'queued']);
      media.emit(done(jobAt(q, 0).id));
      expect(states(q)).toEqual(['done', 'failed']);
      expect(jobAt(q, 1)).toMatchObject({ reason, attempts: 0 });
      expect(media.started).toHaveLength(1); // only A ever started
      expect(finished).toEqual([groupEvent(1)]);
      expect(JSON.stringify(finished)).not.toContain('SECRET-MARKER');
    });

    it('three members, B and C throw in the same commit: one event that counts both failures', () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: failingItems([2, 3]) });
      q.add(playlist(3));
      media.emit(done(jobAt(q, 0).id));
      expect(states(q)).toEqual(['done', 'failed', 'failed']);
      expect(finished).toEqual([groupEvent(2)]);
    });

    it('a skipped placeholder is counted as skipped in that one event', () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: failingItems([2]) });
      q.add(playlist(3, { unavailable: [3] }));
      expect(states(q)).toEqual(['probing', 'queued', 'skipped']);
      media.emit(done(jobAt(q, 0).id));
      expect(states(q)).toEqual(['done', 'failed', 'skipped']);
      expect(finished).toEqual([groupEvent(1, 1)]);
    });

    it('a failure that is not retried: A fails for good and B fails at its start: one event counting both', () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: failingItems([2]) });
      q.add(playlist(2));
      media.emit(error(jobAt(q, 0).id, 'disk full', false));
      expect(states(q)).toEqual(['failed', 'failed']);
      expect(jobAt(q, 0).reason).toBe('disk full');
      expect(finished).toEqual([groupEvent(2)]);
    });

    it('a skipped outcome of A: one event with one failure and one skipped', () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: failingItems([2]) });
      q.add(playlist(2));
      media.emit(error(jobAt(q, 0).id, 'private', false, 'skipped'));
      expect(states(q)).toEqual(['skipped', 'failed']);
      expect(finished).toEqual([groupEvent(1, 1)]);
    });

    it('a done event that names no file ends A as a failure: one event counting both', () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: failingItems([2]) });
      q.add(playlist(2));
      media.emit({ jobId: jobAt(q, 0).id, type: 'done', fileName: '', actualHeight: null });
      expect(states(q)).toEqual(['failed', 'failed']);
      expect(jobAt(q, 0).reason).toBe('finished without a file');
      expect(finished).toEqual([groupEvent(2)]);
    });

    // Not a duplicate today; it stops a fix from announcing a group that is not finished.
    it('a failure that will be retried does not end the group: nothing is announced until the retry ends', () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: failingItems([2]) });
      q.add(playlist(2));
      media.emit(error(jobAt(q, 0).id, 'HTTP Error 503', true));
      expect(states(q)).toEqual(['queued', 'failed']);
      expect(finished).toEqual([]);
      fire(RETRY_DELAYS_MS[0] ?? 0);
      expect(states(q)).toEqual(['probing', 'failed']);
      expect(finished).toEqual([]);
      media.emit(done(jobAt(q, 0).id));
      expect(finished).toEqual([groupEvent(1)]);
    });

    // Not a duplicate today; it stops a fix from announcing early, or from swallowing the one real event.
    it('another member still runs: nothing is announced when B fails, one event when the last one ends', () => {
      const q = build({ maxConcurrent: 2 }, undefined, true, { extrasFor: failingItems([3]) });
      q.add(playlist(3));
      expect(states(q)).toEqual(['probing', 'probing', 'queued']);
      media.emit(done(jobAt(q, 0).id));
      expect(states(q)).toEqual(['done', 'probing', 'failed']);
      expect(finished).toEqual([]);
      media.emit(done(jobAt(q, 1).id));
      expect(finished).toEqual([groupEvent(1)]);
    });

    it('the freed slot goes on to a later member that does start: one event, when that member ends', () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: failingItems([2]) });
      q.add(playlist(3));
      media.emit(done(jobAt(q, 0).id));
      expect(states(q)).toEqual(['done', 'failed', 'probing']);
      expect(finished).toEqual([]);
      media.emit(done(jobAt(q, 2).id));
      expect(finished).toEqual([groupEvent(1)]);
    });
  });

  describe('a job-level cancel ends a member', () => {
    it.each(['probing', 'downloading', 'merging'] as const)('A is cancelled while %s and the extras of the waiting B throw: one group event', async (state) => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: failingItems([2]) });
      q.add(playlist(2));
      const a = jobAt(q, 0).id;
      if (state !== 'probing') media.emit(progress(a));
      if (state === 'merging') media.emit({ jobId: a, type: 'merging' });
      expect(jobAt(q, 0).state).toBe(state);
      expect(await q.job(a, 'cancel')).toEqual(OK);
      expect(media.discarded).toEqual([a]);
      expect(q.snapshot().jobs.map((j) => [j.index, j.state])).toEqual([[2, 'failed']]);
      expect(finished).toEqual([groupEvent(1)]);
    });

    it('three members, A is cancelled and B and C throw: one event that counts both failures', async () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: failingItems([2, 3]) });
      q.add(playlist(3));
      expect(await q.job(jobAt(q, 0).id, 'cancel')).toEqual(OK);
      expect(states(q)).toEqual(['failed', 'failed']);
      expect(finished).toEqual([groupEvent(2)]);
    });

    it('a skipped placeholder is counted as skipped in that one event', async () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: failingItems([2]) });
      q.add(playlist(3, { unavailable: [3] }));
      expect(await q.job(jobAt(q, 0).id, 'cancel')).toEqual(OK);
      expect(states(q)).toEqual(['failed', 'skipped']);
      expect(finished).toEqual([groupEvent(1, 1)]);
    });

    // Not a duplicate today: a group cancel announces nothing, and the other group's failed start is its own one event.
    it('a group cancel announces nothing itself; another group whose start then fails is announced once', async () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, {
        extrasFor: (job) => {
          if (job.dir.endsWith('G2')) throw new ExtrasError('no sign-in');
          return null;
        },
      });
      q.add(playlist(1, { title: 'G1' }));
      q.add(playlist(1, { title: 'G2' }));
      expect(states(q)).toEqual(['probing', 'queued']);
      expect(await q.group(groupAt(q, 0).id, 'cancel')).toEqual(OK);
      expect(q.snapshot().groups.map((g) => g.title)).toEqual(['G2']);
      expect(states(q)).toEqual(['failed']);
      expect(finished).toEqual([groupEvent(1, 0, 'G2')]);
    });
  });

  // Not duplicates today. They stop a fix that removes the second event by dropping a different, real one.
  describe('different things that end in one call are each announced once', () => {
    const failsInG2 = (job: Job): RunExtras | null => {
      if (job.dir.endsWith('G2')) throw new ExtrasError('no sign-in');
      return null;
    };
    const byTitle = (a: { title: string }, b: { title: string }): number => a.title.localeCompare(b.title);

    it('two groups: the one A belongs to and the one whose members fail at their start', () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: failsInG2 });
      q.add(playlist(1, { title: 'G1' }));
      q.add(playlist(2, { title: 'G2' }));
      expect(states(q)).toEqual(['probing', 'queued', 'queued']);
      media.emit(done(jobAt(q, 0).id));
      expect(states(q)).toEqual(['done', 'failed', 'failed']);
      expect([...finished].sort(byTitle)).toEqual([groupEvent(0, 0, 'G1'), groupEvent(2, 0, 'G2')]);
    });

    it('two groups that have the same title (the same playlist added twice): one event each', () => {
      let failGroup: string | null = null;
      const q = build({ maxConcurrent: 1 }, undefined, true, {
        extrasFor: (job) => {
          if (failGroup !== null && job.groupId === failGroup) throw new ExtrasError('no sign-in');
          return null;
        },
      });
      q.add(playlist(1));
      q.add(playlist(1));
      failGroup = groupAt(q, 1).id;
      expect(states(q)).toEqual(['probing', 'queued']);
      expect(groupAt(q, 0).title).toBe(groupAt(q, 1).title);
      media.emit(done(jobAt(q, 0).id));
      expect(states(q)).toEqual(['done', 'failed']);
      expect([...finished].sort((x, y) => x.failed - y.failed)).toEqual([groupEvent(0), groupEvent(1)]);
    });

    it('a group whose member fails at its start, and the lone job that finished: one event each', () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: failsInG2 });
      q.add(video('Lone'));
      q.add(playlist(1, { title: 'G2' }));
      media.emit(done(jobAt(q, 0).id));
      expect(states(q)).toEqual(['done', 'failed']);
      expect([...finished].sort(byTitle)).toEqual([groupEvent(1, 0, 'G2'), { kind: 'job', title: 'Lone', failed: 0, skipped: 0 }]);
    });

    it('two lone jobs: the one that finished and the one whose start failed, one event each', () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, {
        extrasFor: (job) => {
          if (job.title === 'B') throw new ExtrasError('no sign-in');
          return null;
        },
      });
      q.add(video('A'));
      q.add(video('B'));
      media.emit(done(jobAt(q, 0).id));
      expect(states(q)).toEqual(['done', 'failed']);
      expect([...finished].sort(byTitle)).toEqual([
        { kind: 'job', title: 'A', failed: 0, skipped: 0 },
        { kind: 'job', title: 'B', failed: 1, skipped: 0 },
      ]);
    });
  });

  // The retry rule (read from `announce`, today's code): a retry announces nothing by itself; every time the group
  // is finished again, whatever ended it, it is announced again with the counts of that moment. The first two specs
  // fail a member at its own start (a resume), outside any other member's call, so they hold before and after the fix.
  describe('a retry after the group was announced', () => {
    let broken: boolean;
    beforeEach(() => {
      broken = true;
    });
    const brokenItem2 = (job: Job): RunExtras | null => {
      if (broken && job.index === 2) throw new ExtrasError(COOKIES_GONE);
      return null;
    };

    /** A and B run; B is paused; A finishes (nothing yet); B's resume fails at its start: the group's first event. */
    async function announcedOnceThroughAResume(): Promise<{ q: Queue; b: string }> {
      broken = false; // B starts beside A; it breaks only before its resume
      const q = build({ maxConcurrent: 2 }, undefined, true, { extrasFor: brokenItem2 });
      q.add(playlist(2));
      const [a, b] = [jobAt(q, 0).id, jobAt(q, 1).id];
      expect(await q.job(b, 'pause')).toEqual(OK);
      media.emit(done(a));
      expect(finished).toEqual([]); // B is paused: the group is not finished
      broken = true;
      expect(await q.job(b, 'resume')).toEqual(OK);
      expect(states(q)).toEqual(['done', 'failed']);
      expect(finished).toEqual([groupEvent(1)]);
      return { q, b };
    }

    it('a retry that works announces nothing; the group is announced again when the retried member ends', async () => {
      const { q, b } = await announcedOnceThroughAResume();
      broken = false;
      expect(await q.job(b, 'retry')).toEqual(OK);
      expect(states(q)).toEqual(['done', 'probing']);
      expect(finished).toEqual([groupEvent(1)]);
      media.emit(done(b));
      expect(finished).toEqual([groupEvent(1), groupEvent(0)]);
    });

    it('a retry that fails at its start is one more event, and the retry after that is one more at its end', async () => {
      const { q, b } = await announcedOnceThroughAResume();
      expect(await q.job(b, 'retry')).toEqual(OK); // still broken
      expect(states(q)).toEqual(['done', 'failed']);
      expect(finished).toEqual([groupEvent(1), groupEvent(1)]);
      broken = false;
      expect(await q.job(b, 'retry')).toEqual(OK);
      expect(finished).toHaveLength(2);
      media.emit(done(b));
      expect(finished).toEqual([groupEvent(1), groupEvent(1), groupEvent(0)]);
    });

    it('after the engine-event case: B is retried, and the group is announced again when B ends', async () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: brokenItem2 });
      q.add(playlist(2));
      media.emit(done(jobAt(q, 0).id));
      expect(finished).toEqual([groupEvent(1)]);
      broken = false;
      expect(await q.job(jobAt(q, 1).id, 'retry')).toEqual(OK);
      expect(states(q)).toEqual(['done', 'probing']);
      expect(finished).toHaveLength(1);
      media.emit(done(jobAt(q, 1).id));
      expect(finished).toEqual([groupEvent(1), groupEvent(0)]);
    });

    it('after a final failure of A: A is retried, and the group is announced again with the counts of that moment', async () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: brokenItem2 });
      q.add(playlist(2));
      media.emit(error(jobAt(q, 0).id, 'disk full', false));
      expect(finished).toEqual([groupEvent(2)]);
      expect(await q.job(jobAt(q, 0).id, 'retry')).toEqual(OK);
      expect(states(q)).toEqual(['probing', 'failed']);
      expect(finished).toHaveLength(1);
      media.emit(done(jobAt(q, 0).id));
      expect(finished).toEqual([groupEvent(2), groupEvent(1)]);
    });

    it('after a cancel: B is retried, and the group, now of one member, is announced again when it ends', async () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: brokenItem2 });
      q.add(playlist(2));
      expect(await q.job(jobAt(q, 0).id, 'cancel')).toEqual(OK);
      expect(finished).toEqual([groupEvent(1)]);
      broken = false;
      expect(await q.job(jobAt(q, 0).id, 'retry')).toEqual(OK);
      expect(states(q)).toEqual(['probing']);
      expect(finished).toHaveLength(1);
      media.emit(done(jobAt(q, 0).id));
      expect(finished).toEqual([groupEvent(1), groupEvent(0)]);
    });
  });

  describe('with the real composition, composeExtras(noSignIn), and a stored member with oneShotLogin true (A3-Q16)', () => {
    /** Group G: A runs (index 1) and B (index 2) waits; B holds the sign-in flag a group item can only get from a stored list. */
    function storedGroup(): Queue {
      const group: Group = { id: 'g1', title: 'G', url: 'https://example.com/list', dir, createdAt: 1 };
      const a = makeJob({ id: 'g1-1', groupId: 'g1', index: 1, dir, baseName: '01 - A', title: 'A', state: 'probing' });
      const b = makeJob({ id: 'g1-2', groupId: 'g1', index: 2, dir, baseName: '02 - B', title: 'B', state: 'queued', oneShotLogin: true });
      const q = build({ maxConcurrent: 1 }, { jobs: [a, b], groups: [group] }, true, { extrasFor: composeExtras(noSignIn) });
      expect(states(q)).toEqual(['probing', 'queued']);
      return q;
    }
    const groupG = (failed: number) => groupEvent(failed, 0, 'G');

    it('A finishes: B fails with the cookies-gone text, attempts unchanged, and the group is announced once', () => {
      const q = storedGroup();
      media.emit(done('g1-1'));
      expect(states(q)).toEqual(['done', 'failed']);
      expect(jobAt(q, 1)).toMatchObject({ reason: COOKIES_GONE, attempts: 0, oneShotLogin: true });
      expect(media.started).toHaveLength(0);
      expect(finished).toEqual([groupG(1)]);
    });

    it('A fails for good: both fail and the group is announced once', () => {
      const q = storedGroup();
      media.emit(error('g1-1', 'disk full', false));
      expect(states(q)).toEqual(['failed', 'failed']);
      expect(jobAt(q, 1).reason).toBe(COOKIES_GONE);
      expect(finished).toEqual([groupG(2)]);
    });

    it('A is cancelled: B fails with the cookies-gone text and the group is announced once', async () => {
      const q = storedGroup();
      expect(await q.job('g1-1', 'cancel')).toEqual(OK);
      expect(q.snapshot().jobs.map((j) => [j.id, j.state, j.reason])).toEqual([['g1-2', 'failed', COOKIES_GONE]]);
      expect(finished).toEqual([groupG(1)]);
    });

    it('a lone job with oneShotLogin true that waits behind a lone job that finishes: one event for each of them', () => {
      const q = build({ maxConcurrent: 1 }, undefined, true, { extrasFor: composeExtras(noSignIn) });
      q.add(video('A'));
      q.add({ ...video('B'), oneShotLogin: true });
      media.emit(done(jobAt(q, 0).id));
      expect(states(q)).toEqual(['done', 'failed']);
      expect(jobAt(q, 1).reason).toBe(COOKIES_GONE);
      expect([...finished].sort((x, y) => x.title.localeCompare(y.title))).toEqual([
        { kind: 'job', title: 'A', failed: 0, skipped: 0 },
        { kind: 'job', title: 'B', failed: 1, skipped: 0 },
      ]);
    });
  });
});

describe('C20-C23 queue sign-in', () => {
  it.each([video, fileReq])('holds a lone job before its first engine start %#', req => {
    const store = createOneShot();
    const q = build({}, undefined, true, { extrasFor: composeExtras(oneShotSignIn(store)) });
    const hold = vi.fn((id: string) => {
      expect(media.started).toHaveLength(0);
      expect(q.snapshot().jobs).toHaveLength(0);
      store.hold(id, [cookie]);
    });
    q.add({ ...req(), oneShotLogin: true }, hold);
    expect(hold).toHaveBeenCalledExactlyOnceWith(jobAt(q, 0).id);
    expect(media.started[0]?.ctx.extras?.cookies).toStrictEqual({ origin: 'oneShot', cookies: [cookie] });
    expect(file.started).toHaveLength(0);
    expect(loadedLastSave()?.jobs[0]?.oneShotLogin).toBe(true);
    for (const marker of [cookie.name, cookie.value]) expect(JSON.stringify(saves)).not.toContain(marker);
  });
  it('callback failure is atomic and playlist creation never calls it', () => {
    const q = build();
    const before = q.snapshot();
    const saved = saves.length;
    const emitted = changes;
    const fail = vi.fn(() => { throw Error('hold failed'); });
    expect(() => q.add(fileReq(), fail)).toThrow('hold failed');
    expect(q.snapshot()).toEqual(before);
    expect(saves).toHaveLength(saved);
    expect(changes).toBe(emitted);
    expect(file.started).toEqual([]);
    fail.mockClear();
    q.add(playlist(2), fail);
    q.add(playlist(2, { selected: [1] }), fail);
    expect(fail).not.toHaveBeenCalled();
  });
  it.each(['media', 'file'] as const)('usesYtdlp for both sign-in states of %s', kind => {
    for (const oneShotLogin of [false, true]) expect(usesYtdlp(makeJob({ kind, oneShotLogin }))).toBe(kind === 'media' || oneShotLogin);
  });
  it('retunes a signed-in file by stopping and restarting its media engine', async () => {
    const q = build();
    q.add({ ...fileReq(), oneShotLogin: true });
    q.setSettings(makeSettings({ speedLimitKbps: 100, maxConcurrent: 1 }));
    await tick();
    expect(media.stopped).toEqual([jobAt(q, 0).id]);
    expect(media.started.map(s => s.ctx.rateLimitBytes)).toEqual([null, 102400]);
    expect(file.rateLimits).toEqual([]);
  });
  it('C23 a signed-in file keeps its filename claim and last known byte total', () => {
    const queue = build();
    queue.add({ ...fileReq('item.zip'), oneShotLogin: true });
    queue.add(fileReq('item.zip'));
    const first = jobAt(queue, 0);
    expect(first.fileName).toBe('item.zip');
    expect(jobAt(queue, 1).fileName).not.toBe(first.fileName);
    expect(first.bytesTotal).toBe(5000);
    media.emit({ jobId: first.id, type: 'progress', bytesDone: 10, bytesTotal: null, speed: 5, eta: null });
    expect(jobAt(queue, 0)).toMatchObject({ state: 'downloading', bytesDone: 10, bytesTotal: 5000 });
    expect(loadedLastSave()?.jobs[0]?.bytesTotal).toBe(5000);
  });
  it('a rebuilt queue checks sign-in again with a fresh store', async () => {
    const store = createOneShot();
    const original = build({}, undefined, true, { extrasFor: composeExtras(oneShotSignIn(store)) });
    original.add({ ...fileReq(), oneShotLogin: true }, id => store.hold(id, [cookie]));
    expect(media.started).toHaveLength(1);
    await original.shutdown();
    const saved = loadedLastSave()!;
    expect(saved.jobs[0]?.oneShotLogin).toBe(true);
    const rebuilt = build({}, saved, true, { extrasFor: composeExtras(oneShotSignIn(createOneShot())) });
    await rebuilt.job(saved.jobs[0]!.id, 'resume');
    expect(jobAt(rebuilt, 0)).toMatchObject({ state: 'failed', reason: SIGN_IN_NOT_KEPT });
    expect(media.started).toHaveLength(1);
  });
  it.each(['start', 'resume', 'retry', 'auto-resume'] as const)('missing cookies on %s keep partial data and attempts', async action => {
    const job = makeJob({
      dir, state: action === 'start' ? 'queued' : action === 'retry' ? 'failed' : 'paused',
      kind: 'file', fileName: 'item', baseName: null, quality: null, oneShotLogin: true, attempts: 2
    });
    const part = join(dir, 'item.part');
    writeFileSync(part, 'partial');
    const buildQueue = () => build({}, { jobs: [job], groups: [] }, true, { extrasFor: composeExtras(oneShotSignIn(createOneShot())) });
    const q = buildQueue();
    if (action === 'auto-resume') { q.resumeAllPaused(); await tick(); }
    else if (action !== 'start') await q.job(job.id, action === 'retry' ? 'retry' : 'resume');
    expect(jobAt(q, 0)).toMatchObject({ state: 'failed', reason: SIGN_IN_NOT_KEPT, attempts: action === 'start' ? 2 : 0 });
    expect(timers.filter(timer => RETRY_DELAYS_MS.includes(timer.ms as typeof RETRY_DELAYS_MS[number]))).toEqual([]);
    expect(existsSync(part)).toBe(true);
    expect(media.started).toHaveLength(0);
    expect(file.started).toHaveLength(0);
    expect(loadedLastSave()?.jobs[0]?.state).toBe('failed');
  });
});

describe.each(['media', 'one-shot file', 'aria2'] as const)('stored %s folder', route => {
  const fields: Partial<Job> = route === 'media' ? {} : {
    kind: 'file', quality: null, baseName: null, fileName: 'Clip.zip', oneShotLogin: route === 'one-shot file',
  };

  describe.each(['start', 'resume', 'retry', 'auto-resume'] as const)('%s', action => {
    it.each(unfixedFolders)('refuses %s without sign-in, engine start or automatic retry', async (_label, folder) => {
      const job = makeJob({
        ...fields, dir: folder, attempts: 2, bytesDone: 12,
        state: action === 'start' ? 'queued' : action === 'retry' ? 'failed' : 'paused',
      });
      const oneShot = createOneShot();
      if (job.oneShotLogin) oneShot.hold(job.id, [cookie]);
      const signIn = vi.fn(oneShotSignIn(oneShot));
      const q = build({}, { jobs: [job], groups: [] }, true, { extrasFor: composeExtras(signIn) });
      if (action === 'auto-resume') {
        q.resumeAllPaused();
        await tick();
      } else if (action !== 'start') {
        await q.job(job.id, action);
      }
      expect(jobAt(q, 0)).toMatchObject({
        dir: folder, state: 'failed', reason: FOLDER_NOT_FIXED, bytesDone: 12, attempts: action === 'start' ? 2 : 0,
      });
      expect(signIn).not.toHaveBeenCalled();
      expect(media.started).toEqual([]);
      expect(file.started).toEqual([]);
      expect(timers).toEqual([]);
    });
  });

  it('starts a stored fixed folder with literal characters', () => {
    const job = makeJob({ ...fields, dir: 'D:\\~old\\a$b\\100%' });
    const oneShot = createOneShot();
    if (job.oneShotLogin) oneShot.hold(job.id, [cookie]);
    build({}, { jobs: [job], groups: [] }, true, { extrasFor: composeExtras(oneShotSignIn(oneShot)) });
    expect((route === 'aria2' ? file : media).started[0]?.job.dir).toBe(job.dir);
  });

  it.each(unfixedFolders)('refuses remove-with-file for a done %s job and still permits plain remove', async (_label, folder) => {
    const job = makeJob({ ...fields, dir: folder, state: 'done', fileName: 'Clip.mp4' });
    const q = build({}, { jobs: [job], groups: [] });
    const exists = vi.mocked(existsSync).mockClear().mockReturnValue(true);
    const rm = vi.mocked(rmSync).mockClear().mockImplementation(() => undefined);
    try {
      expect(await q.job(job.id, 'removeWithFile')).toEqual({
        ok: false, code: 'folderNotFixed', error: "Fetchly cannot use this download's folder",
      });
      expect(q.snapshot().jobs).toEqual([job]);
      expect(await q.job(job.id, 'remove')).toEqual(OK);
      expect(q.snapshot().jobs).toEqual([]);
      expect(rm).not.toHaveBeenCalled();
      expect(exists).not.toHaveBeenCalled();
    } finally {
      rm.mockReset();
      exists.mockReset();
    }
  });
});

it.each([
  ['paused', 'Clip.mp4', true], ['failed', 'Clip.mp4', false], ['done', null, false],
] as const)('preserves remove-with-file precedence for a %s unfixed job with name %s', async (state, fileName, kept) => {
  const job = makeJob({ dir: '\\Downloads', state, fileName });
  const q = build({}, { jobs: [job], groups: [] });
  const rm = vi.mocked(rmSync).mockClear().mockImplementation(() => undefined);
  try {
    expect(await q.job(job.id, 'removeWithFile')).toEqual(OK);
    expect(q.snapshot().jobs).toEqual(kept ? [job] : []);
    expect(rm).not.toHaveBeenCalled();
  } finally {
    rm.mockReset();
  }
});

describe('folder identity claims', () => {
  const synthetic = (folder: string) => new Map([[folder, []], [join(folder, 'Course'), []]]);
  const long = 'D:\\Long Folder';
  const alias = 'D:\\LONGFO~1';
  const id = (path: string) => path.replace(alias, long);
  beforeEach(() => {
    vi.mocked(readdirSync).mockClear().mockReturnValue([]);
    vi.mocked(lstatSync).mockImplementation(() => { throw Object.assign(Error('missing'), { code: 'ENOENT' }); });
  });
  afterEach(() => {
    vi.mocked(readdirSync).mockReset();
    vi.mocked(lstatSync).mockReset();
  });

  it('reserves media, file, playlist and item names across aliases while the slot is occupied', () => {
    const q = build({ maxConcurrent: 1 }, { jobs: [makeJob({ dir })], groups: [] }, true, { folderIdentity: id });
    for (const folder of [long, alias]) {
      for (const req of [video('Clip'), fileReq('a.zip'), playlist(1, { title: 'Course' })]) q.add({ ...req, dir: folder, listings: synthetic(folder) });
    }
    q.add({ ...video('Course'), dir: alias, listings: synthetic(alias) });
    expect(q.snapshot().jobs.slice(1).map(j => [j.state, j.baseName ?? j.fileName])).toEqual(
      ['Clip', 'a.zip', '01 - Part 1', 'Clip (2)', 'a (2).zip', '01 - Part 1 (2)', 'Course (2)'].map(name => ['queued', name]));
    expect(media.started).toHaveLength(1);
    expect(file.started).toHaveLength(0);
  });

  it.each([
    ['A', 'B', 'Clip'], ['A', null, 'Clip (2)'], [null, 'B', 'Clip (2)'], [null, null, 'Clip (2)'],
  ])('reserves claims for existing id %s and incoming id %s', (old, incoming, expected) => {
    const folderIdentity = (path: string) => path === long ? old ?? null : incoming ?? null;
    const q = build({ maxConcurrent: 1 }, { jobs: [makeJob({ dir })], groups: [] }, true, { folderIdentity });
    q.add({ ...video('Clip'), dir: long, listings: synthetic(long) });
    q.add({ ...video('Clip'), dir: alias, listings: synthetic(alias) });
    expect(q.snapshot().jobs.at(-1)?.baseName).toBe(expected);
  });

  it.each([
    ['physical', 'physical', 'Course (2)'], ['A', null, 'Course (2)'], [null, 'B', 'Course (2)'],
    [null, null, 'Course (2)'], ['A', 'B', 'Course'],
  ] as const)('checks a playlist folder claim from one parent spelling, ids %s and %s', (parent, incoming, expected) => {
    const folderIdentity = (path: string) => path === long ? parent : path === alias ? incoming : path;
    const q = build({ maxConcurrent: 1 }, { jobs: [makeJob({ dir })], groups: [] }, true, { folderIdentity });
    q.add({ ...playlist(1, { title: 'Course' }), dir: long, listings: synthetic(long) });
    q.add({ ...video('Course'), dir: alias, listings: synthetic(alias) });
    expect(q.snapshot().jobs.at(-1)?.baseName).toBe(expected);
    expect(q.snapshot().jobs.at(-1)?.state).toBe('queued');
  });

  it('keeps a same-dirKey claim even when the two folder identities differ', () => {
    const q = build({ maxConcurrent: 1 }, { jobs: [makeJob({ dir })], groups: [] }, true, { folderIdentity: path => path });
    q.add({ ...video('Clip'), dir: 'D:\\A\\x', listings: synthetic('D:\\A\\x') });
    q.add({ ...video('Clip'), dir: 'D:\\A\\X', listings: synthetic('D:\\A\\X') });
    expect(q.snapshot().jobs.at(-1)?.baseName).toBe('Clip (2)');
  });

  it('caches identity once per exact spelling per Add, including case-sensitive siblings', () => {
    const lower = 'D:\\A\\x';
    const upper = 'D:\\A\\X';
    const link = 'D:\\junction';
    const folderIdentity = vi.fn((path: string) => path === long ? null : path === link ? upper : path);
    const jobs = [makeJob({ dir }), ...[lower, upper, upper].map(folder => makeJob({ dir: folder, baseName: 'Clip' })),
      ...['Other', 'Other (2)'].map(baseName => makeJob({ dir: long, baseName }))];
    const q = build({ maxConcurrent: 1 }, { jobs, groups: [] }, true, { folderIdentity });
    for (let i = 2; i <= 3; i++) {
      folderIdentity.mockClear();
      q.add({ ...video('Clip'), dir: link, listings: synthetic(link) });
      expect(q.snapshot().jobs.at(-1)?.baseName).toBe('Clip (' + i + ')');
      const checked = folderIdentity.mock.calls.map(([path]) => path);
      expect(new Set(checked).size).toBe(checked.length);
      expect(checked).toEqual(expect.arrayContaining([lower, upper, link, long]));
    }
  });

  it('keeps restored unfixed rows and group claims without looking up derived paths', () => {
    const unfixed = '\\Downloads';
    const group = { id: 'g', title: 'Downloads', dir: unfixed, url: 'https://example.com/list', createdAt: 1 };
    const held = makeJob({ dir: unfixed, groupId: 'g', index: 1, baseName: 'Clip', state: 'paused' });
    const initial = parseSnapshotFile({ version: 1, jobs: [makeJob({ dir }), held], groups: [group] });
    expect(initial?.jobs[1]?.dir).toBe(unfixed);
    expect(initial?.groups).toEqual([group]);
    const lstat = vi.fn((path: string) => {
      if (path !== dir && path !== long) throw Error('unexpected disk lookup');
      return { dev: 1n, ino: path === dir ? 1n : 2n, isDirectory: () => true };
    });
    const fs = { lstat, stat: lstat, realpath: (p: string) => p };
    const folderIdentity = (path: string) => folders.folderIdentity(path, fs);
    const q = build({ maxConcurrent: 1 }, initial!, true, { folderIdentity });
    const requests = ['Clip', 'Downloads'].map(title => ({ ...video(title), dir: long, listings: synthetic(long) }));
    vi.mocked(readdirSync).mockClear();
    for (const req of requests) q.add(req);
    expect(q.snapshot().jobs.slice(-2).map(j => j.baseName)).toEqual(['Clip (2)', 'Downloads (2)']);
    expect(lstat.mock.calls.every(([path]) => path === dir || path === long)).toBe(true);
    expect(readdirSync).not.toHaveBeenCalled();
  });
});

it('keeps the retry delay and announces the group once after synchronous failures', () => {
  const q = build({ maxConcurrent: 1 });
  const start = vi.spyOn(media, 'start');
  start.mockImplementationOnce(job => media.emit(error(job.id, 'temporary', true)));
  start.mockImplementation(job => media.emit(error(job.id, 'permanent', false)));
  q.add(playlist(3));
  expect(states(q)).toEqual(['queued', 'failed', 'failed']);
  expect(jobAt(q, 0).attempts).toBe(1);
  expect(finished).toEqual([]);
  expect(start).toHaveBeenCalledTimes(3);
  fire(5000);
  expect(start).toHaveBeenCalledTimes(4);
  expect(states(q)).toEqual(['failed', 'failed', 'failed']);
  expect(finished).toEqual([{ kind: 'group', title: 'React: Course?', failed: 3, skipped: 0 }]);
});

it('drains synchronous spawn failures iteratively and starts a healthy job afterwards', async () => {
  // A NUL in argv makes Node throw synchronously, before it creates any process.
  const engine = new MediaEngine({ command: process.execPath, prefixArgs: ['\0'] }, 'ffmpeg');
  const outcomes: string[] = [];
  engine.on(e => { if (e.type === 'error') outcomes.push(e.jobId); });
  const jobs = Array.from({ length: 2000 }, (_, i) => makeJob({ dir, baseName: 'Clip ' + i, sourceHeight: 720 }));
  const store = new Store(dir, dir);
  vi.spyOn(store, 'saveSnapshot').mockImplementation(() => undefined);
  const q = new Queue({
    media: engine, file, initial: { jobs, groups: [] }, store,
    extrasFor: composeExtras(noSignIn), straysCleared: true, settings: makeSettings({ maxConcurrent: 1 }),
  });
  try {
    expect(outcomes).toEqual(jobs.map(j => j.id));
    expect(q.snapshot().jobs.every(j => j.state === 'failed' && j.reason === GENERIC_FAILURE && j.attempts === 0)).toBe(true);
    q.add(fileReq());
    expect(file.started).toHaveLength(1);
  } finally { await q.shutdown(); }
}, 30000);

it('drains 5000 restored failures once each and starts another job after the getter recovers', async () => {
  let available = false;
  const releases: (() => void)[] = [];
  const work = mkdtempSync(join(dir, 'ytdlp-work-'));
  const getWorkFolder = vi.fn(() => { if (!available) throw Error('unavailable'); return work; });
  const exe = { command: process.execPath, prefixArgs: [resolve('tests/fakes/fake-ytdlp.mjs')] };
  const engine = new MediaEngine(exe, 'ffmpeg', { getWorkFolder, deferRelease: fn => releases.push(fn) });
  const outcomes: string[] = [];
  engine.on(e => { if (e.type === 'error') outcomes.push(e.jobId); });
  const jobs = Array.from({ length: 5000 }, (_, i) => makeJob({ dir, baseName: 'Clip ' + i, sourceHeight: 720 }));
  const initial = parseSnapshotFile({ version: 1, jobs, groups: [] });
  expect(initial?.jobs.length).toBe(5000);
  const store = new Store(dir, dir);
  vi.spyOn(store, 'saveSnapshot').mockImplementation(() => undefined);
  const q = new Queue({
    media: engine, file, initial: initial!, store,
    extrasFor: composeExtras(noSignIn), straysCleared: true, settings: makeSettings({ maxConcurrent: 1 }),
  });
  try {
    for (let i = 0; i < jobs.length; i++) {
      if (releases.length !== 1) throw Error('expected one deferred release at job ' + i);
      releases.shift()!();
    }
    expect(releases).toEqual([]);
    expect(outcomes).toEqual(jobs.map(j => j.id));
    expect(q.snapshot().jobs.every(j => j.state === 'failed' && j.reason === GENERIC_FAILURE && j.attempts === 0)).toBe(true);
    available = true;
    vi.stubEnv('FAKE_YTDLP', 'ok');
    q.add(video('Recovered'));
    await vi.waitFor(() => expect(q.snapshot().jobs.at(-1)?.state).toBe('done'));
  } finally { await q.shutdown(); vi.unstubAllEnvs(); }
}, 30000);

describe.each(['media', 'file'] as const)('stored %s work folder at dispatch', kind => {
  it.each([
    ['current with unavailable ids', true], ['current alias', true], ['previous after false stray check', true],
    ['unverifiable alias', true], ['$ alias', true], ['% alias', true], ['unlistable', true],
    ['D:100% Media', true], ['D:$Media', true], ['D:\\100% Media', false], ['D:\\$Media', false],
    ['unrelated', false], ['pre-A5 data folder', false],
  ] as const)('%s checks the waiting row only when a slot opens', async (scenario, refused) => {
    const { createWorkFolder, isWorkFolder } = await import('../../src/main/workFolder');
    const root = realpathSync.native(dir);
    const data = join(root, 'data');
    mkdirSync(data);
    const get = createWorkFolder(data);
    const current = get();
    const earlier = join(data, 'ytdlp-work-abc123');
    mkdirSync(earlier);
    writeFileSync(join(data, 'ytdlp-work-123ABC'), 'regular');
    writeFileSync(join(data, 'deno.exe'), 'inert');
    await killThenSweep(async () => false, vi.fn())();
    let path = join(root, scenario);
    if (scenario.startsWith('D:')) path = scenario;
    else if (scenario === 'pre-A5 data folder') path = data;
    else if (scenario.startsWith('current with')) path = current;
    else if (scenario.startsWith('previous')) path = earlier;
    else if (scenario.includes('alias')) symlinkSync(current, path, 'junction');
    const signIn = vi.fn(noSignIn);
    let dispatchWaiting = false;
    const check = (p: string) => isWorkFolder(p, data, {
      readdirSync: dataDir => {
        if (dispatchWaiting && scenario === 'unlistable') throw Error('denied');
        return readdirSync(dataDir);
      },
      lstatSync: entry => lstatSync(entry),
      folderIdentity: folder => {
        if (dispatchWaiting && folder === path && (scenario === 'unverifiable alias' || scenario.startsWith('current with'))) return null;
        if (folder === path && scenario.startsWith('D:')) return 'distinct fixed folder';
        return folders.folderIdentity(folder);
      },
    });
    const extras = composeExtras(signIn, check);
    const held = makeJob({ dir: root });
    const row = makeJob({ dir: path, ...(kind === 'file' ? { kind, baseName: null, quality: null, fileName: 'deno.exe' } : {}) });
    // Drive-relative inputs reach the start guard directly. Other fixtures go through the stored-row validator.
    const raw = { jobs: [held, row], groups: [] };
    const initial = scenario === 'D:$Media' || scenario === 'D:100% Media' ? raw : parseSnapshotFile(raw);
    expect(initial?.jobs[1]?.dir).toBe(path);
    const q = build({ maxConcurrent: 1 }, initial!, true, { extrasFor: extras });
    expect(media.started.map(call => call.job.id)).toEqual([held.id]);
    expect(jobAt(q, 1).state).toBe('queued');
    signIn.mockClear();
    dispatchWaiting = true;
    media.emit(done(held.id));
    const started = [...media.started.slice(1), ...file.started].map(call => call.job.id);
    expect(started).toEqual(refused ? [] : [row.id]);
    expect(signIn).toHaveBeenCalledTimes(refused ? 0 : 1);
    expect(jobAt(q, 1)).toMatchObject(refused ? { dir: path, reason: FOLDER_NOT_FIXED, state: 'failed' } : { dir: path, reason: null });
  });
});

describe('ownership at allocation and cancellation', () => {
  it('refuses a missing child listing before inserting the group or its rows', () => {
    const q = build();
    const req = { ...playlist(2), listings: new Map([[dir, []]]) };
    const read = vi.mocked(readdirSync).mockClear();
    expect(() => q.add(req)).toThrow();
    expect(read).not.toHaveBeenCalled();
    expect(q.snapshot()).toEqual({ jobs: [], groups: [] });
  });

  it.each([false, true])('skips aliases and occupied suffixes for one-shot=%s', async oneShotLogin => {
    const long = join(dir, 'Long Name.zip');
    writeFileSync(long, 'original data');
    const req = { ...fileReq('LONGNA~1.ZIP'), oneShotLogin };
    const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
    const occupied = ['LONGNA~1.ZIP', 'LONGNA~1 (2).ZIP'].map(n => join(dir, n));
    const stat = vi.mocked(lstatSync).mockImplementation(((p: string, opts: { bigint: true }) =>
      actual.lstatSync(occupied.includes(p) ? long : p, opts)) as typeof lstatSync);
    try {
      const q = build();
      const read = vi.mocked(readdirSync).mockClear();
      q.add(req);
      expect(read).not.toHaveBeenCalled();
      const job = jobAt(q, 0);
      expect(job.fileName).toBe('LONGNA~1 (3).ZIP');
      writeFileSync(join(dir, job.fileName!), 'new');
      (oneShotLogin ? media : file).emit(done(job.id, job.fileName!));
      expect(await q.job(job.id, 'removeWithFile')).toEqual(OK);
      expect(existsSync(join(dir, job.fileName!))).toBe(false);
      expect(readFileSync(long, 'utf8')).toBe('original data');
    } finally { stat.mockReset(); }
  });

  it.each(['direct', 'group'])('keeps another playlist partial on %s cancellation of a skipped row', async mode => {
    const folder = join(dir, 'Course');
    mkdirSync(folder);
    const partial = join(folder, '01 - Part 1.mp4.part');
    writeFileSync(partial, 'paused bytes');
    const groups = ['old', 'new'].map(id => ({ id, title: 'Course', dir: folder, url: 'https://example.com/list', createdAt: 1 }));
    const skipped = makeJob({ dir: folder, groupId: 'old', index: 1, baseName: '01 - Part 1', state: 'skipped', reason: 'unavailable' });
    const paused = makeJob({ dir: folder, groupId: 'new', index: 1, baseName: '01 - Part 1', state: 'paused' });
    const engine = new MediaEngine({ command: 'unused', prefixArgs: [] }, 'unused');
    const discard = vi.spyOn(engine, 'discard');
    const q = new Queue({
      initial: { groups, jobs: [skipped, paused] }, media: engine, file, straysCleared: true,
      store: new Store(dir, dir), settings: makeSettings({ autoResumeOnStart: false }), extrasFor: () => null,
    });
    expect(await (mode === 'group' ? q.group('old', 'cancel') : q.job(skipped.id, 'cancel'))).toEqual(OK);
    expect(discard).not.toHaveBeenCalled();
    expect(q.snapshot()).toEqual({ jobs: [paused], groups: [groups[1]] });
    expect(readFileSync(partial, 'utf8')).toBe('paused bytes');
  });

  it('does not discard a job skipped by the engine', async () => {
    const q = build();
    q.add(video());
    const { id } = jobAt(q, 0);
    media.emit(error(id, 'private', false, 'skipped'));
    expect(jobAt(q, 0).state).toBe('skipped');
    expect(await q.job(id, 'cancel')).toEqual(OK);
    expect(media.discarded).toEqual([]);
    expect(q.snapshot().jobs).toEqual([]);
  });
});
