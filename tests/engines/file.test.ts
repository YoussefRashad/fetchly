import { cookie } from '../logins/fixtures';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createTcpServer, type AddressInfo, type Server as TcpServer, type Socket } from 'node:net';
import { testScratch } from '../testScratch';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOLDER_NOT_FIXED } from '../../src/main/extras';
import { parseSnapshotFile } from '../../src/main/jobs/validate';
import { cancelUnfixed, engineQueue } from './queueFixture';
import type { EngineEvent, RunExtras, StartContext } from '../../src/main/engines/engine';
import {
  aria2DaemonArgs,
  Aria2RpcError,
  Aria2TransportError,
  createRpcClient,
  daemonHandle,
  FileEngine,
  type Aria2Daemon,
  type Aria2Rpc,
  type FileEngineOptions,
} from '../../src/main/engines/file';
import { privateFolder } from '../../src/main/privateFolder';
import { moveStagedFile, supportsStageMove } from '../../src/main/engines/stagePublish';
import type { Job } from '../../src/shared/types';
import { active, complete, failed, FakeAria2, refusalMessage, waiting } from '../fakes/fake-aria2';
import { makeJob, makeSettings } from '../helpers';
import { sleep, waitFor } from '../wait';

vi.mock('../../src/main/engines/stagePublish', () => ({
  supportsStageMove: vi.fn(() => false),
  moveStagedFile: vi.fn(),
}));

vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, linkSync: vi.fn(fs.linkSync), lstatSync: vi.fn(fs.lstatSync), mkdirSync: vi.fn(fs.mkdirSync), openSync: vi.fn(fs.openSync), existsSync: vi.fn(fs.existsSync), readdirSync: vi.fn(fs.readdirSync), rmdirSync: vi.fn(fs.rmdirSync), rmSync: vi.fn(fs.rmSync) };
});
vi.mock('node:child_process', async importOriginal => {
  const cp = await importOriginal<typeof import('node:child_process')>();
  return { ...cp, spawn: vi.fn(cp.spawn) };
});

const ctx: StartContext = { settings: makeSettings(), rateLimitBytes: null, extras: null };

/** Poll period of the engines built by makeEngine. */
const POLL = 10;
const STOP_FAILED = 'could not confirm that the download stopped';
const SERVICE_STOPPED = 'the download service stopped';
const TELL = 'aria2.tellStatus';
const FIRST_GID = '0000000000000001';

let dir: string;
let rpc: FakeAria2;
let engine: FileEngine;
let events: EngineEvent[];

const fileJob = (over: Partial<Job> = {}): Job =>
  makeJob({ kind: 'file', quality: null, baseName: null, url: 'https://example.com/x.zip', dir, fileName: 'x.zip', ...over });
/** aria2 saves the whole file (8 bytes, so script `complete(8)`) as soon as the download is added. */
const savesFile = () => {
  rpc.added = () => {
    const options = rpc.calls.at(-1)!.params[1] as { dir: string; out: string };
    writeFileSync(join(options.dir, options.out), 'finished');
  };
};
/** What aria2 is told for a resumable download without a limit or headers. */
const resumableOptions = (job: Job) => ({
  dir: privateFolder(job), out: 'payload.part', 'max-download-limit': '0', continue: 'false', 'allow-overwrite': 'true',
});
/** The payload and its control file, as an earlier attempt left them. */
function pairOf(job: Job): string[] {
  const folder = privateFolder(job);
  mkdirSync(folder, { recursive: true });
  const files = [join(folder, 'payload.part'), join(folder, 'payload.part.aria2')];
  // aria2 allocates the whole file before it writes.
  writeFileSync(files[0]!, 'x'.repeat(job.bytesTotal ?? 7));
  writeFileSync(files[1]!, 'control');
  return files;
}
const ended = () => events.find((e) => e.type === 'done' || e.type === 'error');

type Progress = Extract<EngineEvent, { type: 'progress' }>;
const progress = (): Progress[] => events.filter((e): e is Progress => e.type === 'progress');
/** The event the engine emits for a download that stopped moving: speed 0, no eta. */
const stalls = (): Progress[] => progress().filter((e) => e.speed === 0 && e.eta === null);
const errorsOf = () => events.filter((e) => e.type === 'error');
const count = (method: string, on: FakeAria2 = rpc): number => on.methods().filter((m) => m === method).length;
const tellCalls = (on: FakeAria2 = rpc): number => count(TELL, on);

/** Collects the events of `e` into the array of this test (a later test must never see them). */
function listen(e: FileEngine): void {
  const sink = events;
  e.on((ev) => sink.push(ev));
}

function makeEngine(over: FileEngineOptions = {}, on: Aria2Rpc = rpc): FileEngine {
  const e = new FileEngine(on, { pollMs: POLL, ...over });
  listen(e);
  return e;
}

/** The outcome of a promise that is not awaited at once (no unhandled rejection, can be asked "settled yet?"). */
interface Outcome {
  done: boolean;
  ok: boolean;
  error: string | null;
  settled: Promise<void>;
}
function track(p: Promise<unknown>): Outcome {
  const out: Outcome = { done: false, ok: false, error: null, settled: Promise.resolve() };
  out.settled = p.then(
    () => {
      out.done = true;
      out.ok = true;
    },
    (e: unknown) => {
      out.done = true;
      out.error = e instanceof Error ? e.message : String(e);
    },
  );
  return out;
}

/** An rpc that behaves like `inner` except that the given method gets no answer (Aria2TransportError). */
function silentOn(inner: Aria2Rpc, method: string): Aria2Rpc {
  return { call: (m, p) => (m === method ? Promise.reject(new Aria2TransportError('no answer')) : inner.call(m, p)) };
}

/** An Aria2Daemon the tests control: the engine only reads rpc and alive(). */
function daemonOn(on: Aria2Rpc, alive: () => boolean = () => true): Aria2Daemon {
  return { rpc: on, alive, onExit: () => undefined, stop: async () => undefined };
}

beforeEach(() => {
  dir = testScratch('file');
  rpc = new FakeAria2();
  events = [];
  engine = makeEngine();
});

