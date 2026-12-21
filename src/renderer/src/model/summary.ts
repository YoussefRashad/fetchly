import type { Job } from '../../../shared/types';

/** The summary supplies whole seconds. Keep the active duration distinct from a clock time. */
export function summaryTime(seconds: number, units: { hours: string; minutes: string; seconds: string }) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = seconds % 60;
  const parts = [];
  if (hours) parts.push(hours + units.hours);
  if (minutes) parts.push(minutes + units.minutes);
  if (rest || parts.length === 0) parts.push(rest + units.seconds);
  return parts.join(' ');
}

export interface Summary {
  speed: number;
  active: number;
  remaining: { bytes: number; approx: boolean } | null;
  eta: { seconds: number; approx: boolean } | null;
}

/**
 * Bytes still to fetch, max(0, total - done), or null when the job has no known size (a total that is null,
 * non-finite, <= 0 or above Number.MAX_SAFE_INTEGER, or a bytesDone that is non-finite or above it in magnitude).
 */
function bytesLeft(job: Job): number | null {
  const total = job.bytesTotal;
  const done = job.bytesDone;
  if (total === null || !Number.isFinite(total) || total <= 0 || total > Number.MAX_SAFE_INTEGER) return null;
  if (!Number.isFinite(done) || Math.abs(done) > Number.MAX_SAFE_INTEGER) return null;
  return Math.max(0, total - done);
}

/** A job's speed when it is finite and in 0..Number.MAX_SAFE_INTEGER, else 0. */
function countedSpeed(job: Job): number {
  const speed = job.speed;
  return Number.isFinite(speed) && speed >= 0 && speed <= Number.MAX_SAFE_INTEGER ? speed : 0;
}

/** Math.ceil(bytes / speed), or null when speed is not above 0 or the result is above Number.MAX_SAFE_INTEGER. */
function etaSeconds(bytes: number, speed: number): number | null {
  if (!(speed > 0)) return null;
  const seconds = Math.ceil(bytes / speed);
  return seconds <= Number.MAX_SAFE_INTEGER ? seconds : null;
}

/**
 * The figures of the summary strip: speed and eta over downloading jobs, remaining over queued, probing and downloading ones.
 * A byte count above Number.MAX_SAFE_INTEGER in magnitude is not known, a speed above it adds 0, and eta is null when its
 * seconds would exceed it.
 */
export function summary(jobs: Job[]): Summary {
  let speed = 0;
  let active = 0;
  let remainingBytes = 0;
  let remainingKnown = false;
  let remainingApprox = false;
  let etaBytes = 0;
  let etaKnown = false;
  let etaApprox = false;

  for (const job of jobs) {
    const state = job.state;
    if (state === 'probing' || state === 'downloading' || state === 'merging') active += 1;
    if (state !== 'queued' && state !== 'probing' && state !== 'downloading') continue;

    const left = bytesLeft(job);
    const approx = job.kind === 'media' || left === null;
    if (left !== null) {
      remainingBytes += left;
      remainingKnown = true;
    }
    if (approx) remainingApprox = true;

    if (state === 'downloading') {
      speed += countedSpeed(job);
      if (left !== null) {
        etaBytes += left;
        etaKnown = true;
      }
      if (approx) etaApprox = true;
    }
  }

  const seconds = etaKnown ? etaSeconds(etaBytes, speed) : null;
  return {
    speed,
    active,
    remaining: remainingKnown ? { bytes: remainingBytes, approx: remainingApprox } : null,
    eta: seconds !== null ? { seconds, approx: etaApprox } : null,
  };
}
