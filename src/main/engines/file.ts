import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { discardLeaf, finishedLeaf, ownedLeaf } from '../ownedLeaf';
import { closeSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, rmdirSync, rmSync, type BigIntStats } from 'node:fs';
import { createServer } from 'node:net';
import { win32 } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Job } from '../../shared/types';
import { CANNOT_WRITE } from '../appReason';
import { moveStagedFile, supportsStageMove } from './stagePublish';
import { isStableLeaf } from '../naming';
import {
  CONTROL, PAYLOAD, dropEmpty, dropPrivate, freeLeaf, markReady, openPrivate, PrivateFileHeld, privateFolder, privateSize, publishReady,
  readReady, removePrivate, startOver, type ReadyFile,
} from '../privateFolder';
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
  /** Asks aria2 to shut down for at most `graceMs` (never more than a second), then ends the process. 0 ends it at once. */
  stop(graceMs?: number): Promise<void>;
}

export interface FileEngineOptions {
  /** Record ownership before addUri. A registration failure refuses the transfer. */
  stageChanged?: (jobId: string, stage: StageIdentity, state: 'started' | 'recover' | 'complete' | 'released', fileName?: string) => void;
  /** Offer explicit recovery choices after a confirmed non-resumable Cancel. */
  reviewDiscarded?: (jobId: string) => Promise<void>;
  /** Whether another job holds this final path. Default: none does. */
  reserved?: (path: string, jobId: string) => boolean;
  /** Poll period in ms. Default 500. */
  pollMs?: number;
  /** false = the aria2 process is gone. Default: always alive. */
  daemonAlive?: () => boolean;
}

const NAME_TAKEN = 'file already exists';
/** aria2 exit/error codes that retrying cannot fix, with the reason shown to the user. */
const FINAL_ERRORS: Record<string, string> = {
  '3': 'file not found on server',
  '9': 'disk full',
  '13': NAME_TAKEN,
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
const REVIEW_SAVED_FILES = 'review saved files';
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
  /** The private folder of a resumable download. It outlives the attempt; only Cancel and Remove delete it. */
  folder: string | null;
  /** This attempt began with a control file that nothing held open, so an immediate failure can mean that it is damaged. */
  controlFree: boolean;
  /** A verified completion is being published. It owns the job until the final event. */
  publishing: boolean;
}

export interface StageIdentity {
  dir: string;
  directory: BigIntStats;
  payload: BigIntStats;
}

interface Stage extends StageIdentity {
  move: boolean;
  probe: boolean;
  unlinked: boolean;
  verified: BigIntStats | null;
}

export const STAGED_FILE = 'payload.part';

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
function reserveStage(parent: string, cleanup: (stage: Stage) => void): Stage {
  mkdirSync(parent, { recursive: true });
  // Keep 96 random bits while leaving room for aria2's control suffix on long Windows paths.
  const dir = win32.join(parent, '.fetchly-' + randomBytes(12).toString('base64url'));
  mkdirSync(dir);
  let stage: Stage | undefined;
  let directory: BigIntStats | undefined;
  try {
    directory = lstatSync(dir, { bigint: true });
    if (!directory.isDirectory() || !directory.dev || !directory.ino) throw new Error(CANNOT_WRITE);
    const source = win32.join(dir, STAGED_FILE);
    const fd = openSync(source, 'wx');
    try {
      const payload = fstatSync(fd, { bigint: true });
      if (!payload.isFile() || !payload.dev || !payload.ino) throw new Error(CANNOT_WRITE);
      stage = { dir, directory, payload, move: false, probe: false, unlinked: false, verified: null };
    } finally {
      closeSync(fd);
    }
    const probe = win32.join(dir, 'link-check');
    try {
      linkSync(source, probe);
    } catch (error) {
      if (!supportsStageMove(error) || !absent(probe)) throw error;
      stage.move = true;
      return stage;
    }
    stage.probe = true;
    if (!sameEntry(stage.payload, lstatSync(probe, { bigint: true }))) throw new Error(CANNOT_WRITE);
    rmSync(probe);
    stage.probe = false;
    return stage;
  } catch (error) {
    if (stage) cleanup(stage);
    else if (directory) {
      try {
        if (ownsDirectory({ dir, directory })) rmdirSync(dir);
      } catch { /* never remove unverified contents */ }
    }
    throw error;
  }
}