describe('FileEngine', () => {
  it.each(['COM¹', 'Lpt².pdf', 'bad\ud800.zip', 'bad\udfff', 'a${HOME}.zip', 'b${'])(
    'refuses the unsafe stored output %j before lookup or RPC', async fileName => {
      const read = vi.mocked(readdirSync).mockClear();
      const lookup = vi.mocked(lstatSync).mockClear();
      const job = fileJob({ fileName });
      const loaded = parseSnapshotFile({ version: 1, jobs: [job], groups: [] });
      expect(loaded?.jobs[0]?.fileName).toBe(fileName);
      try {
        engine.start(loaded!.jobs[0]!, ctx);
        await engine.discard(job);
        expect(rpc.calls).toEqual([]);
        expect(read).not.toHaveBeenCalled();
        // Cancel looks for the private folder only.
        expect(lookup.mock.calls.map(([path]) => path)).toEqual([privateFolder(job)]);
        expect(ended()).toMatchObject({ type: 'error', retryable: false });
      } finally { await engine.stop(job.id); }
    },
  );
  it.each([true, false])('only uses parallel connections when the range probe succeeded (%s)', async resumable => {
    rpc.script(complete(8));
    const job = fileJob({ resumable });
    engine.start(job, { ...ctx, rateLimitBytes: 307200 });
    const options = rpc.calls[0]!.params[1] as { dir: string; out: string };
    writeFileSync(join(options.dir, options.out), 'finished');
    await waitFor(ended);
    expect(ended()).toMatchObject({ type: 'done', fileName: 'x.zip' });
    // A resumable download keeps its record until the queue saved the result.
    if (resumable) engine.settled(job);
    expect(readdirSync(dir)).toEqual(['x.zip']);
    expect(dirname(options.dir)).toBe(dir);
    expect(rpc.calls[0]).toEqual({
      method: 'aria2.addUri',
      params: [['https://example.com/x.zip'], {
        dir: resumable ? privateFolder(job) : options.dir, out: 'payload.part', 'max-download-limit': '307200',
        ...(resumable ? { continue: 'false', 'allow-overwrite': 'true' } : { split: '1', 'max-connection-per-server': '1', 'always-resume': 'false' }),
      }],
    });
  });

  it('adds the download into its private folder, not under the final name', async () => {
    savesFile();
    rpc.script(complete(8));
    const job = fileJob();
    engine.start(job, ctx);
    await waitFor(ended);
    expect(rpc.calls[0]).toEqual({
      method: 'aria2.addUri',
      params: [['https://example.com/x.zip'], resumableOptions(job)],
    });
  });

  it.each([
    [null, '0'],
    [0, '0'],
    [307200, '307200'],
  ])('passes the per-download limit to aria2 (rateLimitBytes %s gives "%s")', async (rateLimitBytes, expected) => {
    savesFile();
    rpc.script(complete(8));
    const job = fileJob();
    engine.start(job, { ...ctx, rateLimitBytes });
    await waitFor(ended);
    expect(rpc.calls[0]).toEqual({
      method: 'aria2.addUri',
      params: [['https://example.com/x.zip'], { ...resumableOptions(job), 'max-download-limit': expected }],
    });
  });

  it('reports progress and then the finished file', async () => {
    savesFile();
    rpc.script(active(250, 1000, 250), active(500, 1000, 0), complete(8));
    const job = fileJob();
    engine.start(job, ctx);
    await waitFor(ended);
    expect(events).toEqual([
      { jobId: job.id, type: 'progress', bytesDone: 250, bytesTotal: 1000, speed: 250, eta: 3 },
      { jobId: job.id, type: 'progress', bytesDone: 500, bytesTotal: 1000, speed: 0, eta: null },
      { jobId: job.id, type: 'done', fileName: 'x.zip', actualHeight: null, finalBytes: 8 },
    ]);
  });

  it('reports an unknown size as null', async () => {
    savesFile();
    rpc.script(active(250, 0, 100), complete(8));
    engine.start(fileJob(), ctx);
    await waitFor(ended);
    expect(events[0]).toMatchObject({ bytesTotal: null, eta: null });
  });

  it('says nothing while aria2 reports the download as waiting', async () => {
    savesFile();
    rpc.script(waiting(), waiting(), complete(8));
    engine.start(fileJob(), ctx);
    await waitFor(ended);
    expect(events.map((e) => e.type)).toEqual(['done']);
  });

  it('stops polling once the download is over', async () => {
    savesFile();
    rpc.script(complete(8));
    engine.start(fileJob(), ctx);
    await waitFor(ended);
    const polls = tellCalls();
    await sleep(60);
    expect(tellCalls()).toBe(polls);
  });

  it.each([
    [9, 'disk full'],
    [15, 'cannot write to folder'],
    [16, 'cannot write to folder'],
    [17, 'cannot write to folder'],
    [18, 'cannot write to folder'],
    [3, 'file not found on server'],
    [24, 'login required'],
    [13, 'file already exists'],
  ])('maps aria2 error %d to "%s" without retrying', async (code, reason) => {
    rpc.script(failed(code, 'whatever aria2 said'));
    engine.start(fileJob(), ctx);
    expect(await waitFor(ended)).toMatchObject({ type: 'error', outcome: 'failed', reason, retryable: false });
  });

  it('retries any other aria2 error and passes its message on', async () => {
    rpc.script(failed(2, 'Timeout.'));
    engine.start(fileJob(), ctx);
    expect(await waitFor(ended)).toMatchObject({ type: 'error', outcome: 'failed', reason: 'Timeout.', retryable: true });
  });

  it('reports a retryable failure when aria2 cannot be reached and has exited', async () => {
    engine = makeEngine({ daemonAlive: () => false });
    rpc.failAddUri = true;
    const job = fileJob();
    engine.start(job, ctx);
    expect(await waitFor(ended)).toEqual({
      jobId: job.id,
      type: 'error',
      outcome: 'failed',
      reason: 'the download service is not running',
      retryable: true,
    });
  });

  it('reports aria2 own message, retryable, when addUri is refused', async () => {
    rpc.refuse.add('aria2.addUri');
    const job = fileJob();
    engine.start(job, ctx);
    expect(await waitFor(ended)).toEqual({
      jobId: job.id,
      type: 'error',
      outcome: 'failed',
      reason: refusalMessage('aria2.addUri'),
      retryable: true,
    });
  });

  it('refuses a job without a file name', () => {
    engine.start(fileJob({ fileName: null }), ctx);
    expect(events[0]).toMatchObject({ type: 'error', outcome: 'failed', retryable: false });
  });

  it('stop pauses then removes the download and emits nothing more', async () => {
    rpc.script(active(10, 100, 5));
    const job = fileJob();
    engine.start(job, ctx);
    await waitFor(() => events.length > 0);
    await engine.stop(job.id);
    const seen = events.length;
    await sleep(60);
    expect(events.length).toBe(seen);
    expect(ended()).toBeUndefined();
    expect(rpc.calls.filter((c) => c.method !== TELL)).toEqual([
      { method: 'aria2.addUri', params: [['https://example.com/x.zip'], resumableOptions(job)] },
      { method: 'aria2.forcePause', params: [FIRST_GID] },
      { method: 'aria2.remove', params: [FIRST_GID] },
    ]);
  });

  it('stop right after start still removes the download', async () => {
    const job = fileJob();
    engine.start(job, ctx);
    await engine.stop(job.id);
    expect(rpc.methods()).toEqual(['aria2.addUri', 'aria2.forcePause', 'aria2.remove']);
    await sleep(60);
    expect(events).toEqual([]);
    expect(tellCalls()).toBe(0);
  });

  it('stopping a job that is not running does nothing', async () => {
    await engine.stop('nobody');
    expect(rpc.calls).toEqual([]);
  });

  it('discard deletes the partial file, its control file and their folder', async () => {
    const job = fileJob({ bytesDone: 4 });
    pairOf(job);
    await engine.discard(job);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('discard never touches files at the final name', async () => {
    writeFileSync(join(dir, 'x.zip'), 'someone else');
    writeFileSync(join(dir, 'x.zip.aria2'), 'someone else');
    await engine.discard(fileJob({ bytesDone: 4 }));
    expect(readdirSync(dir)).toEqual(['x.zip', 'x.zip.aria2']);
  });

  describe('non-resumable transfers', () => {
    const path = () => join(dir, 'x.zip');
    let job: Job;
    beforeEach(() => { job = fileJob({ resumable: false }); });
    /** Starts the job, writes the file as aria2 would, and waits until bytes were reported. */
    async function receive(...then: Parameters<FakeAria2['script']>): Promise<void> {
      const answer = rpc.hold(TELL);
      rpc.script(active(0, 0, 5), ...then);
      engine.start(job, ctx);
      await waitFor(() => tellCalls() > 0);
      expect(existsSync(path())).toBe(false);
      writeFileSync(output(), 'partial');
      answer();
      await waitFor(() => progress().length > 0);
    }

    it.each(['wrong id', 'null result', 'wrong gid', 'unrelated status'])('preserves staged bytes after %s on stop', async kind => {
      let staged = '';
      let valid = false;
      const client = createRpcClient(1, 's', async (_url, init) => {
        const { id, method, params } = JSON.parse(String(init?.body)) as {
          id: string; method: string; params: [string, unknown, { dir: string; out: string }];
        };
        const reply = { jsonrpc: '2.0', id, result: FIRST_GID };
        if (method === 'aria2.addUri') staged = join(params[2].dir, params[2].out);
        if (!valid && method === 'aria2.remove') {
          if (kind === 'wrong id') return Response.json({ ...reply, id: 'unrelated' });
          if (kind === 'null result') return Response.json({ ...reply, result: null });
          if (kind === 'wrong gid') return Response.json({ ...reply, result: '0000000000000002' });
          return Response.json({ jsonrpc: '2.0', id, error: { code: 1, message: 'refused' } });
        }
        if (method === TELL) return Response.json({ ...reply, result: { status: 'removed', gid: '0000000000000002' } });
        return Response.json(reply);
      });
      engine = makeEngine({ pollMs: 60000 }, client);
      engine.start(job, ctx);
      try {
        await waitFor(() => !!staged);
        writeFileSync(staged, 'partial');
        await expect(engine.stop(job.id)).rejects.toThrow(STOP_FAILED);
        expect(readFileSync(staged, 'utf8')).toBe('partial');
      } finally {
        valid = true;
        await engine.stop(job.id);
      }
      expect(existsSync(staged)).toBe(false);
    });

    it('keeps the staged control path under MAX_PATH for a 200-character folder', async () => {
      const folder = join(dir, 'f'.repeat(200 - dir.length - 1));
      job = fileJob({ resumable: false, dir: folder });
      engine.start(job, ctx);
      try {
        expect((output() + '.aria2').length).toBeLessThan(260);
        expect(dirname(output()).slice(folder.length + 1)).toMatch(/^\.fetchly-[A-Za-z0-9_-]{16}$/u);
      } finally { await engine.stop(job.id); }
    });

    it.each(['refused', 'removed', 'error', 'published'])('retries transient cleanup after %s', async outcome => {
      const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
      if (outcome === 'refused') rpc.refuse.add('aria2.addUri');
      if (outcome === 'removed') rpc.script({ status: 'removed' });
      if (outcome === 'error') rpc.script(failed(9, 'disk full'));
      if (outcome === 'published') rpc.script(complete(7));
      const changed = vi.fn();
      engine = makeEngine({ stageChanged: changed });
      engine.start(job, ctx);
      const staged = output();
      writeFileSync(staged, 'payload');
      const remove = vi.mocked(rmSync).mockImplementationOnce((name, options) => {
        if (name === staged) throw Object.assign(new Error('locked'), { code: 'EBUSY' });
        fs.rmSync(name, options);
      });
      try {
        await waitFor(ended);
        await waitFor(() => !existsSync(dirname(staged)), 1600);
        if (outcome === 'published') expect(readFileSync(path(), 'utf8')).toBe('payload');
        expect(changed.mock.calls.map(([, , state]) => state)).toEqual(['started', 'released']);
      } finally { remove.mockReset(); }
    });

    it('retries removal of a locked empty directory after unlink', async () => {
      await receive();
      const staged = output();
      const locked = vi.mocked(rmdirSync).mockImplementationOnce(() => { throw new Error('locked'); });
      try {
        await engine.stop(job.id);
        expect(existsSync(dirname(staged))).toBe(false);
      } finally { locked.mockReset(); }
    });

    it('removes only the verified probe and payload after preflight cleanup failed once', async () => {
      const locked = vi.mocked(rmSync).mockImplementationOnce(() => { throw new Error('locked'); });
      try {
        engine.start(job, ctx);
        expect(rpc.calls).toEqual([]);
        await waitFor(() => readdirSync(dir).length === 0, 1600);
      } finally { locked.mockReset(); }
    });

    it('reviews retained data once a non-resumable Cancel is confirmed, without failing Cancel on a dialog error', async () => {
      const review = vi.fn(async () => { throw new Error('dialog unavailable'); });
      engine = makeEngine({ reviewDiscarded: review });
      await receive();
      const staged = output();
      rpc.transportDown = true;
      await expect(engine.discard(job)).rejects.toThrow(STOP_FAILED);
      expect(review).not.toHaveBeenCalled();
      expect(readFileSync(staged, 'utf8')).toBe('partial');
      rpc.transportDown = false;
      await expect(engine.discard(job)).resolves.toBeUndefined();
      expect(review).toHaveBeenCalledExactlyOnceWith(job.id);
      expect(readdirSync(dir)).toEqual([]);
      await engine.discard(fileJob({ id: 'resumable', resumable: true }));
      expect(review).toHaveBeenCalledOnce();
    });

    it('keeps an unrelated control file that appeared before registration failed', () => {
      let foreign = '';
      engine = makeEngine({ stageChanged: (_id, stage, state) => {
        if (state !== 'started') return;
        foreign = join(stage.dir, 'payload.part.aria2');
        writeFileSync(foreign, 'someone else');
        throw new Error('refused');
      } });
      engine.start(job, ctx);
      expect(rpc.calls).toEqual([]);
      expect(readFileSync(foreign, 'utf8')).toBe('someone else');
      expect(readdirSync(dirname(foreign))).toEqual(['payload.part.aria2']);
    });

    it('keeps a replacement empty directory on failed reservation', () => {
      let replacement = '';
      const open = vi.mocked(openSync).mockImplementationOnce(file => {
        replacement = dirname(String(file));
        renameSync(replacement, join(dir, 'previous'));
        mkdirSync(replacement);
        throw new Error('refused');
      });
      try {
        engine.start(job, ctx);
        expect(rpc.calls).toEqual([]);
        expect(existsSync(replacement)).toBe(true);
      } finally { open.mockReset(); }
    });

    it('never starts a writer if the stage cannot be registered', async () => {
      engine = makeEngine({ stageChanged: (_id, _stage, state) => { if (state === 'started') throw new Error('disk full'); } });
      engine.start(job, ctx);
      try {
        expect(rpc.calls).toEqual([]);
        expect(ended()).toMatchObject({ type: 'error', retryable: false });
        expect(readdirSync(dir)).toEqual([]);
      } finally { await engine.stop(job.id); }
    });

    it('distinguishes a pending recovery from failure to create a new stage', () => {
      engine = makeEngine({ stageChanged: () => { throw new Error('review saved files'); } });
      engine.start(job, ctx);
      expect(ended()).toMatchObject({ type: 'error', reason: 'review saved files', retryable: false });
      expect(rpc.calls).toEqual([]);
      expect(readdirSync(dir)).toEqual([]);
    });

    it.each(['later complete', 'daemon exit'])('keeps a refused status private until %s', async terminal => {
      let alive = true;
      const changed = vi.fn();
      engine = makeEngine({ daemonAlive: () => alive, stageChanged: changed });
      rpc.refuse.add(TELL);
      rpc.script(complete(7));
      engine.start(job, ctx);
      const staged = output();
      writeFileSync(staged, 'payload');
      try {
        await waitFor(() => stalls().length || ended());
        expect(ended()).toBeUndefined();
        expect(changed.mock.calls.map(([, , state]) => state)).toEqual(['started']);
        engine.start(job, ctx);
        expect(count('aria2.addUri')).toBe(1);
        if (terminal === 'later complete') rpc.refuse.delete(TELL);
        else alive = false;
        await waitFor(ended);
        if (terminal === 'later complete') {
          expect(ended()).toMatchObject({ type: 'done' });
          expect(readFileSync(path(), 'utf8')).toBe('payload');
          expect(changed.mock.calls.map(([, , state]) => state)).toEqual(['started', 'released']);
        } else {
          expect(ended()).toMatchObject({ type: 'error', reason: 'review saved files', retryable: false });
          expect(readFileSync(staged, 'utf8')).toBe('payload');
          expect(changed.mock.calls.map(([, , state]) => state)).toEqual(['started', 'recover']);
        }
      } finally { await engine.stop(job.id); }
    });

    it.each(['add', 'missing gid', 'transport', 'attach'])('suppresses automatic retry after a journalled loss at %s', async point => {
      let alive = true;
      const changed = vi.fn();
      engine = makeEngine({ daemonAlive: () => alive, stageChanged: changed });
      rpc.failAddUri = point === 'add' || point === 'missing gid';
      engine.start(job, ctx);
      // The daemon dies while the add request is on its way.
      if (point === 'add') alive = false;
      writeFileSync(output(), 'partial');
      try {
        if (point !== 'add') {
          await waitFor(() => progress().length);
          alive = false;
          if (point === 'attach') engine.attach(daemonOn(new FakeAria2()));
          else rpc.transportDown = true;
        }
        await waitFor(ended);
        expect(ended()).toMatchObject({ type: 'error', reason: 'review saved files', retryable: false });
        expect(readFileSync(output(), 'utf8')).toBe('partial');
        expect(changed.mock.calls.map(([, , state]) => state)).toEqual(['started', 'recover']);
      } finally { await engine.stop(job.id); }
    });

    it('keeps queued downloads retryable and makes no stage when the daemon is already gone', () => {
      const changed = vi.fn();
      engine = makeEngine({ daemonAlive: () => false, stageChanged: changed });
      const waitingJobs = [job, fileJob({ id: 'second', resumable: false, fileName: 'y.zip' })];
      for (const next of waitingJobs) engine.start(next, ctx);
      expect(errorsOf()).toEqual(waitingJobs.map(({ id }) => ({
        jobId: id, type: 'error', outcome: 'failed', reason: 'the download service is not running', retryable: true,
      })));
      expect(changed).not.toHaveBeenCalled();
      expect(rpc.calls).toEqual([]);
      expect(readdirSync(dir)).toEqual([]);
    });

    it.each(['daemon lost', 'inconsistent counters', 'occupied', 'link failure'])('retains recovery identity after %s', async reason => {
      const changed = vi.fn();
      engine = makeEngine({ stageChanged: changed });
      rpc.script(complete(reason === 'inconsistent counters' ? 9 : 7));
      engine.start(job, ctx);
      const staged = output();
      writeFileSync(staged, 'payload');
      if (reason === 'daemon lost') engine.attach(daemonOn(new FakeAria2()));
      if (reason === 'occupied') writeFileSync(path(), 'other');
      if (reason === 'link failure') vi.mocked(linkSync).mockImplementationOnce(() => { throw new Error('failed'); });
      await waitFor(ended);
      await engine.discard(job);
      expect(readFileSync(staged, 'utf8')).toBe('payload');
      const kind = reason === 'occupied' || reason === 'link failure' ? 'complete' : 'recover';
      expect(changed.mock.calls.map(([, , state]) => state)).toEqual(['started', kind]);
      expect(changed).toHaveBeenLastCalledWith(job.id, expect.objectContaining({ dir: dirname(staged) }), kind);
    });

    function output(): string {
      const options = rpc.calls.filter(c => c.method === 'aria2.addUri').at(-1)!.params[1] as Record<string, string>;
      return join(options['dir']!, options['out']!);
    }

    it.each(['pause', 'cancel'] as const)('publishes a completed transfer when %s loses the race before the next poll', async verb => {
      const release = rpc.hold(TELL);
      rpc.script(active(0, 0, 5), complete(7));
      const { queue, mark } = engineQueue(dir, job, { file: engine });
      await waitFor(() => tellCalls() > 0);
      writeFileSync(output(), 'payload');
      rpc.refuse.add('aria2.forcePause');
      rpc.refuse.add('aria2.remove');
      const request = queue.job(job.id, verb);
      await waitFor(() => count('aria2.remove') > 0);
      release();
      expect(await request).toEqual({ ok: true, value: null });
      await waitFor(ended);
      expect(queue.snapshot().jobs[0]?.state).toBe('done');
      expect(mark).toHaveBeenCalledWith(path(), job.url);
      expect(readFileSync(path(), 'utf8')).toBe('payload');
    });

    it.each(['during', 'after'])('marks and persists a completion %s the refused stop at shutdown', async timing => {
      const release = rpc.hold(TELL);
      rpc.script(active(0, 0, 5), ...(timing === 'after' ? [active(0, 0, 5)] : []), complete(7));
      const { queue, mark, saveSnapshot } = engineQueue(dir, job, { file: engine });
      await waitFor(() => tellCalls() > 0);
      writeFileSync(output(), 'payload');
      rpc.refuse.add('aria2.forcePause');
      rpc.refuse.add('aria2.remove');
      const shutdown = queue.shutdown();
      await waitFor(() => count('aria2.remove') > 0);
      release();
      await shutdown;
      const saved = () => parseSnapshotFile({ version: 1, ...saveSnapshot.mock.lastCall?.[0] })?.jobs[0];
      if (timing === 'after') {
        expect(saved()).toMatchObject({ state: 'paused', interrupted: true });
        await waitFor(ended);
      }
      expect(saved()).toMatchObject({ state: 'done', interrupted: false, fileName: 'x.zip' });
      expect(mark).toHaveBeenCalledExactlyOnceWith(path(), job.url);
      expect(readFileSync(path(), 'utf8')).toBe('payload');
    });

    it('keeps a payload while its sidecar is locked and retries cleanup on Cancel', async () => {
      await receive();
      const staged = output();
      writeFileSync(staged + '.aria2', 'control');
      const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
      vi.mocked(rmSync).mockImplementation((file, options) => {
        if (file === staged + '.aria2') throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        fs.rmSync(file, options);
      });
      try {
        await engine.stop(job.id);
        expect(readFileSync(staged, 'utf8')).toBe('partial');
        expect(readFileSync(staged + '.aria2', 'utf8')).toBe('control');
      } finally { vi.mocked(rmSync).mockReset(); }
      await engine.discard(job);
      expect(readdirSync(dir)).toEqual([]);
    });

    it('preserves a destination replaced before the first active answer and its sidecar', async () => {
      const release = rpc.hold(TELL);
      rpc.script(active(0, 0, 5), failed(1, 'connection lost'));
      engine.start(job, ctx);
      await waitFor(() => tellCalls() > 0);
      writeFileSync(output(), 'partial');
      writeFileSync(join(dir, 'other'), 'replacement');
      renameSync(join(dir, 'other'), path());
      release();
      await waitFor(ended);
      expect(readFileSync(path(), 'utf8')).toBe('replacement');
      writeFileSync(path() + '.aria2', 'unrelated');
      await engine.discard(job);
      expect(readFileSync(path(), 'utf8')).toBe('replacement');
      expect(readFileSync(path() + '.aria2', 'utf8')).toBe('unrelated');
    });

    it.each([null, 0, 123])('reserves an empty output even if the probe size was %s and the GET omits it', async bytesTotal => {
      job = fileJob({ resumable: false, bytesTotal });
      await receive();
      const first = output();
      expect(dirname(dirname(first))).toBe(dir);
      await engine.stop(job.id);
      expect(readdirSync(dir)).toEqual([]);
      rpc.script(complete(7));
      engine.start(job, ctx);
      expect(output()).not.toBe(first);
      expect(readFileSync(output(), 'utf8')).toBe('');
      writeFileSync(output(), 'success');
      await waitFor(ended);
      expect(ended()).toMatchObject({ type: 'done', fileName: 'x.zip' });
      expect(readFileSync(path(), 'utf8')).toBe('success');
      expect(readdirSync(dir)).toEqual(['x.zip']);
    });

    it('cleans up its private control file and payload after a failed download', async () => {
      const release = rpc.hold(TELL);
      rpc.script(failed(1, 'connection lost'));
      engine.start(job, ctx);
      writeFileSync(output(), 'partial');
      writeFileSync(output() + '.aria2', 'control');
      release();
      await waitFor(ended);
      expect(ended()).toMatchObject({ type: 'error', retryable: true });
      expect(readdirSync(dir)).toEqual([]);
    });

    it('preserves a possibly complete stage after service exit and ignores its late answer', async () => {
      const release = rpc.hold(TELL);
      rpc.script(complete(7));
      engine.start(job, ctx);
      await waitFor(() => tellCalls() > 0);
      const first = output();
      writeFileSync(first, 'payload');
      const replacement = new FakeAria2();
      engine.attach(daemonOn(replacement));
      engine.start(job, ctx);
      const options = replacement.calls[0]!.params[1] as { dir: string; out: string };
      const second = join(options.dir, options.out);
      expect(second).not.toBe(first);
      writeFileSync(second, 'retry');
      release();
      await waitFor(() => progress().length > 0);
      expect(existsSync(path())).toBe(false);
      expect(readFileSync(second, 'utf8')).toBe('retry');
      expect(readFileSync(first, 'utf8')).toBe('payload');
      await engine.stop(job.id);
      expect(readFileSync(first, 'utf8')).toBe('payload');
      expect(existsSync(second)).toBe(false);
    });

    it('preserves a finished file through discard', async () => {
      await receive(complete(7));
      await waitFor(ended);
      expect(ended()).toMatchObject({ type: 'done', fileName: 'x.zip' });
      await engine.discard(job);
      expect(readFileSync(path(), 'utf8')).toBe('partial');
      expect(readdirSync(dir)).toEqual(['x.zip']);
    });

    it('a locked partial does not fail the stop and the next start deletes only that stage', async () => {
      await receive();
      const first = output();
      const locked = vi.mocked(rmSync).mockImplementation(() => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); });
      try {
        await engine.stop(job.id);
        expect(existsSync(first)).toBe(true);
      } finally { locked.mockReset(); }
      engine.start(job, ctx);
      expect(existsSync(first)).toBe(false);
      expect(existsSync(output())).toBe(true);
      await engine.stop(job.id);
    });

    it.each([['x.zip'], ['x.zip.aria2'], ['x.zip', 'x.zip.aria2']])('downloads beside a legacy %s and leaves it in place after Cancel', async (...names) => {
      for (const name of names) writeFileSync(join(dir, name), 'someone else');
      engine.start(job, ctx);
      expect(ended()).toBeUndefined();
      expect(count('aria2.addUri')).toBe(1);
      await engine.discard(job);
      for (const name of names) expect(readFileSync(join(dir, name), 'utf8')).toBe('someone else');
    });

    it.each(['stop', 'complete', 'error'])('preserves a private payload replaced before the first reply on %s', async outcome => {
      const release = rpc.hold(TELL);
      rpc.script(active(0, 0, 5), ...(outcome === 'stop' ? [] : [outcome === 'complete' ? complete(7) : failed(1, 'lost')]));
      engine.start(job, ctx);
      await waitFor(() => tellCalls() > 0);
      writeFileSync(output(), 'partial');
      writeFileSync(join(dir, 'other'), 'someone else');
      renameSync(join(dir, 'other'), output());
      release();
      if (outcome === 'stop') {
        await waitFor(() => progress().length > 0);
        await engine.discard(job);
      } else {
        await waitFor(ended);
        expect(ended()).toMatchObject({ type: 'error' });
      }
      expect(readFileSync(output(), 'utf8')).toBe('someone else');
      expect(existsSync(path())).toBe(false);
    });

    it.each(['x.zip', 'x.zip.aria2'])('does not overwrite %s that appears before completion', async name => {
      const release = rpc.hold(TELL);
      rpc.script(complete(7));
      const { queue, mark } = engineQueue(dir, job, { file: engine });
      await waitFor(() => tellCalls() > 0);
      writeFileSync(output(), 'payload');
      writeFileSync(join(dir, name), 'someone else');
      release();
      await waitFor(ended);
      expect(ended()).toMatchObject({ type: 'error', reason: 'file already exists', retryable: false });
      expect(mark).not.toHaveBeenCalled();
      await queue.job(job.id, 'cancel');
      expect(readFileSync(join(dir, name), 'utf8')).toBe('someone else');
      expect(readFileSync(output(), 'utf8')).toBe('payload');
    });

    it.each(['finish', 'stop', 'attach', 'conflict', 'sidecar', 'changed'])('guards publication by exclusive move during %s', async during => {
      vi.mocked(linkSync).mockImplementationOnce(() => { throw Object.assign(new Error(), { code: 'ENOTSUP' }); });
      vi.mocked(supportsStageMove).mockReturnValueOnce(true);
      const move = vi.mocked(moveStagedFile).mockClear();
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      move.mockImplementationOnce(async (source, dest, verify) => {
        await gate;
        if (!verify()) throw Object.assign(new Error('occupied'), { code: 'EEXIST' });
        renameSync(source, dest);
      });
      const changed = vi.fn();
      engine = makeEngine({ stageChanged: changed });
      rpc.script(complete(7));
      engine.start(job, ctx);
      try {
        expect(ended()).toBeUndefined();
        writeFileSync(output(), 'payload');
        if (during === 'sidecar') writeFileSync(output() + '.aria2', 'control');
        await waitFor(() => move.mock.calls.length);
        const stop = during === 'stop' ? track(engine.stop(job.id)) : null;
        if (during === 'attach') engine.attach(daemonOn(new FakeAria2()));
        if (during === 'conflict') writeFileSync(path(), 'another file');
        if (during === 'changed') writeFileSync(output(), 'edited');
        release();
        await waitFor(ended);
        if (during === 'changed') {
          expect(ended()).toMatchObject({ type: 'error', retryable: false });
          expect(changed.mock.calls.map(([, , state]) => state)).toEqual(['started', 'recover']);
          expect(existsSync(path())).toBe(false);
          expect(readFileSync(output(), 'utf8')).toBe('edited');
        } else if (during === 'conflict') {
          expect(ended()).toMatchObject({ type: 'error', reason: 'file already exists', retryable: false });
          expect(readFileSync(path(), 'utf8')).toBe('another file');
          expect(readFileSync(output(), 'utf8')).toBe('payload');
        } else {
          expect(ended()).toMatchObject({ type: 'done', finalBytes: 7 });
          expect(readFileSync(path(), 'utf8')).toBe('payload');
          expect(readdirSync(dir)).toEqual(['x.zip']);
        }
        if (stop) {
          await stop.settled;
          expect(stop.error).toBe(STOP_FAILED);
          expect(count('aria2.remove')).toBe(0);
        }
        expect(move).toHaveBeenCalledOnce();
      } finally {
        release();
        move.mockReset();
        vi.mocked(supportsStageMove).mockReset();
      }
    });

    it('refuses a volume without hard links or a safe move before addUri', () => {
      vi.mocked(linkSync).mockImplementationOnce(() => { throw Object.assign(new Error(), { code: 'ENOTSUP' }); });
      engine.start(job, ctx);
      expect(ended()).toMatchObject({ type: 'error', reason: 'cannot write to folder', retryable: false });
      expect(rpc.calls).toEqual([]);
      expect(readdirSync(dir)).toEqual([]);
    });

    it.each([[0, 7], [6, 7], [8, 7]])('does not publish %i bytes for a completion of %i', async (size, reported) => {
      rpc.script(complete(reported));
      engine.start(job, ctx);
      writeFileSync(output(), 'x'.repeat(size));
      await waitFor(ended);
      expect(ended()).toMatchObject({ type: 'error', reason: 'finished without a file', retryable: false });
      expect(existsSync(path())).toBe(false);
      expect(existsSync(output())).toBe(true);
    });

    it.each([undefined, null, '', ' ', '7e0', '0x7', '7.0', '-1', '9007199254740992', 7, true, { toString: null }])(
      'rejects malformed staged completion counters (%j)', async value => {
        rpc.script({ ...complete(7), completedLength: value as string });
        engine.start(job, ctx);
        writeFileSync(output(), 'payload');
        await waitFor(ended);
        expect(ended()).toMatchObject({ type: 'error', reason: 'finished without a file', retryable: false });
        expect(existsSync(path())).toBe(false);
        expect(readFileSync(output(), 'utf8')).toBe('payload');
      },
    );

    it('accepts a chunked completion with zero reported counters', async () => {
      await receive(complete(0));
      await waitFor(ended);
      expect(ended()).toMatchObject({ type: 'done', finalBytes: 7 });
      expect(readFileSync(path(), 'utf8')).toBe('partial');
    });

    it('keeps the complete private payload when publishing fails after preflight', async () => {
      rpc.script(complete(7));
      engine.start(job, ctx);
      writeFileSync(output(), 'partial');
      vi.mocked(linkSync).mockImplementationOnce(() => { throw Object.assign(new Error(), { code: 'EBUSY' }); });
      await waitFor(ended);
      expect(ended()).toMatchObject({ type: 'error', reason: 'cannot write to folder', retryable: false });
      expect(existsSync(path())).toBe(false);
      expect(readFileSync(output(), 'utf8')).toBe('partial');
    });

    it('reserves a stage in a missing nested destination', async () => {
      job = fileJob({ resumable: false, dir: join(dir, 'Downloads', 'Archives') });
      await receive(complete(7));
      await waitFor(ended);
      expect(readFileSync(join(job.dir, 'x.zip'), 'utf8')).toBe('partial');
    });

    it('does not send addUri if the stage cannot be reserved', async () => {
      vi.mocked(mkdirSync).mockImplementationOnce(() => { throw new Error('refused'); });
      engine.start(job, ctx);
      expect(ended()).toMatchObject({ type: 'error', reason: 'cannot write to folder', retryable: false });
      expect(rpc.calls).toEqual([]);
    });

    it('keeps an ordinary resumable partial in the destination on a stop', async () => {
      const answer = rpc.hold(TELL);
      rpc.script(active(5, 0, 5));
      job = fileJob();
      engine.start(job, ctx);
      await waitFor(() => tellCalls() > 0);
      writeFileSync(path(), 'partial');
      answer();
      await waitFor(() => progress().length > 0);
      await engine.stop(job.id);
      expect(readFileSync(path(), 'utf8')).toBe('partial');
    });
  });

  it('has no global speed limit any more', async () => {
    expect((engine as unknown as Record<string, unknown>)['setGlobalLimit']).toBeUndefined();
    rpc.script(active(10, 100, 5));
    const job = fileJob();
    engine.start(job, ctx);
    await waitFor(() => events.length > 0);
    await engine.setRateLimit(job.id, 1000);
    expect(rpc.methods()).not.toContain('aria2.changeGlobalOption');
    await engine.stop(job.id);
  });
});

