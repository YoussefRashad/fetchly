import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Job } from '../shared/types';
import { privateFolder } from './privateFolder';
import { isFixedDir } from './reservedDir';

/** yt-dlp's names for unfinished data, after the base name. */
const PARTIAL = /^\.(?:f\d+\.[a-z0-9]{1,5}(?:\..+)?|[a-z0-9]{1,5}(?:\.part(?:-Frag\d+(?:\.part)?)?(?:\.ytdl)?|\.ytdl))$/iu;

const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);

async function leftover(job: Job): Promise<string | null> {
  // A download that ran in this version has its private folder, or left nothing.
  if (job.state === 'done' || job.state === 'skipped' || !(job.bytesDone > 0 || job.interrupted)) return null;
  if (!isFixedDir(job.dir) || await exists(privateFolder(job))) return null;
  if (job.kind === 'file' && job.fileName !== null && !job.oneShotLogin) {
    return await exists(join(job.dir, job.fileName + '.aria2')) ? join(job.dir, job.fileName) : null;
  }
  const base = job.kind === 'file' ? job.fileName : job.baseName;
  if (base === null) return null;
  const names = await readdir(job.dir).catch((): string[] => []);
  const name = names.find(entry => entry.startsWith(base) &&
    (job.kind === 'file' ? /^\.(?:part|ytdl)$/iu : PARTIAL).test(entry.slice(base.length)));
  return name === undefined ? null : join(job.dir, name);
}

/**
 * Versions up to 0.1.0-beta.1 kept unfinished data at the final name. Those downloads start from zero in a private
 * folder. Their old files are only looked for, so the user can be told where they are: never read, moved or deleted.
 */
export async function oldPartials(jobs: readonly Job[]): Promise<string[]> {
  const found = await Promise.all(jobs.map(job => leftover(job).catch(() => null)));
  return found.filter(path => path !== null);
}
