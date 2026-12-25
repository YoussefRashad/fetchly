import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { testScratch } from './testScratch';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FOLDER_NOT_FIXED } from '../src/main/extras';
import { EngineHost } from '../src/main/engineHost';
import { ExtrasError, type Engine, type RunExtras, type StartContext } from '../src/main/engines/engine';
import type { Aria2Daemon } from '../src/main/engines/file';
import { MediaEngine } from '../src/main/engines/media';
import { createOneShot } from '../src/main/logins/oneShot';
import { a5Extras } from '../src/main/logins/wiring';
import { cookie } from './logins/fixtures';
import { testCookieFiles } from './logins/fileFixture';
import { RETRY_DELAYS_MS, type Queue } from '../src/main/jobs/queue';
import { Store } from '../src/main/jobs/store';
import { createQueueLifecycle, type QueueLifecycle } from '../src/main/queueLifecycle';
import type { EngineStatus, Job, Settings, Snapshot } from '../src/shared/types';
import { makeJob, makeSettings } from './helpers';

const COULD_NOT_START = 'The download tools could not be started: ';
const READY: EngineStatus = { state: 'ready' };
/** The start failure of the host: the English message of today, the code toolsStartFailed, and the raw message as its detail. */
const failed = (message: string): EngineStatus => ({ state: 'error', message: `${COULD_NOT_START}${message}`, code: 'toolsStartFailed', detail: message });

/** Lets every promise that can settle without a timer settle. */
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Every engine call of the run, in order, over all engines built: `start:<id>`, `stop:<id>`. */
let calls: string[];
/** Engine stops and aria2 stops, in order: `stop:<id>`, `daemon.stop`. */
let stops: string[];

/** The real store, which throws instead of writing while `failing` is on. */
class FlakyStore extends Store {
  failing = false;
  override saveSnapshot(s: Snapshot): void {
    if (this.failing) throw new Error('disk full');
    super.saveSnapshot(s);
  }
}

class FakeEngine implements Engine {
  /** stop rejects: the stop is not confirmed. */
  stopFails = false;
  /** While set, stop waits for it. */
  stopGate: Promise<void> | null = null;
  attached: Aria2Daemon[] = [];
  /** These specs never make an engine report anything. */
  on(): void {
    return;
  }
  start(job: Job): void {
    calls.push(`start:${job.id}`);
  }
  async stop(jobId: string): Promise<void> {
    calls.push(`stop:${jobId}`);
    stops.push(`stop:${jobId}`);
    if (this.stopGate) await this.stopGate;
    if (this.stopFails) throw new Error('the process did not end');
  }
  async discard(): Promise<void> {
    return;
  }
  async setRateLimit(): Promise<boolean> {
    return true;
  }
  attach(daemon: Aria2Daemon): void {
    this.attached.push(daemon);
  }
}

function fakeDaemon(): Aria2Daemon {
  let up = true;
  return {
    rpc: { call: async () => null },
    alive: () => up,
    onExit: () => undefined,
    stop: async () => {
      stops.push('daemon.stop');
      up = false;
    },
  };
}

interface Run {
  host: EngineHost<Queue>;
  life: QueueLifecycle;
  store: FlakyStore;
  /** The engines built for each queue, in order. */
  built: { media: FakeEngine; file: FakeEngine }[];
  daemons: Aria2Daemon[];
  /** What the window was sent, in order. */
  sent: { channel: string; args: unknown[] }[];
  statuses: EngineStatus[];
  saveStates: (string | null)[];
  /** The queues createQueue returned, in order. */
  queues: Queue[];
  control: {
    /** the answer of killStrays */
    strays: boolean;
    /** how many of the next tray attaches throw */
    trayFailures: number;
    /** the stop of the media engine of the next built queue fails */
    mediaStopFails: boolean;
    /** while set, the media engine of the next built queue holds its stops */
    mediaStopGate: Promise<void> | null;
    /** every send to the window throws */
    sendFails: boolean;
    /** every call of deps.onSaveState throws, the one at registration included */
    saveStateFails: boolean;
    /** the store starts failing when the host disposes a queue */
    storeFailsOnDispose: boolean;
  };
  trayAttached: Queue[];
}

