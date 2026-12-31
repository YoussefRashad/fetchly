import type { Snapshot } from '../../../shared/types';

/** Links that were just added, and what the queue held before that. Add returns no id. */
export interface Added {
  urls: readonly string[];
  known: ReadonlySet<string>;
}

export const knownIds = ({ jobs, groups }: Snapshot): ReadonlySet<string> => new Set([...jobs, ...groups].map(entry => entry.id));

export type AddedTarget = { kind: 'job' | 'group'; id: string };

/**
 * The new downloads and playlists for these links, in list order. Null while one is missing, and an empty list when a
 * link has more than one, because nobody can tell then which one the user added.
 */
export function addedDownloads({ urls, known }: Added, { jobs, groups }: Snapshot): AddedTarget[] | null {
  const wanted = new Set(urls);
  const seen = new Set<string>();
  const targets: AddedTarget[] = [];
  const add = (kind: AddedTarget['kind'], id: string, url: string) => {
    targets.push({ kind, id });
    if (seen.has(url)) return false;
    seen.add(url);
    return true;
  };
  for (const group of groups) {
    if (!known.has(group.id) && wanted.has(group.url) && !add('group', group.id, group.url)) return [];
  }
  for (const job of jobs) {
    if (job.groupId === null && !known.has(job.id) && wanted.has(job.url) && !add('job', job.id, job.url)) return [];
  }
  return seen.size === wanted.size ? targets : null;
}
