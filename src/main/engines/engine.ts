import type { WireCookie } from '../../shared/protocol';
import type { Job, Settings } from '../../shared/types';

export type EngineEvent = { jobId: string } & (
  | { type: 'progress'; bytesDone: number; bytesTotal: number | null; speed: number; eta: number | null }
  | { type: 'merging' }
  | { type: 'named'; fileName: string }
  | { type: 'done'; fileName: string; actualHeight: number | null; finalBytes?: number }
  /** `saved`: the file itself is published, so a job without another retry is done, and `reason` says what is missing. */
  | { type: 'error'; outcome: 'failed' | 'skipped'; reason: string; retryable: boolean; saved?: SavedFile }
  /** Highest video height the site offers, read before the download. Always finite and > 0;
   *  an engine never emits another value (no height known: no event). */
  | { type: 'probed'; sourceHeight: number }
);

export interface SavedFile { fileName: string; actualHeight: number | null; finalBytes: number }

/**
 * A sign-in held for one run (A5 C22): the one-shot cookies a hand-off carried, held in main memory for the job. A6
 * widens the union. Never stored, logged or sent over IPC.
 */
export type CookieSource = { readonly origin: 'oneShot'; readonly cookies: readonly WireCookie[] };

/**
 * What one run of a job sends besides its link. `StartContext.extras: null` and an object whose three values are all
 * null mean the same. The media engine reads `cookies` only to write each yt-dlp process's cookie file (A5 C24); the
 * file engine (aria2) never reads it.
 */
export interface RunExtras {
  referer: string | null;
  userAgent: string | null;
  cookies: CookieSource | null;
}

/** Thrown by `QueueDeps.extrasFor` when a job cannot start: `reason` is shown to the user as is. */
export class ExtrasError extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'ExtrasError';
  }
}

export interface StartContext {
  settings: Settings;
  /** bytes per second for this one job, null = unlimited */
  rateLimitBytes: number | null;
  /** The headers (and, from A5, the sign-in) of this one start; null = none. */
  extras: RunExtras | null;
  /** Whether another job holds this final path: a finished download never takes it. Absent: none does. */
  reserved?: (path: string) => boolean;
}

/**
 * A stop that rejects with this released the job, but a process that its tool started may still write. The job must not
 * run again before the user, or the next start of the app, has confirmed that no such process is left.
 */
export class WriterMayRemain extends Error {}

export type EngineListener = (ev: EngineEvent) => void;

export interface Engine {
  start(job: Job, ctx: StartContext): void;
  /**
   * Stops the download and keeps resumable data. Non-resumable transfers use private staging.
   * Resolves = the stop is confirmed: the engine released the job and emits no event for it.
   * Resolves at once when the engine does not own the job.
   * Rejects with WriterMayRemain = released, but not safe to start again.
   * Rejects otherwise = the stop is not confirmed. The engine keeps reporting the job until its final event.
   * A staged completion can win a simultaneous stop and deliver that event before rejection.
   * Otherwise the engine still owns the job and a later stop tries again.
   */
  stop(jobId: string): Promise<void>;
  /**
   * Stops the download, then deletes its private folder. Files at the final name are never touched.
   * An unconfirmed stop rejects before cleanup.
   */
  discard(job: Job): Promise<void>;
  /** The job is saved as done, so its private folder can go. Before that, a crash still needs its record. */
  settled?(job: Job): void;
  on(listener: EngineListener): void;
}