/**
 * Every spec below counts polls, so they run on a controlled clock: one advance of POLL ms is exactly one
 * interval tick. (A poll answers within microtasks; the fake rpc never uses a timer.)
 */
describe('FileEngine on a controlled clock', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function flush(): Promise<void> {
    await vi.advanceTimersByTimeAsync(0);
  }
  /** `n` interval ticks, one at a time. */
  async function tick(n = 1): Promise<void> {
    for (let i = 0; i < n; i += 1) await vi.advanceTimersByTimeAsync(POLL);
  }
  /** Runs until `n` progress events exist (the first poll may or may not run at once). */
  async function untilProgress(n = 1): Promise<void> {
    await flush();
    for (let i = 0; i < 6 && progress().length < n; i += 1) await tick();
    expect(progress().length).toBeGreaterThanOrEqual(n);
  }
  /** `n` polls while the service stays down; each tick must be exactly one poll. */
  async function silentPolls(n: number): Promise<void> {
    for (let i = 0; i < n; i += 1) {
      const before = tellCalls();
      await tick();
      expect(tellCalls()).toBe(before + 1);
    }
  }
  const errorEvent = (job: Job, reason: string) => ({ jobId: job.id, type: 'error', outcome: 'failed', reason, retryable: true });
  const stallEvent = (job: Job, bytesDone: number, bytesTotal: number | null) => ({
    jobId: job.id,
    type: 'progress',
    bytesDone,
    bytesTotal,
    speed: 0,
    eta: null,
  });

  describe('unacknowledged addUri', () => {
    // The fake already has a writer when the response is lost. Only the reply is held.
    function loseReply() {
      let release!: () => void;
      const reply = new Promise<void>(resolve => { release = resolve; });
      const accepted: unknown[] = [];
      let alive = true;
      engine = makeEngine({ daemonAlive: () => alive }, {
        async call(method, params) {
          const value = await rpc.call(method, params);
          if (method !== 'aria2.addUri') return value;
          accepted.push(value);
          await reply;
          throw new Aria2TransportError('response timed out');
        },
      });
      return { accepted, release, exit: () => { alive = false; } };
    }

    it.each(['before', 'during'])('keeps both files when the reply is lost %s Cancel', async timing => {
      const service = loseReply();
      const job = fileJob({ bytesDone: 31, bytesTotal: 99 });
      const [payload, control] = pairOf(job) as [string, string];
      const { queue } = engineQueue(dir, job, { file: engine });
      await flush();
      expect(service.accepted).toEqual([FIRST_GID]);
      if (timing === 'before') {
        service.release();
        await flush();
      }
      const stop = vi.spyOn(engine, 'stop');
      const cancel = queue.job(job.id, 'cancel');
      await flush();
      expect(stop).toHaveBeenCalledWith(job.id);
      if (timing === 'during') service.release();
      expect(await cancel).toMatchObject({ ok: false, code: 'cancelNotConfirmed' });
      await tick(8);
      expect(stalls()).toEqual([stallEvent(job, 31, 99)]);
      expect(await queue.job(job.id, 'pause')).toMatchObject({ ok: false, code: 'pauseNotConfirmed' });
      expect(await queue.job(job.id, 'cancel')).toMatchObject({ ok: false, code: 'cancelNotConfirmed' });
      expect(queue.snapshot().jobs).toMatchObject([{ id: job.id, state: 'downloading', attempts: 0 }]);
      expect(existsSync(payload)).toBe(true);
      expect(existsSync(control)).toBe(true);
      expect(rpc.methods()).toEqual(['aria2.addUri']);
      service.exit();
      expect(await queue.job(job.id, 'cancel')).toMatchObject({ ok: true });
      await tick(2);
      expect(queue.snapshot().jobs).toEqual([]);
      expect(existsSync(payload)).toBe(false);
      expect(existsSync(control)).toBe(false);
      expect(ended()).toBeUndefined();
    });

    it('holds the queue slot and name even with no files on disk, and keeps the interrupted mark at quit', async () => {
      const service = loseReply();
      const job = fileJob();
      const { queue } = engineQueue(dir, job, { file: engine });
      queue.setSettings(makeSettings({ maxConcurrent: 1 }));
      service.release();
      await flush();
      await queue.job(job.id, 'retry');
      engine.start(job, ctx);
      await vi.advanceTimersByTimeAsync(6000);
      expect(await engine.setRateLimit(job.id, 100)).toBe(false);
      expect(rpc.methods()).toEqual(['aria2.addUri']);
      expect(stalls()).toEqual([stallEvent(job, 0, null)]);
      expect(ended()).toBeUndefined();
      queue.add({
        url: job.url, dir, probe: { kind: 'file', fileName: 'x.zip', size: null, resumable: true },
        quality: null, subtitleLangs: [], selectedIndexes: null, referer: null, userAgent: null,
        oneShotLogin: false, listings: new Map([[dir, []]]),
      });
      expect(queue.snapshot().jobs).toMatchObject([
        { id: job.id, state: 'downloading', fileName: 'x.zip', attempts: 0 },
        { state: 'queued', fileName: 'x (2).zip' },
      ]);
      await queue.shutdown();
      expect(queue.snapshot().jobs[0]).toMatchObject({ state: 'paused', interrupted: true });
      expect(rpc.methods()).toEqual(['aria2.addUri']);
    });

    it('does not monitor a pending add and releases once after observing exit, even after a failed stop', async () => {
      const service = loseReply();
      const job = fileJob();
      engine.start(job, ctx);
      await tick(8);
      expect(vi.getTimerCount()).toBe(0);
      expect(events).toEqual([]);
      service.release();
      await flush();
      await expect(engine.stop(job.id)).rejects.toThrow(STOP_FAILED);
      await tick(8);
      expect(ended()).toBeUndefined();
      service.exit();
      await tick(3);
      expect(errorsOf()).toEqual([errorEvent(job, SERVICE_STOPPED)]);
      expect(vi.getTimerCount()).toBe(0);
      engine.attach(daemonOn(new FakeAria2()));
      expect(errorsOf()).toHaveLength(1);
    });

    it('retries once on the replacement service after exit and leaves no old monitor behind', async () => {
      const service = loseReply();
      const job = fileJob();
      const { queue } = engineQueue(dir, job, { file: engine });
      service.release();
      await tick(8);
      expect(ended()).toBeUndefined();
      const next = new FakeAria2();
      service.exit();
      engine.attach(daemonOn(next));
      expect(queue.snapshot().jobs[0]).toMatchObject({ state: 'queued', attempts: 1 });
      await vi.advanceTimersByTimeAsync(4999);
      expect(next.methods()).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(count('aria2.addUri', next)).toBe(1);
      expect(rpc.methods()).toEqual(['aria2.addUri']);
      expect(errorsOf()).toEqual([errorEvent(job, SERVICE_STOPPED)]);
      await queue.shutdown();
    });

    it.each([null, 1, [], {}, '', '1234', '0000000000000000', '123456789abcdefg', '123456789abcdef01'])(
      'never treats an unusable GID as a handle (%j)', async gid => {
        const call = vi.fn(async (method: string) => method === 'aria2.addUri' ? gid : waiting());
        engine = makeEngine({}, { call });
        const job = fileJob();
        engine.start(job, ctx);
        await tick(8);
        expect(stalls()).toEqual([stallEvent(job, 0, null)]);
        await expect(engine.stop(job.id)).rejects.toThrow(STOP_FAILED);
        expect(call).toHaveBeenCalledTimes(1);
      },
    );
  });

  describe('addUri reply matching', () => {
    const failure = { code: 1, message: 'refused' };
    const envelope = { jsonrpc: '2.0', id: '1' };

    it.each([
      { id: '1', result: FIRST_GID },
      { ...envelope, id: '2', result: FIRST_GID },
      { ...envelope, id: '2', error: failure },
      { ...envelope, jsonrpc: '1.0', error: failure },
      { ...envelope, result: FIRST_GID, error: failure },
      { ...envelope, result: FIRST_GID, error: null },
      { ...envelope, error: {} },
      { ...envelope, error: { message: 'refused' } },
      { ...envelope, error: { code: 1.5, message: 'refused' } },
      { ...envelope, error: { code: 1, message: ' ' } },
    ])('treats an ambiguous reply as transport failure (%j)', async body => {
      const client = createRpcClient(1, 's', async () => Response.json(body));
      await expect(client.call('aria2.addUri', [])).rejects.toBeInstanceOf(Aria2TransportError);
    });

    it.each(['aria2.remove', TELL])('rejects unrelated or malformed replies to %s', async method => {
      for (const body of [
        { ...envelope, id: '2', error: failure },
        { ...envelope, error: { message: 'missing code' } },
        { ...envelope, result: null },
        { ...envelope, result: { gid: FIRST_GID, status: 'removed' }, error: failure },
        { ...envelope, result: { gid: FIRST_GID, status: 'error', errorMessage: 1 } },
      ]) {
        const client = createRpcClient(1, 's', async () => Response.json(body));
        await expect(client.call(method, [FIRST_GID])).rejects.toBeInstanceOf(Aria2TransportError);
      }
    });

    it('matches concurrent replies by request and distinguishes refusal from success', async () => {
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const client = createRpcClient(1, 's', async (_url, init) => {
        const { id } = JSON.parse(String(init?.body)) as { id: string };
        if (id === '1') {
          await gate;
          return Response.json({ ...envelope, result: '1234567890abcdef' });
        }
        return Response.json({ ...envelope, id, error: failure }, { status: 400 });
      });
      const first = client.call('aria2.addUri', []);
      await expect(client.call('aria2.addUri', [])).rejects.toBeInstanceOf(Aria2RpcError);
      release();
      await expect(first).resolves.toBe('1234567890abcdef');
    });
  });

  describe('start', () => {
    it.each([
      ['an exited service', () => { rpc.failAddUri = true; engine = makeEngine({ daemonAlive: () => false }); }, 'the download service is not running'],
      ['an addUri answered with an error', () => rpc.refuse.add('aria2.addUri'), refusalMessage('aria2.addUri')],
    ])('an addUri failure releases the job: %s', async (_name, arrange, reason) => {
      arrange();
      const job = fileJob();
      engine.start(job, ctx);
      await flush();
      expect(events).toEqual([errorEvent(job, reason)]);
      // released: a stop finds nothing to end, a new start is accepted
      await engine.stop(job.id);
      expect(count('aria2.remove')).toBe(0);
      rpc.failAddUri = false;
      rpc.refuse.clear();
      engine.start(job, ctx);
      await untilProgress();
      expect(count('aria2.addUri')).toBe(2);
    });

    it('uses a poll period of 500 ms and a live daemon when no options are given', async () => {
      rpc.script(active(10, 100, 5));
      const plain = new FileEngine(rpc);
      listen(plain);
      plain.start(fileJob(), ctx);
      await flush();
      const first = tellCalls();
      await vi.advanceTimersByTimeAsync(499);
      expect(tellCalls()).toBe(first);
      await vi.advanceTimersByTimeAsync(1);
      expect(tellCalls()).toBe(first + 1);
      rpc.transportDown = true;
      for (let i = 0; i < 12; i += 1) await vi.advanceTimersByTimeAsync(500);
      expect(ended()).toBeUndefined();
    });

    it('honours the poll period it is given', async () => {
      rpc.script(active(10, 100, 5));
      const slow = new FileEngine(rpc, { pollMs: 25 });
      listen(slow);
      slow.start(fileJob(), ctx);
      await flush();
      const first = tellCalls();
      await vi.advanceTimersByTimeAsync(24);
      expect(tellCalls()).toBe(first);
      await vi.advanceTimersByTimeAsync(1);
      expect(tellCalls()).toBe(first + 1);
    });
  });

  describe('stop', () => {
    it.each(['aria2.forcePause', 'aria2.remove'])('a second stop during a pending stop shares it (held at %s)', async (method) => {
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      const release = rpc.hold(method);
      const first = track(engine.stop(job.id));
      const second = track(engine.stop(job.id));
      await flush();
      expect(count(method)).toBe(1);
      expect(first.done || second.done).toBe(false);
      release();
      await Promise.all([first.settled, second.settled]);
      expect([first.ok, second.ok]).toEqual([true, true]);
      expect(count('aria2.forcePause')).toBe(1);
      expect(count('aria2.remove')).toBe(1);
      // the stop is over: another one finds nothing
      await engine.stop(job.id);
      expect(count('aria2.remove')).toBe(1);
    });

    it('a second stop shares a stop that fails, and the next stop tries again', async () => {
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      const release = rpc.hold('aria2.forcePause');
      rpc.transportDown = true;
      const first = track(engine.stop(job.id));
      const second = track(engine.stop(job.id));
      await flush();
      release();
      await Promise.all([first.settled, second.settled]);
      expect([first.error, second.error]).toEqual([STOP_FAILED, STOP_FAILED]);
      expect(count('aria2.forcePause')).toBe(1);
      expect(count('aria2.remove')).toBe(1);
      // not confirmed means not pending any more: a new stop is a new attempt
      rpc.transportDown = false;
      await engine.stop(job.id);
      expect(count('aria2.forcePause')).toBe(2);
      expect(count('aria2.remove')).toBe(2);
    });

    it.each(['aria2.addUri', 'aria2.forcePause', 'aria2.remove'])('keeps the job until its stop is confirmed (stop held at %s)', async (method) => {
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      let release: () => void;
      if (method === 'aria2.addUri') {
        release = rpc.hold(method);
        engine.start(job, ctx);
        await flush();
      } else {
        engine.start(job, ctx);
        await untilProgress();
        release = rpc.hold(method);
      }
      const pending = track(engine.stop(job.id));
      await flush();
      expect(pending.done).toBe(false);
      engine.start(job, ctx);
      await flush();
      expect(count('aria2.addUri')).toBe(1);
      release();
      await pending.settled;
      expect(pending.ok).toBe(true);
      // confirmed: the engine let the job go, a start is accepted again
      engine.start(job, ctx);
      await flush();
      expect(count('aria2.addUri')).toBe(2);
    });

    it.each(['aria2.forcePause', 'aria2.remove'])('a pending stop stops the polling (held at %s)', async (method) => {
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      const release = rpc.hold(method);
      const pending = track(engine.stop(job.id));
      await flush();
      const polls = tellCalls();
      const seen = events.length;
      await tick(10);
      expect(tellCalls()).toBe(polls);
      expect(events.length).toBe(seen);
      release();
      await pending.settled;
      expect(pending.ok).toBe(true);
    });

    it('a poll answer that arrives after the stop emits nothing', async () => {
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      const releasePoll = rpc.hold(TELL);
      engine.start(job, ctx);
      for (let i = 0; i < 3 && tellCalls() === 0; i += 1) await tick();
      expect(tellCalls()).toBe(1);
      const stop = track(engine.stop(job.id));
      await flush();
      releasePoll();
      await stop.settled;
      await tick(3);
      expect(stop.ok).toBe(true);
      expect(events).toEqual([]);
    });

    it.each([
      ['an exited service', () => { rpc.failAddUri = true; engine = makeEngine({ daemonAlive: () => false }); }],
      ['an addUri answered with an error', () => rpc.refuse.add('aria2.addUri')],
    ])('stop before addUri answered: if addUri fails the entry is already released and stop resolves (%s)', async (_name, arrange) => {
      arrange();
      const release = rpc.hold('aria2.addUri');
      const job = fileJob();
      engine.start(job, ctx);
      const stop = track(engine.stop(job.id));
      await flush();
      expect(stop.done).toBe(false);
      release();
      await stop.settled;
      expect(stop.ok).toBe(true);
      expect(rpc.methods()).toEqual(['aria2.addUri']);
      expect(events).toEqual([]);
      // released: a new start is accepted
      rpc.failAddUri = false;
      rpc.refuse.clear();
      engine.start(job, ctx);
      await flush();
      expect(count('aria2.addUri')).toBe(2);
    });

    it('stop after the job ended makes no call, and the job can start again', async () => {
      savesFile();
      rpc.script(complete(8));
      const job = fileJob();
      engine.start(job, ctx);
      await vi.waitFor(() => expect(ended()).toMatchObject({ type: 'done' }));
      const calls = rpc.calls.length;
      await engine.stop(job.id);
      expect(rpc.calls.length).toBe(calls);
      engine.settled(job);
      rpc.script(complete(8));
      engine.start(job, ctx);
      await flush();
      expect(count('aria2.addUri')).toBe(2);
    });

    it('stop fails and keeps ownership when aria2 does not answer', async () => {
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      rpc.transportDown = true;
      const first = track(engine.stop(job.id));
      await flush();
      expect(first.done).toBe(true);
      expect(first.error).toBe(STOP_FAILED);
      // still ours: a start adds nothing, and the polling went on
      engine.start(job, ctx);
      await flush();
      expect(count('aria2.addUri')).toBe(1);
      await silentPolls(2); // polling restarted, one poll per tick (no second timer)
      expect(ended()).toBeUndefined();
      // the service answers again: progress arrives again, and a second stop works
      rpc.transportDown = false;
      const seen = events.length;
      await tick(2);
      expect(events.slice(seen).some((e) => e.type === 'progress' && e.speed === 5)).toBe(true);
      const second = track(engine.stop(job.id));
      await second.settled;
      expect(second.ok).toBe(true);
      expect(count('aria2.remove')).toBe(2);
      const after = events.length;
      const stillPolling = tellCalls();
      await tick(5);
      expect(events.length).toBe(after);
      expect(tellCalls()).toBe(stillPolling);
    });

    it('a stop that waited for addUri and then failed restarts the polling once', async () => {
      rpc.script(active(10, 100, 5));
      const releaseAdd = rpc.hold('aria2.addUri');
      const releasePause = rpc.hold('aria2.forcePause');
      const job = fileJob();
      engine.start(job, ctx);
      await flush();
      const stop = track(engine.stop(job.id));
      releaseAdd();
      await flush();
      expect(count('aria2.forcePause')).toBe(1); // addUri answered, the stop moved on
      rpc.transportDown = true;
      releasePause();
      await flush();
      expect(stop.error).toBe(STOP_FAILED);
      await silentPolls(3); // one poll per tick: exactly one timer runs
      rpc.transportDown = false;
      await tick(2);
      expect(progress().length).toBeGreaterThanOrEqual(1);
    });

    it.each([
      ['remove', ['aria2.remove']],
      ['pause and remove', ['aria2.forcePause', 'aria2.remove']],
    ])('stop is confirmed when aria2 answers remove with an error (refused: %s)', async (_name, refused) => {
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      // Asked for the status after the refusal, aria2 no longer knows the download.
      for (const method of refused) rpc.refuse.add(method);
      rpc.forget();
      await engine.stop(job.id);
      const seen = events.length;
      const polls = tellCalls();
      await tick(5);
      expect(events.length).toBe(seen);
      expect(tellCalls()).toBe(polls);
      // released: a start is accepted
      rpc.refuse.clear();
      engine.start(job, ctx);
      await flush();
      expect(count('aria2.addUri')).toBe(2);
    });

    it.each(['an error answer', 'no answer'])('the outcome of the pause is ignored (%s)', async (kind) => {
      let target: Aria2Rpc = rpc;
      if (kind === 'an error answer') rpc.refuse.add('aria2.forcePause');
      else target = silentOn(rpc, 'aria2.forcePause');
      engine = makeEngine({}, target);
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      await engine.stop(job.id);
      expect(count('aria2.remove')).toBe(1);
    });

    it('stop is confirmed when the daemon is dead', async () => {
      engine = makeEngine({ daemonAlive: () => false });
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      rpc.transportDown = true;
      await engine.stop(job.id);
      const seen = events.length;
      const polls = tellCalls();
      await tick(5);
      expect(events.length).toBe(seen);
      expect(tellCalls()).toBe(polls);
    });

    it('stop is confirmed the moment the daemon is seen dead, not earlier', async () => {
      let alive = true;
      engine = makeEngine({ daemonAlive: () => alive });
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      rpc.transportDown = true;
      const first = track(engine.stop(job.id));
      await flush();
      expect(first.error).toBe(STOP_FAILED);
      alive = false;
      const second = track(engine.stop(job.id));
      await second.settled;
      expect(second.ok).toBe(true);
      expect(errorsOf()).toEqual([]);
    });
  });

  describe('discard', () => {
    let written: string[] = [];
    const files = () => written;

    it('discard deletes nothing when the stop is not confirmed', async () => {
      rpc.script(active(10, 100, 5));
      const job = fileJob({ bytesDone: 4, bytesTotal: 100 });
      written = pairOf(job);
      engine.start(job, ctx);
      await untilProgress();
      rpc.transportDown = true;
      const out = track(engine.discard(job));
      await flush();
      expect(out.error).toBe(STOP_FAILED);
      for (const f of files()) expect(existsSync(f)).toBe(true);
      // once the service answers, the same discard works
      rpc.transportDown = false;
      await engine.discard(job);
      for (const f of files()) expect(existsSync(f)).toBe(false);
    });

    it('discard waits for a stop that is pending and deletes after it', async () => {
      rpc.script(active(10, 100, 5));
      const job = fileJob({ bytesDone: 4, bytesTotal: 100 });
      written = pairOf(job);
      engine.start(job, ctx);
      await untilProgress();
      const release = rpc.hold('aria2.remove');
      const stop = track(engine.stop(job.id));
      const discard = track(engine.discard(job));
      await flush();
      expect(discard.done).toBe(false);
      for (const f of files()) expect(existsSync(f)).toBe(true);
      release();
      await Promise.all([stop.settled, discard.settled]);
      expect([stop.ok, discard.ok]).toEqual([true, true]);
      expect(count('aria2.remove')).toBe(1);
      for (const f of files()) expect(existsSync(f)).toBe(false);
    });

    it('discard deletes the files when aria2 answered remove with an error', async () => {
      rpc.script(active(10, 100, 5));
      const job = fileJob({ bytesDone: 4, bytesTotal: 100 });
      written = pairOf(job);
      engine.start(job, ctx);
      await untilProgress();
      rpc.refuse.add('aria2.remove');
      rpc.forget();
      await engine.discard(job);
      for (const f of files()) expect(existsSync(f)).toBe(false);
    });

    it('discard deletes the files when the daemon is dead', async () => {
      engine = makeEngine({ daemonAlive: () => false });
      rpc.script(active(10, 100, 5));
      const job = fileJob({ bytesDone: 4, bytesTotal: 100 });
      written = pairOf(job);
      engine.start(job, ctx);
      await untilProgress();
      rpc.transportDown = true;
      await engine.discard(job);
      for (const f of files()) expect(existsSync(f)).toBe(false);
    });
  });

  describe('poll', () => {
    it('a transport failure with a live daemon does not end the job', async () => {
      engine = makeEngine({ daemonAlive: () => true });
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      rpc.transportDown = true;
      await silentPolls(10);
      expect(ended()).toBeUndefined();
      // aria2 is never ended by the app for this
      for (const method of ['aria2.shutdown', 'aria2.forcePause', 'aria2.remove']) expect(count(method)).toBe(0);
      rpc.transportDown = false;
      const seen = events.length;
      await tick(2);
      expect(events.slice(seen).filter((e) => e.type === 'progress' && e.speed === 5).length).toBeGreaterThanOrEqual(1);
      expect(ended()).toBeUndefined();
      expect(count('aria2.addUri')).toBe(1);
    });

    it('shows a stalled download as not moving after five silent polls', async () => {
      rpc.script(active(250, 1000, 250));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      const before = events.length;
      rpc.transportDown = true;
      // failures 1 to 4: nothing new
      for (let failure = 1; failure <= 4; failure += 1) {
        await silentPolls(1);
        expect(events.length).toBe(before);
      }
      // the 5th: one event, speed 0, no eta, the last counts it reported
      await silentPolls(1);
      expect(events.slice(before)).toEqual([stallEvent(job, 250, 1000)]);
      // failures 6 to 12: not a second one
      await silentPolls(7);
      expect(events.length).toBe(before + 1);
      expect(ended()).toBeUndefined();
    });

    it.each([
      ['the latest of several reports', [active(100, 1000, 50), active(300, 1000, 50)], 2, 300, 1000],
      ['a report without a total size', [active(250, 0, 100)], 1, 250, null],
    ])('a stall carries the last reported byte counts (%s)', async (_name, statuses, reports, done, total) => {
      rpc.script(...statuses);
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress(reports);
      const before = events.length;
      rpc.transportDown = true;
      await silentPolls(5);
      expect(events.slice(before)).toEqual([stallEvent(job, done, total)]);
    });

    it.each([
      ['counts of its own', { bytesDone: 40, bytesTotal: 100 }, 40, 100],
      ['no total of its own', { bytesDone: 0, bytesTotal: null }, 0, null],
    ])('a stall before any progress uses the job %s', async (_name, own, done, total) => {
      rpc.script(active(10, 100, 5));
      const release = rpc.hold(TELL);
      const job = fileJob(own);
      if (own.bytesDone > 0) pairOf(job);
      engine.start(job, ctx);
      await flush();
      for (let i = 0; i < 3 && tellCalls() === 0; i += 1) await tick();
      expect(tellCalls()).toBe(1);
      rpc.transportDown = true;
      release();
      await flush(); // the held poll is failure 1
      expect(events).toEqual([]);
      await silentPolls(3); // failures 2 to 4
      expect(events).toEqual([]);
      await silentPolls(1); // the 5th
      expect(events).toEqual([stallEvent(job, done, total)]);
    });

    it('reports a second stall after the service answered in between', async () => {
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      rpc.transportDown = true;
      await silentPolls(5);
      expect(stalls()).toHaveLength(1);
      rpc.transportDown = false;
      await tick();
      expect(progress().at(-1)).toMatchObject({ speed: 5 });
      rpc.transportDown = true;
      await silentPolls(4);
      expect(stalls()).toHaveLength(1);
      await silentPolls(1);
      expect(stalls()).toHaveLength(2);
      expect(ended()).toBeUndefined();
    });

    it.each([
      ['an answer that reports progress', [active(10, 100, 5)]],
      ['an answer that reports nothing', [active(10, 100, 5), waiting()]],
    ])('an answer resets the count of silent polls (%s)', async (_name, statuses) => {
      rpc.script(...statuses);
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      rpc.transportDown = true;
      await silentPolls(4);
      expect(stalls()).toHaveLength(0);
      rpc.transportDown = false;
      await tick(); // answered
      rpc.transportDown = true;
      await silentPolls(4); // 4 + 4 failures, but never 5 in a row
      expect(stalls()).toHaveLength(0);
      await silentPolls(1);
      expect(stalls()).toHaveLength(1);
    });

    it('gives up at once when the daemon is dead', async () => {
      engine = makeEngine({ daemonAlive: () => false });
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      rpc.transportDown = true;
      await tick(); // the first failing poll
      expect(errorsOf()).toEqual([errorEvent(job, SERVICE_STOPPED)]);
      // released and quiet: no more polls, no stall, a start is accepted again
      const polls = tellCalls();
      const seen = events.length;
      await tick(8);
      expect(tellCalls()).toBe(polls);
      expect(events.length).toBe(seen);
      rpc.transportDown = false;
      engine.start(job, ctx);
      await flush();
      expect(count('aria2.addUri')).toBe(2);
    });

    it('gives up as soon as the daemon is seen dead, however few polls failed', async () => {
      let alive = true;
      engine = makeEngine({ daemonAlive: () => alive });
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      rpc.transportDown = true;
      await silentPolls(2);
      expect(ended()).toBeUndefined();
      alive = false;
      await tick();
      expect(errorsOf()).toEqual([errorEvent(job, SERVICE_STOPPED)]);
      expect(stalls()).toHaveLength(0);
    });

    it.each([
      ['alive', () => true],
      ['dead', () => false],
    ])('gives up when aria2 no longer knows the download (daemon %s)', async (_name, daemonAlive) => {
      engine = makeEngine({ daemonAlive });
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      rpc.forget();
      await tick();
      expect(errorsOf()).toEqual([errorEvent(job, 'download was removed')]);
      const polls = tellCalls();
      const seen = events.length;
      await tick(8);
      expect(tellCalls()).toBe(polls);
      expect(events.length).toBe(seen);
      // released: a start is accepted again
      rpc.refuse.clear();
      engine.start(job, ctx);
      await flush();
      expect(count('aria2.addUri')).toBe(2);
    });

    it('does not start a poll while one is waiting', async () => {
      rpc.script(active(10, 100, 5));
      const release = rpc.hold(TELL);
      const job = fileJob();
      engine.start(job, ctx);
      await flush();
      await tick(5);
      expect(tellCalls()).toBe(1);
      expect(events).toEqual([]);
      release();
      await flush();
      expect(progress()).toHaveLength(1);
      await tick(3);
      expect(tellCalls()).toBeGreaterThanOrEqual(4);
      expect(progress().length).toBeGreaterThanOrEqual(4);
    });

    it('a poll that failed does not block the next one', async () => {
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      rpc.transportDown = true;
      await silentPolls(2);
      rpc.transportDown = false;
      const seen = progress().length;
      await tick(2);
      expect(progress().length).toBeGreaterThanOrEqual(seen + 2);
    });
  });

  describe('setRateLimit', () => {
    const changes = () => rpc.calls.filter((c) => c.method === 'aria2.changeOption');

    it('serializes rapid edits for one gid without delaying changes to another download', async () => {
      const a = fileJob();
      const b = fileJob({ fileName: 'other.zip' });
      engine.start(a, ctx);
      engine.start(b, ctx);
      const release = rpc.hold('aria2.changeOption');
      const first = engine.setRateLimit(a.id, 512);
      const next = engine.setRateLimit(a.id, 1024);
      const other = engine.setRateLimit(b.id, null);
      await flush();
      try {
        expect(changes().map(c => c.params)).toEqual([
          [FIRST_GID, { 'max-download-limit': '512' }],
          ['0000000000000002', { 'max-download-limit': '0' }],
        ]);
      } finally {
        release();
      }
      expect(await Promise.all([first, next, other])).toEqual([true, true, true]);
      expect(changes().at(-1)?.params).toEqual([FIRST_GID, { 'max-download-limit': '1024' }]);
      await Promise.all([engine.stop(a.id), engine.stop(b.id)]);
    });

    it('does not forward a queued edit to a replacement daemon or wait on the old gid', async () => {
      const job = fileJob();
      engine.start(job, ctx);
      const release = rpc.hold('aria2.changeOption');
      const old = engine.setRateLimit(job.id, 512);
      const queued = engine.setRateLimit(job.id, 1024);
      await flush();
      const replacement = new FakeAria2();
      engine.attach(daemonOn(replacement));
      engine.start(job, ctx);
      try {
        expect(await engine.setRateLimit(job.id, 2048)).toBe(true);
      } finally {
        release();
      }
      expect(await Promise.all([old, queued])).toEqual([false, false]);
      expect(changes()).toHaveLength(1);
      expect(count('aria2.changeOption', replacement)).toBe(1);
      await engine.stop(job.id);
    });

    it('changes the limit of a running download', async () => {
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      await engine.setRateLimit(job.id, 102400);
      expect(changes()).toEqual([{ method: 'aria2.changeOption', params: [FIRST_GID, { 'max-download-limit': '102400' }] }]);
      await engine.setRateLimit(job.id, null);
      await engine.setRateLimit(job.id, 0);
      expect(changes().map((c) => c.params)).toEqual([
        [FIRST_GID, { 'max-download-limit': '102400' }],
        [FIRST_GID, { 'max-download-limit': '0' }],
        [FIRST_GID, { 'max-download-limit': '0' }],
      ]);
    });

    it('makes no call for a job it does not track', async () => {
      await engine.setRateLimit('nobody', 1000);
      expect(rpc.calls).toEqual([]);
      // nor for one that was stopped
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      await engine.stop(job.id);
      await engine.setRateLimit(job.id, 1000);
      expect(changes()).toEqual([]);
    });

    it('waits for the answer of addUri to know the download', async () => {
      const release = rpc.hold('aria2.addUri');
      const job = fileJob();
      engine.start(job, ctx);
      const pending = track(engine.setRateLimit(job.id, 2048));
      await flush();
      expect(pending.done).toBe(false);
      expect(changes()).toEqual([]);
      release();
      await pending.settled;
      expect(pending.ok).toBe(true);
      expect(changes()).toEqual([{ method: 'aria2.changeOption', params: [FIRST_GID, { 'max-download-limit': '2048' }] }]);
    });

    it('makes no call when addUri failed', async () => {
      rpc.failAddUri = true;
      const job = fileJob();
      engine.start(job, ctx);
      await engine.setRateLimit(job.id, 2048);
      expect(changes()).toEqual([]);
    });

    it.each([
      ['an error answer', () => rpc.refuse.add('aria2.changeOption')],
      ['no answer', () => (rpc.transportDown = true)],
    ])('answers false, never rejects, on a failure of the call (%s) (F3)', async (_name, arrange) => {
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      arrange();
      await expect(engine.setRateLimit(job.id, 2048)).resolves.toBe(false);
      expect(changes()).toHaveLength(1);
      expect(ended()).toBeUndefined();
    });

    it('answers true when aria2 answered the change (F3)', async () => {
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      await expect(engine.setRateLimit(job.id, 102400)).resolves.toBe(true);
      await expect(engine.setRateLimit(job.id, null)).resolves.toBe(true);
      expect(changes()).toHaveLength(2);
    });

    it('answers true once a held addUri gave the download its gid (F3)', async () => {
      const release = rpc.hold('aria2.addUri');
      const job = fileJob();
      engine.start(job, ctx);
      const answer = engine.setRateLimit(job.id, 2048);
      await flush();
      release();
      await expect(answer).resolves.toBe(true);
    });

    it('answers false for a job it does not track (F3)', async () => {
      await expect(engine.setRateLimit('nobody', 1000)).resolves.toBe(false);
      expect(rpc.calls).toEqual([]);
    });

    it('answers false for a job whose stop was confirmed (F3)', async () => {
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      await engine.stop(job.id);
      await expect(engine.setRateLimit(job.id, 1000)).resolves.toBe(false);
      expect(changes()).toEqual([]);
    });

    it('answers false when addUri failed, so the download has no gid (F3)', async () => {
      rpc.failAddUri = true;
      const job = fileJob();
      engine.start(job, ctx);
      await expect(engine.setRateLimit(job.id, 2048)).resolves.toBe(false);
      expect(changes()).toEqual([]);
    });

    it('answers false when the download was released while addUri was pending (F3)', async () => {
      const release = rpc.hold('aria2.addUri');
      const job = fileJob();
      engine.start(job, ctx);
      const answer = engine.setRateLimit(job.id, 2048);
      await flush();
      const b = new FakeAria2();
      engine.attach(daemonOn(b));
      release();
      await expect(answer).resolves.toBe(false);
      expect(changes()).toEqual([]);
      expect(b.methods()).not.toContain('aria2.changeOption');
    });
  });

  describe('attach', () => {
    let b: FakeAria2;
    beforeEach(() => {
      b = new FakeAria2();
    });

    it('attach hands the downloads of the old service back and uses the new one', async () => {
      rpc.script(active(10, 100, 5));
      b.script(active(20, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      const onA = rpc.calls.length;
      engine.attach(daemonOn(b));
      await flush();
      expect(events.filter((e) => e.type !== 'progress')).toEqual([errorEvent(job, SERVICE_STOPPED)]);
      // nothing is polled, stopped or re-added on either service
      await tick(5);
      expect(rpc.calls.length).toBe(onA);
      expect(b.calls).toEqual([]);
      // the queue's retry starts the job again: it reaches the new service only
      engine.start(job, ctx);
      await flush();
      expect(b.calls[0]).toEqual({
        method: 'aria2.addUri',
        params: [['https://example.com/x.zip'], resumableOptions(job)],
      });
      await tick(2);
      expect(events.some((e) => e.type === 'progress' && e.bytesDone === 20)).toBe(true);
      expect(rpc.calls.length).toBe(onA);
    });

    it('attach ends every download of the old service', async () => {
      const one = fileJob({ fileName: 'one.zip', url: 'https://example.com/one.zip' });
      const two = fileJob({ fileName: 'two.zip', url: 'https://example.com/two.zip' });
      engine.start(one, ctx);
      engine.start(two, ctx);
      await untilProgress(2);
      engine.attach(daemonOn(b));
      await flush();
      expect(errorsOf()).toHaveLength(2);
      expect(errorsOf()).toEqual(expect.arrayContaining([errorEvent(one, SERVICE_STOPPED), errorEvent(two, SERVICE_STOPPED)]));
      expect(b.calls).toEqual([]);
    });

    it('attach ends a download whose addUri is still waiting, and its late answer does nothing', async () => {
      const release = rpc.hold('aria2.addUri');
      const job = fileJob();
      engine.start(job, ctx);
      await flush();
      engine.attach(daemonOn(b));
      await flush();
      expect(events).toEqual([errorEvent(job, SERVICE_STOPPED)]);
      release();
      await flush();
      await tick(5);
      expect(events).toHaveLength(1);
      expect(tellCalls()).toBe(0);
      expect(b.calls).toEqual([]);
    });

    it('attach ends a download whose addUri then fails without a second event', async () => {
      const release = rpc.hold('aria2.addUri');
      const job = fileJob();
      engine.start(job, ctx);
      await flush();
      engine.attach(daemonOn(b));
      rpc.failAddUri = true;
      release();
      await flush();
      await tick(2);
      expect(events).toEqual([errorEvent(job, SERVICE_STOPPED)]);
    });

    it.each(['aria2.forcePause', 'aria2.remove'])('attach confirms a stop that was pending on the old service (held at %s)', async (method) => {
      rpc.script(active(10, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      const release = rpc.hold(method);
      const stop = track(engine.stop(job.id));
      await flush();
      expect(stop.done).toBe(false);
      const seen = events.length;
      engine.attach(daemonOn(b));
      await flush();
      expect(stop.ok).toBe(true);
      expect(events.length).toBe(seen);
      // the old service answering late changes nothing and never reaches the new one
      release();
      await flush();
      await tick(3);
      expect(events.length).toBe(seen);
      expect(b.calls).toEqual([]);
    });

    it('a late answer of the old stop does not touch the job started again', async () => {
      rpc.script(active(10, 100, 5));
      b.script(active(20, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      const release = rpc.hold('aria2.remove');
      const oldStop = track(engine.stop(job.id));
      await flush();
      engine.attach(daemonOn(b));
      await flush();
      expect(oldStop.ok).toBe(true);
      engine.start(job, ctx);
      await flush();
      expect(count('aria2.addUri', b)).toBe(1);
      release();
      await flush();
      // still ours and still polled
      const seen = progress().length;
      await tick(3);
      expect(progress().length).toBeGreaterThan(seen);
      const stop = track(engine.stop(job.id));
      await stop.settled;
      expect(stop.ok).toBe(true);
      expect(count('aria2.forcePause', b)).toBe(1);
      expect(count('aria2.remove', b)).toBe(1);
    });

    it('after attach a stop and a rate limit go to the new service', async () => {
      rpc.script(active(10, 100, 5));
      b.script(active(20, 100, 5));
      const job = fileJob();
      engine.start(job, ctx);
      await untilProgress();
      engine.attach(daemonOn(b));
      await flush();
      const onA = rpc.calls.length;
      engine.start(job, ctx);
      await flush();
      await tick(2);
      await engine.setRateLimit(job.id, 4096);
      await engine.stop(job.id);
      expect(b.methods().filter((m) => m !== TELL)).toEqual(['aria2.addUri', 'aria2.changeOption', 'aria2.forcePause', 'aria2.remove']);
      expect(b.calls.find((c) => c.method === 'aria2.changeOption')?.params).toEqual([FIRST_GID, { 'max-download-limit': '4096' }]);
      expect(rpc.calls.length).toBe(onA);
    });

    it('after attach the new daemon decides whether the service is alive', async () => {
      b.script(active(20, 100, 5));
      engine.attach(daemonOn(b, () => false)); // the engine itself was built with the default, alive
      const job = fileJob();
      engine.start(job, ctx);
      await flush();
      for (let i = 0; i < 6 && progress().length === 0; i += 1) await tick();
      expect(progress().length).toBeGreaterThanOrEqual(1);
      b.transportDown = true;
      await tick();
      expect(errorsOf()).toEqual([errorEvent(job, SERVICE_STOPPED)]);
    });

    it('after attach the old verdict of daemonAlive no longer counts', async () => {
      engine = makeEngine({ daemonAlive: () => false });
      b.script(active(20, 100, 5));
      engine.attach(daemonOn(b, () => true));
      const job = fileJob();
      engine.start(job, ctx);
      await flush();
      for (let i = 0; i < 6 && progress().length === 0; i += 1) await tick();
      b.transportDown = true;
      for (let i = 0; i < 10; i += 1) await tick();
      expect(ended()).toBeUndefined();
    });

    it('asks the new daemon again at every failure', async () => {
      let up = true;
      b.script(active(20, 100, 5));
      engine.attach(daemonOn(b, () => up));
      const job = fileJob();
      engine.start(job, ctx);
      await flush();
      for (let i = 0; i < 6 && progress().length === 0; i += 1) await tick();
      b.transportDown = true;
      await tick(3);
      expect(ended()).toBeUndefined();
      up = false;
      await tick();
      expect(errorsOf()).toEqual([errorEvent(job, SERVICE_STOPPED)]);
    });
  });
});

describe('createRpcClient', () => {
  let server: Server;
  let received: { method: string; params: unknown[] }[];
  let requests: { verb: string | undefined; url: string | undefined; type: string | undefined }[];
  let reply: (body: { id: string }) => object;
  let status: number;
  let raw: string | null;
  let stall: boolean;

  beforeEach(async () => {
    received = [];
    requests = [];
    status = 200;
    raw = null;
    stall = false;
    reply = (body) => ({ jsonrpc: '2.0', id: body.id, result: 'pong' });
    server = createServer((req, res) => {
      let data = '';
      req.on('data', (c: Buffer) => (data += c.toString()));
      req.on('end', () => {
        const body = JSON.parse(data) as { id: string; method: string; params: unknown[] };
        received.push({ method: body.method, params: body.params });
        requests.push({ verb: req.method, url: req.url, type: req.headers['content-type'] });
        if (stall) {
          // the answer starts and never ends
          res.writeHead(200, { 'content-type': 'application/json' });
          res.write('{"jsonrpc":"2.0","id":"1",');
          return;
        }
        res.statusCode = status;
        res.setHeader('content-type', 'application/json');
        res.end(raw ?? JSON.stringify(reply(body)));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    server.closeAllConnections();
    server.close();
  });

  const port = () => (server.address() as AddressInfo).port;
  const settle = (p: Promise<unknown>): Promise<unknown> => p.then((v) => v, (e: unknown) => e);

  it('sends the secret as the first parameter and returns the result', async () => {
    const client = createRpcClient(port(), 's3cret');
    expect(await client.call('aria2.getVersion', ['a', 1])).toBe('pong');
    expect(received).toEqual([{ method: 'aria2.getVersion', params: ['token:s3cret', 'a', 1] }]);
    expect(requests).toEqual([{ verb: 'POST', url: '/jsonrpc', type: 'application/json' }]);
  });

  it.each([null, 0, '', false])('returns a result that is falsy (%j)', async (result) => {
    reply = (body) => ({ jsonrpc: '2.0', id: body.id, result });
    expect(await createRpcClient(port(), 's').call('aria2.getVersion', [])).toBe(result);
  });

  it.each([200, 400, 401, 500])('rejects with Aria2RpcError for an error answer (HTTP %d)', async (code) => {
    status = code;
    reply = (body) => ({ jsonrpc: '2.0', id: body.id, error: { code: 1, message: 'Unauthorized' } });
    const err = await settle(createRpcClient(port(), 'bad').call('aria2.getVersion', []));
    expect(err).toBeInstanceOf(Aria2RpcError);
    expect(err).not.toBeInstanceOf(Aria2TransportError);
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ message: 'Unauthorized', code: 1 });
  });

  it('gives an Aria2RpcError without a code the code null', async () => {
    reply = (body) => ({ jsonrpc: '2.0', id: body.id, error: { message: 'No such thing' } });
    const err = await settle(createRpcClient(port(), 's').call('aria2.getVersion', []));
    expect(err).toBeInstanceOf(Aria2RpcError);
    expect(err).toMatchObject({ message: 'No such thing', code: null });
  });

  it('rejects with Aria2TransportError when nothing listens', async () => {
    const closed = createTcpServer();
    await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r));
    const dead = (closed.address() as AddressInfo).port;
    await new Promise<void>((r) => closed.close(() => r()));
    const err = await settle(createRpcClient(dead, 's').call('aria2.getVersion', []));
    expect(err).toBeInstanceOf(Aria2TransportError);
    expect(err).not.toBeInstanceOf(Aria2RpcError);
    expect(err).toBeInstanceOf(Error);
  });

  it.each([
    ['an empty body', ''],
    ['text', 'Bad Gateway'],
    ['html', '<html><body>nope</body></html>'],
    ['null', 'null'],
    ['a number', '42'],
    ['an object that is not JSON-RPC', '{"foo":"bar"}'],
    ['an answer with neither result nor error', '{"jsonrpc":"2.0","id":"1"}'],
  ])('rejects with Aria2TransportError for an answer that is not JSON-RPC (%s)', async (_name, body) => {
    raw = body;
    const err = await settle(createRpcClient(port(), 's').call('aria2.getVersion', []));
    expect(err).toBeInstanceOf(Aria2TransportError);
    expect(err).not.toBeInstanceOf(Aria2RpcError);
  });

  it('rejects with Aria2TransportError for an HTTP error without a JSON-RPC body', async () => {
    status = 400;
    raw = 'Bad Request';
    const err = await settle(createRpcClient(port(), 's').call('aria2.getVersion', []));
    expect(err).toBeInstanceOf(Aria2TransportError);
  });

  it.each([
    ['a failed connection', new TypeError('fetch failed')],
    ['an abort', new DOMException('The operation was aborted', 'AbortError')],
    ['an expired time limit', new DOMException('The operation timed out', 'TimeoutError')],
  ])('rejects with Aria2TransportError when fetch fails (%s)', async (_name, failure) => {
    const err = await settle(createRpcClient(1, 's', () => Promise.reject(failure)).call('aria2.getVersion', []));
    expect(err).toBeInstanceOf(Aria2TransportError);
    expect(err).not.toBeInstanceOf(Aria2RpcError);
  });

  it('rejects with Aria2TransportError when the server never answers', async () => {
    const sockets: Socket[] = [];
    const silent: TcpServer = createTcpServer((s) => {
      sockets.push(s);
      s.on('error', () => undefined);
    });
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
    try {
      const silentPort = (silent.address() as AddressInfo).port;
      const started = performance.now();
      const err = await Promise.race([settle(createRpcClient(silentPort, 's', fetch, 300).call('aria2.getVersion', [])), sleep(2000).then(() => 'still waiting')]);
      const took = performance.now() - started;
      expect(err).toBeInstanceOf(Aria2TransportError);
      expect(took).toBeGreaterThanOrEqual(250);
      expect(took).toBeLessThan(2000);
    } finally {
      for (const s of sockets) s.destroy();
      silent.close();
    }
  });

  it('rejects with Aria2TransportError when the body of the answer never ends', async () => {
    stall = true;
    const err = await Promise.race([
      settle(createRpcClient(port(), 's', fetch, 300).call('aria2.getVersion', [])),
      sleep(2000).then(() => 'still waiting'),
    ]);
    expect(err).toBeInstanceOf(Aria2TransportError);
  });

  it('gives every call its own time limit of 5 s unless told otherwise', async () => {
    const seen: (AbortSignal | null | undefined)[] = [];
    const answer: typeof fetch = async (_url, init) => {
      seen.push(init?.signal);
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: '1', result: 'OK' }), { status: 200 });
    };
    const limit = vi.spyOn(AbortSignal, 'timeout');
    const client = createRpcClient(1, 's', answer);
    expect(limit).not.toHaveBeenCalled();
    await client.call('aria2.getVersion', []);
    await client.call('aria2.getVersion', []);
    expect(limit).toHaveBeenCalledTimes(2);
    expect(limit).toHaveBeenNthCalledWith(1, 5000);
    expect(limit).toHaveBeenNthCalledWith(2, 5000);
    expect(seen[0]).toBe(limit.mock.results[0]?.value);
    expect(seen[1]).toBe(limit.mock.results[1]?.value);
    expect(seen[0]).not.toBe(seen[1]);
  });

  it('passes the time limit it is given to every call', async () => {
    const seen: (AbortSignal | null | undefined)[] = [];
    const answer: typeof fetch = async (_url, init) => {
      seen.push(init?.signal);
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: '1', result: 'OK' }), { status: 200 });
    };
    const limit = vi.spyOn(AbortSignal, 'timeout');
    const client = createRpcClient(1, 's', answer, 1234);
    await client.call('aria2.getVersion', []);
    await client.call('aria2.getVersion', []);
    expect(limit).toHaveBeenCalledTimes(2);
    expect(limit).toHaveBeenNthCalledWith(1, 1234);
    expect(limit).toHaveBeenNthCalledWith(2, 1234);
    expect(seen[0]).toBe(limit.mock.results[0]?.value);
  });
});

