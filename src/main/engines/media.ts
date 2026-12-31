import { ytdlpEnvironment } from '../ytdlp/environment';
import { spawn, type ChildProcess } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { win32 } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { WireCookie } from '../../shared/protocol';
import type { Job } from '../../shared/types';
import { CANNOT_WRITE, GENERIC_FAILURE, SUBTITLES_NOT_SAVED, UNSUPPORTED_SITE, WEB_PAGE } from '../appReason';
import { isStableLeaf } from '../naming';
import { killTree } from '../killTree';
import type { CookieFiles } from '../logins/cookieFile';
import { safeClassify } from '../logins/safeReason';
import type { ProbeHeaders } from '../probe';
import {
  MEDIA, PLAIN, dropEmpty, dropPrivate, isReady, markReady, openPrivate, PrivateFileHeld, privateFolder, privateSize, publishReady, readReady,
  removePrivate, startOver, SubtitlesLeft, type ReadyFile,
} from '../privateFolder';
import { isFixedDir } from '../reservedDir';
import { folderInUse } from '../strays';
import { downloadArgs, heightProbeArgs, plainFileArgs } from '../ytdlp/args';
import { classifyError, parseLine, parseProbe, type Classified } from '../ytdlp/parse';
import { WriterMayRemain, type Engine, type EngineEvent, type EngineListener, type StartContext } from './engine';

/** How to launch a program: `command` plus arguments that always come first. */
export interface Exe {
  command: string;
  prefixArgs: string[];
}

function stableOutput(job: Job): boolean {
  if (!job.dir.isWellFormed()) return false;
  const name = job.kind === 'file' ? job.fileName : job.baseName;
  // Plain-file templates have no extension appended. yt-dlp rewrites trailing whitespace to '#'.
  return name !== null && isStableLeaf(name) && (job.kind !== 'file' || !/[\s\u0085]$/u.test(name));
}

export interface MediaEngineOptions {
  /** Whether another job holds this final path. Default: none does. */
  reserved?: (path: string, jobId: string) => boolean;
  getWorkFolder?: () => string;
  deferRelease?: (callback: () => void) => void;
  /** Time limit of the height check before a Best download (ms). Default 30000. */
  probeTimeoutMs?: number;
  /** How long stop() waits for the process to end before it gives up (ms). Default 10000. */
  stopTimeoutMs?: number;
  /**
   * Ends a process tree. Default: taskkill /T /F, falling back to child.kill() when taskkill fails. False or a
   * rejection: a process that the child started may still run.
   */
  kill?: (child: ChildProcess) => void | Promise<boolean>;
  /** Asked only after a kill that was not confirmed: whether a process still works in this private folder. */
  folderInUse?: (folder: string) => Promise<boolean>;
  /**
   * Bytes of height-check output that are read (default 64 MiB); output beyond it is discarded and the job
   * downloads with no known height. A finite number of 0 or more; not validated (only specs set it).
   */
  probeOutputCap?: number;
  /**
   * A5 C24: where the cookie file of each yt-dlp process given a one-shot sign-in is written. Absent: a start with
   * cookies fails (GENERIC_FAILURE, retryable) and spawns nothing.
   */
  cookieFiles?: CookieFiles;
}

interface Running {
  folder: string;
  /** The process that runs now: the height check first, then the download. */
  child: ChildProcess | null;
  releaseWithoutChild(): void;
  /** The pending stop. While set, the job's events are suppressed. */
  stopping: Promise<void> | null;
  /** How the last kill went: false when a converter may have outlived its yt-dlp. */
  treeEnded: Promise<boolean>;
  /** The tool ended well: its result is being published and wins a simultaneous stop. */
  publishing: boolean;
  /** Resolves when the engine released the job. */
  released: Promise<void>;
}

type MediaJob = Job & { baseName: string; quality: NonNullable<Job['quality']> };

