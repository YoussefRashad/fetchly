import type { Job } from './types';

/** Menu eligibility only. The main process separately verifies the file and its container. */
export function canPlay(job: Job) {
  return job.state === 'done' && job.quality?.kind !== 'audio' && /\.(?:mp4|m4v|webm)$/iu.test(job.fileName ?? '');
}