let dataDir: string;
let downloads: string;

beforeEach(() => {
  calls = [];
  stops = [];
  dataDir = testScratch('life-data');
  downloads = testScratch('life-dl');
});

/** A queued video, valid for the stored list. */
const queuedJob = (id = 'v1'): Job => makeJob({ id, state: 'queued', dir: downloads, baseName: id, title: id });

function run(initialJobs: Job[], settings: Partial<Settings> = {}): Run {
  const store = new FlakyStore(dataDir, downloads);
  store.saveSnapshot({ jobs: initialJobs, groups: [] });
  const loaded = store.load();
  const current = makeSettings({ downloadDir: downloads, ...settings });
  const r: Omit<Run, 'host' | 'life'> = {
    store,
    built: [],
    daemons: [],
    sent: [],
    statuses: [],
    saveStates: [],
    queues: [],
    control: {
      strays: true,
      trayFailures: 0,
      mediaStopFails: false,
      mediaStopGate: null,
      sendFails: false,
      saveStateFails: false,
      storeFailsOnDispose: false,
    },
    trayAttached: [],
  };
  const life = createQueueLifecycle({
    binDir: join(dataDir, 'bin'),
    retainOneShot: () => undefined,
    store,
    initial: loaded.snapshot,
    settings: () => current,
    extrasFor: () => null,
    engines: () => {
      const media = new FakeEngine();
      const file = new FakeEngine();
      media.stopFails = r.control.mediaStopFails;
      media.stopGate = r.control.mediaStopGate;
      r.built.push({ media, file });
      return { media, file };
    },
    send: (channel, ...args) => {
      if (r.control.sendFails) throw new Error('window gone');
      r.sent.push({ channel, args });
    },
    attachTray: (queue) => {
      if (r.control.trayFailures > 0) {
        r.control.trayFailures -= 1;
        throw new Error('tray broke');
      }
      r.trayAttached.push(queue);
    },
    onSaveState: (error) => {
      if (r.control.saveStateFails) throw new Error('save state broke');
      r.saveStates.push(error);
    },
  });
  const host = new EngineHost<Queue>({
    toolsInstalled: async () => true,
    killStrays: async () => r.control.strays,
    startAria2: async () => {
      const d = fakeDaemon();
      r.daemons.push(d);
      return d;
    },
    createQueue: (daemon, straysCleared) => {
      const q = life.createQueue(daemon, straysCleared);
      r.queues.push(q);
      return q;
    },
    wireQueue: (q) => life.wireQueue(q),
    disposeQueue: (q) => {
      if (r.control.storeFailsOnDispose) store.failing = true;
      return life.disposeQueue(q);
    },
    attachDaemon: (daemon) => life.attachDaemon(daemon),
    onStatus: (s) => void r.statuses.push(s),
  });
  return { ...r, host, life };
}

const saved = (store: Store): Snapshot => store.load().snapshot;
const starts = (): string[] => calls.filter((c) => c.startsWith('start:'));