/** Hands a job back to the queue: its final event, or null for none. */
type Release = (ev: EngineEvent | null) => void;

const STDERR_CAP = 64 * 1024;

/** Keep small streams intact. On overflow retain the prefix and a rolling suffix in the same
 * byte budget. Decode only on failure and separate truncated sections so they cannot form a word. */
function captureStderr(child: ChildProcess): () => string {
  const bytes = Buffer.alloc(STDERR_CAP);
  const half = STDERR_CAP / 2;
  let size = 0;
  let next = half;
  let truncated = false;
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    const part = Buffer.from(chunk);
    const copied = part.copy(bytes, size);
    size += copied;
    if (copied === part.length) return;
    truncated = true;
    // Only the last half-buffer of a large chunk can survive.
    const start = Math.max(copied, part.length - half);
    const written = part.copy(bytes, next, start);
    next += written;
    if (next === STDERR_CAP) next = half + part.copy(bytes, half, start + written);
  });
  return () => {
    if (!truncated) return bytes.toString('utf8', 0, size);
    // Reserve room for LF and boundary markers. The decoder holds back a partial code point.
    const head = new StringDecoder('utf8').write(bytes.subarray(0, half - 2));
    const tail = Buffer.concat([bytes.subarray(next), bytes.subarray(half, next)]);
    let start = 1;
    while ((tail[start]! & 0xc0) === 0x80) start += 1;
    // Preserve word boundaries and never promote a partial line to a new ERROR: line.
    const after = bytes.toString('latin1', half - 2, half - 1);
    const before = tail.toString('latin1', start - 1, start);
    const left = /\w/u.test(after) ? '_' : '';
    const right = /\w/u.test(before) ? '_' : /[\r\n]/u.test(before) ? '' : ' ';
    return head + left + '\n' + right + tail.toString('utf8', start);
  };
}

/**
 * The same cap as the link probe: height-check output beyond it is not read. Over it the height check is ended and
 * the job downloads with no known height (the height only chooses the container). Default of `probeOutputCap`.
 */
const PROBE_OUTPUT_CAP = 64 * 1024 * 1024;
/** Calls back once for each complete line. The function it returns gives a last line without an end. */
function readLines(stream: ChildProcess['stdout'], onLine: (line: string) => void): () => void {
  let rest = '';
  stream?.setEncoding('utf8');
  stream?.on('data', (chunk: string) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop()!;
    for (const line of lines) onLine(line);
  });
  return () => { if (rest !== '') onLine(rest); };
}

const STOP_UNCONFIRMED = 'could not confirm that the download stopped';

/** Any media file in the private folder, as yt-dlp names it: `media.f137+140.mp4`. */
const FINISHED = /^media\.f.+\.(?:mp4|mkv|webm|m4a|mp3|opus|ogg|flac|wav|mov)$/iu;
/** What a conversion works on. */
const WORK = /^media\.f.+\.(?:temp|orig)(?:\.f.+)?\.[^.]+$/iu;
// Additional original containers yt-dlp can keep without merging or remuxing.
// Require an explicit after_move report for these, never guess them.
const ORIGINAL = /^media\.f.+\.(?:3gp|3g2|aac|aiff|asf|avi|flv|m2ts|m4v|mka|mpeg|mpg|oga|ogv|ts|vob|weba|wma|wmv|unknown_video)$/iu;
/** What follows the main file's stem in the name of one of its subtitles. */
const SUBTITLE = /^\.[a-z0-9][a-z0-9._-]{0,63}\.(?:vtt|srt|ass|ssa|ttml|dfxp|lrc|sbv|srv[123]|json3)$/iu;
/** One half of a merge: the name of the whole, then `.f` and one of its formats (`media.f137+140.f137.mp4`). */
function mergeHalf(name: string): boolean {
  const formats = win32.basename(name, win32.extname(name)).slice((MEDIA + '.f').length);
  for (let at = formats.indexOf('.f'); at !== -1; at = formats.indexOf('.f', at + 1)) {
    const whole = formats.slice(0, at);
    if (whole.includes('+') && `+${whole}+`.includes(`+${formats.slice(at + 2)}+`)) return true;
  }
  return false;
}

