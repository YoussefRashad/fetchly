import type { Snapshot } from '../shared/types';

/** Header values belong to download tools and persistence. Keep the public IPC shape stable. */
export function rendererSnapshot(snapshot: Snapshot): Snapshot {
  return {
    jobs: snapshot.jobs.map(job => job.referer === null && job.userAgent === null
      ? job : { ...job, referer: null, userAgent: null }),
    groups: snapshot.groups,
  };
}
