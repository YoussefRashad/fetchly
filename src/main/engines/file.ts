import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { discardLeaf, finishedLeaf, ownedLeaf } from '../ownedLeaf';
import { closeSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, rmdirSync, rmSync, type BigIntStats } from 'node:fs';
import { createServer } from 'node:net';
import { win32 } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Job } from '../../shared/types';
import { CANNOT_WRITE } from '../appReason';
import { isStableLeaf } from '../naming';
import { isFixedDir } from '../reservedDir';
import { sendableHeaders } from '../ytdlp/args';
import type { Engine, EngineEvent, EngineListener, StartContext } from './engine';

export interface Aria2Rpc {
  call(method: string, params: unknown[], signal?: AbortSignal): Promise<unknown>;
}

/** aria2 answered, with a JSON-RPC error member. */
export class Aria2RpcError extends Error {
  /** The numeric code of the error member; null when it has none. */
  readonly code: number | null;
  constructor(message: string, code: number | null) {
    super(message);
    this.name = 'Aria2RpcError';
    this.code = code;
  }
}

/** No usable answer from aria2: no connection, the time limit expired, or the body is not JSON-RPC. */
export class Aria2TransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Aria2TransportError';
  }
}

/** A running aria2 daemon. */
export interface Aria2Daemon {
  rpc: Aria2Rpc;
  /** false once the process exited, whether asked for or not. */
  alive(): boolean;
  /** Runs `cb` once when the process exits without stop() having asked for it. Not called when added after the exit. */
  onExit(cb: () => void): void;
  /** Asks aria2 to shut down, then ends the process. */
  stop(): Promise<void>;
}

export interface FileEngineOptions {
  /** Poll period in ms. Default 500. */
  pollMs?: number;
  /** false = the aria2 process is gone. Default: always alive. */
  daemonAlive?: () => boolean;
}

/** aria2 exit/error codes that retrying cannot fix, with the reason shown to the user. */
const FINAL_ERRORS: Record<string, string> = {
  '3': 'file not found on server',
  '9': 'disk full',
  '13': 'file already exists',
  '15': 'cannot write to folder',
  '16': 'cannot write to folder',
  '17': 'cannot write to folder',
  '18': 'cannot write to folder',
  '24': 'login required',
};

const STATUS_KEYS = ['gid', 'status', 'completedLength', 'totalLength', 'downloadSpeed', 'errorCode', 'errorMessage'];

/** Consecutive unanswered polls after which a download is shown as not moving (once per outage). */
const STALL_AFTER = 5;
/** aria2 confirms a stop before it closes the file: how often, and how long apart, a locked partial is tried again. */
const DROP_TRIES = 5;
const DROP_RETRY_MS = 100;
const STOP_FAILED = 'could not confirm that the download stopped';
const SERVICE_STOPPED = 'the download service stopped';
const SERVICE_NOT_RUNNING = 'the download service is not running';

interface Tracked {
  /** The service this download was added to; every call for it goes there. */
  rpc: Aria2Rpc;
  fileName: string;
  dir: string;
  /** Null while addUri is pending or its outcome is unknown. Neither proves there is no writer. */
  gid: string | null;
  timer: ReturnType<typeof setInterval> | null;
  /** The pending stop, shared by every caller; null when no stop is pending. */
  stop: Promise<void> | null;
  /** Settles the pending stop: null resolves it, an error rejects it. */
  settleStop: ((err: Error | null) => void) | null;
  /** A tellStatus of this entry is in flight. */
  polling: boolean;
  added: Promise<void>;
  /** Only this launch's rate changes wait for one another. Stops never wait for them. */
  rateChange: Promise<boolean> | null;
  /** The engine let this entry go; nothing done for it afterwards may act or emit. */
  released: boolean;
  /** Consecutive polls without an answer, and whether this outage was already shown. */
  failures: number;
  stallShown: boolean;
  /** The byte counts last reported (before any report: those of the job given to start). */
  lastDone: number;
  lastTotal: number | null;
  /** Only non-resumable downloads write in an exclusive per-attempt directory. */
  stage: Stage | null;
}

