import type { Job, JobLive } from './types';

export const W_VIDEO = 0.85;
export const W_AUDIO = 0.13;
export const MERGE_AT = 0.98;

/**
 * The current stream's share downloaded, bytesDone / bytesTotal clamped to 0..1. null when the size is not
 * known: bytesTotal null, not finite or <= 0, or bytesDone not finite.
 */
export function streamFraction(job: Job): number | null {
  const total = job.bytesTotal;
  if (total === null || !Number.isFinite(total) || total <= 0) return null;
  if (!Number.isFinite(job.bytesDone)) return null;
  return Math.min(1, Math.max(0, job.bytesDone / total));
}

/** The share of the whole job, 0..1, for aggregates only; null when it is not known. */
export function wholeJobFraction(job: Job, live: JobLive | undefined): number | null {
  const state = job.state;
  if (state === 'done') return 1;
  if (state === 'failed' || state === 'skipped') return null;
  if (state === 'merging') return MERGE_AT;
  if ((state === 'queued' || state === 'probing') && job.bytesDone === 0) return 0;
  const f = streamFraction(job);
  if (f === null) return null;
  if (job.kind === 'file') return f;
  if (job.quality?.kind === 'audio') return f * (W_VIDEO + W_AUDIO);
  const stream = live?.stream ?? null;
  if (stream === 'muxed') return f * (W_VIDEO + W_AUDIO);
  if (stream === 'video') return f * W_VIDEO;
  if (stream === 'audio') return W_VIDEO + f * W_AUDIO;
  return null;
}