/**
 * What an interrupted conversion leaves. ffmpeg writes mp3, m4a and mp4, the only formats Fetchly converts to, straight
 * to the name of the finished file, and yt-dlp takes such a file for a finished one. A complete source with one of
 * these names is downloaded again: that costs time, never a cut file. The halves of a merge are complete.
 */
function unproven(name: string): boolean {
  return WORK.test(name) || (/^media\.f.+\.(?:mp3|m4a|mp4)$/iu.test(name) && !mergeHalf(name));
}

/** The finished file that yt-dlp reported in `folder`, or the only one when it reported none (already downloaded). */
function finishedName(folder: string, names: readonly string[], report: { path: string } | null): string | null {
  if (report) {
    const name = win32.basename(report.path);
    const inside = win32.dirname(win32.resolve(report.path.replace(/^\\\\\?\\(?!UNC\\)/iu, ''))).toLowerCase() === folder.toLowerCase();
    return inside && (FINISHED.test(name) || ORIGINAL.test(name)) && names.includes(name) ? name : null;
  }
  const found = names.filter(name => FINISHED.test(name) && !WORK.test(name) && !mergeHalf(name));
  return found.length === 1 ? found[0]! : null;
}

/**
 * The two headers of a start. Only `referer` and `userAgent` are read here; the cookies go only into cookie files
 * (cookiesOf). headerArgs checks each value again and drops one that is not valid.
 */
function headersOf(ctx: StartContext): ProbeHeaders | null {
  const extras = ctx.extras;
  return extras === null ? null : { referer: extras.referer, userAgent: extras.userAgent };
}

/** A5 C24: the one-shot cookies of a start; null when it has none. Read only to write each process's cookie file. */
function cookiesOf(ctx: StartContext): readonly WireCookie[] | null {
  const extras = ctx.extras;
  return extras !== null && extras.cookies !== null ? extras.cookies.cookies : null;
}

/** A5 C17, C24: every failure of a start given cookies is classified by safeClassify (no tool text reaches an event). */
function classify(stderr: string, cookies: readonly WireCookie[] | null): Classified {
  return cookies === null ? classifyError(stderr) : safeClassify(stderr);
}

/** A signed-in launch could not prepare its work folder or cookie file, or spawn the process. */
const COOKIE_START_FAILED = { outcome: 'failed', reason: GENERIC_FAILURE, retryable: true } as const;

/** The height a height check reports: a number, null for none, or 'unreadable'. */
function readHeight(stdout: string): number | null | 'unreadable' {
  try {
    const probe = parseProbe(stdout);
    // parseProbe keeps only finite heights > 0, highest first.
    return probe.kind === 'media' ? (probe.heights[0] ?? null) : null;
  } catch {
    return 'unreadable';
  }
}

export class MediaEngine implements Engine {
  private readonly running = new Map<string, Running>();
  /** Stops of released jobs that still ask whether a process is left. */
  private readonly leaving = new Map<string, Promise<void>>();
  private readonly listeners: EngineListener[] = [];
  private readonly probeTimeoutMs: number;
  private readonly stopTimeoutMs: number;
  private readonly kill: NonNullable<MediaEngineOptions['kill']>;
  private readonly probeOutputCap: number;
  private readonly cookieFiles: CookieFiles | undefined;

  constructor(
    private readonly ytdlp: Exe,
    private readonly ffmpegPath: string,
    private readonly opts: MediaEngineOptions = {},
  ) {
    this.probeTimeoutMs = opts.probeTimeoutMs ?? 30000;
    this.stopTimeoutMs = opts.stopTimeoutMs ?? 10000;
    this.kill = opts.kill ?? killTree;
    this.probeOutputCap = opts.probeOutputCap ?? PROBE_OUTPUT_CAP;
    this.cookieFiles = opts.cookieFiles;
  }