describe('daemonHandle', () => {
  let child: ChildProcess;
  let fake: FakeAria2;

  beforeEach(() => {
    child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
    fake = new FakeAria2();
  });

  afterEach(async () => {
    child.kill();
    await waitFor(() => child.exitCode !== null || child.signalCode !== null);
  });

  it('is alive until the process ends, then tells its listeners once', async () => {
    const daemon = daemonHandle(child, fake);
    expect(daemon.rpc).toBe(fake);
    expect(daemon.alive()).toBe(true);
    const told: boolean[] = [];
    const toldToo: boolean[] = [];
    daemon.onExit(() => told.push(daemon.alive()));
    daemon.onExit(() => toldToo.push(daemon.alive()));
    expect(told).toEqual([]);
    child.kill();
    await waitFor(() => told.length > 0 && toldToo.length > 0);
    expect(daemon.alive()).toBe(false);
    await sleep(150);
    // once each, and alive() was already false when they ran
    expect(told).toEqual([false]);
    expect(toldToo).toEqual([false]);
  });

  it('does not call a listener that is added after the exit', async () => {
    const daemon = daemonHandle(child, fake);
    child.kill();
    await waitFor(() => !daemon.alive());
    let called = 0;
    daemon.onExit(() => (called += 1));
    await sleep(150);
    expect(called).toBe(0);
    expect(daemon.alive()).toBe(false);
  });

  it('an asked-for stop does not count as an unexpected exit', async () => {
    const daemon = daemonHandle(child, fake);
    let called = 0;
    daemon.onExit(() => (called += 1));
    await daemon.stop();
    await waitFor(() => !daemon.alive());
    await sleep(150);
    expect(called).toBe(0);
    expect(fake.calls).toEqual([{ method: 'aria2.shutdown', params: [] }]);
  });

  it.each([
    ['no answer', () => (fake.transportDown = true)],
    ['an error answer', () => fake.refuse.add('aria2.shutdown')],
  ])('stop still ends the process when shutdown fails (%s)', async (_name, arrange) => {
    arrange();
    const daemon = daemonHandle(child, fake);
    let called = 0;
    daemon.onExit(() => (called += 1));
    await daemon.stop();
    await waitFor(() => !daemon.alive());
    await sleep(150);
    expect(called).toBe(0);
  });

  it('stop kills the process within a second when shutdown gets no answer at all', async () => {
    const daemon = daemonHandle(child, { call: () => new Promise(() => undefined) });
    const from = Date.now();
    await daemon.stop();
    expect(Date.now() - from).toBeLessThan(2000);
    await waitFor(() => !daemon.alive());
  });

  it('ends the process at once, without asking, when Quit has no time left', async () => {
    const kill = vi.spyOn(child, 'kill');
    const daemon = daemonHandle(child, fake);
    void daemon.stop(0);
    expect(kill).toHaveBeenCalledOnce();
    expect(fake.calls).toEqual([]);
    await waitFor(() => !daemon.alive());
    await daemon.stop(0);
    expect(kill).toHaveBeenCalledOnce();
  });

  it('an exit caused by the shutdown call itself is an asked-for one', async () => {
    // aria2 ends on its own while it answers shutdown: the stop must already be marked as asked for
    const exitsDuringCall = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    const rpcThatEndsTheProcess: Aria2Rpc = {
      async call(method) {
        if (method === 'aria2.shutdown') {
          child.kill();
          await exitsDuringCall;
          await sleep(20);
        }
        return 'OK';
      },
    };
    const daemon = daemonHandle(child, rpcThatEndsTheProcess);
    let called = 0;
    daemon.onExit(() => (called += 1));
    await daemon.stop();
    await sleep(150);
    expect(daemon.alive()).toBe(false);
    expect(called).toBe(0);
  });
});