describe('queueLifecycle with a real Queue and Store (F2)', () => {
  it('holds a stale queued snapshot after a failed probing write and an inconclusive process check', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const first = run([queuedJob()]);
      first.store.failing = true;
      await first.host.start();
      expect(starts()).toEqual(['start:v1']);
      expect(first.saveStates.at(-1)).toContain('disk full');
      const disk = saved(first.store);
      expect(disk.jobs[0]?.state).toBe('queued');

      // Simulate a crash before the retry, with the first writer still unaccounted for.
      const next = run(disk.jobs, { autoResumeOnStart: true });
      next.control.strays = false;
      await next.host.start();
      await flush();
      const q = next.host.queue()!;
      expect(starts()).toEqual(['start:v1']);
      expect(q.snapshot().jobs[0]).toMatchObject({ state: 'paused', interrupted: true });
      expect(saved(next.store).jobs[0]).toMatchObject({ state: 'paused', interrupted: true });
      expect(await q.job('v1', 'resume')).toMatchObject({ ok: false, code: 'cutOff' });
      expect(await q.job('v1', 'cancel')).toMatchObject({ ok: false, code: 'cutOff' });
      q.setSettings(makeSettings());
      q.confirmStraysGone();
      expect(starts()).toEqual(['start:v1']);
      await Promise.all([q.job('v1', 'resume'), q.job('v1', 'resume')]);
      expect(starts()).toEqual(['start:v1', 'start:v1']);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([false, true])('preserves a closed start window across engine replacement with straysCleared=%s', async cleared => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 0, 12, 21, 59));
      const r = run([
        queuedJob('waiting'),
        { ...queuedJob('manual'), state: 'paused' },
        { ...queuedJob('cut-off'), state: 'paused', interrupted: true },
      ], { startWindow: { startMinute: 1320, endMinute: 360 }, autoResumeOnStart: true });
      r.control.strays = cleared;
      r.control.trayFailures = 1;
      await r.host.start();
      expect(r.host.queue()).toBeNull();
      await r.host.retry();
      await flush();
      expect(starts()).toEqual([]);
      expect(saved(r.store).jobs.map(j => j.state)).toEqual([cleared ? 'queued' : 'paused', 'paused', 'paused']);
      const queue = r.host.queue()!;
      vi.setSystemTime(new Date(2026, 0, 12, 22, 0));
      r.queues[0]!.refreshSchedule();
      expect(starts()).toEqual([]);
      queue.refreshSchedule();
      if (!cleared) {
        expect(starts()).toEqual([]);
        expect(await queue.job('waiting', 'resume')).toMatchObject({ ok: false, code: 'cutOff' });
        expect(await queue.job('cut-off', 'resume')).toMatchObject({ ok: false, code: 'cutOff' });
        queue.confirmStraysGone();
        await queue.job('waiting', 'resume');
      }
      expect(starts()).toEqual(['start:waiting']);
      expect(queue.snapshot().jobs.map(j => j.state)).toEqual(['probing', 'paused', 'paused']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('imports nothing from Electron', () => {
    const source = readFileSync(join(__dirname, '../src/main/queueLifecycle.ts'), 'utf8');
    expect(source).not.toMatch(/from ['"]electron['"]/u);
    expect(source).not.toMatch(/require\(['"]electron['"]\)/u);
  });

  it('protects bin at every restored start, retries included, without blocking another bin', async () => {
    const bin = join(dataDir, 'bin');
    const alias = join(downloads, 'tools');
    mkdirSync(bin);
    symlinkSync(bin, alias, 'junction');
    const video = { ...queuedJob('video'), dir: alias };
    const file = makeJob({ kind: 'file', fileName: 'yt-dlp.download', baseName: null, quality: null, dir: bin, state: 'paused' });
    const normal = { ...queuedJob('other'), dir: join(downloads, 'bin') };
    const r = run([video, file, normal], { autoResumeOnStart: true });
    await r.host.start();
    const queue = r.host.queue()!;
    await queue.job(video.id, 'retry');
    expect(starts()).toEqual(['start:other']);
    for (const job of [video, file]) {
      expect(queue.snapshot().jobs.find(j => j.id === job.id)).toMatchObject({ state: 'failed', reason: FOLDER_NOT_FIXED });
    }
  });

  it('rechecks a destination that became an alias of bin while the stop was pending', async () => {
    const bin = join(dataDir, 'bin');
    const alias = join(downloads, 'later');
    mkdirSync(bin);
    const job = makeJob({ dir: alias, state: 'paused' });
    const r = run([job]);
    await r.host.start();
    const media = r.built[0]!.media;
    const discard = vi.spyOn(media, 'discard');
    const stop = vi.spyOn(media, 'stop');
    let release!: () => void;
    media.stopGate = new Promise<void>(resolve => { release = resolve; });
    const pending = r.host.queue()!.job(job.id, 'cancel');
    await flush();
    try {
      expect(stop).toHaveBeenCalledWith(job.id);
      symlinkSync(bin, alias, 'junction');
    } finally {
      release();
    }
    expect(await pending).toMatchObject({ ok: true });
    expect(discard).not.toHaveBeenCalled();
  });

  it('keeps tool bytes on legacy row removal and requires a confirmed stop before dropping a row', async () => {
    const bin = join(dataDir, 'bin');
    mkdirSync(bin);
    const path = join(bin, 'tool.exe');
    writeFileSync(path, 'keep');
    const done = makeJob({ kind: 'file', fileName: 'tool.exe', baseName: null, quality: null, dir: bin, state: 'done' });
    const paused = makeJob({ dir: bin, state: 'paused' });
    const r = run([done, paused]);
    await r.host.start();
    const queue = r.host.queue()!;
    const media = r.built[0]!.media;
    const discard = vi.spyOn(media, 'discard');
    media.stopFails = true;
    expect(await queue.job(paused.id, 'cancel')).toMatchObject({ ok: false, code: 'cancelNotConfirmed' });
    expect(queue.snapshot().jobs).toHaveLength(2);
    media.stopFails = false;
    expect(await queue.job(paused.id, 'cancel')).toMatchObject({ ok: true });
    expect(discard).not.toHaveBeenCalled();
    expect(await queue.job(done.id, 'removeWithFile')).toMatchObject({ ok: false, code: 'folderNotFixed' });
    expect(queue.snapshot().jobs).toHaveLength(1);
    expect(await queue.job(done.id, 'remove')).toMatchObject({ ok: true });
    expect(queue.snapshot().jobs).toHaveLength(0);
    expect(readFileSync(path, 'utf8')).toBe('keep');
  });

  describe('wiring throws', () => {
    it.each([
      ['confirmed', false, false],
      ['not confirmed', true, true],
    ])('the started job is stopped, nothing else starts, and it is saved paused; its stop %s', async (_name, stopFails, cutOff) => {
      const r = run([queuedJob('v1')]);
      r.control.trayFailures = 1;
      r.control.mediaStopFails = stopFails;
      await r.host.start();
      expect(calls).toEqual(['start:v1', 'stop:v1']);
      expect(r.host.status()).toEqual(failed('tray broke'));
      expect(r.host.queue()).toBeNull();
      const job = saved(r.store).jobs[0];
      expect(job).toMatchObject({ id: 'v1', state: 'paused' });
      // The stored list marks it cut off only when its stop failed (load keeps a paused job's mark).
      expect(job?.interrupted).toBe(cutOff);
      expect(r.queues[0]?.snapshot().jobs[0]).toMatchObject({ state: 'paused', interrupted: cutOff });
      await flush();
      expect(starts()).toEqual(['start:v1']);
    });

    it('stops aria2 only after the queue has stopped its job', async () => {
      const r = run([queuedJob('v1')]);
      r.control.trayFailures = 1;
      let release: () => void = () => undefined;
      r.control.mediaStopGate = new Promise<void>((resolve) => (release = resolve));
      const running = r.host.start();
      await flush();
      expect(calls).toEqual(['start:v1', 'stop:v1']);
      expect(r.daemons[0]?.alive()).toBe(true);
      release();
      await running;
      expect(r.daemons[0]?.alive()).toBe(false);
    });

    it('builds no second queue before the first one has stopped', async () => {
      const r = run([queuedJob('v1')]);
      r.control.trayFailures = 1;
      let release: () => void = () => undefined;
      r.control.mediaStopGate = new Promise<void>((resolve) => (release = resolve));
      const first = r.host.start();
      await flush();
      const meanwhile = [r.host.retry(), r.host.start()];
      await flush();
      expect(r.queues).toHaveLength(1);
      r.control.mediaStopGate = null;
      release();
      await Promise.all([first, ...meanwhile]);
      expect(r.queues).toHaveLength(1);
      expect(r.host.status()).toEqual(failed('tray broke'));
      await r.host.retry();
      expect(r.queues).toHaveLength(2);
      expect(r.host.status()).toEqual(READY);
      expect(r.host.queue()).toBe(r.queues[1]);
    });

    it('the second queue starts from the list the first one saved: a cut-off job is not started while the stray check fails', async () => {
      const r = run([queuedJob('v1')], { autoResumeOnStart: true });
      r.control.trayFailures = 1;
      r.control.mediaStopFails = true;
      await r.host.start();
      const afterDispose = saved(r.store);
      expect(afterDispose.jobs[0]).toMatchObject({ id: 'v1', state: 'paused', interrupted: true });
      r.control.strays = false;
      r.control.mediaStopFails = false;
      await r.host.retry();
      expect(r.host.status()).toEqual(READY);
      const second = r.host.queue();
      expect(second).toBe(r.queues[1]);
      expect(second?.snapshot()).toEqual(afterDispose);
      await flush();
      expect(starts()).toEqual(['start:v1']); // only the first queue's start
      expect(saved(r.store).jobs[0]).toMatchObject({ id: 'v1', state: 'paused', interrupted: true });
    });

    it('the second queue keeps a job the first one stopped cleanly paused, not queued', async () => {
      const r = run([queuedJob('v1')]);
      r.control.trayFailures = 1;
      await r.host.start();
      await r.host.retry();
      expect(r.host.status()).toEqual(READY);
      expect(r.host.queue()?.snapshot().jobs[0]).toMatchObject({ id: 'v1', state: 'paused', interrupted: false });
      await flush();
      expect(starts()).toEqual(['start:v1']);
    });
  });

  describe('a listener of the wiring that keeps throwing never stops the dispose (G1)', () => {
    it('send throws on every call: the job is stopped before aria2, which is stopped once; saved paused, not cut off; then Retry builds one queue and goes ready', async () => {
      const r = run([queuedJob('v1')]);
      r.control.sendFails = true;
      await expect(r.host.start()).resolves.toBeUndefined();
      expect(stops).toEqual(['stop:v1', 'daemon.stop']);
      const job = saved(r.store).jobs[0];
      expect(job).toMatchObject({ id: 'v1', state: 'paused' });
      expect(job?.interrupted).toBe(false);
      expect(r.host.queue()).toBeNull();
      expect(r.host.status()).toEqual(failed('window gone'));
      const afterDispose = saved(r.store);

      r.control.sendFails = false;
      await r.host.retry();
      expect(r.queues).toHaveLength(2);
      expect(r.host.status()).toEqual(READY);
      expect(r.host.queue()).toBe(r.queues[1]);
      expect(r.queues[1]?.snapshot()).toEqual(afterDispose);
      await flush();
      expect(starts()).toEqual(['start:v1']); // the paused job is not started again
    });

    it('deps.onSaveState throws on every call and the store fails during close: the job is stopped before aria2, which is stopped once', async () => {
      const r = run([queuedJob('v1')]);
      r.control.saveStateFails = true;
      r.control.storeFailsOnDispose = true;
      await expect(r.host.start()).resolves.toBeUndefined();
      expect(r.store.failing).toBe(true);
      expect(stops).toEqual(['stop:v1', 'daemon.stop']);
      expect(r.queues[0]?.snapshot().jobs[0]).toMatchObject({ id: 'v1', state: 'paused', interrupted: false });
      expect(r.host.queue()).toBeNull();
      expect(r.host.status()).toEqual(failed('save state broke'));
    });
  });

  describe('wiring succeeds', () => {
    it('sends the list, attaches the tray and the save state, and goes ready', async () => {
      const r = run([queuedJob('v1')]);
      await r.host.start();
      const q = r.host.queue();
      expect(q).toBe(r.queues[0]);
      expect(r.host.status()).toEqual(READY);
      expect(r.trayAttached).toEqual([q]);
      expect(r.saveStates).toEqual([null]);
      expect(r.sent.at(-1)).toEqual({ channel: 'fetchly:changed', args: [q?.snapshot()] });
      expect(calls).toEqual(['start:v1']);
    });

    it('removes browser headers from startup and subsequent renderer events only', async () => {
      const headers = { referer: 'https://example.org/private', userAgent: 'Browser/1' };
      const r = run([makeJob({ state: 'paused', ...headers })]);
      await r.host.start();
      const expected = { jobs: [{ referer: null, userAgent: null }] };
      expect(r.sent.at(-1)).toMatchObject({ channel: 'fetchly:changed', args: [expected] });
      r.host.queue()?.confirmStraysGone();
      expect(r.sent.at(-1)).toMatchObject({ channel: 'fetchly:changed', args: [expected] });
      expect(r.host.queue()?.snapshot().jobs[0]).toMatchObject(headers);
    });

    it('pushes later changes of the queue to the window', async () => {
      const r = run([]);
      await r.host.start();
      const before = r.sent.length;
      r.host.queue()?.confirmStraysGone();
      expect(r.sent.length).toBeGreaterThan(before);
      expect(r.sent.at(-1)?.channel).toBe('fetchly:changed');
    });

    it('resumes paused jobs when autoResumeOnStart is on', async () => {
      const paused = makeJob({ id: 'p', state: 'paused', dir: downloads, baseName: 'p', title: 'p' });
      const r = run([paused], { autoResumeOnStart: true });
      await r.host.start();
      await flush();
      expect(starts()).toEqual(['start:p']);
    });

    it('hands a restarted aria2 to the file engine of the wired queue', async () => {
      const r = run([]);
      await r.host.start();
      const d = fakeDaemon();
      r.life.attachDaemon(d);
      expect(r.built[0]?.file.attached).toEqual([d]);
    });
  });

  it('attachDaemon throws before any queue was wired', () => {
    const r = run([]);
    expect(() => r.life.attachDaemon(fakeDaemon())).toThrow('the file engine is not running');
  });

  it('attachDaemon after a failed wiring and a good retry reaches the second queue only', async () => {
    const r = run([]);
    r.control.trayFailures = 1;
    await r.host.start();
    expect(() => r.life.attachDaemon(fakeDaemon())).toThrow('the file engine is not running');
    await r.host.retry();
    const d = fakeDaemon();
    r.life.attachDaemon(d);
    expect(r.built[0]?.file.attached).toEqual([]);
    expect(r.built[1]?.file.attached).toEqual([d]);
  });

  it('disposeQueue resolves after the shutdown of that queue and keeps its final list for the next build', async () => {
    const r = run([queuedJob('v1')]);
    const d = fakeDaemon();
    const q = r.life.createQueue(d, true);
    expect(calls).toEqual(['start:v1']);
    await r.life.disposeQueue(q);
    expect(calls).toEqual(['start:v1', 'stop:v1']);
    const next = r.life.createQueue(d, true);
    expect(next.snapshot()).toEqual(q.snapshot());
    expect(next.snapshot().jobs[0]).toMatchObject({ state: 'paused' });
    expect(starts()).toEqual(['start:v1']);
  });
});

describe('marking finished downloads', () => {
  /** An engine whose listener the spec can call. */
  class EmittingEngine extends FakeEngine {
    listener: Parameters<Engine['on']>[0] = () => undefined;
    // The base fake takes no listener; a rest parameter keeps this override assignable to it.
    override on(...args: unknown[]): void {
      this.listener = args[0] as Parameters<Engine['on']>[0];
    }
  }

  function lifecycle(markDownloaded?: (path: string, url: string) => void): { life: QueueLifecycle; media: EmittingEngine } {
    const store = new Store(dataDir, downloads);
    store.saveSnapshot({ jobs: [queuedJob()], groups: [] });
    const media = new EmittingEngine();
    const life = createQueueLifecycle({
      retainOneShot: () => undefined,
      store,
      initial: store.load().snapshot,
      settings: () => makeSettings({ downloadDir: downloads }),
      extrasFor: () => null,
      engines: () => ({ media, file: new FakeEngine() }),
      send: () => undefined,
      attachTray: () => undefined,
      onSaveState: () => undefined,
      ...(markDownloaded ? { markDownloaded } : {}),
    });
    return { life, media };
  }

  it('hands markDownloaded to every queue it builds', () => {
    const marks: [string, string][] = [];
    const { life, media } = lifecycle((path, url) => void marks.push([path, url]));
    const queue = life.createQueue(fakeDaemon(), true);
    expect(calls).toEqual(['start:v1']);
    media.listener({ jobId: 'v1', type: 'done', fileName: 'v1.mp4', actualHeight: null });
    expect(queue.snapshot().jobs[0]?.state).toBe('done');
    expect(marks).toEqual([[join(downloads, 'v1.mp4'), queuedJob().url]]);
  });

  it('builds queues that mark nothing when none is given', () => {
    const { life, media } = lifecycle();
    const queue = life.createQueue(fakeDaemon(), true);
    media.listener({ jobId: 'v1', type: 'done', fileName: 'v1.mp4', actualHeight: null });
    expect(queue.snapshot().jobs[0]?.state).toBe('done');
  });
});

// A3 (plan 3.1): queueLifecycle.ts "passes extrasFor": every queue it builds gets the one function the host composed.
describe('extras for started downloads (A3)', () => {
  /** A media engine that keeps the context of every start it is given. */
  class ContextEngine extends FakeEngine {
    contexts: { id: string; extras: StartContext['extras'] | undefined }[] = [];
    override start(job: Job, ctx?: StartContext): void {
      super.start(job);
      this.contexts.push({ id: job.id, extras: ctx?.extras });
    }
  }

  function lifecycleWith(extrasFor: (job: Job) => RunExtras | null): { life: QueueLifecycle; media: ContextEngine } {
    const store = new Store(dataDir, downloads);
    store.saveSnapshot({ jobs: [queuedJob()], groups: [] });
    const media = new ContextEngine();
    const life = createQueueLifecycle({
      retainOneShot: () => undefined,
      store,
      initial: store.load().snapshot,
      settings: () => makeSettings({ downloadDir: downloads }),
      extrasFor,
      engines: () => ({ media, file: new FakeEngine() }),
      send: () => undefined,
      attachTray: () => undefined,
      onSaveState: () => undefined,
    });
    return { life, media };
  }

  it('hands extrasFor to the queue it builds: the engine start gets what extrasFor answered for the started job', () => {
    const answer: RunExtras = { referer: 'https://a.example/p', userAgent: 'Mozilla/5.0', cookies: null };
    const seen: Job[] = [];
    const { life, media } = lifecycleWith((job) => {
      seen.push(job);
      return answer;
    });
    life.createQueue(fakeDaemon(), true);
    expect(seen.map((j) => [j.id, j.state])).toEqual([['v1', 'probing']]);
    expect(media.contexts).toHaveLength(1);
    expect(media.contexts[0]?.extras).toBe(answer);
  });

  it('hands it to every queue it builds, not only the first', async () => {
    const seen: string[] = [];
    const { life, media } = lifecycleWith((job) => {
      seen.push(job.id);
      return null;
    });
    const first = life.createQueue(fakeDaemon(), true);
    expect(seen).toEqual(['v1']);
    await life.disposeQueue(first);
    const second = life.createQueue(fakeDaemon(), true);
    expect(second.snapshot().jobs[0]?.state).toBe('paused'); // cut off by the dispose, so not started again
    expect(await second.job('v1', 'resume')).toEqual({ ok: true, value: null });
    expect(seen).toEqual(['v1', 'v1']);
    expect(media.contexts.map((c) => c.extras)).toEqual([null, null]);
  });

  it('a throw of ExtrasError from the handed function fails the job in the queue it built, with no engine start', () => {
    const { life, media } = lifecycleWith(() => {
      throw new ExtrasError('the sign-in sent with this link was not kept; send it again from the browser');
    });
    const queue = life.createQueue(fakeDaemon(), true);
    expect(queue.snapshot().jobs[0]).toMatchObject({
      state: 'failed',
      reason: 'the sign-in sent with this link was not kept; send it again from the browser',
      attempts: 0,
    });
    expect(media.contexts).toEqual([]);
    expect(calls).toEqual([]);
  });
});

it('C21 resumes with the held cookies after disposal and writes a fresh jar on automatic retry', async () => {
  const oneShot = createOneShot();
  const firstEngine = new FakeEngine();
  const exe = { command: process.execPath, prefixArgs: [resolve('tests/fakes/fake-ytdlp.mjs')] };
  const successor = new MediaEngine(exe, 'ffmpeg', { cookieFiles: testCookieFiles(dataDir) });
  const start = vi.spyOn(successor, 'start');
  const engines = vi.fn<() => { media: Engine; file: FakeEngine }>()
    .mockReturnValueOnce({ media: firstEngine, file: new FakeEngine() })
    .mockReturnValueOnce({ media: successor, file: new FakeEngine() });
  const life = createQueueLifecycle({
    initial: { jobs: [], groups: [] }, store: new Store(dataDir, downloads),
    settings: () => makeSettings({ autoResumeOnStart: false }), engines,
    extrasFor: a5Extras(oneShot), retainOneShot: oneShot.retain,
    send: () => undefined, attachTray: () => undefined, onSaveState: () => undefined,
  });
  const first = life.createQueue(fakeDaemon(), true);
  life.wireQueue(first);
  first.add({
    listings: new Map([[downloads, []]]),
    url: 'https://a.example/item.zip', dir: downloads, oneShotLogin: true, referer: null, userAgent: null,
    probe: { kind: 'file', fileName: 'item.zip', size: null, resumable: true },
    quality: null, subtitleLangs: [], selectedIndexes: null,
  }, id => oneShot.hold(id, [cookie]));
  const id = first.snapshot().jobs[0]!.id;
  expect(starts()).toEqual([`start:${id}`]);
  await life.disposeQueue(first);

  const rebuilt = life.createQueue(fakeDaemon(), true);
  life.wireQueue(rebuilt);
  expect(rebuilt.snapshot()).toEqual(first.snapshot());
  expect(rebuilt.snapshot().jobs[0]).toMatchObject({ id, state: 'paused' });
  const log = join(dataDir, 'fake-ytdlp-jars');
  vi.stubEnv('FAKE_YTDLP_COOKIE_LOG', log);
  vi.stubEnv('FAKE_YTDLP', 'cookie-error');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    expect(await rebuilt.job(id, 'resume')).toEqual({ ok: true, value: null });
    await vi.waitFor(() => expect(rebuilt.snapshot().jobs[0]).toMatchObject({ state: 'queued', attempts: 1 }), { timeout: 3000 });
    vi.stubEnv('FAKE_YTDLP', 'plain-ok');
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]!);
    vi.useRealTimers();
    await vi.waitFor(() => expect(rebuilt.snapshot().jobs[0]?.state).toBe('done'), { timeout: 3000 });
    expect(start.mock.calls.map(([job, ctx]) => [job.id, ctx.extras?.cookies])).toEqual([
      [id, { origin: 'oneShot', cookies: [cookie] }], [id, { origin: 'oneShot', cookies: [cookie] }],
    ]);
    const rows = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line) as { path: string; original: string });
    expect(rows).toHaveLength(2);
    expect(rows[0]!.path).not.toBe(rows[1]!.path);
    for (const row of rows) {
      expect(row.original).toContain(`\t${cookie.name}\t${cookie.value}\n`);
      expect(existsSync(row.path)).toBe(false);
    }
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    await life.disposeQueue(rebuilt);
  }
});

it('C21 retains during wiring and ignores stale changes across disposal and replacement', async () => {
  const retained: string[][] = [];
  const life = createQueueLifecycle({
    initial: { jobs: [], groups: [] }, store: new Store(dataDir, downloads), settings: () => makeSettings({ autoResumeOnStart: true }),
    engines: () => ({ media: new FakeEngine(), file: new FakeEngine() }), send: () => undefined,
    attachTray: () => undefined, onSaveState: () => undefined, extrasFor: () => null,
    retainOneShot: jobs => retained.push(jobs.map(job => job.id)),
  });
  function fake(id: string, failShutdown = false) {
    const snap = { jobs: [makeJob({ id, oneShotLogin: true })], groups: [] };
    let changed!: (s: Snapshot) => void;
    const emit = () => changed(snap);
    const queue = {
      onChanged: (fn: typeof changed) => { changed = fn; emit(); },
      onSaveState: () => undefined,
      snapshot: () => snap, shutdown: async () => { if (failShutdown) throw Error('shutdown'); }, resumeAllPaused: emit
    } as unknown as Queue;
    return { queue, emit };
  }
  const first = fake('old');
  const next = fake('new', true);
  life.wireQueue(first.queue);
  expect(retained).toEqual([['old'], ['old']]);
  const closing = life.disposeQueue(first.queue);
  life.wireQueue(next.queue);
  await closing;
  first.emit();
  next.emit();
  expect(retained).toEqual([['old'], ['old'], ['new'], ['new'], ['new']]);
  await expect(life.disposeQueue(next.queue)).rejects.toThrow('shutdown');
  next.emit();
  expect(retained).toHaveLength(5);
});