  on(listener: EngineListener): void {
    this.listeners.push(listener);
  }

  /**
   * Starts the job unless the engine already owns it. A Best job (not "always mp4") with no
   * known height and no data yet first runs a height check; a height found is reported as
   * `probed` and decides the container. Height-check output over the output cap is not read:
   * the check is ended and the job downloads with no known height (no `probed`, no error).
   * A5: a start with cookies gives each yt-dlp process its own cookie file (C24); a `file` job runs in plain-file mode,
   * only with a file name and a one-shot sign-in (C25).
   * A synchronous cookie-free spawn failure releases the job with a non-retryable error.
   */
  start(job: Job, ctx: StartContext): void {
    /** What runs once the engine owns the job; null when this engine cannot run it. */
    let begin: ((entry: Running, release: Release) => void) | null = null;
    const finished = isReady(job);
    if (finished) {
      // Complete since an earlier run: only the final names are missing, so no sign-in is needed.
      begin = () => undefined;
    } else if (job.kind === 'file') {
      // C25: a plain file only with its name and a one-shot sign-in; any other file job is aria2's.
      const fileName = job.fileName;
      if (fileName !== null && ctx.extras?.cookies?.origin === 'oneShot') {
        begin = (entry, release) => this.plainFile(job, fileName, ctx, entry, release);
      }
    } else if (job.baseName !== null && job.quality !== null) {
      const media: MediaJob = { ...job, baseName: job.baseName, quality: job.quality };
      begin = (entry, release) => {
        const needsHeight =
          media.quality.kind === 'best' && !ctx.settings.preferMp4Max1080 && media.sourceHeight === null && media.bytesDone === 0;
        if (needsHeight) this.checkHeight(media, ctx, entry, release);
        else this.download(media, ctx, entry, release, media.sourceHeight);
      };
    }
    if (begin === null) {
      this.emit({ jobId: job.id, type: 'error', outcome: 'failed', reason: 'not a media download', retryable: false });
      return;
    }
    if (this.running.has(job.id)) return;
    const cannotWrite = (retryable: boolean): void =>
      this.emit({ jobId: job.id, type: 'error', outcome: 'failed', reason: CANNOT_WRITE, retryable });
    if (!isFixedDir(job.dir) || !stableOutput(job)) return cannotWrite(false);
    const folder = privateFolder(job);
    let ready: ReadyFile[] | null;
    try {
      const files = openPrivate(folder);
      ready = readReady(folder);
      if (!ready) for (const name of files) if (unproven(name)) removePrivate(folder, name);
    } catch (error) {
      // A held file can be free again later, for example when a converter that outlived its yt-dlp ends.
      return cannotWrite(error instanceof PrivateFileHeld);
    }
    if (finished && !ready) return cannotWrite(true);

    let resolveReleased!: () => void;
    let released = false;
    const entry: Running = {
      folder,
      child: null,
      releaseWithoutChild: () => release(null),
      stopping: null,
      publishing: false,
      treeEnded: Promise.resolve(true),
      released: new Promise((r) => (resolveReleased = r)),
    };
    this.running.set(job.id, entry);

    /** Hands the job back: its final event is emitted unless a stop is pending. */
    const release = (ev: EngineEvent | null): void => {
      if (released) return;
      released = true;
      if (this.running.get(job.id) === entry) this.running.delete(job.id);
      dropEmpty(folder);
      if (ev && (entry.publishing || entry.stopping === null)) this.emit(ev);
      resolveReleased();
    };

    if (ready) return this.publish(job, folder, ready, null, entry, release);
    begin(entry, release);
  }