describe('FakeAria2 (test support)', () => {
  it('transportDown makes every method throw Aria2TransportError', async () => {
    const fake = new FakeAria2();
    fake.transportDown = true;
    for (const method of ['aria2.addUri', 'aria2.tellStatus', 'aria2.forcePause', 'aria2.remove', 'aria2.changeOption', 'aria2.shutdown']) {
      await expect(fake.call(method, [])).rejects.toBeInstanceOf(Aria2TransportError);
    }
    fake.transportDown = false;
    await expect(fake.call('aria2.shutdown', [])).resolves.toBe('OK');
  });

  it('refuse makes only the listed methods throw Aria2RpcError', async () => {
    const fake = new FakeAria2();
    fake.refuse.add('aria2.remove');
    const err = await fake.call('aria2.remove', [FIRST_GID]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Aria2RpcError);
    expect(err).toMatchObject({ message: refusalMessage('aria2.remove') });
    await expect(fake.call('aria2.forcePause', [FIRST_GID])).resolves.toBe('OK');
  });

  it('an unknown gid on tellStatus throws Aria2RpcError', async () => {
    const fake = new FakeAria2();
    await expect(fake.call(TELL, ['nope', []])).rejects.toBeInstanceOf(Aria2RpcError);
  });

  it('failAddUri throws Aria2TransportError', async () => {
    const fake = new FakeAria2();
    fake.failAddUri = true;
    await expect(fake.call('aria2.addUri', [['https://example.com/x'], {}])).rejects.toBeInstanceOf(Aria2TransportError);
  });

  it('hold keeps the calls of that method waiting until it is released', async () => {
    const fake = new FakeAria2();
    const release = fake.hold('aria2.getVersion');
    let answered = false;
    const held = fake.call('aria2.getVersion', []).then(() => {
      answered = true;
    });
    await sleep(20);
    expect(fake.calls).toHaveLength(1);
    expect(answered).toBe(false);
    await expect(fake.call('aria2.getGlobalStat', [])).resolves.toBe('OK');
    release();
    await held;
    expect(answered).toBe(true);
    await expect(fake.call('aria2.getVersion', [])).resolves.toBe('OK');
  });

  it('decides the outcome of a held call when it is released', async () => {
    const fake = new FakeAria2();
    const release = fake.hold('aria2.remove');
    const held = fake.call('aria2.remove', [FIRST_GID]).catch((e: unknown) => e);
    fake.transportDown = true;
    release();
    expect(await held).toBeInstanceOf(Aria2TransportError);
  });
});