function ownsDirectory(stage: Pick<StageIdentity, 'dir' | 'directory'>): boolean {
  const directory = lstatSync(stage.dir, { bigint: true });
  return directory.isDirectory() && sameEntry(directory, stage.directory);
}

function ownsStage(stage: Stage): boolean {
  if (!ownsDirectory(stage)) return false;
  const payload = lstatSync(win32.join(stage.dir, STAGED_FILE), { bigint: true });
  return payload.isFile() && sameEntry(payload, stage.payload);
}

/** Only after a proven stop or completion with a verified payload. */
function dropControl(stage: Stage): boolean {
  const control = STAGED_FILE + '.aria2';
  discardLeaf(stage.dir, control, readdirSync(stage.dir));
  return absent(win32.join(stage.dir, control));
}

/** Neither a replacement nor a failed identity check authorizes any deletion. Never sweep a directory. */
function dropStage(stage: Stage, registered = true): boolean {
  try {
    if (absent(stage.dir) || !ownsDirectory(stage)) return true;
    const source = win32.join(stage.dir, STAGED_FILE);
    if (!stage.unlinked && !absent(source)) {
      if (!ownsStage(stage)) return true;
      if (stage.probe) {
        const probe = win32.join(stage.dir, 'link-check');
        if (!absent(probe) && sameEntry(stage.payload, lstatSync(probe, { bigint: true }))) rmSync(probe);
        stage.probe = false;
      }
      // Before registration there cannot be a control file from our daemon.
      if (registered && !dropControl(stage)) return false;
      rmSync(source);
    }
    // A retry after an unsuccessful rmdir may only remove the same empty directory.
    stage.unlinked = true;
    if (ownsDirectory(stage) && !readdirSync(stage.dir).length) rmdirSync(stage.dir);
    return true;
  } catch {
    return false;
  }
}

/** A failed move can take time. Only offer the bytes that passed the completion checks. */
function stillComplete(stage: Stage): boolean {
  try {
    if (!stage.verified || !ownsDirectory(stage)) return false;
    const current = lstatSync(win32.join(stage.dir, STAGED_FILE), { bigint: true });
    return current.isFile() && sameEntry(stage.payload, current) && current.size === stage.verified.size &&
      current.mtimeNs === stage.verified.mtimeNs;
  } catch {
    return false;
  }
}

/** The final counters of a completed transfer: whole numbers, each zero (not counted) or the size on disk. */
function countersAllow(size: bigint, ...counters: unknown[]): boolean {
  return counters.every(count => typeof count === 'string' && /^[0-9]+$/u.test(count) &&
    Number.isSafeInteger(Number(count)) && (BigInt(count) === 0n || BigInt(count) === size));
}

/** aria2 answers "GID 0123456789abcdef is not found". Other refusals say nothing about the transfer. */
function unknownGid(error: unknown, gid: string): boolean {
  return error instanceof Aria2RpcError && error.message.trim().toLowerCase() === `gid ${gid.toLowerCase()} is not found`;
}