  /** Finished files get their final names. Complete files are never downloaded again. */
  private publish(job: Job, folder: string, ready: readonly ReadyFile[], actualHeight: number | null, entry: Running, release: Release): void {
    entry.publishing = true;
    const failure = (reason: string, retryable: boolean): EngineEvent =>
      ({ jobId: job.id, type: 'error', outcome: 'failed', reason, retryable });
    // Told after the queue has finished starting its jobs.
    void Promise.resolve()
      .then(() => publishReady(folder, ready, path => this.opts.reserved?.(path, job.id) ?? false))
      .then(async (saved): Promise<EngineEvent> => {
        if (saved) return { jobId: job.id, type: 'done', fileName: saved.name, actualHeight, finalBytes: saved.bytes };
        startOver(folder);
        return failure('finished without a file', true);
      })
      // Publishing again never writes over a file, and never downloads one again.
      .catch((error: unknown): EngineEvent => {
        if (!(error instanceof SubtitlesLeft)) return failure(CANNOT_WRITE, true);
        const saved = { fileName: error.main.name, actualHeight, finalBytes: error.main.bytes };
        return { jobId: job.id, type: 'error', outcome: 'failed', reason: SUBTITLES_NOT_SAVED, retryable: true, saved };
      })
      .then(release);
  }

  /** Exit 0 proves the files complete. They are recorded, then published under one stem. */
  private finish(
    job: Job, base: string, main: { from: string; rest: string } | null, others: readonly { from: string; rest: string }[],
    actualHeight: number | null, entry: Running, release: Release,
  ): void {
    const folder = privateFolder(job);
    const bytes = main && privateSize(folder, main.from);
    // Set before the release: a stop that is pending must not hide the result.
    entry.publishing = true;
    if (!main || bytes === null || (job.kind === 'media' && bytes === 0)) {
      return release({ jobId: job.id, type: 'error', outcome: 'failed', reason: 'finished without a file', retryable: false });
    }
    void markReady(folder, base, [main, ...others], path => this.opts.reserved?.(path, job.id) ?? false).then(
      ready => this.publish(job, folder, ready, actualHeight, entry, release),
      () => release({ jobId: job.id, type: 'error', outcome: 'failed', reason: CANNOT_WRITE, retryable: false }),
    );
  }