describe('aria2 daemon command line', () => {
  const args = aria2DaemonArgs(6800, 'abc');

  it('identifies Fetchly on direct transfers when there is no per-job browser user agent', () => {
    expect(args.filter(arg => arg.startsWith('--user-agent='))).toEqual(['--user-agent=Fetchly/0.1']);
  });

  it.each([
    '--follow-torrent=false',
    '--follow-metalink=false',
    '--enable-dht=false',
    '--enable-dht6=false',
    '--bt-enable-lpd=false',
    '--enable-peer-exchange=false',
    '--seed-time=0',
  ])('does plain HTTP only: %s', (flag) => {
    expect(args).toContain(flag);
  });

  it('never turns torrent, metalink or peer-to-peer back on', () => {
    expect(args.filter((a) => /^--(follow-torrent|follow-metalink|enable-dht6?|bt-enable-lpd|enable-peer-exchange)=(?!false$)/u.test(a))).toEqual([]);
  });

  // F4: aria2 saves the .aria2 control file only every --auto-save-interval seconds (default 60)
  // and when it stops; an aria2 that is ended loses everything since the last save, so a
  // restarted aria2 starts the file again from the last save (from 0 within the first minute).
  it('saves the control file every second, so a download continues after aria2 is ended', () => {
    expect(args).toContain('--auto-save-interval=1');
    expect(args).toContain('--continue=true');
    expect(args.filter((a) => a.startsWith('--auto-save-interval='))).toHaveLength(1);
    expect(args.some((a) => /^--remove-control-file(=true)?$/u.test(a))).toBe(false);
  });

  it('keeps RPC on this machine with the per-run secret', () => {
    expect(args).toEqual(expect.arrayContaining(['--enable-rpc', '--rpc-listen-all=false', '--rpc-listen-port=6800', '--rpc-secret=abc']));
  });
});

