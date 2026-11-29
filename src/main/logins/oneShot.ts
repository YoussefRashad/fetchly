/**
 * A5 C21, C22: the one-shot cookies held for jobs (main memory only, outside the queue; never persisted, logged or sent
 * over IPC), and the sign-in step that hands them to a start.
 */
import type { WireCookie } from '../../shared/protocol';
import type { Job } from '../../shared/types';
import { ExtrasError, type CookieSource } from '../engines/engine';
import { SIGN_IN_NOT_KEPT, type SignInStep } from '../extras';

/** The held one-shot cookies, by job id. */
export interface OneShot {
  /** Keeps a frozen copy of `cookies` for the job, replacing an earlier one. */
  hold(jobId: string, cookies: readonly WireCookie[]): void;
  /** The cookies held for the job, or null. */
  get(jobId: string): readonly WireCookie[] | null;
  /** Drops every entry whose job is not in `jobs` or is done. A failed job keeps its cookies (the user may retry). */
  retain(jobs: readonly Job[]): void;
}

export function createOneShot(): OneShot {
  const held = new Map<string, readonly WireCookie[]>();
  return {
    hold(jobId, cookies) {
      held.set(jobId, Object.freeze(cookies.map((c) => Object.freeze({ ...c }))));
    },
    get(jobId) {
      return held.get(jobId) ?? null;
    },
    retain(jobs) {
      const kept = new Set(jobs.filter((j) => j.state !== 'done').map((j) => j.id));
      for (const id of [...held.keys()]) if (!kept.has(id)) held.delete(id);
    },
  };
}

/**
 * A5's sign-in step (replaces A3's noSignIn): no sign-in for a job without `oneShotLogin`; the held cookies for one
 * with it; and when none are held (a restart, a group job), ExtrasError(SIGN_IN_NOT_KEPT): the job fails at start, with
 * no automatic retry and its partial data kept.
 */
export function oneShotSignIn(store: Pick<OneShot, 'get'>): SignInStep {
  return (job): CookieSource | null => {
    if (!job.oneShotLogin) return null;
    const cookies = store.get(job.id);
    if (cookies === null) throw new ExtrasError(SIGN_IN_NOT_KEPT);
    return { origin: 'oneShot', cookies };
  };
}
