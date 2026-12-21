import { lstatSync, mkdtempSync, readdirSync, rmdirSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { folderIdentity } from './reservedDir';

const WORK_NAME = /^ytdlp-work-[A-Za-z0-9]{6}$/u;
const runFolders = new Map<string, Set<string>>();

function identity(path: string): string {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || !stat.dev || !stat.ino) throw Error('Invalid work folder');
  return String(stat.dev) + ':' + String(stat.ino);
}

/** Verify the current directory on each launch. A failed check retires it for this run. */
export function createWorkFolder(dataDir: string, fs: { mkdtempSync(prefix: string): string } = { mkdtempSync }): () => string {
  let current: { path: string; id: string } | undefined;
  const paths = runFolders.get(dataDir) ?? new Set<string>();
  runFolders.set(dataDir, paths);
  return () => {
    if (current) {
      try {
        if (identity(current.path) !== current.id) throw Error('Work folder replaced');
        return current.path;
      } catch (error) {
        current = undefined;
        throw error;
      }
    }
    const path = fs.mkdtempSync(join(dataDir, 'ytdlp-work-'));
    if (paths.has(path)) throw Error('Retired work folder');
    current = { path, id: identity(path) };
    paths.add(path);
    return path;
  };
}

interface WorkFolderFs {
  readdirSync(dir: string): string[];
  lstatSync(path: string): { isFile(): boolean };
  folderIdentity(path: string): string | null;
}

/** A work directory or a destination that cannot be distinguished from one. */
export function isWorkFolder(
  dir: string,
  dataDir: string,
  fs: WorkFolderFs = { readdirSync, lstatSync, folderIdentity },
  getWorkFolder?: () => string,
): boolean {
  let names: string[];
  try {
    names = fs.readdirSync(dataDir);
  } catch {
    return true;
  }
  const paths = new Set(names.filter(name => WORK_NAME.test(name)).map(name => join(dataDir, name)));
  const returned = runFolders.get(dataDir);
  if (!returned?.size && getWorkFolder) {
    try {
      paths.add(getWorkFolder());
    } catch {
      // A failed creation adds no current directory to the listing.
    }
  }
  for (const path of returned ?? []) {
    if (win32.resolve(dir) === win32.resolve(path)) return true;
    paths.add(path);
  }

  let destination: string | null | undefined;
  for (const path of paths) {
    try {
      if (fs.lstatSync(path).isFile()) continue;
    } catch {
      // An unreadable entry still needs the identity check.
    }
    if (destination === undefined) destination = fs.folderIdentity(dir);
    const candidate = fs.folderIdentity(path);
    if (destination === null || candidate === null || candidate === destination) return true;
  }
  return false;
}

/** A missing work-folder name under the data directory or a parent of unknown identity. */
export function wouldCreateWorkFolder(dir: string, dataDir: string): boolean {
  let at = win32.resolve(dir);
  for (;;) {
    const parent = win32.dirname(at);
    if (at === parent) return false;
    if (WORK_NAME.test(win32.basename(at))) {
      try {
        lstatSync(at);
      } catch (err) {
        if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
          const id = folderIdentity(parent);
          if (id === null || id === folderIdentity(dataDir)) return true;
        }
      }
    }
    at = parent;
  }
}

/** Removes only empty, plain work directories from earlier runs. */
export function sweepWorkFolders(dataDir: string, getWorkFolder: () => string): void {
  try {
    const current = getWorkFolder();
    const protectedPaths = new Set([current, ...runFolders.get(dataDir) ?? []]);
    for (const name of readdirSync(dataDir)) {
      if (!WORK_NAME.test(name)) continue;
      const path = join(dataDir, name);
      if (protectedPaths.has(path)) continue;
      try {
        const entry = lstatSync(path);
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
        // A case-only rename can still name a directory used in this run.
        if ([...protectedPaths].some(used => {
          if (path.toLowerCase() !== used.toLowerCase()) return false;
          const id = folderIdentity(path);
          const original = folderIdentity(used);
          return id === null || original === null || id === original;
        })) continue;
        rmdirSync(path);
      } catch {
        // A non-empty, locked or unreadable directory stays for a later sweep.
      }
    }
  } catch {
    // Without the current directory or the listing there is nothing safe to sweep.
  }
}