// A3 Task T2 (plan 3.3, section 6): the aria2 `addUri` options. `referer` and `user-agent` are the only header keys
// and each exists exactly when its value is non-null and valid; the key `header` never exists; `cookies` is never read.
describe('FileEngine headers (A3)', () => {
  const REFERER = 'https://a.example/watch';
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
  /** PA3-6: every character a shell could treat as special, accepted and passed byte for byte. */
  const PA3_6 = 'Mozilla/5.0 "q" \\ %PATH% ^ & | < > ` $(x) ; --output=evil -o x';
  /** The only keys an addUri of A3 may hold: the three of today and the two header options. */
  const ALLOWED_KEYS = ['allow-overwrite', 'continue', 'dir', 'max-download-limit', 'out', 'referer', 'user-agent'];
  const extrasOf = (referer: unknown, userAgent: unknown): RunExtras => ({ referer, userAgent, cookies: null }) as unknown as RunExtras;
  const withExtras = (extras: RunExtras | null): StartContext => ({ ...ctx, extras });

  /** The options object of the addUri call number `n` (the first by default). */
  function addUriOptions(n = 0): Record<string, unknown> {
    const calls = rpc.calls.filter((c) => c.method === 'aria2.addUri');
    const params = calls[n]?.params;
    if (!params) throw new Error(`no addUri call number ${n}`);
    return params[1] as Record<string, unknown>;
  }
  /** Every key of every object anywhere inside `value`. */
  function keysDeep(value: unknown): string[] {
    if (Array.isArray(value)) return value.flatMap(keysDeep);
    if (typeof value === 'object' && value !== null) {
      return Object.entries(value).flatMap(([k, v]) => [k, ...keysDeep(v)]);
    }
    return [];
  }
  async function addWith(extras: RunExtras | null, over: Partial<Job> = {}): Promise<Record<string, unknown>> {
    rpc.script(complete(8));
    const before = events.length;
    savesFile();
    const job = fileJob(over);
    engine.start(job, withExtras(extras));
    await waitFor(() => events.slice(before).some((e) => e.type === 'done' || e.type === 'error'));
    const options = addUriOptions(rpc.calls.filter((c) => c.method === 'aria2.addUri').length - 1);
    expect(options['dir']).toBe(privateFolder(job));
    return { ...options, dir };
  }

  it('C28 excludes the sign-in marker from every aria2 RPC and daemon argument', async () => {
    await addWith({ referer:REFERER,userAgent:UA,cookies:{ origin:'oneShot',cookies:[cookie] } });
    expect(rpc.calls.some(c => c.method === 'aria2.addUri')).toBe(true);
    for (const marker of [cookie.name, cookie.value]) expect(JSON.stringify(rpc.calls)).not.toContain(marker);
    for (const marker of [cookie.name, cookie.value]) expect(JSON.stringify(aria2DaemonArgs(6800,'fixture-rpc'))).not.toContain(marker);
  });

  it('holds referer and user-agent exactly, beside the options of today, when both are set', async () => {
    const options = await addWith(extrasOf(REFERER, UA));
    expect(options).toEqual({ ...resumableOptions(fileJob()), dir, referer: REFERER, 'user-agent': UA });
    expect(Object.keys(options).sort()).toEqual(ALLOWED_KEYS);
  });

  it('holds only the key of the header that is non-null: no key at all for a null one', async () => {
    const referer = await addWith(extrasOf(REFERER, null));
    expect(Object.keys(referer).sort()).toEqual(['allow-overwrite', 'continue', 'dir', 'max-download-limit', 'out', 'referer']);
    expect(referer['referer']).toBe(REFERER);
    const ua = await addWith(extrasOf(null, UA));
    expect(Object.keys(ua).sort()).toEqual(['allow-overwrite', 'continue', 'dir', 'max-download-limit', 'out', 'user-agent']);
    expect(ua['user-agent']).toBe(UA);
  });

  it('adds no key for null values (a key holding null, undefined or an empty string is a key)', async () => {
    const options = await addWith(extrasOf(null, null));
    expect(Object.keys(options).sort()).toEqual(['allow-overwrite', 'continue', 'dir', 'max-download-limit', 'out']);
    expect('referer' in options).toBe(false);
    expect('user-agent' in options).toBe(false);
  });

  it('gives the same options for extras null and for extras with two null values', async () => {
    const none = await addWith(null);
    const allNull = await addWith(extrasOf(null, null));
    expect(allNull).toStrictEqual(none);
    expect(none).toStrictEqual({ ...resumableOptions(fileJob()), dir });
  });

  it('never has the key header, whatever the extras are, and no other key outside the allowed ones', async () => {
    const combos = [null, extrasOf(null, null), extrasOf(REFERER, null), extrasOf(null, UA), extrasOf(REFERER, UA), extrasOf(REFERER, PA3_6)];
    for (const extras of combos) {
      const options = await addWith(extras);
      expect('header' in options).toBe(false);
      expect('headers' in options).toBe(false);
      for (const key of Object.keys(options)) expect(ALLOWED_KEYS).toContain(key);
    }
    // And in no call to aria2 at all.
    expect(keysDeep(rpc.calls.map((c) => c.params)).filter((k) => /^headers?$/iu.test(k))).toEqual([]);
  });

  it("passes PA3-6's User-Agent whole, as the value of user-agent, and as nothing else", async () => {
    const options = await addWith(extrasOf(null, PA3_6));
    expect(options['user-agent']).toBe(PA3_6);
    expect(Object.keys(options).sort()).toEqual(['allow-overwrite', 'continue', 'dir', 'max-download-limit', 'out', 'user-agent']);
    expect(Object.values(options).filter((v) => typeof v === 'string' && v.includes('--output=evil'))).toEqual([PA3_6]);
  });

  it.each([
    ['CR', 'https://a.example/p\rq'],
    ['LF', 'https://a.example/p\nq'],
    ['CR LF and a second header', 'https://a.example/p\r\nX-Evil: 1'],
    ['NUL', 'https://a.example/p\u0000q'],
    ['a tab', 'https://a.example/p\tq'],
    ['a query', 'https://a.example/p?token=1'],
    ['a double quote', 'https://a.example/p"q'],
    ['2049 units', `https://a.example/${'a'.repeat(2049 - 'https://a.example/'.length)}`],
    ['a number', 5],
    ['an object', { toString: () => 'https://a.example/' }],
    ['an array', ['https://a.example/']],
  ])('adds no key for a Referer that is %s, and no value holds it', async (_name, bad) => {
    const options = await addWith(extrasOf(bad, null));
    expect('referer' in options).toBe(false);
    expect(Object.keys(options).sort()).toEqual(['allow-overwrite', 'continue', 'dir', 'max-download-limit', 'out']);
    for (const v of Object.values(options)) expect(typeof v === 'string' && typeof bad === 'string' && v.includes(bad)).toBe(false);
  });

  it.each([
    ['CR', 'Mozilla\r5.0'],
    ['LF', 'Mozilla\n5.0'],
    ['CR LF and a second header', 'Mozilla\r\nX-Evil: 1'],
    ['NUL', 'Mozilla\u00005.0'],
    ['a tab', 'Mozilla\t5.0'],
    ['513 characters', 'a'.repeat(513)],
    ['a non-ASCII letter', 'Mozilla é'],
    ['a number', 7],
    ['an object', { toString: () => 'Mozilla' }],
  ])('adds no key for a User-Agent that is %s, and no value holds it', async (_name, bad) => {
    const options = await addWith(extrasOf(null, bad));
    expect('user-agent' in options).toBe(false);
    expect(Object.keys(options).sort()).toEqual(['allow-overwrite', 'continue', 'dir', 'max-download-limit', 'out']);
    for (const v of Object.values(options)) expect(typeof v === 'string' && typeof bad === 'string' && v.includes(bad)).toBe(false);
  });

  it('still sends the header that is valid when the other is refused', async () => {
    const a = await addWith(extrasOf('https://a.example/p?token=1', UA));
    expect(a['user-agent']).toBe(UA);
    expect('referer' in a).toBe(false);
    const b = await addWith(extrasOf(REFERER, 'x\r\ny'));
    expect(b['referer']).toBe(REFERER);
    expect('user-agent' in b).toBe(false);
  });

  it('sends a User-Agent of 512 characters and a Referer of 2048 units, the longest accepted', async () => {
    const longReferer = `https://a.example/${'a'.repeat(2048 - 'https://a.example/'.length)}`;
    const options = await addWith(extrasOf(longReferer, 'a'.repeat(512)));
    expect(options['referer']).toBe(longReferer);
    expect(options['user-agent']).toBe('a'.repeat(512));
  });

  it('never reads cookies: a source that throws when touched changes nothing, and no cookie key exists', async () => {
    const touched = new Proxy(
      {},
      {
        get: () => {
          throw new Error('cookies was read');
        },
        has: () => {
          throw new Error('cookies was read');
        },
        ownKeys: () => {
          throw new Error('cookies was read');
        },
        getOwnPropertyDescriptor: () => {
          throw new Error('cookies was read');
        },
      },
    );
    const plain = await addWith(extrasOf(REFERER, UA));
    const options = await addWith({ referer: REFERER, userAgent: UA, cookies: touched } as unknown as RunExtras);
    expect(options).toStrictEqual(plain);
    expect(events.at(-1)).toMatchObject({ type: 'done' });
    for (const key of keysDeep(rpc.calls.map((c) => c.params))) expect(/cookie/iu.test(key)).toBe(false);
  });

  it('gives each start the headers of its own context: none leaks to a later start, a restart gets what it is given', async () => {
    const first = await addWith(extrasOf(REFERER, UA));
    expect(first['referer']).toBe(REFERER);
    const second = await addWith(extrasOf(null, null), { id: 'job-second', fileName: 'y.zip' });
    expect('referer' in second).toBe(false);
    expect('user-agent' in second).toBe(false);

    // The same job stopped and started again with other headers.
    const job = fileJob({ id: 'job-again', fileName: 'z.zip' });
    rpc.script(active(10, 100, 5));
    engine.start(job, withExtras(extrasOf(REFERER, null)));
    await waitFor(() => rpc.calls.filter((c) => c.method === 'aria2.addUri').length === 3);
    await engine.stop(job.id);
    savesFile();
    rpc.script(complete(8));
    engine.start(job, withExtras(extrasOf(null, UA)));
    await waitFor(() => rpc.calls.filter((c) => c.method === 'aria2.addUri').length === 4);
    expect(Object.keys(addUriOptions(2)).sort()).toEqual(['allow-overwrite', 'continue', 'dir', 'max-download-limit', 'out', 'referer']);
    expect(Object.keys(addUriOptions(3)).sort()).toEqual(['allow-overwrite', 'continue', 'dir', 'max-download-limit', 'out', 'user-agent']);
  });

  it('keeps the other options of the call (dir, out, the limit) when headers are given', async () => {
    savesFile();
    rpc.script(complete(8));
    const job = fileJob();
    engine.start(job, { ...withExtras(extrasOf(REFERER, UA)), rateLimitBytes: 307200 });
    await waitFor(ended);
    expect(addUriOptions()).toEqual({ ...resumableOptions(job), 'max-download-limit': '307200', referer: REFERER, 'user-agent': UA });
  });

  it('sends the link alone in the first parameter and no header anywhere but the options', async () => {
    await addWith(extrasOf(REFERER, UA));
    const params = rpc.calls[0]?.params ?? [];
    expect(params).toHaveLength(2);
    expect(params[0]).toEqual(['https://example.com/x.zip']);
  });

  it('a speed change after a start sends the limit only, no header, whatever the start carried', async () => {
    rpc.script(active(10, 100, 5));
    const job = fileJob();
    engine.start(job, withExtras(extrasOf(REFERER, UA)));
    await waitFor(() => rpc.calls.some((c) => c.method === 'aria2.addUri'));
    expect(await engine.setRateLimit(job.id, 1024)).toBe(true);
    const change = rpc.calls.find((c) => c.method === 'aria2.changeOption');
    expect(change?.params[1]).toEqual({ 'max-download-limit': '1024' });
    await engine.stop(job.id);
  });
});