  /**
   * Stops the job's process tree and keeps its partial data. Resolves when the process ended
   * within the stop time limit (the job is released, no event). Rejects with
   * "could not confirm that the download stopped" otherwise: the engine keeps the job and
   * reports it again, and a later stop tries again. A stop while one is pending returns it.
   */
  stop(jobId: string): Promise<void> {
    const entry = this.running.get(jobId);
    if (!entry) return this.leaving.get(jobId) ?? Promise.resolve();
    if (entry.stopping !== null) return entry.stopping;
    if (entry.child === null && !entry.publishing) {
      entry.releaseWithoutChild();
      return entry.released;
    }

    const stopping = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (entry.stopping === stopping) entry.stopping = null;
        const gone = this.running.get(jobId) !== entry;
        reject(gone ? new WriterMayRemain(STOP_UNCONFIRMED) : new Error(STOP_UNCONFIRMED));
      }, this.stopTimeoutMs);
      void entry.released.then(async () => {
        this.leaving.set(jobId, stopping);
        // The download had already ended, and its result was reported.
        // taskkill also fails when a process of the tree ends by itself meanwhile, so its answer alone is no proof.
        const ended = entry.publishing || await entry.treeEnded ||
          !await (this.opts.folderInUse ?? folderInUse)(entry.folder).catch(() => true);
        clearTimeout(timer);
        if (this.leaving.get(jobId) === stopping) this.leaving.delete(jobId);
        if (entry.publishing) reject(new Error(STOP_UNCONFIRMED));
        else if (ended) resolve();
        else reject(new WriterMayRemain(STOP_UNCONFIRMED));
      });
    });
    entry.stopping = stopping;
    if (entry.child !== null && !entry.publishing) this.killChild(entry.child, entry);
    return stopping;
  }

  async discard(job: Job): Promise<void> {
    await this.stop(job.id);
    if (isFixedDir(job.dir)) await dropPrivate(privateFolder(job));
  }

  /** The queue saved this job as done: its private folder is no longer needed. */
  settled(job: Job): void {
    void dropPrivate(privateFolder(job));
  }

  /** Starts yt-dlp. It carries header values on its command line, so no shell ever reads that line (plan 3.3). */
  private spawnYtdlp(args: string[], cwd: string | undefined): ChildProcess {
    return spawn(this.ytdlp.command, [...this.ytdlp.prefixArgs, ...args], {
      shell: false,
      windowsHide: true,
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Paths and titles must come back as UTF-8, whatever the console code page is.
      env: { ...ytdlpEnvironment(), PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });
  }

  /** A work-folder failure releases on a later turn, unless stop already released the job. */
  private launchFolder(jobId: string, entry: Running, release: Release, signedIn: boolean): string | undefined | null {
    try {
      return this.opts.getWorkFolder?.();
    } catch {
      entry.child = null;
      const failure = signedIn ? COOKIE_START_FAILED : { outcome: 'failed', reason: GENERIC_FAILURE, retryable: false } as const;
      (this.opts.deferRelease ?? setImmediate)(() => release({ jobId, type: 'error', ...failure }));
      return null;
    }
  }

  /**
   * Records the child on success. A synchronous spawn failure releases immediately, retryably only with cookies.
   * A work-folder failure defers release. Signed-in launches remove their cookie file on spawn failure or close.
   */
  private launch(
    jobId: string,
    entry: Running,
    release: Release,
    cookies: readonly WireCookie[] | null,
    args: (cookieFile: string | null) => string[],
  ): ChildProcess | null {
    if (cookies === null) {
      const cwd = this.launchFolder(jobId, entry, release, false);
      if (cwd === null) return null;
      try {
        entry.child = this.spawnYtdlp(args(null), cwd);
        return entry.child;
      } catch {
        release({ jobId, type: 'error', outcome: 'failed', reason: GENERIC_FAILURE, retryable: false });
        return null;
      }
    }
    return this.launchSignedIn(jobId, entry, release, cookies, args);
  }

  /** Each signed-in process gets its own cookie file after the working folder is ready. */
  private launchSignedIn(
    jobId: string,
    entry: Running,
    release: Release,
    cookies: readonly WireCookie[],
    args: (cookieFile: string) => string[],
  ): ChildProcess | null {
    const cwd = this.launchFolder(jobId, entry, release, true);
    if (cwd === null) return null;
    const failed = (): null => {
      release({ jobId, type: 'error', ...COOKIE_START_FAILED });
      return null;
    };
    const files = this.cookieFiles;
    if (files === undefined) return failed();
    let path: string;
    try {
      path = files.write(cookies);
    } catch {
      return failed(); // its text is never used
    }
    let removed = false;
    const remove = (): void => {
      if (removed) return;
      removed = true;
      files.remove(path);
    };
    let child: ChildProcess;
    try {
      child = this.spawnYtdlp(args(path), cwd);
    } catch {
      remove();
      return failed();
    }
    child.on('close', remove);
    child.on('error', () => {
      if (child.pid === undefined) remove();
    });
    entry.child = child;
    return child;
  }

  private killChild(child: ChildProcess, entry?: Running): void {
    try {
      const ended = Promise.resolve(this.kill(child)).then(result => result !== false, () => false);
      if (entry) entry.treeEnded = ended;
    } catch {
      // Not ended: the stop or the time limit decides what follows.
    }
  }

  /**
   * Reads the real height (yt-dlp -J), then downloads. A pending stop wins: no event and no download.
   * Output over the cap is discarded, the check is ended once, and when it has ended the job downloads with
   * no known height, whatever the time limit, the exit code or a signal say. Every other failure ends the
   * job without a download.
   */
  private checkHeight(job: MediaJob, ctx: StartContext, entry: Running, release: Release): void {
    const cookies = cookiesOf(ctx);
    const child = this.launch(job.id, entry, release, cookies, (cookieFile) => heightProbeArgs(job.url, headersOf(ctx), cookieFile));
    if (child === null) return;

    const chunks: Buffer[] = [];
    let size = 0;
    let overCap = false;
    const stderr = captureStderr(child);
    child.stdout?.on('data', (chunk: Buffer) => {
      // Over the cap the stream keeps flowing (a child blocked on its write would never end); chunks are dropped.
      if (overCap) return;
      size += chunk.length;
      if (size > this.probeOutputCap) {
        overCap = true;
        chunks.length = 0;
        // The download starts on this child's 'close', so one job never has two processes. The time limit stays
        // armed: if this kill does not end the tree, the timer kills again.
        this.killChild(child);
        return;
      }
      chunks.push(chunk);
    });

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      this.killChild(child);
    }, this.probeTimeoutMs);

    let settled = false;
    const settle = (then: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      then();
    };

    child.on('error', () => {
      // Only a failed spawn ends the job here; a running process ends with 'close'.
      if (child.pid !== undefined) return;
      settle(() => release({ jobId: job.id, type: 'error', outcome: 'failed', reason: 'yt-dlp is not installed', retryable: false }));
    });

    child.on('close', (code) => {
      settle(() => {
        // A stop that is pending wins: no event and no download.
        if (entry.stopping !== null) return release(null);
        // Over the cap: the height is only a container hint, so the job downloads without it.
        if (overCap) return this.download(job, ctx, entry, release, null);
        if (timedOut) {
          return release({ jobId: job.id, type: 'error', outcome: 'failed', reason: 'timed out reading the link', retryable: true });
        }
        if (code !== 0) return release({ jobId: job.id, type: 'error', ...classify(stderr(), cookies) });
        const height = readHeight(Buffer.concat(chunks).toString('utf8'));
        if (height === 'unreadable') {
          return release({
            jobId: job.id,
            type: 'error',
            outcome: 'failed',
            reason: 'could not read the video information',
            retryable: true,
          });
        }
        if (height !== null) this.emit({ jobId: job.id, type: 'probed', sourceHeight: height });
        this.download(job, ctx, entry, release, height);
      });
    });
  }

  private download(
    job: MediaJob,
    ctx: StartContext,
    entry: Running,
    release: Release,
    sourceHeight: number | null,
  ): void {
    const cookies = cookiesOf(ctx);
    const child = this.launch(job.id, entry, release, cookies, (cookieFile) =>
      downloadArgs({
        url: job.url,
        quality: job.quality,
        preferMp4Max1080: ctx.settings.preferMp4Max1080,
        subtitleLangs: job.subtitleLangs,
        // Resolve the output folder before launching yt-dlp in its work folder.
        dir: privateFolder(job),
        baseName: MEDIA,
        ffmpegPath: this.ffmpegPath,
        rateLimitBytes: ctx.rateLimitBytes,
        sourceHeight,
        headers: headersOf(ctx),
        cookieFile,
      }),
    );
    if (child === null) return;

    const stderr = captureStderr(child);
    let file: { height: number | null; path: string } | null = null;

    const onLine = (line: string): void => {
      const parsed = parseLine(line);
      // A stop hides every event, but the name of a file that finished first must be kept.
      if (entry.stopping !== null && parsed.type !== 'file') return;
      if (parsed.type === 'progress') {
        const { bytesDone, bytesTotal, speed, eta } = parsed;
        this.emit({ jobId: job.id, type: 'progress', bytesDone, bytesTotal, speed, eta });
      } else if (parsed.type === 'merging') this.emit({ jobId: job.id, type: 'merging' });
      else if (parsed.type === 'file' && file?.path !== '') file = { height: parsed.height, path: parsed.path };
    };

    const lastLine = readLines(child.stdout, onLine);
    // With `--print` yt-dlp reports the steps after the transfer here, and nothing else of use.
    readLines(child.stderr, line => { if (parseLine(line).type === 'merging') onLine(line); });

    child.on('error', () => {
      // Only a failed spawn ends the job here; a running process ends with 'close'.
      if (child.pid !== undefined) return;
      release({ jobId: job.id, type: 'error', outcome: 'failed', reason: 'yt-dlp is not installed', retryable: false });
    });

    // 'close' fires after the output streams are drained, so no line is lost.
    child.on('close', (code) => {
      lastLine();
      if (code !== 0) {
        return release(entry.stopping !== null ? null : { jobId: job.id, type: 'error', ...classify(stderr(), cookies) });
      }
      let names: string[] = [];
      try {
        names = readdirSync(privateFolder(job));
      } catch { /* No finished file can be found. */ }
      const main = finishedName(privateFolder(job), names, file);
      const stem = main === null ? '' : win32.basename(main, win32.extname(main));
      const output = (from: string) => ({ from, rest: from.slice(stem.length) });
      const subtitles = names.filter(name => name.startsWith(stem) && SUBTITLE.test(name.slice(stem.length)));
      this.finish(job, job.baseName, main === null ? null : output(main), subtitles.map(output), file?.height ?? null, entry, release);
    });
  }

  /**
   * A5 C25, C26: a file job with a one-shot sign-in, downloaded by yt-dlp as a plain file in the job's private
   * folder (no height check, no `probed`). Exit 0 is `done` only when that file is there; the printed path is not used. A failure is classified by safeClassify; `unsupported site`
   * (an HTML answer) becomes "this link is a web page, not a file", not retried.
   */
  private plainFile(job: Job, fileName: string, ctx: StartContext, entry: Running, release: Release): void {
    const cookies = cookiesOf(ctx);
    if (cookies === null) {
      // The start guard requires a one-shot sign-in, so this is not reached; never a yt-dlp run without one.
      release({ jobId: job.id, type: 'error', outcome: 'failed', reason: 'not a media download', retryable: false });
      return;
    }
    const child = this.launchSignedIn(job.id, entry, release, cookies, (cookieFile) =>
      plainFileArgs({
        url: job.url,
        dir: privateFolder(job),
        fileName: PLAIN,
        cookieFile,
        rateLimitBytes: ctx.rateLimitBytes,
        headers: headersOf(ctx),
      }),
    );
    if (child === null) return;

    const stderr = captureStderr(child);
    const onLine = (line: string): void => {
      if (entry.stopping !== null) return;
      const parsed = parseLine(line);
      if (parsed.type !== 'progress') return;
      const { bytesDone, bytesTotal, speed, eta } = parsed;
      this.emit({ jobId: job.id, type: 'progress', bytesDone, bytesTotal, speed, eta });
    };
    const lastLine = readLines(child.stdout, onLine);

    child.on('error', () => {
      // Only a failed spawn ends the job here; a running process ends with 'close'.
      if (child.pid !== undefined) return;
      release({ jobId: job.id, type: 'error', outcome: 'failed', reason: 'yt-dlp is not installed', retryable: false });
    });

    child.on('close', (code) => {
      lastLine();
      if (code !== 0) {
        if (entry.stopping !== null) return release(null);
        const c = safeClassify(stderr());
        // P7g: an HTML answer at run time is a web page, not a file; nothing was saved.
        if (c.reason === UNSUPPORTED_SITE) return release({ jobId: job.id, type: 'error', outcome: 'failed', reason: WEB_PAGE, retryable: false });
        return release({ jobId: job.id, type: 'error', ...c });
      }
      const rest = win32.extname(fileName);
      this.finish(job, win32.basename(fileName, rest), { from: PLAIN, rest }, [], null, entry, release);
    });
  }

  private emit(ev: EngineEvent): void {
    for (const l of this.listeners) l(ev);
  }
}
