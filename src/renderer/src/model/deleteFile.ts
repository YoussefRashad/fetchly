import type { Job } from '../../../shared/types';

export interface DeleteTarget {
  id: string;
  fileName: string;
  dir: string;
}

export function deleteTarget({ id, fileName, dir, state }: Job): DeleteTarget | null {
  return state === 'done' && fileName ? { id, fileName, dir } : null;
}

/** A queue refresh must never silently substitute a different file in an open confirmation. */
export function stillDeletable(target: DeleteTarget, jobs: readonly Job[]): boolean {
  return jobs.some(job => job.id === target.id && job.state === 'done' &&
    job.fileName === target.fileName && job.dir === target.dir);
}