interface Stage {
  dir: string;
  directory: BigIntStats;
  payload: BigIntStats;
}

const STAGED_FILE = 'payload.part';

function sameEntry(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev !== 0n && a.ino !== 0n && a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;
}

function absent(path: string): boolean {
  try {
    lstatSync(path);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
  }
}

/**
 * The actual GET can omit the length even when the probe had one. Reserve the output before
 * addUri: a delayed progress report cannot establish who created the file now at a path.
 */
function reserveStage(parent: string): Stage {
  mkdirSync(parent, { recursive: true });
  const dir = win32.join(parent, '.fetchly-' + randomBytes(16).toString('hex'));
  mkdirSync(dir);
  try {
    const directory = lstatSync(dir, { bigint: true });
    if (!directory.isDirectory() || !directory.dev || !directory.ino) throw new Error(CANNOT_WRITE);
    const fd = openSync(win32.join(dir, STAGED_FILE), 'wx');
    try {
      const payload = fstatSync(fd, { bigint: true });
      if (!payload.isFile() || !payload.dev || !payload.ino) throw new Error(CANNOT_WRITE);
      const stage = { dir, directory, payload };
      // Refuse unsupported volumes before starting what may be a very large transfer.
      const probe = win32.join(dir, 'link-check');
      try {
        linkSync(win32.join(dir, STAGED_FILE), probe);
        if (!sameEntry(payload, lstatSync(probe, { bigint: true }))) throw new Error(CANNOT_WRITE);
        rmSync(probe);
      } catch (error) {
        dropStage(stage);
        throw error;
      }
      return stage;
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    try { rmdirSync(dir); } catch { /* never remove unverified contents */ }
    throw error;
  }
}

function ownsStage(stage: Stage): boolean {
  const directory = lstatSync(stage.dir, { bigint: true });
  if (!directory.isDirectory() || !sameEntry(directory, stage.directory)) return false;
  const payload = lstatSync(win32.join(stage.dir, STAGED_FILE), { bigint: true });
  return payload.isFile() && sameEntry(payload, stage.payload);
}

/** Neither a replacement nor a failed identity check authorizes any deletion. Never sweep a directory. */
function dropStage(stage: Stage): boolean {
  try {
    if (!ownsStage(stage)) return true;
    discardLeaf(stage.dir, STAGED_FILE + '.aria2', readdirSync(stage.dir));
    if (!absent(win32.join(stage.dir, STAGED_FILE + '.aria2'))) return false;
    rmSync(win32.join(stage.dir, STAGED_FILE));
    rmdirSync(stage.dir);
    return true;
  } catch {
    return false;
  }
}

/** Hard-link creation is atomic and refuses an occupied destination. Keep the completed source on any doubt. */
function publish(stage: Stage, dir: string, name: string, done: unknown, total: unknown): string | number {
  const target = win32.join(dir, name);
  try {
    if (!ownsStage(stage) || finishedLeaf(stage.dir, STAGED_FILE) !== STAGED_FILE) return 'finished without a file';
    if (!absent(target + '.aria2')) return 'file already exists';
    const source = win32.join(stage.dir, STAGED_FILE);
    const size = lstatSync(source, { bigint: true }).size;
    // Chunked transfers can end with both counters still at zero.
    if (size > BigInt(Number.MAX_SAFE_INTEGER)) return 'finished without a file';
    for (const count of [done, total]) {
      if (typeof count !== 'string' || !/^[0-9]+$/u.test(count)) return 'finished without a file';
      const bytes = Number(count);
      if (!Number.isSafeInteger(bytes) || (bytes > 0 && BigInt(bytes) !== size)) return 'finished without a file';
    }
    linkSync(source, target);
    if (finishedLeaf(dir, name) !== name || !sameEntry(stage.payload, lstatSync(target, { bigint: true }))) {
      return 'finished without a file';
    }
    dropStage(stage);
    return Number(size);
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === 'EEXIST' ? 'file already exists' : CANNOT_WRITE;
  }
}

function stableOutput(name: string): boolean {
  return isStableLeaf(name) && !name.includes('${');
}

/** Either leaf can now resolve to another file's short alias, even with an old control file. */
function canWriteOutput(dir: string, fileName: string): boolean {
  let listed: string[] | undefined;
  for (const leaf of [fileName, fileName + '.aria2']) {
    try {
      lstatSync(win32.join(dir, leaf));
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') continue;
      return false;
    }
    try {
      listed ??= readdirSync(dir);
      if (ownedLeaf(dir, leaf, listed) === null) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export class FileEngine implements Engine {
  private readonly tracked = new Map<string, Tracked>();
  private readonly listeners: EngineListener[] = [];
  private readonly pollMs: number;
  private daemonAlive: () => boolean;
  /** By job id: partials that could not be deleted yet. Kept for this session only. */
  private readonly partials = new Map<string, Stage>();

  constructor(
    private rpc: Aria2Rpc,
    opts: FileEngineOptions = {},
  ) {
    this.pollMs = opts.pollMs ?? 500;
    this.daemonAlive = opts.daemonAlive ?? (() => true);
  }

  on(listener: EngineListener): void {
    this.listeners.push(listener);
  }

  start(job: Job, ctx: StartContext): void {
    if (job.fileName === null) {
      this.emit({ jobId: job.id, type: 'error', outcome: 'failed', reason: 'not a file download', retryable: false });
      return;
    }
    // Still ours (running, or a stop not yet confirmed): never add it a second time.
    if (this.tracked.has(job.id)) return;
    const jobId = job.id;
    const dir = win32.resolve(job.dir);
    if (!isFixedDir(job.dir) || !stableOutput(job.fileName) || !canWriteOutput(dir, job.fileName)) {
      this.emit({ jobId, type: 'error', outcome: 'failed', reason: CANNOT_WRITE, retryable: false });
      return;
    }
    let stage: Stage | null = null;
    if (!job.resumable) {
      this.retryCleanup(jobId);
      const target = win32.join(dir, job.fileName);
      if (!absent(target) || !absent(target + '.aria2')) {
        this.emit({ jobId, type: 'error', outcome: 'failed', reason: 'file already exists', retryable: false });
        return;
      }
      try {
        stage = reserveStage(dir);
      } catch {
        this.emit({ jobId, type: 'error', outcome: 'failed', reason: CANNOT_WRITE, retryable: false });
        return;
      }
    }
    const entry: Tracked = {
      rpc: this.rpc,
      fileName: job.fileName,
      dir,
      gid: null,
      timer: null,
      stop: null,
      settleStop: null,
      polling: false,
      added: Promise.resolve(),
      rateChange: null,
      released: false,
      failures: 0,
      stallShown: false,
      lastDone: job.bytesDone,
      lastTotal: job.bytesTotal,
      stage,
    };
    this.tracked.set(jobId, entry);

    const options: Record<string, string> = {
      dir: stage?.dir ?? entry.dir,
      out: stage ? STAGED_FILE : entry.fileName,
      'max-download-limit': String(ctx.rateLimitBytes ?? 0),
    };
    // A server that ignored the range probe may return the entire file for every split.
    // Override only this job so concurrent range-capable transfers keep the daemon defaults.
    if (!job.resumable) {
      options.split = '1';
      options['max-connection-per-server'] = '1';
      // With the default, a control file left by a pause makes aria2 give up on a server without ranges.
      options['always-resume'] = 'false';
    }
    // Only the keys `referer` and `user-agent`, each when its value is sendable; never `header`, and never the cookies.
    const headers = sendableHeaders(ctx.extras);
    if (headers.referer !== null) options['referer'] = headers.referer;
    if (headers.userAgent !== null) options['user-agent'] = headers.userAgent;

    entry.added = entry.rpc
      .call('aria2.addUri', [[job.url], options])
      .then(
        (gid) => this.onAdd(jobId, entry, gid),
        (error: unknown) => this.onAdd(jobId, entry, null, error),
      );
  }

  stop(jobId: string): Promise<void> {
    const entry = this.tracked.get(jobId);
    if (!entry) return Promise.resolve();
    if (entry.stop) return entry.stop;
    entry.stop = new Promise<void>((resolve, reject) => {
      let settled = false;
      entry.settleStop = (err) => {
        if (settled) return;
        settled = true;
        if (err) reject(err);
        else resolve();
      };
    });
    this.clearTimer(entry);
    void this.runStop(jobId, entry);
    return entry.stop;
  }

  async discard(job: Job): Promise<void> {
    // Not confirmed: the download may still write, so nothing is deleted.
    await this.stop(job.id);
    // A stage never owns the final pair, even after a crash or an older version's download.
    if (!job.resumable) return this.retryCleanup(job.id);
    // Leave partials behind if cleanup could delete another folder's files.
    if (!isFixedDir(job.dir)) return;
    if (job.fileName === null || !stableOutput(job.fileName)) return;
    let listed: string[];
    try {
      listed = readdirSync(job.dir);
    } catch {
      return;
    }
    // Only a verified control file identifies a partial. The payload needs its own proof.
    if (discardLeaf(job.dir, job.fileName + '.aria2', listed)) discardLeaf(job.dir, job.fileName, listed);
  }

  /**
   * Sets the speed limit of one running download (null = none). Resolves true only when aria2
   * answered `aria2.changeOption` without error; false when the job is not tracked, was released,
   * has no gid, or the call failed. Never rejects.
   */
  async setRateLimit(jobId: string, bytesPerSec: number | null): Promise<boolean> {
    const entry = this.tracked.get(jobId);
    if (!entry) return false;
    // Send changes in order so a late older request cannot overwrite a newer cap.
    // A refusal resolves false and releases the next edit just like a confirmation.
    entry.rateChange = (entry.rateChange ?? entry.added).then(async () => {
      if (entry.released || entry.gid === null) return false;
      await entry.rpc.call('aria2.changeOption', [entry.gid, { 'max-download-limit': String(bytesPerSec ?? 0) }]);
      return !entry.released;
    }).catch(() => false);
    return entry.rateChange;
  }

  /**
   * Switches to a new daemon. Precondition: the previous daemon is dead, so every tracked download
   * belongs to a process that no longer exists. Each is released: a pending stop resolves (a dead
   * daemon confirms it), any other download ends with a retryable error. Nothing is re-added.
   */
  attach(daemon: Aria2Daemon): void {
    const old = [...this.tracked];
    this.tracked.clear();
    for (const [, entry] of old) {
      this.clearTimer(entry);
      entry.released = true;
      // Lost daemon: the stage may already hold a complete file.
    }
    this.rpc = daemon.rpc;
    this.daemonAlive = () => daemon.alive();
    // Told only after the switch, so a listener that starts the job again reaches the new daemon.
    for (const [jobId, entry] of old) {
      if (entry.stop) entry.settleStop?.(null);
      else this.emit({ jobId, type: 'error', outcome: 'failed', reason: SERVICE_STOPPED, retryable: true });
    }
  }

  private onAdd(jobId: string, entry: Tracked, gid: unknown, error?: unknown): void {
    if (entry.released) return;
    if (typeof gid === 'string' && /^[0-9a-f]{16}$/iu.test(gid) && gid !== '0000000000000000') {
      entry.gid = gid;
    } else {
      // A missing reply can follow a successful add. Only a definite refusal or exit rules out a writer.
      const refused = error instanceof Aria2RpcError && Number.isSafeInteger(error.code) && error.message.trim();
      if (refused || !this.daemonAlive()) {
        if (refused) this.cleanup(jobId, entry);
        const reason = refused ? error.message : SERVICE_NOT_RUNNING;
        return this.finish(jobId, entry, { jobId, type: 'error', outcome: 'failed', reason, retryable: true });
      }
    }
    // A pending stop takes over from here and restarts the watch if it fails.
    if (entry.stop) return;
    this.startPolling(jobId, entry);
    void this.poll(jobId, entry);
  }

  private async runStop(jobId: string, entry: Tracked): Promise<void> {
    await entry.added;
    if (entry.released) return this.confirmStop(jobId, entry);
    if (entry.gid === null) {
      if (!this.daemonAlive()) return this.confirmStop(jobId, entry);
      return this.rejectStop(jobId, entry);
    }
    const gid = entry.gid;
    // The partial file and its .aria2 control file stay, so a later start continues.
    try {
      await entry.rpc.call('aria2.forcePause', [gid]);
    } catch {
      // Its outcome is ignored: only the answer to remove decides.
    }
    if (entry.released) return this.confirmStop(jobId, entry);
    try {
      await entry.rpc.call('aria2.remove', [gid]);
    } catch (e) {
      if (entry.released) return;
      // A refused remove can mean the transfer completed between polls. Keep the stage and
      // resume polling for its final result. A dead daemon proves only that writing stopped.
      if (!this.daemonAlive() || (!entry.stage && e instanceof Aria2RpcError)) return this.confirmStop(jobId, entry);
      if (entry.stage && e instanceof Aria2RpcError) {
        const result = await entry.rpc.call('aria2.tellStatus', [gid, STATUS_KEYS]).catch(() => null);
        if (entry.released) return;
        if (isRecord(result)) {
          if (result['status'] === 'complete') return this.completeStage(jobId, entry, entry.stage, result);
          if (result['status'] === 'removed' || result['status'] === 'error') return this.confirmStop(jobId, entry, true);
        }
      }
      return this.rejectStop(jobId, entry);
    }
    if (!entry.released) this.confirmStop(jobId, entry, true);
  }

  /** A proven completion wins a simultaneous Pause, Cancel or Quit. The queue sees it before the stop settles. */
  private completeStage(jobId: string, entry: Tracked, stage: Stage, result: Record<string, unknown>): void {
    if (entry.released || this.tracked.get(jobId) !== entry) return;
    const settle = entry.settleStop;
    entry.stop = null;
    entry.settleStop = null;
    void entry.rpc.call('aria2.removeDownloadResult', [entry.gid]).catch(() => undefined);
    const published = publish(stage, entry.dir, entry.fileName, result['completedLength'], result['totalLength']);
    this.finish(jobId, entry, typeof published === 'number'
      ? { jobId, type: 'done', fileName: entry.fileName, actualHeight: null, finalBytes: published }
      : { jobId, type: 'error', outcome: 'failed', reason: published, retryable: false });
    settle?.(new Error(STOP_FAILED));
  }

  private rejectStop(jobId: string, entry: Tracked): void {
    // Not confirmed: the download may still run, so it stays ours and is watched again.
    const settle = entry.settleStop;
    entry.stop = null;
    entry.settleStop = null;
    this.startPolling(jobId, entry);
    settle?.(new Error(STOP_FAILED));
  }

  private confirmStop(jobId: string, entry: Tracked, removed = false): void {
    this.clearTimer(entry);
    entry.released = true;
    if (this.tracked.get(jobId) === entry) this.tracked.delete(jobId);
    if (removed && entry.stage && !dropStage(entry.stage)) {
      void this.settleAfterDrop(jobId, entry, entry.stage);
    } else entry.settleStop?.(null);
  }

  /** A locked file can outlive remove. Retry this attempt only, never a replacement download. */
  private async settleAfterDrop(jobId: string, entry: Tracked, stage: Stage): Promise<void> {
    for (let tries = 1; tries < DROP_TRIES; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, DROP_RETRY_MS));
      if (dropStage(stage)) return entry.settleStop?.(null);
    }
    if (!this.tracked.has(jobId)) this.partials.set(jobId, stage);
    entry.settleStop?.(null);
  }

  private cleanup(jobId: string, entry: Tracked): void {
    if (entry.stage && !dropStage(entry.stage)) this.partials.set(jobId, entry.stage);
  }

  private retryCleanup(jobId: string): void {
    const stage = this.partials.get(jobId);
    if (stage && dropStage(stage)) this.partials.delete(jobId);
  }

  private startPolling(jobId: string, entry: Tracked): void {
    if (entry.timer) return;
    entry.timer = setInterval(() => void this.poll(jobId, entry), this.pollMs);
  }

  /** The entry may still act and emit: not released, no stop pending, still the tracked one. */
  private owns(jobId: string, entry: Tracked): boolean {
    return !entry.released && entry.stop === null && this.tracked.get(jobId) === entry;
  }

  private showStall(jobId: string, entry: Tracked): void {
    if (entry.stallShown) return;
    entry.stallShown = true;
    this.emit({ jobId, type: 'progress', bytesDone: entry.lastDone, bytesTotal: entry.lastTotal, speed: 0, eta: null });
  }

  private async poll(jobId: string, entry: Tracked): Promise<void> {
    // One poll at a time per entry: a tick that finds one in flight is skipped.
    if (entry.polling || !this.owns(jobId, entry)) return;
    if (entry.gid === null) {
      // No handle to query or remove. Observe only the process that received the add.
      if (this.daemonAlive()) return this.showStall(jobId, entry);
      return this.finish(jobId, entry, { jobId, type: 'error', outcome: 'failed', reason: SERVICE_STOPPED, retryable: true });
    }
    entry.polling = true;
    let st: Record<string, string>;
    try {
      st = (await entry.rpc.call('aria2.tellStatus', [entry.gid, STATUS_KEYS])) as Record<string, string>;
    } catch (e) {
      entry.polling = false;
      if (!this.owns(jobId, entry)) return;
      // Gid gone and daemon gone are told apart only by the error class and daemonAlive().
      if (e instanceof Aria2RpcError) {
        return this.finish(jobId, entry, { jobId, type: 'error', outcome: 'failed', reason: 'download was removed', retryable: true });
      }
      if (!this.daemonAlive()) {
        return this.finish(jobId, entry, { jobId, type: 'error', outcome: 'failed', reason: SERVICE_STOPPED, retryable: true });
      }
      // aria2 runs but does not answer: keep the gid and keep polling; show the stall once per outage.
      entry.failures += 1;
      if (entry.failures >= STALL_AFTER) this.showStall(jobId, entry);
      return;
    }
    entry.polling = false;
    if (entry.stage && isRecord(st) && st['status'] === 'complete') return this.completeStage(jobId, entry, entry.stage, st);
    if (!this.owns(jobId, entry)) return;
    entry.failures = 0;
    entry.stallShown = false;

    const done = Number(st['completedLength'] ?? 0);
    const total = Number(st['totalLength'] ?? 0);
    const speed = Number(st['downloadSpeed'] ?? 0);

    switch (st['status']) {
      case 'active': {
        const bytesTotal = total > 0 ? total : null;
        entry.lastDone = done;
        entry.lastTotal = bytesTotal;
        this.emit({
          jobId,
          type: 'progress',
          bytesDone: done,
          bytesTotal,
          speed,
          eta: total > 0 && speed > 0 ? Math.ceil((total - done) / speed) : null,
        });
        return;
      }
      case 'complete': {
        void entry.rpc.call('aria2.removeDownloadResult', [entry.gid]).catch(() => undefined);
        const fileName = finishedLeaf(entry.dir, entry.fileName);
        return this.finish(jobId, entry, fileName === null
          ? { jobId, type: 'error', outcome: 'failed', reason: 'finished without a file', retryable: false }
          : { jobId, type: 'done', fileName, actualHeight: null });
      }
      case 'error': {
        this.cleanup(jobId, entry);
        const final = FINAL_ERRORS[st['errorCode'] ?? ''];
        void entry.rpc.call('aria2.removeDownloadResult', [entry.gid]).catch(() => undefined);
        return this.finish(jobId, entry, {
          jobId,
          type: 'error',
          outcome: 'failed',
          reason: final ?? (st['errorMessage']?.trim() || 'download failed'),
          retryable: final === undefined,
        });
      }
      case 'removed':
        this.cleanup(jobId, entry);
        return this.finish(jobId, entry, { jobId, type: 'error', outcome: 'failed', reason: 'download was removed', retryable: true });
      default:
        return; // waiting or paused: nothing to report yet
    }
  }

  /** Releases the entry and emits its final event, unless a stop is pending (then the stop decides, silently). */
  private finish(jobId: string, entry: Tracked, ev: EngineEvent): void {
    this.clearTimer(entry);
    if (entry.released || this.tracked.get(jobId) !== entry) return;
    this.tracked.delete(jobId);
    entry.released = true;
    if (entry.stop === null) this.emit(ev);
  }

  private clearTimer(entry: Tracked): void {
    if (entry.timer) clearInterval(entry.timer);
    entry.timer = null;
  }

  private emit(ev: EngineEvent): void {
    for (const l of this.listeners) l(ev);
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function describe(e: unknown): string {
  return e instanceof Error && e.message ? e.message : String(e);
}

/** A JSON-RPC client for aria2. Every call has its own time limit (default 5 s), which covers the answer's body too. */
export function createRpcClient(port: number, secret: string, fetchImpl: typeof fetch = fetch, timeoutMs = 5000): Aria2Rpc {
  let id = 0;
  return {
    async call(method, params, signal) {
      const requestId = String(++id);
      let body: unknown;
      try {
        const res = await fetchImpl(`http://127.0.0.1:${port}/jsonrpc`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params: [`token:${secret}`, ...params] }),
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
        });
        // Parsed whatever the HTTP status: aria2 sends its error member with 400 and others.
        body = JSON.parse(await res.text()) as unknown;
      } catch (e) {
        throw new Aria2TransportError(`aria2 did not answer: ${describe(e)}`);
      }
      if (!isRecord(body)) throw new Aria2TransportError('aria2 answered with something that is not JSON-RPC');
      const error = body['error'];
      if (method === 'aria2.addUri' || method === 'aria2.remove' || method === 'aria2.tellStatus') {
        // A malformed or mismatched reply must never authorize retry, publication or cleanup.
        const hasError = 'error' in body;
        if (body['jsonrpc'] !== '2.0' || body['id'] !== requestId || hasError === ('result' in body) ||
            (hasError && (!isRecord(error) || !Number.isSafeInteger(error['code']) ||
              typeof error['message'] !== 'string' || !error['message'].trim()))) {
          throw new Aria2TransportError('aria2 returned an ambiguous response');
        }
      }
      if (isRecord(error)) {
        const message = typeof error['message'] === 'string' && error['message'] ? error['message'] : 'aria2 error';
        const code = typeof error['code'] === 'number' && Number.isFinite(error['code']) ? error['code'] : null;
        throw new Aria2RpcError(message, code);
      }
      if (!('result' in body)) throw new Aria2TransportError('aria2 answered with something that is not JSON-RPC');
      const result = body['result'];
      if (method === 'aria2.remove' && (typeof result !== 'string' || result !== params[0])) {
        throw new Aria2TransportError('aria2 did not confirm removal of this transfer');
      }
      if (method === 'aria2.tellStatus' &&
          (!isRecord(result) || typeof result['gid'] !== 'string' || result['gid'] !== params[0] ||
           typeof result['status'] !== 'string' || !Object.values(result).every(value => typeof value === 'string'))) {
        throw new Aria2TransportError('aria2 did not return a status for this transfer');
      }
      return result;
    },
  };
}

/** Wraps a started aria2 process: whether it lives, who hears of an exit nobody asked for, and how to stop it. */
export function daemonHandle(child: ChildProcess, rpc: Aria2Rpc): Aria2Daemon {
  let exited = child.exitCode !== null || child.signalCode !== null;
  let asked = false;
  const listeners: (() => void)[] = [];
  child.once('exit', () => {
    exited = true;
    const toTell = listeners.splice(0);
    if (asked) return;
    for (const l of toTell) l();
  });
  return {
    rpc,
    alive: () => !exited,
    onExit(cb) {
      if (!exited) listeners.push(cb);
    },
    async stop() {
      // Marked first: aria2 may exit while it answers shutdown.
      asked = true;
      try {
        await rpc.call('aria2.shutdown', []);
      } catch {
        // not answering any more
      }
      child.kill();
    },
  };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

/**
 * aria2 does plain HTTP(S) downloads only: a link that answers with a .torrent or a metalink is
 * saved as that file, never followed, so no peer-to-peer traffic, listening port or seeding.
 */
export const ARIA2_PLAIN_HTTP_ARGS: readonly string[] = [
  '--follow-torrent=false',
  '--follow-metalink=false',
  '--enable-dht=false',
  '--enable-dht6=false',
  '--bt-enable-lpd=false',
  '--enable-peer-exchange=false',
  '--seed-time=0',
];

/** The aria2 daemon command line: RPC on this machine only, with a per-run secret. */
export function aria2DaemonArgs(port: number, secret: string): string[] {
  return [
    '--enable-rpc',
    '--rpc-listen-all=false',
    `--rpc-listen-port=${port}`,
    `--rpc-secret=${secret}`,
    ...ARIA2_PLAIN_HTTP_ARGS,
    // A direct link can pass inspection but reject the generic aria2 agent.
    // Identify the app by default. Explicit per-job browser context still takes precedence.
    '--user-agent=Fetchly/0.1',
    '--continue=true',
    // The .aria2 control file records which bytes are on disk. aria2 saves it on a clean stop
    // and otherwise only every this many seconds (default 60): an aria2 that is ended (Task
    // Manager, a crash) loses everything since the last save, and the restarted download
    // begins again from there. Every second loses at most about a second.
    '--auto-save-interval=1',
    '--max-connection-per-server=8',
    '--split=8',
    '--min-split-size=1M',
    '--auto-file-renaming=false',
    '--allow-overwrite=false',
    '--max-tries=3',
    '--retry-wait=5',
    '--quiet=true',
  ];
}

/** Starts the aria2 daemon, reachable only from this machine and only with a per-run secret. */
export async function startAria2(exePath: string, dataDir: string, signal?: AbortSignal): Promise<Aria2Daemon> {
  signal?.throwIfAborted();
  mkdirSync(dataDir, { recursive: true });
  const port = await freePort();
  signal?.throwIfAborted();
  const secret = randomBytes(16).toString('hex');
  const child = spawn(exePath, aria2DaemonArgs(port, secret), { windowsHide: true, stdio: 'ignore', cwd: dataDir });
  const closed = new Promise<void>(resolve => child.once('close', () => resolve()));
  let spawnError: Error | null = null;
  child.on('error', (e) => (spawnError = e));

  const rpc = createRpcClient(port, secret);
  const daemon = daemonHandle(child, rpc);
  try {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (spawnError) throw new Error('aria2 is not installed');
      try {
        await rpc.call('aria2.getVersion', [], signal);
      } catch {
        await delay(250, undefined, { signal });
        continue;
      }
      signal?.throwIfAborted();
      return daemon;
    }
    throw new Error('aria2 did not start');
  } catch (error) {
    // No downloads have been admitted yet. A startup RPC cannot be relied on for shutdown.
    if (daemon.alive() && !spawnError) child.kill();
    await closed;
    throw error;
  }
}