describe('aria2 stored folder', () => {
  it.each([
    ['D:\\scratch\\..\\Media', 'D:\\Media'],
    ['\\\\server\\share\\..\\..\\x', '\\\\server\\share\\x'],
  ])('uses only the resolved dir for %s', async (folder, resolved) => {
    const job = Object.freeze(fileJob({ dir: folder }));
    const own = privateFolder(job);
    expect(dirname(own)).toBe(resolved);
    const made: string[] = [];
    const mkdir = vi.mocked(mkdirSync).mockClear().mockImplementation(path => void made.push(String(path)));
    const read = vi.mocked(readdirSync).mockClear().mockReturnValue([]);
    const lookup = vi.mocked(lstatSync).mockClear().mockImplementation(((path: string) => {
      if (made.includes(path)) return { isDirectory: () => true };
      throw Object.assign(new Error('absent'), { code: 'ENOENT' });
    }) as typeof lstatSync);
    const removeDir = vi.mocked(rmdirSync).mockClear().mockImplementation(() => undefined);
    try {
      rpc.script(complete(100));
      engine.start(job, ctx);
      await waitFor(ended);
      expect(made).toEqual([resolved, own]);
      expect(ended()).toMatchObject({ type: 'error', reason: 'finished without a file' });
      expect(removeDir.mock.calls).toEqual([[own]]);
    } finally { for (const spy of [mkdir, read, lookup, removeDir]) spy.mockReset(); }
    expect(rpc.calls[0]).toEqual({ method: 'aria2.addUri', params: [[job.url], resumableOptions(job)] });
    expect(job.dir).toBe(folder);
  });

  it('refuses an aria2 substitution before RPC, filesystem or process calls', async () => {
    const job = fileJob({ dir: 'D:\\Media\\${HOME}' });
    const exists = vi.mocked(existsSync).mockClear().mockReturnValue(false);
    const read = vi.mocked(readdirSync).mockClear().mockReturnValue([]);
    const rm = vi.mocked(rmSync).mockClear().mockImplementation(() => undefined);
    const launch = vi.mocked(spawn).mockClear().mockImplementation(() => { throw Error('unexpected spawn'); });
    try {
      rpc.script(complete(100));
      const { queue } = engineQueue(dir, job, { file: engine });
      expect(queue.snapshot().jobs[0]).toMatchObject({ state: 'failed', reason: FOLDER_NOT_FIXED, attempts: 0 });
      expect(rpc.calls).toEqual([]);
      for (const spy of [exists, read, rm, launch]) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of [exists, read, rm, launch]) spy.mockReset();
      await engine.stop(job.id);
    }
  });

  it.each(['paused', 'failed'] as const)('cancel of a %s unfixed file waits for stop and skips cleanup', async state => {
    const exists = vi.mocked(existsSync).mockClear().mockReturnValue(true);
    const rm = vi.mocked(rmSync).mockClear().mockImplementation(() => undefined);
    const read = vi.mocked(readdirSync).mockClear().mockReturnValue([]);
    try {
      await cancelUnfixed(dir, fileJob({ dir: '\\Downloads', state }), engine, { file: engine });
      for (const spy of [exists, rm, read]) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of [exists, rm, read]) spy.mockReset();
    }
  });
});
