import type { Job } from '../shared/types';
import { ExtrasError, type CookieSource, type RunExtras } from './engines/engine';
import type { ProbeHeaders } from './probe';
import { isFixedDir } from './reservedDir';

/** The frozen text for a job whose one-run sign-in is gone (plan 3.4, DV9); A5's sign-in step throws it too (C22). */
export const SIGN_IN_NOT_KEPT = 'the sign-in sent with this link was not kept; send it again from the browser';
export const FOLDER_NOT_FIXED = "Fetchly cannot use this download's folder; add the link again and choose a folder";

/**
 * Supplies the sign-in of one start: a cookie source, or null for none. May throw ExtrasError, whose reason fails the
 * job. A3 passes noSignIn; A5 replaces it with its own step, and A6 wraps A5's.
 */
export type SignInStep = (job: Job) => CookieSource | null;

/** The two stored headers of a job. Pure; never throws; never reads `oneShotLogin`. */
export function headersFor(job: Job): ProbeHeaders {
  return { referer: job.referer, userAgent: job.userAgent };
}

/**
 * A3's sign-in step: A3 holds no cookies, so a job stored with `oneShotLogin: true` cannot start. The app uses A5's
 * step (logins/oneShot.ts, oneShotSignIn) instead; this one stays for A3's specs.
 */
export const noSignIn: SignInStep = (job) => {
  if (job.oneShotLogin) throw new ExtrasError(SIGN_IN_NOT_KEPT);
  return null;
};

/**
 * Checks the stored folder before requesting sign-in, then reads the headers if sign-in succeeds.
 * Returns null when the referer, the User-Agent and the cookies are all null; otherwise the three as one RunExtras.
 */
export function composeExtras(signIn: SignInStep, isWorkFolder?: (dir: string) => boolean): (job: Job) => RunExtras | null {
  return (job) => {
    if (!isFixedDir(job.dir) || isWorkFolder?.(job.dir)) throw new ExtrasError(FOLDER_NOT_FIXED);
    const cookies = signIn(job);
    const { referer, userAgent } = headersFor(job);
    if (referer === null && userAgent === null && cookies === null) return null;
    return { referer, userAgent, cookies };
  };
}
