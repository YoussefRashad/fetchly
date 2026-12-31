import { randomUUID } from 'node:crypto';
import { NotRegularFile, ownedLeaf } from '../ownedLeaf';
import { existsSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { extname, join, win32 } from 'node:path';
import { ERROR_TEXT, NOT_REGULAR_FILE, SAVE_FAILED_PREFIX } from '../../shared/errors';
import { scheduleStatus } from '../../shared/speedWindow';
import type { AddRequest, Group, GroupVerb, Job, JobVerb, Result, Settings, Snapshot } from '../../shared/types';
import { ExtrasError, WriterMayRemain, type Engine, type EngineEvent, type RunExtras, type SavedFile } from '../engines/engine';
import { AddRefused, dirKey, folderName, freeName, itemBaseName, nameConflicts, nameKey } from '../naming';
import { FOLDER_NOT_FIXED } from '../extras';
import { isReady, mayBeReady } from '../privateFolder';
import { directoryKeys, folderIdentity, isFixedDir, touchesToolDir } from '../reservedDir';
import { localMinute } from '../schedule';
import { ACTIVE, canApply, transition, type JobEvent } from './state';
import type { Store } from './store';
import { isBaseName, isUsableDoneName } from './validate';

export const RETRY_DELAYS_MS = [5000, 20000, 60000];
/** While the last save failed, the save is tried again after this delay (OQ2). */
export const SAVE_RETRY_MS = 60000;
const MAX_ATTEMPTS = RETRY_DELAYS_MS.length;
/** A resumable download that keeps reaching new byte counts this long gets its automatic retries back. */
export const HEALTHY_RUN_MS = 10 * 60_000;
/** A longer pause between two moves starts the healthy run again. */
export const HEALTHY_GAP_MS = 60_000;
const NOTIFY_EVERY_MS = 250;
const SAVE_PROGRESS_EVERY_MS = 5000;

/** A start whose extras could not be made for a reason that is not an ExtrasError; the error's own text is never shown. */
const COULD_NOT_START = 'could not start the download';

const ok = (): Result<null> => ({ ok: true, value: null });
/** A failure with a fixed code: its English text and the code. */
const fail = (code: 'pauseNotConfirmed' | 'cancelNotConfirmed' | 'closing' | 'cutOff' | 'folderNotFixed' | 'destinationConflict'): Result<null> => ({
  ok: false,
  error: ERROR_TEXT[code],
  code,
});
const noop = (): void => undefined;
/** Every other direct download uses a new private stage for each attempt. */
const hasPrivateFolder = (job: Job): boolean => usesYtdlp(job) || job.resumable;

function claimedName(job: Job): string | null {
  if (job.state === 'skipped') return null;
  return job.kind === 'media' ? job.baseName : job.fileName;
}

/**
 * Find equal names and dot-prefix claims (the same rule as nameConflicts) without comparing every
 * pair on startup. Resolve folders only for possible matches, and discard the index after this scan.
 * Admission and destructive verbs always get a fresh view of junctions.
 */
function recoveredConflicts(jobs: Job[]): Set<string> {
  const conflicts = new Set<string>();
  if (!jobs.some(j => j.state === 'queued')) return conflicts;
  const claims = new Map<string, Job[]>();
  const queued = new Set<string>();
  for (const job of jobs) {
    const name = claimedName(job);
    if (name === null) continue;
    const key = nameKey(name);
    if (job.state === 'queued') queued.add(key);
    const owners = claims.get(key);
    if (owners) owners.push(job);
    else claims.set(key, [job]);
  }

  const keys = directoryKeys();
  const indexed = new Map<string, Map<string, string>>();
  for (const [name, owners] of claims) {
    // A single representative per folder suffices once all other exact owners are marked.
    const compare = (prefix: string): void => {
      if (!queued.has(name) && !queued.has(prefix)) return;
      const candidates = claims.get(prefix);
      if (!candidates) return;
      let folders = indexed.get(prefix);
      if (!folders) {
        folders = new Map();
        for (const candidate of candidates) {
          for (const key of keys(candidate.dir)) folders.set(key, candidate.id);
        }
        indexed.set(prefix, folders);
      }
      for (const owner of owners) {
        for (const key of keys(owner.dir)) {
          const other = folders.get(key);
          if (other !== undefined && other !== owner.id) {
            conflicts.add(owner.id);
            conflicts.add(other);
          }
        }
      }
    };
    if (owners.length > 1) compare(name);
    for (let dot = name.indexOf('.'); dot >= 0; dot = name.indexOf('.', dot + 1)) compare(name.slice(0, dot));
  }
  return conflicts;
}

/** A finite, non-negative number, else null. */
function count(v: number | null): number | null {
  return v !== null && Number.isFinite(v) && v >= 0 ? v : null;
}

/** A height the stored list accepts: a finite number > 0. */
function isHeight(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

/** The largest storable height of a probe's list, or null. Tolerant of any value: the checks are the handler's. */
function largestHeight(list: unknown): number | null {
  if (!Array.isArray(list)) return null;
  let best: number | null = null;
  // An index loop: a hole reads as undefined and is skipped.
  for (let i = 0; i < list.length; i += 1) {
    const v: unknown = list[i];
    if (isHeight(v) && (best === null || v > best)) best = v;
  }
  return best;
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export interface Finished {
  kind: 'job' | 'group';
  title: string;
  failed: number;
  skipped: number;
}

export interface QueueDeps {
  /** The installed tools and their staging area. Supplied by the app for every queue. */
  binDir?: string;
  folderIdentity?: (dir: string) => string | null;
  store: Store;
  media: Engine;
  /** setRateLimit resolves true only when aria2 confirmed the limit; any other outcome counts as not sent. */
  file: Engine & { setRateLimit(jobId: string, bytesPerSec: number | null): Promise<boolean> };
  initial: Snapshot;
  settings: Settings;
  /** true = the check for tool processes left by an earlier run succeeded, so no job is cut off. */
  straysCleared: boolean;
  /**
   * Called with the full path and the link of each download that finished, before it is listed as
   * done: marks the file as coming from the internet. Best effort; anything it throws is ignored.
   */
  markDownloaded?: (path: string, url: string) => void;
  /**
   * The extras of one engine start, called once per start with the job after its start transition. Synchronous.
   * A throw fails that job: the reason of an ExtrasError, else "could not start the download"; no engine starts it.
   */
  extrasFor: (job: Job) => RunExtras | null;
  now?: () => number;
  /** Monotonic milliseconds for retry windows, independent of the schedule clock. */
  elapsed?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
}

/**
 * What Queue.add takes: an AddRequest the caller has checked, plus fields only main supplies. All
 * are required, so no caller can forget them. referer and userAgent are stored as given: they must already
 * satisfy reduceReferer (equal to their own reduction) and isUserAgent, or be null.
 */
export interface QueueAdd extends Omit<AddRequest, 'folderChoice'> {
  /** One listing per exact destination spelling, consumed only during this call. */
  listings: ReadonlyMap<string, readonly string[]>;
  referer: string | null;
  userAgent: string | null;
  /** Stored as given on a lone job; a playlist item always gets false. */
  oneShotLogin: boolean;
}

const TERMINAL = new Set(['done', 'failed', 'skipped']);

/**
 * A5 C23: whether the job runs under yt-dlp (the media engine): every media job, and a file job added with a one-shot
 * sign-in (plain-file mode). Every other file job runs under aria2, which never gets a cookie.
 */
export function usesYtdlp(job: Job): boolean {
  return job.kind === 'media' || (job.kind === 'file' && job.oneShotLogin);
}

/** The names already used in one folder during one `add` call. */
interface FolderNames {
  claims: string[];
  disk: readonly string[];
}

interface Admission {
  /** A confirmed speed restart may keep its slot on this pass only. */
  continuing?: string;
  /** An explicit settings save retries any rate the engine did not confirm. */
  settingsSaved?: boolean;
}

interface VerbBatch {
  keys: ReturnType<typeof directoryKeys>;
  flush(): Promise<void>;
}

export class Queue {
  private jobs: Job[];
  private groups: Group[];
  private settings: Settings;
  private policy: ReturnType<typeof scheduleStatus>;
  private remote: { kbps: number } | null = null;
  private readonly store: Store;
  private readonly folderIdentity: (dir: string) => string | null;
  private readonly media: Engine;
  private readonly file: QueueDeps['file'];
  private readonly markDownloaded: (path: string, url: string) => void;
  private readonly inToolDir?: (dir: string) => boolean;
  private readonly extrasFor: (job: Job) => RunExtras | null;
  private readonly now: () => number;
  private readonly elapsed: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;

  /** Jobs that are queued but must wait for their retry delay, with the token of that wait. */
  private readonly waiting = new Map<string, number>();
  private waitToken = 0;
  /** Jobs whose cancel is waiting for the engine: never started meanwhile. */
  private readonly cancelling = new Set<string>();
  /** Last manual pause/cancel waiting on each chain, visible even during an async speed restart. */
  private readonly pendingStops = new Map<string, Promise<void>>();
  /** Per job, the tail of its verb chain. */
  private readonly chains = new Map<string, Promise<void>>();
  private retryingFailed?: Promise<Result<null>>;
  /**
   * Per active job, the rate limit (bytes/s, null = none) it runs with: the one it started with, or
   * one sent since that aria2 has not refused. A file job's limit that aria2 did not confirm is
   * removed, so the next settings save sends it again.
   */
  private readonly limits = new Map<string, { bytes: number | null }>();
  /** The peak survives automatic restarts. Each engine start gets a fresh progress window. */
  private readonly runs = new Map<string, { peak: number; window?: { since: number; moved: number } }>();
  private readonly changedListeners: ((s: Snapshot) => void)[] = [];
  private readonly finishedListeners: ((e: Finished) => void)[] = [];
  private readonly saveListeners: ((error: string | null) => void)[] = [];
  /** The groups announced so far in the running outer state change (announcingOnce); null outside one. */
  private announcedGroups: Set<string> | null = null;
  /** An engine can report its own failure before start() returns. Keep it in the current admission loop. */
  private starting: { id: string; failed: boolean; terminal: Job[] } | null = null;
  private lastNotify = 0;
  private notifyPending = false;
  private lastSave = 0;
  private saveError: string | null = null;
  private saveRetryPending = false;
  /** A stale paused/failed row could be resumed after a crash without an old-process check. */
  private lastSavedJobs: readonly Job[];
  private deferredStart = false;
  private closed = false;
  /** Active snapshots let a staged completion racing shutdown finish via the normal transition. */
  private readonly closingFiles = new Map<string, Job>();
  /** Finished jobs whose result is not on disk yet. */
  private readonly unsettled = new Map<string, Job>();
  private closing: Promise<void> | null = null;

  constructor(deps: QueueDeps) {
    this.store = deps.store;
    this.folderIdentity = deps.folderIdentity ?? folderIdentity;
    this.media = deps.media;
    this.file = deps.file;
    this.markDownloaded = deps.markDownloaded ?? (() => undefined);
    const { binDir } = deps;
    if (binDir !== undefined) this.inToolDir = dir => touchesToolDir(dir, binDir);
    this.extrasFor = deps.extrasFor;
    this.lastSavedJobs = deps.initial.jobs;
    this.jobs = deps.initial.jobs.map(job => {
      if (deps.straysCleared) return job.interrupted ? { ...job, interrupted: false } : job;
      // A crash after a failed probing save can leave a live writer recorded as queued.
      if (job.state === 'queued') return { ...transition(job, { type: 'pause' }), interrupted: true };
      return job;
    });
    // A legacy snapshot may already have queued two owners of the same partial files.
    // Hold them before the first schedule; cancelling one releases the remaining owner's name.
    const conflicts = recoveredConflicts(this.jobs);
    this.jobs = this.jobs.map((job) => job.state === 'queued' && conflicts.has(job.id)
      ? transition(job, { type: 'pause' }) : job);
    this.groups = [...deps.initial.groups];
    this.settings = deps.settings;
    this.now = deps.now ?? Date.now;
    this.elapsed = deps.elapsed ?? (() => performance.now());
    this.policy = this.currentPolicy();
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.media.on((ev) => this.onEngineEvent(ev));
    this.file.on((ev) => this.onEngineEvent(ev));
    this.commit();
  }

  snapshot(): Snapshot {
    return { jobs: [...this.jobs], groups: [...this.groups] };
  }

  /** A throw from the listener is swallowed: it stops neither the queue nor the other listeners. */
  onChanged(listener: (s: Snapshot) => void): void {
    this.changedListeners.push(listener);
  }

  /** A throw from the listener is swallowed: it stops neither the queue nor the other listeners. */
  onFinished(listener: (e: Finished) => void): void {
    this.finishedListeners.push(listener);
  }

  /**
   * Calls the listener at once with the current save error (null = the last save worked), then on every change.
   * A throw from that first call reaches the caller (a wiring failure); a throw from a later call is swallowed.
   */
  onSaveState(listener: (error: string | null) => void): void {
    this.saveListeners.push(listener);
    listener(this.saveError);
  }

  /** Playlist folders can be reused, but never take a destination claimed by a job. */
  reservesPath(fullPath: string, exceptId?: string): boolean {
    // Recursive creation may also take a pending file's name in a missing parent.
    const keys = directoryKeys();
    const folders = new Map<string, string>();
    let path = win32.resolve(fullPath);
    for (;;) {
      const parent = win32.dirname(path);
      if (parent === path) break;
      for (const key of keys(parent)) folders.set(key, win32.basename(path));
      if (existsSync(parent)) break;
      path = parent;
    }
    return this.jobs.some((job) => {
      const name = job.id === exceptId ? null : claimedName(job);
      return name !== null && keys(job.dir).some((key) => {
        const folder = folders.get(key);
        return folder !== undefined && nameConflicts(folder, [name], []);
      });
    });
  }

  setSettings(s: Settings): void {
    this.settings = s;
    this.commit({ settingsSaved: true });
  }

  private occupiedSlots(): number {
    return this.jobs.filter(job => ACTIVE.has(job.state)).length + (this.remote ? 1 : 0);
  }

  /** Remote inspection and clipping use one transient slot, never a persisted job. */
  reserveRemote(): { release(): void; rateKbps(): number } | null {
    this.refreshSchedule();
    if (this.closed || this.remote || !this.policy.startsAllowed || this.occupiedSlots() >= this.settings.maxConcurrent) return null;
    // Admission cannot raise the share denominator above maxConcurrent.
    const slot = { kbps: (this.share() ?? 0) / 1024 };
    this.remote = slot;
    return {
      rateKbps: () => {
        if (this.closed || this.remote !== slot) throw new Error('Remote transfer is no longer active');
        return slot.kbps;
      },
      release: () => {
        if (this.remote !== slot) return;
        this.remote = null;
        if (!this.closed && this.jobs.some(job => this.eligible(job))) this.commit();
      },
    };
  }

  private currentPolicy(): ReturnType<typeof scheduleStatus> {
    return scheduleStatus(this.settings, localMinute(new Date(this.now())));
  }

  private applyPolicy(next: ReturnType<typeof scheduleStatus>, settingsSaved = false): void {
    const previous = this.policy;
    this.policy = next;
    // Cache the exact per-slot byte share for the relay, avoiding a queue scan per chunk.
    if (this.remote) this.remote.kbps = (this.share() ?? 0) / 1024;
    if (settingsSaved || previous.effectiveKbps !== next.effectiveKbps) this.retune();
  }

  /** A clock sample alone never persists a derived speed or wakes a paused row. */
  refreshSchedule(): void {
    if (this.closed) return;
    const next = this.currentPolicy();
    if (!this.policy.startsAllowed && next.startsAllowed && this.jobs.some(job => this.eligible(job))
      && this.occupiedSlots() < this.settings.maxConcurrent) {
      this.commit();
      return;
    }
    this.applyPolicy(next);
  }

  /**
   * Adds the jobs of one checked request. For a `file` or `media` probe, `onLoneJob` (when given) is called with the new
   * job's id before the job is listed and before the commit that may start it; a throw from it reaches the caller and
   * leaves the queue unchanged. It is never called for a playlist (A5 C20).
   */
  add(req: QueueAdd, onLoneJob?: (id: string) => void): void {
    if (!req.listings.has(req.dir)) throw new AddRefused();
    const createdAt = this.now();
    const base = {
      url: req.url,
      referer: req.referer,
      userAgent: req.userAgent,
      oneShotLogin: req.oneShotLogin,
      state: 'queued' as const,
      reason: null,
      subtitleLangs: req.subtitleLangs,
      fileName: null,
      bytesDone: 0,
      bytesTotal: null,
      speed: 0,
      eta: null,
      actualHeight: null,
      resumable: true,
      attempts: 0,
      createdAt,
      interrupted: false,
      sourceHeight: null,
    };
    const probe = req.probe;
    const folders = new Map<string, FolderNames>();
    const identities = new Map<string, string | null>();
    const identity = (dir: string): string | null => {
      const cached = identities.get(dir);
      if (cached !== undefined) return cached;
      const id = isFixedDir(dir) ? this.folderIdentity(dir) : null;
      identities.set(dir, id);
      return id;
    };
    /** A free name in `dir`; when `claim`, it joins the claims for the next item of this call. */
    const name = (dir: string, stem: string, ext: string, claim = true): string => {
      let names = folders.get(dir);
      if (!names) {
        const disk = req.listings.get(dir);
        if (!disk) throw new AddRefused();
        names = { claims: this.claimsIn(dir, identity), disk };
        folders.set(dir, names);
      }
      const known = names;
      const free = freeName(stem, ext, candidate => {
        if (nameConflicts(candidate, known.claims, known.disk)) return true;
        if (probe.kind !== 'file') return false;
        try {
          // An existing long name can also be addressed by an unlisted short name.
          lstatSync(join(dir, candidate));
          return true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return false;
          throw new AddRefused();
        }
      });
      if (claim) known.claims.push(free);
      return free;
    };

    if (probe.kind === 'file') {
      const ext = extname(probe.fileName);
      const stem = ext === '' ? probe.fileName : probe.fileName.slice(0, -ext.length);
      const job: Job = {
        ...base,
        id: randomUUID(),
        groupId: null,
        kind: 'file',
        title: probe.fileName,
        quality: null,
        subtitleLangs: [],
        dir: req.dir,
        baseName: null,
        fileName: name(req.dir, stem, ext.slice(1)),
        index: null,
        bytesTotal: probe.size,
        resumable: probe.resumable,
      };
      // C20: called before the job is listed, so what it holds is there before this commit can start the job; a throw
      // leaves the list unchanged.
      onLoneJob?.(job.id);
      this.jobs.push(job);
    } else if (probe.kind === 'media') {
      const job: Job = {
        ...base,
        id: randomUUID(),
        groupId: null,
        kind: 'media',
        title: probe.title,
        quality: req.quality ?? this.settings.defaultQuality,
        dir: req.dir,
        baseName: name(req.dir, itemBaseName(probe.title, null, null), ''),
        index: null,
        sourceHeight: largestHeight(probe.heights),
      };
      onLoneJob?.(job.id);
      this.jobs.push(job);
    } else {
      // The folder name is not made unique: adding a playlist twice puts both in one folder.
      const group: Group = { id: randomUUID(), title: probe.title, url: req.url, dir: join(req.dir, folderName(probe.title)), createdAt };
      const selected = req.selectedIndexes === null ? null : new Set(req.selectedIndexes);
      // Pad by the size of the whole playlist so numbers match the site whatever was selected.
      const total = probe.entries.reduce((max, e) => Math.max(max, e.index), 0);
      const pending: Job[] = [];
      for (const entry of probe.entries) {
        if (!entry.unavailable && selected !== null && !selected.has(entry.index)) continue;
        pending.push({
          ...base,
          id: randomUUID(),
          groupId: group.id,
          kind: 'media',
          url: entry.url,
          title: entry.title,
          // Shown in the list so nobody wonders where item N went.
          state: entry.unavailable ? 'skipped' : 'queued',
          reason: entry.unavailable ? (entry.reason ?? 'unavailable') : null,
          quality: req.quality ?? this.settings.defaultQuality,
          dir: group.dir,
          // A skipped placeholder holds no name.
          baseName: name(group.dir, itemBaseName(entry.title, entry.index, total), '', !entry.unavailable),
          index: entry.index,
          // Items inherit referer and userAgent from base; a sign-in held for one run is never given to a group.
          oneShotLogin: false,
        });
      }
      for (const job of pending) this.jobs.push(job);
      if (pending.length > 0) this.groups.push(group);
    }
    this.commit();
  }

  /** Runs the verb after the job's earlier verbs; ok when it did its work or had nothing to do. */
  job(id: string, verb: JobVerb): Promise<Result<null>> {
    if (this.closed) return Promise.resolve(fail('closing'));
    return this.enqueue(id, () => this.runVerb(id, verb), verb);
  }

  /** One verb per member, each on its member's chain; the first error, else ok. */
  async group(id: string, verb: GroupVerb): Promise<Result<null>> {
    if (this.closed) return fail('closing');
    const members = this.jobs.filter((j) => j.groupId === id);
    // Check every member before scheduling any destructive work, including removal of completed rows.
    if (verb === 'cancel' && members.some((j) => j.interrupted)) return fail('cutOff');
    return this.runBatch(members, verb);
  }

  /** Choose failures in main. Each member still rechecks its state on its own chain. */
  retryFailed(): Promise<Result<null>> {
    if (this.closed) return Promise.resolve(fail('closing'));
    return this.retryingFailed ??= this.runBatch(this.jobs.filter(job => job.state === 'failed'), 'retry')
      .finally(() => { this.retryingFailed = undefined; });
  }

  private async runBatch(members: Job[], verb: GroupVerb): Promise<Result<null>> {
    const batch = this.verbBatch();
    const results = await Promise.all(members.map((m) => this.enqueue(m.id, () => this.runVerb(m.id, verb, batch), verb)));
    return results.find((r) => !r.ok) ?? ok();
  }

  /** Resumes every paused job that was not cut off. */
  resumeAllPaused(): void {
    if (this.closed) return;
    const batch = this.verbBatch();
    for (const job of this.jobs) {
      if (job.state === 'paused') void this.enqueue(job.id, () => this.resumeVerb(job.id, batch));
    }
  }

  async pauseAll(): Promise<void> {
    const batch = this.verbBatch();
    await Promise.all(this.jobs.map((j) => this.enqueue(j.id, () => this.pauseVerb(j.id, batch), 'pause')));
  }

  /**
   * Quit: every active job is marked paused and cut off and saved so, then its engine is
   * stopped; each confirmed stop clears the mark. Resolves when every stop has settled.
   */
  shutdown(): Promise<void> {
    this.closing ??= this.close();
    return this.closing;
  }

  /**
   * The owner confirmed that no tool process of an earlier run is left: no job is cut off any more.
   * Does nothing once closing: the marks shutdown sets are about this run's own stops.
   */
  confirmStraysGone(): void {
    if (this.closed) return;
    this.jobs = this.jobs.map((j) => (j.interrupted ? { ...j, interrupted: false } : j));
    this.commit();
  }

  // ---- verbs ----

  /** Ready members share one commit. A slower stop or earlier verb joins a later
   * flush, without holding up unrelated rows. Each chain waits for its own flush. */
  private verbBatch(): VerbBatch {
    let pending: Promise<void> | undefined;
    return {
      keys: directoryKeys(),
      flush: () => pending ??= Promise.resolve().then(() => {
        pending = undefined;
        this.commit();
      }),
    };
  }

  /** Chains `run` behind the job's earlier verbs. It starts on a later microtask, never in this tick. */
  private enqueue(id: string, run: () => Promise<Result<null>>, verb?: JobVerb): Promise<Result<null>> {
    const previous = this.chains.get(id) ?? Promise.resolve();
    // A verb still waiting when closing started does nothing.
    const result: Promise<Result<null>> = previous.then(() => {
      if (this.pendingStops.get(id) === tail) this.pendingStops.delete(id);
      return this.closed ? fail('closing') : run();
    });
    const tail = result.then(noop, noop);
    if (verb === 'pause' || verb === 'cancel') this.pendingStops.set(id, tail);
    this.chains.set(id, tail);
    void tail.then(() => {
      if (this.chains.get(id) === tail) this.chains.delete(id);
    });
    return result;
  }

  private runVerb(id: string, verb: JobVerb, batch?: VerbBatch): Promise<Result<null>> {
    switch (verb) {
      case 'pause':
        return this.pauseVerb(id, batch);
      case 'resume':
        return this.resumeVerb(id, batch);
      case 'retry':
        return this.retryVerb(id, batch);
      case 'cancel':
        // A group cancel removes finished members' rows and keeps their files; it announces nothing.
        if (batch && this.find(id)?.state === 'done') return this.removeVerb(id, false, batch);
        return this.cancelVerb(id, batch);
      case 'remove':
        return this.removeVerb(id, false);
      case 'removeWithFile':
        return this.removeVerb(id, true);
      default:
        return Promise.resolve(ok());
    }
  }

  private async pauseVerb(id: string, batch?: VerbBatch): Promise<Result<null>> {
    const job = this.find(id);
    if (!job || !canApply(job, 'pause')) return ok();
    if (ACTIVE.has(job.state)) {
      // Stop first: the slot is freed only once the engine has released the job.
      try {
        await this.engineOf(job).stop(id);
      } catch (error) {
        if (this.keepCutOff(id, error, batch)) return fail('cutOff');
        // The transfer ended before the stop: nothing is running.
        const state = this.find(id)?.state;
        if (state === 'done' || state === 'failed') return ok();
        return fail('pauseNotConfirmed');
      }
    }
    this.waiting.delete(id);
    this.apply(id, { type: 'pause' });
    if (batch) await batch.flush();
    else this.commit();
    return ok();
  }

  /** A group resume and resumeAllPaused pass over a cut-off job instead of refusing. */
  private async resumeVerb(id: string, batch?: VerbBatch): Promise<Result<null>> {
    const job = this.find(id);
    if (!job || !canApply(job, 'resume')) return ok();
    if (job.interrupted) return batch ? ok() : fail('cutOff');
    if (this.sharedDestination(job, batch?.keys)) return fail('destinationConflict');
    this.apply(id, { type: 'resume' });
    if (batch) await batch.flush();
    else this.commit();
    return ok();
  }

  private async retryVerb(id: string, batch?: VerbBatch): Promise<Result<null>> {
    const job = this.find(id);
    if (!job || !canApply(job, 'retry')) return ok();
    if (this.sharedDestination(job, batch?.keys)) return fail('destinationConflict');
    this.apply(id, { type: 'retry' });
    if (batch) await batch.flush();
    else this.commit();
    return ok();
  }

  /** A stop that left a process of the tool running keeps the job cut off, as after a crash. False: any other failure. */
  private keepCutOff(id: string, error: unknown, batch?: VerbBatch): boolean {
    const job = this.find(id);
    if (!(error instanceof WriterMayRemain) || !job || !ACTIVE.has(job.state)) return false;
    this.replace({ ...transition(job, { type: 'interrupt' }), interrupted: true });
    if (batch) void batch.flush();
    else this.commit();
    return true;
  }

  /** A legacy snapshot may hold two rows for the same destination through different junctions. */
  private sharedDestination(job: Job, keys = directoryKeys(), jobs: readonly Job[] = this.jobs): boolean {
    const name = claimedName(job);
    if (name === null) return false;
    return jobs.some((other) => {
      if (job.id === other.id) return false;
      const held = claimedName(other);
      return held !== null && nameConflicts(name, [held], [])
        && keys(job.dir).some((key) => keys(other.dir).includes(key));
    });
  }

  private async cancelVerb(id: string, batch?: VerbBatch): Promise<Result<null>> {
    const job = this.find(id);
    if (!job || job.state === 'done') return ok();
    // A newly started engine cannot stop an unverified writer from an earlier process.
    if (job.interrupted) return fail('cutOff');
    // Skipped rows hold no claim. Another download may already own this name.
    if (job.state === 'skipped') return this.removeVerb(id, false, batch);
    const wasTerminal = TERMINAL.has(job.state);
    this.cancelling.add(id);
    try {
      const engine = this.engineOf(job);
      // After stopping a real writer, check the folder again in case a junction changed. A private folder belongs to
      // this job alone; any other partial file may belong to the row that shares its destination.
      if (this.inToolDir) await engine.stop(id);
      if (this.inToolDir?.(job.dir) || (!hasPrivateFolder(job) && this.sharedDestination(job))) await engine.stop(id);
      else await engine.discard(job);
    } catch (error) {
      this.cancelling.delete(id);
      if (this.keepCutOff(id, error, batch)) return fail('cutOff');
      if (this.find(id)?.state === 'done') return ok();
      // The row stays; a queued job held back meanwhile may take a free slot again.
      if (this.find(id)?.state === 'queued') {
        if (batch) await batch.flush();
        else this.commit();
      }
      return fail('cancelNotConfirmed');
    }
    this.cancelling.delete(id);
    this.waiting.delete(id);
    this.remove(id);
    if (batch) await batch.flush();
    else this.announcingOnce(() => {
      this.commit();
      if (!wasTerminal) this.announceGroupAfterCancel(job.groupId);
    });
    return ok();
  }

  private async removeVerb(id: string, withFile: boolean, batch?: VerbBatch): Promise<Result<null>> {
    const job = this.find(id);
    if (!job || !TERMINAL.has(job.state)) return ok();
    if (withFile && job.state === 'done' && job.fileName !== null) {
      if (!isFixedDir(job.dir) || this.inToolDir?.(job.dir)) return fail('folderNotFixed');
      if (this.sharedDestination(job)) return fail('destinationConflict');
      try {
        const leaf = ownedLeaf(job.dir, job.fileName, readdirSync(job.dir));
        if (leaf !== null) rmSync(join(job.dir, leaf));
      } catch (e) {
        if ((e as NodeJS.ErrnoException | null)?.code !== 'ENOENT') {
          const detail = e instanceof NotRegularFile ? NOT_REGULAR_FILE : messageOf(e);
          return { ok: false, error: ERROR_TEXT.deleteFailed(detail), code: 'deleteFailed', detail };
        }
      }
    }
    // The unfinished data of a failed job is in a private folder that nothing can use once its row is gone.
    // A complete file that only lacks its final name stays. Non-resumable files keep their own review.
    if (job.state !== 'done' && hasPrivateFolder(job) && !mayBeReady(job) && !this.inToolDir?.(job.dir)) {
      try {
        await this.engineOf(job).discard(job);
      } catch { /* The row goes; the folder stays. */ }
    }
    this.remove(id);
    if (batch) await batch.flush();
    else this.commit();
    return ok();
  }

  /** A limit restart, queued by setSettings. It looks again when it runs; a stop that is not confirmed leaves the job running. */
  private async restartVerb(id: string): Promise<Result<null>> {
    const job = this.find(id);
    if (this.pendingStops.has(id)) return ok();
    if (!job || !usesYtdlp(job) || (job.state !== 'probing' && job.state !== 'downloading')) return ok();
    if (this.limits.get(id)?.bytes === this.share()) return ok();
    try {
      await this.media.stop(id);
    } catch (error) {
      this.keepCutOff(id, error);
      return ok(); // keeps its old limit; the next settings change tries again
    }
    if (this.closed) return ok();
    const current = this.find(id);
    if (!current || !canApply(current, 'requeue')) return ok();
    const pause = this.pendingStops.has(id);
    this.apply(id, { type: pause ? 'pause' : 'requeue' });
    this.commit(pause ? {} : { continuing: id });
    return ok();
  }

  // ---- internals ----

  private async close(): Promise<void> {
    this.closed = true;
    const active = this.jobs.filter((j) => ACTIVE.has(j.state));
    for (const job of active) {
      this.closingFiles.set(job.id, job);
      this.replace({ ...transition(job, { type: 'interrupt' }), interrupted: true });
    }
    // Saved as cut off before any stop: a crash from here on still finds them marked.
    this.save();
    this.notify();
    await Promise.all(
      active.map(async (job) => {
        try {
          await this.engineOf(job).stop(job.id);
        } catch {
          return; // not confirmed: the job stays cut off
        }
        this.closingFiles.delete(job.id);
        const current = this.find(job.id);
        if (current?.interrupted) this.replace({ ...current, interrupted: false });
      }),
    );
    this.save();
    this.notify();
  }

  private onEngineEvent(ev: EngineEvent): void {
    if (this.closed && ev.type !== 'done') return;
    const job = this.closed ? this.closingFiles.get(ev.jobId) : this.find(ev.jobId);
    if (!job || !ACTIVE.has(job.state)) return; // late event for a job that was paused, cancelled or finished

    switch (ev.type) {
      case 'progress': {
        const stateChanged = job.state === 'probing';
        const next = stateChanged ? transition(job, { type: 'firstProgress' }) : job;
        // A tool's number that is not a finite count is not stored: the list must load again.
        const bytesDone = count(ev.bytesDone) ?? next.bytesDone;
        this.replace({
          ...next,
          attempts: this.ranHealthy(job, bytesDone) ? 0 : next.attempts,
          bytesDone,
          // A media total is the current stream's size: an unknown one clears it. A file keeps its probed size.
          bytesTotal: count(ev.bytesTotal) ?? (job.kind === 'media' ? null : next.bytesTotal),
          speed: count(ev.speed) ?? 0,
          eta: count(ev.eta),
        });
        if (stateChanged) this.commit();
        else this.progressTick();
        return;
      }
      case 'probed':
        // Only a height the stored list accepts is kept; anything else is ignored, unsaved.
        if (!isHeight(ev.sourceHeight)) return;
        this.replace({ ...job, sourceHeight: ev.sourceHeight });
        this.save();
        this.notify();
        return;
      case 'named':
        // A name the stored list would not load again is not taken: the row keeps its own.
        if (!isUsableDoneName(ev.fileName)) return;
        this.replace({ ...job, fileName: ev.fileName });
        this.save();
        return;
      case 'merging':
        if (canApply(job, 'merging')) {
          this.apply(job.id, { type: 'merging' });
          this.commit();
        }
        return;
      case 'done':
        this.onDone(job, ev);
        return;
      case 'error':
        this.onFailure(job, ev);
        return;
    }
  }

  private mark(job: Job, fileName: string): void {
    try {
      this.markDownloaded(join(job.dir, fileName), job.url);
    } catch {
      // best effort: a drive that cannot hold the mark never fails the download
    }
  }

  /** `missing` says what could not be saved with the file; null when nothing is missing. */
  private onDone(job: Job, ev: { fileName: string; actualHeight: number | null; finalBytes?: number }, missing: string | null = null): void {
    // Only a usable name is saved (isUsableDoneName): one the stored list loads
    // again, not made only of whitespace and dots. Anything else, a non-string
    // included, is "finished without a file" (no usable file name), not retried,
    // and the job keeps its previous name. The media engine reports a missing
    // file as the same not-retryable failure.
    if (!isUsableDoneName(ev.fileName)) {
      this.onFailure(job, { outcome: 'failed', reason: 'finished without a file', retryable: false });
      return;
    }
    const height = (count(ev.actualHeight) ?? 0) > 0 ? ev.actualHeight : null;
    const next = transition(job, { type: 'done', fileName: ev.fileName, actualHeight: height });
    // Marked before the window can list it as done, so it is never opened unmarked.
    this.mark(job, ev.fileName);
    const { finalBytes } = ev;
    if (job.kind === 'media' && finalBytes !== undefined && Number.isSafeInteger(finalBytes) && finalBytes > 0) {
      next.finalBytes = finalBytes;
    }
    if (job.kind === 'file' && finalBytes !== undefined && Number.isSafeInteger(finalBytes) && finalBytes >= 0) {
      next.bytesTotal = finalBytes;
    }
    const stem = win32.parse(ev.fileName).name;
    if (job.kind === 'media' && isBaseName(stem)) next.baseName = stem;
    this.replace({ ...next, reason: missing, bytesDone: next.bytesTotal ?? next.bytesDone });
    this.unsettled.set(job.id, job);
    if (this.closed) {
      this.closingFiles.delete(job.id);
      this.save();
      return;
    }
    this.announcingOnce(() => {
      this.commit();
      this.announce(job);
    });
  }

  /** A stream switch or replay may lower the displayed count. Only new peaks earn retries. */
  private ranHealthy(job: Job, bytesDone: number): boolean {
    const run = this.runs.get(job.id);
    if (!run) return false;
    if (bytesDone < job.bytesDone) delete run.window;
    if (bytesDone <= run.peak) return false;
    run.peak = bytesDone;
    const now = this.elapsed();
    const window = run.window;
    if (!window || now < window.moved || now - window.moved > HEALTHY_GAP_MS) {
      run.window = { since: now, moved: now };
      return false;
    }
    window.moved = now;
    return now - window.since >= HEALTHY_RUN_MS;
  }

  /** A job's engine gave up on it: retried after a delay when it may be, else failed or skipped and announced. */
  private onFailure(job: Job, ev: { outcome: 'failed' | 'skipped'; reason: string; retryable: boolean; saved?: SavedFile }): void {
    const start = this.starting?.id === job.id ? this.starting : null;
    if (start) start.failed = true;
    if (ev.outcome === 'failed' && ev.retryable && job.attempts < MAX_ATTEMPTS) {
      const attempts = job.attempts + 1;
      // The video has its name already, and stays when the download is cancelled before its subtitles are saved.
      if (ev.saved) this.mark(job, ev.saved.fileName);
      this.replace({ ...job, state: 'queued', attempts, reason: `retrying (${attempts}/${MAX_ATTEMPTS})`, speed: 0, eta: null });
      this.waitToken += 1;
      const token = this.waitToken;
      this.waiting.set(job.id, token);
      // Only the timer of the current wait releases it: an older wait's timer finds another token.
      this.setTimer(() => {
        if (this.closed || this.waiting.get(job.id) !== token) return;
        this.waiting.delete(job.id);
        this.commit();
      }, RETRY_DELAYS_MS[attempts - 1] ?? 60000);
      if (!start) this.commit();
      return;
    }
    if (ev.saved) return this.onDone(job, ev.saved, ev.reason);
    const type = ev.outcome === 'skipped' && canApply(job, 'skip') ? 'skip' : 'fail';
    this.apply(job.id, { type, reason: ev.reason });
    if (start) {
      start.terminal.push(job);
      return;
    }
    this.announcingOnce(() => {
      this.commit();
      this.announce(job);
    });
  }

  /**
   * Runs one outer state change (an engine's end of a job, or a job-level cancel) in which each group is announced at
   * most once: the commit inside it may end the same group by a failed start (B1). The record is dropped afterwards,
   * so a group that is retried and ends again is announced again. A call inside a running one joins it.
   */
  private announcingOnce(run: () => void): void {
    if (this.announcedGroups !== null) {
      run();
      return;
    }
    this.announcedGroups = new Set();
    try {
      run();
    } finally {
      this.announcedGroups = null;
    }
  }

  /** Tells listeners that a lone job, or the whole group of `job`, has nothing left to do. */
  private announce(job: Job): void {
    const current = this.find(job.id);
    if (!current) return;
    if (current.groupId === null) {
      this.emitFinished({ kind: 'job', title: current.title, failed: current.state === 'failed' ? 1 : 0, skipped: current.state === 'skipped' ? 1 : 0 });
      return;
    }
    const members = this.jobs.filter((j) => j.groupId === current.groupId);
    if (members.some((j) => !TERMINAL.has(j.state))) return;
    this.emitGroup(current.groupId, members, current.title);
  }

  /**
   * After a job-level cancel of an unfinished job: the group is announced once when it still has
   * members, all of them are finished, and at least one is done or failed (not all skipped).
   */
  private announceGroupAfterCancel(groupId: string | null): void {
    if (groupId === null) return;
    const members = this.jobs.filter((j) => j.groupId === groupId);
    if (members.length === 0 || members.some((j) => !TERMINAL.has(j.state))) return;
    if (!members.some((j) => j.state === 'done' || j.state === 'failed')) return;
    this.emitGroup(groupId, members, members[0]?.title ?? '');
  }

  private emitGroup(groupId: string, members: Job[], fallbackTitle: string): void {
    // Inside one outer state change, a group already announced is not announced again (announcingOnce).
    if (this.announcedGroups?.has(groupId)) return;
    this.announcedGroups?.add(groupId);
    const group = this.groups.find((g) => g.id === groupId);
    this.emitFinished({
      kind: 'group',
      title: group?.title ?? fallbackTitle,
      failed: members.filter((j) => j.state === 'failed').length,
      skipped: members.filter((j) => j.state === 'skipped').length,
    });
  }

  private emitFinished(event: Finished): void {
    for (const l of this.finishedListeners) {
      try {
        l(event);
      } catch {
        // A listener that fails stops neither the queue nor the listeners after it.
      }
    }
  }

  private eligible(job: Job): boolean {
    return job.state === 'queued' && !this.waiting.has(job.id) && !this.cancelling.has(job.id) && !this.pendingStops.has(job.id);
  }

  /** Moves queued jobs to probing while slots are free, oldest first. Returns their ids; nothing while closed. */
  private schedule({ continuing, settingsSaved }: Admission, held: Set<string>): string[] {
    if (this.closed) return [];
    this.applyPolicy(this.currentPolicy(), settingsSaved);
    if (!this.policy.startsAllowed && continuing === undefined) return [];
    // Recheck at admission, even if a schedule was disabled several commits before a slot freed up.
    const keys = directoryKeys();
    let active = this.occupiedSlots();
    const started: string[] = [];
    for (const job of [...this.jobs]) {
      if (active >= this.settings.maxConcurrent) break;
      if (!this.policy.startsAllowed && job.id !== continuing) continue;
      if (held.has(job.id) || !this.eligible(job)) continue;
      if (this.sharedDestination(job, keys)) {
        this.apply(job.id, { type: 'pause' });
        continue;
      }
      // On a refill after a failed save, skip stale destination claims before
      // spending a slot and another full snapshot on each replacement.
      if (held.size && this.saveError && this.sharedDestination(job, keys, this.lastSavedJobs)) {
        held.add(job.id);
        continue;
      }
      this.replace(transition(job, { type: 'start' }));
      active += 1;
      started.push(job.id);
    }
    return started;
  }

  /**
   * After a state change: transition, prune empty groups, save, then start the engines; tell the window once.
   * Each start first asks extrasFor (X17). A job it throws for fails without an engine call, its attempts and data
   * untouched, and its freed slot is filled by another round of this loop: never by a call to itself. Each such
   * round ends at least one job or puts it on a retry timer. A synchronous spawn failure takes the same
   * path through the loop. Terminal failures are announced after the one notify.
   */
  private commit(admission: Admission = {}): void {
    const failedAtStart: Job[] = [];
    // A failed durable admission frees its slot for independent work. Keep the
    // entire blocked batch out of this commit. The retry timer starts a fresh pass.
    const held = new Set<string>();
    this.deferredStart = false;
    for (;;) {
      // A confirmed speed restart may keep its existing slot only in this admission
      // pass. The exception never belongs to a queued row, a retry or a saved job.
      const started = this.schedule(admission, held);
      admission = {};
      this.groups = this.groups.filter((g) => this.jobs.some((j) => j.groupId === g.id));
      this.save();
      if (started.length === 0) break;

      const ready: { job: Job; extras: RunExtras | null }[] = [];
      let failedThisRound = false;
      let deferredThisRound = false;
      for (const id of started) {
        const job = this.find(id);
        if (!job) continue;
        // Restored queued/active rows are gated at startup. A paused/failed row on disk
        // has no such marker, so a resume or retry must first replace that stale state.
        // A cancelled row may also survive on disk under another id and claim the same output.
        if (this.saveError && (this.lastSavedJobs.some(j => j.id === id && (j.state === 'paused' || j.state === 'failed')) ||
            this.sharedDestination(job, directoryKeys(), this.lastSavedJobs))) {
          this.apply(id, { type: 'requeue' });
          if (!held.size) {
            for (const saved of this.lastSavedJobs) {
              if (saved.state === 'paused' || saved.state === 'failed') held.add(saved.id);
            }
          }
          held.add(id);
          this.deferredStart = true;
          deferredThisRound = true;
          continue;
        }
        let extras: RunExtras | null;
        try {
          if (this.inToolDir?.(job.dir)) throw new ExtrasError(FOLDER_NOT_FIXED);
          // Complete since an earlier run: nothing is downloaded, so no sign-in is asked for.
          extras = hasPrivateFolder(job) && isReady(job) ? null : this.extrasFor(job);
        } catch (e) {
          // No text of another throw is forwarded: it may hold a path or a link.
          this.apply(id, { type: 'fail', reason: e instanceof ExtrasError ? e.reason : COULD_NOT_START });
          failedAtStart.push(job);
          failedThisRound = true;
          continue;
        }
        ready.push({ job, extras });
      }
      // The share counts only the jobs that really start.
      const limit = this.share();
      for (const { job: found, extras } of ready) {
        // A download that cannot resume starts from zero, so the count of the last run is no longer true.
        const job = found.resumable ? found : { ...found, bytesDone: 0 };
        if (job !== found) this.replace(job);
        if (job.resumable) this.runs.set(job.id, { peak: this.runs.get(job.id)?.peak ?? job.bytesDone });
        this.limits.set(job.id, { bytes: limit });
        this.starting = { id: job.id, failed: false, terminal: failedAtStart };
        try {
          this.engineOf(job).start(job, {
            settings: this.settings, rateLimitBytes: limit, extras, reserved: path => this.reservesPath(path, job.id),
          });
          if (this.starting.failed) failedThisRound = true;
        } finally {
          this.starting = null;
        }
      }
      if (failedThisRound) continue; // persist failures and fill the slots they freed
      if (!deferredThisRound || !this.jobs.some(job => !held.has(job.id) && this.eligible(job))) break;
    }
    this.notify();
    this.announceFailedStarts(failedAtStart);
  }

  /** Announces the jobs that failed at start: each lone job once, and each group once when all its members are finished. */
  private announceFailedStarts(jobs: Job[]): void {
    const groups = new Set<string>();
    for (const job of jobs) {
      if (job.groupId === null) this.announce(job);
      else if (!groups.has(job.groupId)) {
        groups.add(job.groupId);
        this.announce(job);
      }
    }
  }

  /** After a progress-only change: persist and notify at a bounded rate. */
  private progressTick(): void {
    if (this.now() - this.lastSave >= SAVE_PROGRESS_EVERY_MS) this.save();
    if (this.now() - this.lastNotify >= NOTIFY_EVERY_MS) {
      this.notify();
    } else if (!this.notifyPending) {
      this.notifyPending = true;
      this.setTimer(() => {
        if (this.notifyPending && !this.closed) this.notify();
      }, NOTIFY_EVERY_MS);
    }
  }

  /** Writes the list. Never throws: a failure is the save error, retried every SAVE_RETRY_MS until a save works. */
  private save(): void {
    this.lastSave = this.now();
    try {
      const snapshot = this.snapshot();
      // The next writer starts from zero. Preserve the live count until extras are
      // resolved, but never restore the previous attempt's bytes after a crash.
      for (const [index, job] of snapshot.jobs.entries()) {
        if (job.state === 'probing' && !job.resumable && job.bytesDone !== 0) {
          snapshot.jobs[index] = { ...job, bytesDone: 0 };
        }
      }
      this.store.saveSnapshot(snapshot);
      this.lastSavedJobs = snapshot.jobs;
      this.settleSaved(snapshot.jobs);
    } catch (e) {
      this.setSaveError(`${SAVE_FAILED_PREFIX}${messageOf(e)}`);
      this.armSaveRetry();
      return;
    }
    this.setSaveError(null);
  }

  /** Only a saved result makes the record in a private folder unnecessary. */
  private settleSaved(saved: readonly Job[]): void {
    for (const job of [...this.unsettled.values()]) {
      const row = saved.find(other => other.id === job.id);
      if (row && row.state !== 'done') continue;
      this.unsettled.delete(job.id);
      try {
        this.engineOf(job).settled?.(job);
      } catch { /* A leftover folder never fails a save. */ }
    }
  }

  private armSaveRetry(): void {
    if (this.saveRetryPending) return;
    this.saveRetryPending = true;
    this.setTimer(() => {
      this.saveRetryPending = false;
      if (this.closed) return;
      // A progress save may already have cleared the banner without running admission.
      if (this.deferredStart) this.commit();
      else if (this.saveError !== null) this.save();
    }, SAVE_RETRY_MS);
  }

  private setSaveError(error: string | null): void {
    if (error === this.saveError) return;
    this.saveError = error;
    for (const l of this.saveListeners) {
      try {
        l(error);
      } catch {
        // A listener that fails stops neither the queue nor the listeners after it.
      }
    }
  }

  private notify(): void {
    this.lastNotify = this.now();
    this.notifyPending = false;
    const snap = this.snapshot();
    for (const l of this.changedListeners) {
      try {
        l(snap);
      } catch {
        // A listener that fails stops neither the queue nor the listeners after it (a quit still stops every job).
      }
    }
  }

  /** One speed budget: each active job's share in bytes/s, null = no limit. Never 0. */
  private share(): number | null {
    const { maxConcurrent } = this.settings;
    const { effectiveKbps: speedLimitKbps } = this.policy;
    if (speedLimitKbps === 0) return null;
    const active = this.occupiedSlots();
    // Legacy settings can contain a finite number that overflows when converted to bytes.
    const budget = Math.min(speedLimitKbps, Number.MAX_SAFE_INTEGER) * 1024;
    return Math.max(1, Math.floor(budget / Math.max(maxConcurrent, active)));
  }

  /**
   * After a settings save: an aria2 job whose share changed, or whose last limit aria2 did not confirm,
   * is re-limited; a yt-dlp job (usesYtdlp) still probing or downloading is restarted.
   */
  private retune(): void {
    if (this.closed) return;
    const limit = this.share();
    for (const job of this.jobs) {
      if (!ACTIVE.has(job.state) || this.limits.get(job.id)?.bytes === limit) continue;
      if (!usesYtdlp(job)) this.sendLimit(job.id, limit);
      else if (job.state !== 'merging') void this.enqueue(job.id, () => this.restartVerb(job.id));
    }
  }

  /**
   * Records the limit as sent, then sends it. When aria2 does not confirm it (false, a rejection or a
   * throw), the record is removed so the next settings save, even an identical one, sends it again.
   * The removal is guarded: a newer limit recorded meanwhile is not wiped by this older failure.
   */
  private sendLimit(id: string, limit: number | null): void {
    // Identity also distinguishes A -> B -> A and a new launch of the same job.
    const sent = { bytes: limit };
    this.limits.set(id, sent);
    const forget = (): void => {
      if (this.limits.get(id) === sent) this.limits.delete(id);
    };
    let answer: Promise<boolean>;
    try {
      answer = this.file.setRateLimit(id, limit);
    } catch {
      forget();
      return;
    }
    void answer.then((confirmed) => {
      if (confirmed !== true) forget();
    }, forget);
  }

  /** Reserve names in the same folder, including folders whose identity is uncertain. */
  private claimsIn(dir: string, identity: (path: string) => string | null): string[] {
    const key = dirKey(dir);
    const sameFolder = (other: string): boolean => {
      if (!isFixedDir(other) || dirKey(other) === key) return true;
      const incoming = identity(dir);
      const existing = identity(other);
      return incoming === null || existing === null || incoming === existing;
    };
    const claims: string[] = [];
    for (const j of this.jobs) {
      const held = claimedName(j);
      if (held !== null && sameFolder(j.dir)) claims.push(held);
    }
    for (const g of this.groups) {
      if (!isFixedDir(g.dir) || sameFolder(win32.dirname(g.dir))) claims.push(win32.basename(g.dir));
    }
    return claims;
  }

  private engineOf(job: Job): Engine {
    return usesYtdlp(job) ? this.media : this.file;
  }

  private find(id: string): Job | undefined {
    return this.jobs.find((j) => j.id === id);
  }

  private replace(next: Job): void {
    if (next.state === 'paused' || TERMINAL.has(next.state)) this.runs.delete(next.id);
    this.jobs = this.jobs.map((j) => (j.id === next.id ? next : j));
  }

  private remove(id: string): void {
    this.jobs = this.jobs.filter((j) => j.id !== id);
    this.limits.delete(id);
    this.runs.delete(id);
  }

  /** Applies a state-machine event when it is legal for the job's current state; otherwise does nothing. */
  private apply(id: string, ev: JobEvent): void {
    const job = this.find(id);
    if (job && canApply(job, ev.type)) this.replace(transition(job, ev));
  }
}