/** Publish without replacing any prior destination. Preserve an unconfirmed result for recovery. */
async function publish(stage: Stage, dir: string, name: string, done: unknown, total: unknown): Promise<string | number> {
  const target = win32.join(dir, name);
  try {
    if (!ownsStage(stage) || finishedLeaf(stage.dir, STAGED_FILE) !== STAGED_FILE) return 'finished without a file';
    const source = win32.join(stage.dir, STAGED_FILE);
    const current = lstatSync(source, { bigint: true });
    if (!current.isFile() || !sameEntry(stage.payload, current)) return 'finished without a file';
    const { size } = current;
    // Chunked transfers can end with both counters still at zero.
    if (size > BigInt(Number.MAX_SAFE_INTEGER)) return 'finished without a file';
    if (!countersAllow(size, done, total)) return 'finished without a file';
    stage.verified = current;
    const free = () => absent(target) && absent(target + '.aria2');
    if (!free()) return NAME_TAKEN;
    if (stage.move) {
      // The move consumes the payload that proves ownership of its sidecar.
      if (!dropControl(stage)) return CANNOT_WRITE;
      await moveStagedFile(source, target, () => stillComplete(stage) && free());
      stage.unlinked = true;
    } else {
      linkSync(source, target);
      if (!sameEntry(stage.payload, lstatSync(target, { bigint: true }))) return 'finished without a file';
    }
    if (finishedLeaf(dir, name) !== name) return 'finished without a file';
    return Number(size);
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === 'EEXIST' ? NAME_TAKEN : CANNOT_WRITE;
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

/**
 * Whether aria2 can resume here. It allocates the whole file first, and trusts the control file: beside a payload that
 * was cut, or emptied, it reports missing bytes as complete. So the control file only stays beside a payload of the
 * expected size. aria2 does not allocate files under 5 MiB: a small unfinished one can start again.
 */
function keepControl(folder: string, files: readonly string[], total: number | null): boolean {
  if (!files.includes(CONTROL)) return false;
  if (total !== null && total > 0 && files.includes(PAYLOAD) && privateSize(folder, PAYLOAD) === total) return true;
  removePrivate(folder, CONTROL);
  return false;
}

/** Whether nothing holds the control file open: a file that is merely locked is not a damaged one. */
function controlIsFree(folder: string): boolean {
  try {
    closeSync(openSync(win32.join(folder, CONTROL), 'r+'));
    return true;
  } catch {
    return false;
  }
}

function incomplete(jobId: string) {
  return { jobId, type: 'error', outcome: 'failed', reason: 'finished without a file', retryable: false } as const;
}

export class FileEngine implements Engine {
  private readonly tracked = new Map<string, Tracked>();
  private readonly listeners: EngineListener[] = [];
  private readonly pollMs: number;
  private daemonAlive: () => boolean;
  /** By job id: partials that could not be deleted yet. Kept for this session only. */
  private readonly partials = new Map<string, Set<Stage>>();
  /** Jobs whose last attempt gave up at once on its control file. */
  private readonly unreadable = new Set<string>();
  private readonly stageChanged: FileEngineOptions['stageChanged'];
  private readonly reviewDiscarded: FileEngineOptions['reviewDiscarded'];
  private readonly reserved: (path: string, jobId: string) => boolean;

  constructor(
    private rpc: Aria2Rpc,
    opts: FileEngineOptions = {},
  ) {
    this.stageChanged = opts.stageChanged;
    this.reviewDiscarded = opts.reviewDiscarded;
    this.reserved = opts.reserved ?? (() => false);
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
    if (!isFixedDir(job.dir) || !stableOutput(job.fileName) || (!job.resumable && !canWriteOutput(dir, job.fileName))) {
      this.emit({ jobId, type: 'error', outcome: 'failed', reason: CANNOT_WRITE, retryable: false });
      return;
    }
    let stage: Stage | null = null;
    let folder: string | null = null;
    let ready: ReadyFile[] | null = null;
    let hadControl = false;
    let controlFree = false;
    let fileName = job.fileName;
    if (job.resumable) {
      folder = privateFolder(job);
      try {
        const files = openPrivate(folder);
        ready = readReady(folder);
        if (!ready) hadControl = keepControl(folder, files, job.bytesTotal);
        controlFree = hadControl && controlIsFree(folder);
      } catch (error) {
        this.emit({ jobId, type: 'error', outcome: 'failed', reason: CANNOT_WRITE, retryable: error instanceof PrivateFileHeld });
        return;
      }
    } else {
      // Without a daemon nothing can be written, so there is no staged file to keep for review.
      if (!this.daemonAlive()) {
        this.emit({ jobId, type: 'error', outcome: 'failed', reason: SERVICE_NOT_RUNNING, retryable: true });
        return;
      }
      this.retryCleanup(jobId);
      try {
        // The stage record holds this name, so it cannot change later.
        fileName = freeLeaf(dir, fileName, this.reservedFor(jobId));
        stage = reserveStage(dir, failed => { void this.cleanup(jobId, failed, false); });
        this.stageChanged?.(jobId, stage, 'started', fileName);
        // The row takes the name now, so no download that is added meanwhile gets it too.
        if (fileName !== job.fileName) this.emit({ jobId, type: 'named', fileName });
      } catch (error) {
        if (stage) void this.cleanup(jobId, stage, false);
        const reason = stage && error instanceof Error && error.message === REVIEW_SAVED_FILES ? REVIEW_SAVED_FILES : CANNOT_WRITE;
        this.emit({ jobId, type: 'error', outcome: 'failed', reason, retryable: false });
        return;
      }
    }
    const entry: Tracked = {
      rpc: this.rpc,
      fileName,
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
      // Without a control file aria2 starts from zero, whatever an earlier run reported.
      lastDone: folder && !hadControl ? 0 : job.bytesDone,
      lastTotal: job.bytesTotal,
      stage,
      folder,
      controlFree,
      publishing: false,
    };
    this.tracked.set(jobId, entry);
    // Finished before a crash or a failed publication: nothing is downloaded again.
    if (folder && ready) {
      entry.publishing = true;
      void this.publishFolder(jobId, entry, folder, ready);
      return;
    }

    const options: Record<string, string> = {
      dir: stage?.dir ?? folder ?? entry.dir,
      out: folder ? PAYLOAD : STAGED_FILE,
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
    // Data without a control file proves nothing, so aria2 must write over it in the private folder. The daemon's
    // --continue would report a file of the right size as complete. A control file still resumes without it.
    if (folder) {
      options['continue'] = 'false';
      options['allow-overwrite'] = 'true';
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
    if (!entry.publishing) void this.runStop(jobId, entry);
    return entry.stop;
  }

  async discard(job: Job): Promise<void> {
    // Not confirmed: the download may still write, so nothing is deleted.
    await this.stop(job.id);
    // A stage never owns the final pair, even after a crash or an older version's download.
    if (!job.resumable) {
      this.retryCleanup(job.id);
      try { await this.reviewDiscarded?.(job.id); } catch { /* A failed review leaves uncertain files alone. */ }
      return;
    }
    this.unreadable.delete(job.id);
    await dropPrivate(privateFolder(job));
  }

  /** The queue saved this job as done: its private folder is no longer needed. */
  settled(job: Job): void {
    if (job.resumable) void dropPrivate(privateFolder(job));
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
      if (entry.released || entry.publishing || entry.gid === null) return false;
      await entry.rpc.call('aria2.changeOption', [entry.gid, { 'max-download-limit': String(bytesPerSec ?? 0) }]);
      return !entry.released;
    }).catch(() => false);
    return entry.rateChange;
  }

  /**
   * Switches to a new daemon. Precondition: the previous daemon is dead, so every tracked download
   * belongs to a process that no longer exists. Each is released: a pending stop resolves (a dead
   * daemon confirms it). Journalled stages need review before retry. Nothing is re-added.
   */
  attach(daemon: Aria2Daemon): void {
    // A completed transfer no longer depends on the original daemon.
    const old = [...this.tracked].filter(([, entry]) => !entry.publishing);
    for (const [jobId, entry] of old) {
      this.tracked.delete(jobId);
      this.clearTimer(entry);
      entry.released = true;
      // Lost daemon: the stage may already hold a complete file.
      if (entry.stage) this.report(jobId, entry.stage, 'recover');
    }
    this.rpc = daemon.rpc;
    this.daemonAlive = () => daemon.alive();
    // Told only after the switch, so a listener that starts the job again reaches the new daemon.
    for (const [jobId, entry] of old) {
      if (entry.stop) entry.settleStop?.(null);
      else this.emit(this.daemonFailure(jobId, entry));
    }
  }

  private daemonFailure(jobId: string, entry: Tracked, reason = SERVICE_STOPPED): EngineEvent {
    const held = entry.stage !== null && this.stageChanged !== undefined;
    return { jobId, type: 'error', outcome: 'failed', reason: held ? REVIEW_SAVED_FILES : reason, retryable: !held };
  }

  private onAdd(jobId: string, entry: Tracked, gid: unknown, error?: unknown): void {
    if (entry.released) return;
    if (typeof gid === 'string' && /^[0-9a-f]{16}$/iu.test(gid) && gid !== '0000000000000000') {
      entry.gid = gid;
    } else {
      // A missing reply can follow a successful add. Only a definite refusal or exit rules out a writer.
      const refused = error instanceof Aria2RpcError && Number.isSafeInteger(error.code) && error.message.trim();
      if (refused || !this.daemonAlive()) {
        if (entry.stage) {
          if (refused) void this.cleanup(jobId, entry.stage);
          else this.report(jobId, entry.stage, 'recover');
        }
        return this.finish(jobId, entry, refused
          ? { jobId, type: 'error', outcome: 'failed', reason: error.message, retryable: true }
          : this.daemonFailure(jobId, entry, SERVICE_NOT_RUNNING));
      }
    }
    // A pending stop takes over from here and restarts the watch if it fails.
    if (entry.stop) return;
    this.startPolling(jobId, entry);
    void this.poll(jobId, entry);
  }

  private async runStop(jobId: string, entry: Tracked): Promise<void> {
    await entry.added;
    if (entry.publishing) return;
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
    if (entry.publishing) return;
    if (entry.released) return this.confirmStop(jobId, entry);
    try {
      await entry.rpc.call('aria2.remove', [gid]);
    } catch (e) {
      if (entry.released || entry.publishing) return;
      // A refused remove can mean the transfer completed between polls. Keep the stage and
      // resume polling for its final result. A dead daemon proves only that writing stopped.
      if (!this.daemonAlive()) return this.confirmStop(jobId, entry);
      if (e instanceof Aria2RpcError) {
        let forgotten = false;
        const result = await entry.rpc.call('aria2.tellStatus', [gid, STATUS_KEYS]).catch((error: unknown) => {
          forgotten = unknownGid(error, gid);
          return null;
        });
        if (entry.released || entry.publishing) return;
        const status = isRecord(result) ? result['status'] : null;
        if (isRecord(result) && status === 'complete') {
          return this.complete(jobId, entry, result);
        }
        if (status === 'removed' || status === 'error') return this.confirmStop(jobId, entry, true);
        // Without a stage to protect, a download that aria2 no longer knows has stopped.
        if (forgotten && !entry.stage) return this.confirmStop(jobId, entry);
        // aria2 can end while it is asked, which proves that writing stopped.
        if (!this.daemonAlive()) return this.confirmStop(jobId, entry);
      }
      return this.rejectStop(jobId, entry);
    }
    if (!entry.released && !entry.publishing) this.confirmStop(jobId, entry, true);
  }

  /** A proven completion wins a simultaneous Pause, Cancel or Quit. The queue sees it before the stop settles. */
  private async completeStage(jobId: string, entry: Tracked, stage: Stage, result: Record<string, unknown>): Promise<void> {
    if (entry.released || entry.publishing || this.tracked.get(jobId) !== entry) return;
    entry.publishing = true;
    this.clearTimer(entry);
    void entry.rpc.call('aria2.removeDownloadResult', [entry.gid]).catch(() => undefined);
    const published = await publish(stage, entry.dir, entry.fileName, result['completedLength'], result['totalLength']);
    if (typeof published === 'number') void this.cleanup(jobId, stage);
    else this.report(jobId, stage, stillComplete(stage) ? 'complete' : 'recover');
    this.settleCompleted(jobId, entry, typeof published === 'number'
      ? { jobId, type: 'done', fileName: entry.fileName, actualHeight: null, finalBytes: published }
      : { jobId, type: 'error', outcome: 'failed', reason: published, retryable: false });
  }

  private async complete(jobId: string, entry: Tracked, result: Record<string, unknown>): Promise<void> {
    if (entry.stage) return this.completeStage(jobId, entry, entry.stage, result);
    const { folder } = entry;
    if (!folder || entry.released || entry.publishing || this.tracked.get(jobId) !== entry) return;
    entry.publishing = true;
    this.clearTimer(entry);
    void entry.rpc.call('aria2.removeDownloadResult', [entry.gid]).catch(() => undefined);
    const bytes = privateSize(folder, PAYLOAD);
    if (bytes === null || !countersAllow(BigInt(bytes), result['completedLength'], result['totalLength'])) {
      return this.settleCompleted(jobId, entry, incomplete(jobId));
    }
    const rest = win32.extname(entry.fileName);
    let ready: ReadyFile[];
    try {
      ready = await markReady(folder, win32.basename(entry.fileName, rest), [{ from: PAYLOAD, rest }], this.reservedFor(jobId));
    } catch {
      return this.settleCompleted(jobId, entry, { jobId, type: 'error', outcome: 'failed', reason: CANNOT_WRITE, retryable: false });
    }
    await this.publishFolder(jobId, entry, folder, ready);
  }

  /** Never downloads again what is complete. Data that is gone or changed starts from zero. */
  private async publishFolder(jobId: string, entry: Tracked, folder: string, ready: readonly ReadyFile[]): Promise<void> {
    let result: EngineEvent;
    try {
      // Told after the queue has finished starting its jobs.
      await Promise.resolve();
      const saved = await publishReady(folder, ready, this.reservedFor(jobId));
      if (saved) result = { jobId, type: 'done', fileName: saved.name, actualHeight: null, finalBytes: saved.bytes };
      else {
        startOver(folder);
        result = { ...incomplete(jobId), retryable: true };
      }
    } catch {
      // Publishing again never writes over a file, and never downloads one again.
      result = { jobId, type: 'error', outcome: 'failed', reason: CANNOT_WRITE, retryable: true };
    }
    this.settleCompleted(jobId, entry, result);
  }

  private reservedFor(jobId: string): (path: string) => boolean {
    return path => this.reserved(path, jobId);
  }

  /** Emits the result first, then tells a pending stop that the transfer had already ended. */
  private settleCompleted(jobId: string, entry: Tracked, result: EngineEvent): void {
    const settle = entry.settleStop;
    entry.stop = null;
    entry.settleStop = null;
    this.finish(jobId, entry, result);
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
    const alreadyReleased = entry.released;
    entry.released = true;
    if (this.tracked.get(jobId) === entry) this.tracked.delete(jobId);
    if (!alreadyReleased && entry.stage) {
      if (removed) {
        void this.cleanup(jobId, entry.stage).then(() => entry.settleStop?.(null));
        return;
      }
      this.report(jobId, entry.stage, 'recover');
    }
    entry.settleStop?.(null);
  }

  /** Journal errors after admission must never prevent the terminal event or a pending stop. */
  private report(jobId: string, stage: Stage, state: 'released' | 'recover' | 'complete'): void {
    try { this.stageChanged?.(jobId, stage, state); } catch { /* The startup record remains recoverable. */ }
  }

  /** Only cleanup authorized at a known terminal state is retried. Never scan other attempts. */
  private async cleanup(jobId: string, stage: Stage, registered = true): Promise<void> {
    if (dropStage(stage, registered)) {
      if (registered) this.report(jobId, stage, 'released');
      return;
    }
    const pending = this.partials.get(jobId) ?? new Set<Stage>();
    if (registered) {
      pending.add(stage);
      this.partials.set(jobId, pending);
    }
    for (let tries = 1; tries < DROP_TRIES; tries += 1) {
      await delay(DROP_RETRY_MS);
      if (registered && !pending.has(stage)) return;
      if (dropStage(stage, registered)) {
        if (registered) this.forget(jobId, pending, stage);
        return;
      }
    }
    if (registered) this.report(jobId, stage, 'recover');
  }

  private forget(jobId: string, pending: Set<Stage>, stage: Stage): void {
    pending.delete(stage);
    if (!pending.size) this.partials.delete(jobId);
    this.report(jobId, stage, 'released');
  }

  private retryCleanup(jobId: string): void {
    const pending = this.partials.get(jobId);
    if (!pending) return;
    for (const stage of pending) {
      if (dropStage(stage)) this.forget(jobId, pending, stage);
    }
  }

  private startPolling(jobId: string, entry: Tracked): void {
    if (entry.timer) return;
    entry.timer = setInterval(() => void this.poll(jobId, entry), this.pollMs);
  }

  /** The entry may still act and emit: not released, no stop pending, still the tracked one. */
  private owns(jobId: string, entry: Tracked): boolean {
    return !entry.released && !entry.publishing && entry.stop === null && this.tracked.get(jobId) === entry;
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
      if (entry.stage) this.report(jobId, entry.stage, 'recover');
      return this.finish(jobId, entry, this.daemonFailure(jobId, entry));
    }
    entry.polling = true;
    let st: Record<string, string>;
    try {
      st = (await entry.rpc.call('aria2.tellStatus', [entry.gid, STATUS_KEYS])) as Record<string, string>;
    } catch (e) {
      entry.polling = false;
      if (!this.owns(jobId, entry)) return;
      // Even an unknown download does not prove that aria2 has stopped writing the private file.
      // Keep polling staged transfers until a terminal status or the original daemon's exit.
      if (!entry.stage && unknownGid(e, entry.gid)) {
        return this.finish(jobId, entry, { jobId, type: 'error', outcome: 'failed', reason: 'download was removed', retryable: true });
      }
      if (!this.daemonAlive()) {
        if (entry.stage) this.report(jobId, entry.stage, 'recover');
        return this.finish(jobId, entry, this.daemonFailure(jobId, entry));
      }
      // aria2 runs but does not answer: keep the gid and keep polling; show the stall once per outage.
      entry.failures += 1;
      if (entry.failures >= STALL_AFTER) this.showStall(jobId, entry);
      return;
    }
    entry.polling = false;
    // Before the check below: a completion already received wins a stop that is still waiting for its answer.
    if (isRecord(st) && st['status'] === 'complete') {
      return this.complete(jobId, entry, st);
    }
    if (!this.owns(jobId, entry)) return;
    entry.failures = 0;
    entry.stallShown = false;

    const done = Number(st['completedLength'] ?? 0);
    const total = Number(st['totalLength'] ?? 0);
    const speed = Number(st['downloadSpeed'] ?? 0);

    switch (st['status']) {
      case 'active': {
        const bytesTotal = total > 0 ? total : null;
        if (done > 0) this.unreadable.delete(jobId);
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
      case 'error': {
        if (entry.stage) void this.cleanup(jobId, entry.stage);
        // aria2 gives up at once on a control file it cannot read, damaged or only locked. After a second time in a row
        // the next attempt starts from zero without it.
        if (entry.folder && entry.controlFree && done === 0 && st['errorCode'] === '1') {
          if (!this.unreadable.delete(jobId)) this.unreadable.add(jobId);
          else if (controlIsFree(entry.folder)) {
            try { removePrivate(entry.folder, CONTROL); } catch { /* Two more failures try again. */ }
          }
        } else this.unreadable.delete(jobId);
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
        if (entry.stage) void this.cleanup(jobId, entry.stage);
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
    if (entry.folder) dropEmpty(entry.folder);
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

/** Quit has 5 s in all, so a silent aria2 is killed well before an ordinary call would give up. */
const SHUTDOWN_ANSWER_MS = 1000;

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
    async stop(graceMs = SHUTDOWN_ANSWER_MS) {
      // Marked first: aria2 may exit while it answers shutdown.
      asked = true;
      if (exited) return;
      if (graceMs > 0) try {
        await Promise.race([rpc.call('aria2.shutdown', []), delay(Math.min(graceMs, SHUTDOWN_ANSWER_MS), undefined, { ref: false })]);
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
