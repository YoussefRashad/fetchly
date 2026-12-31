import { lstatSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { win32 } from 'node:path';
import { dirKey } from './naming';

/** What the check reads of an entry on disk. `BigIntStats` from node:fs fits it. */
export interface DirStat {
  readonly dev: bigint;
  readonly ino: bigint;
  isDirectory(): boolean;
}

/** The disk calls the check makes. Each throws a Node error with a `code` when it fails. Tests pass a fake. */
export interface DirFs {
  /** The entry itself, links not followed. */
  lstat(path: string): DirStat;
  /** The entry links and junctions point to. */
  stat(path: string): DirStat;
  /** The final path, links and junctions followed. */
  realpath(path: string): string;
}

export const nodeDirFs: DirFs = {
  lstat: (path) => lstatSync(path, { bigint: true }),
  stat: (path) => statSync(path, { bigint: true }),
  realpath: (path) => realpathSync.native(path),
};

/** The longest path Windows accepts. A longer `dir` is not looked up (review A5 S4). */
export const MAX_DIR_LENGTH = 32_767;
/** The most missing folders one check walks up through (review A5 S4). */
export const MAX_MISSING_PARTS = 64;

/**
 * Where a folder is on disk: the nearest existing ancestor (its final path and its volume and file id) and the folders
 * still missing below it, case-folded (`missing`, for comparing) and as spelled (`names`, for creating).
 * `unknown`: the folder's identity cannot be established.
 */
type Located =
  | {
      readonly kind: 'found';
      readonly real: string;
      readonly dev: bigint;
      readonly ino: bigint;
      readonly missing: readonly string[];
      readonly names: readonly string[];
    }
  | { readonly kind: 'unknown' };

const UNKNOWN: Located = { kind: 'unknown' };

/**
 * Lookup errors that mean the entry is not there. ENOTDIR: a part of the path is a file; the walk then reaches that file
 * and stops as `unknown`. Any other error (access denied, a share that does not answer) is not proof of absence (S1).
 */
function isAbsent(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/**
 * A missing folder name that Windows creates under that same name. Win32 drops trailing dots and spaces (`tmp.` makes
 * `tmp`), and a colon names a stream, so such names are `unknown` rather than compared.
 */
function isPlainName(name: string): boolean {
  return name.length > 0 && !/[. ]$/u.test(name) && !name.includes(':');
}

/**
 * A case fold for missing names. Windows compares names through its own upper-case table; folding through upper and
 * then lower case makes every pair Windows treats as equal equal here too, and a few more ('ss' and 'ß'), which only
 * refuses more.
 */
function fold(name: string): string {
  return name.toUpperCase().toLowerCase();
}

/**
 * Walks up from `dir` with lstat to the nearest entry that exists, then follows it (S1, S3, S4):
 * - only ENOENT/ENOTDIR moves up; any other lstat error is `unknown`;
 * - an entry that exists but cannot be followed (a dangling link or junction, access denied while resolving) is
 *   `unknown`, never its parent plus its own name;
 * - an entry that is not a directory, or that has no file id or no volume id (libuv reports 0 when Windows cannot
 *   give it, review A5 re-review), is `unknown`: a share that hides its volume id could otherwise pass as a different
 *   folder;
 * - a path longer than MAX_DIR_LENGTH, or more than MAX_MISSING_PARTS missing folders, is `unknown`.
 */
function locate(dir: string, fs: DirFs): Located {
  if (dir.length > MAX_DIR_LENGTH) return UNKNOWN;
  const names: string[] = [];
  let at = win32.resolve(dir);
  for (;;) {
    try {
      fs.lstat(at);
    } catch (err) {
      if (!isAbsent(err)) return UNKNOWN;
      const parent = win32.dirname(at);
      const name = win32.basename(at);
      if (parent === at || names.length >= MAX_MISSING_PARTS || !isPlainName(name)) return UNKNOWN;
      names.push(name);
      at = parent;
      continue;
    }
    try {
      const real = fs.realpath(at);
      const target = fs.stat(at);
      if (!target.isDirectory() || target.ino === 0n || target.dev === 0n) return UNKNOWN;
      // realpath and stat are two lookups: a link retargeted between them would pair one folder's final path with
      // another's ids. The final path must name the folder whose ids were read (A5 re-review, fresh pass B1).
      const named = fs.stat(real);
      if (named.dev !== target.dev || named.ino !== target.ino) return UNKNOWN;
      names.reverse();
      return { kind: 'found', real, dev: target.dev, ino: target.ino, missing: names.map(fold), names };
    } catch {
      return UNKNOWN;
    }
  }
}

/** Volume, file id and folded missing components, or null when the folder cannot be identified. */
export function folderIdentity(dir: string, fs: DirFs = nodeDirFs): string | null {
  if (!isFixedDir(dir)) return null;
  return appFolderIdentity(dir, fs);
}

/** The path behind links and short names, with its missing folders. Null when the folder cannot be identified. */
export function resolvedDir(dir: string, fs: DirFs = nodeDirFs): string | null {
  const found = locate(dir, fs);
  return found.kind === 'unknown' ? null : win32.join(found.real, ...found.names);
}

/** App-owned paths are looked up literally, even if they contain an aria2 substitution marker. */
export function appFolderIdentity(dir: string, fs: DirFs = nodeDirFs): string | null {
  if (!dir.isWellFormed() || !isFullyQualified(dir) || dir.includes('\0')) return null;
  const found = locate(dir, fs);
  return found.kind === 'unknown' ? null : JSON.stringify([String(found.dev), String(found.ino), ...found.missing]);
}

function sameParts(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((part, i) => part === b[i]);
}

/** The located folder as one spelling: the final path of the existing ancestor plus the missing parts. */
function realKey(at: Located & { kind: 'found' }): string {
  return dirKey(win32.join(at.real, ...at.missing));
}

/**
 * Queue reservations must follow junctions, mapped drives and missing subfolders. Always retain the
 * lexical key, even for old jobs on offline volumes. Scope this cache to one scan: folder identities
 * can change between requests. This is not an authorization check (use isReservedDir for that).
 */
export function directoryKeys(fs: DirFs = nodeDirFs): (dir: string) => readonly string[] {
  const cache = new Map<string, readonly string[]>();
  return (dir) => {
    const cached = cache.get(dir);
    if (cached) return cached;
    const keys = [dirKey(dir)];
    const at = isFixedDir(dir) ? locate(dir, fs) : UNKNOWN;
    if (at.kind === 'found') keys.push(realKey(at), `id:${at.dev}:${at.ino}:${at.missing.join('\\')}`);
    cache.set(dir, keys);
    return keys;
  };
}

/**
 * Review A5-09: whether `dir` is, or may be, the reserved cookie folder. Fail closed: true when the spellings match,
 * when both name the same folder on disk (same final path, or the same volume and file id of the nearest existing
 * ancestor with the same missing parts, which also catches a UNC share of a local folder, S2), and when the identity
 * of either folder cannot be established (S1, S3). Reads the disk synchronously: a few lookups per path part.
 */
export function isReservedDir(dir: string, reserved: string, fs: DirFs = nodeDirFs): boolean {
  return creationPath(dir, reserved, fs) === null;
}

/**
 * Where to make `dir` when it is not the reserved folder (`isReservedDir` false): the final path of its nearest
 * existing ancestor joined with the missing folders as spelled. Null when `isReservedDir` is true. `mkdir` on this
 * path does not pass through the links of `dir`, so a link retargeted after the check cannot make the reserved folder
 * (review A5 re-review, pass 2).
 */
export function creationPath(dir: string, reserved: string, fs: DirFs = nodeDirFs): string | null {
  const at = plan(dir, reserved, fs);
  return at === null ? null : win32.join(at.real, ...at.names);
}

/** A drive spelling (`C:`), the only place a colon may stand. */
const DRIVE = /^[A-Za-z]:$/u;
/** Characters yt-dlp's sanitize_path replaces in a path part on Windows (`<>:"|?*`), and Win32 refuses. */
const REWRITTEN_CHAR = /[<>:"|?*]/u;
/**
 * White space as Python's str.isspace() and str.strip() see it, which is what yt-dlp strips (A5 fresh review): \s plus
 * U+001C-U+001F and U+0085, which JavaScript's \s and trim() miss. \s also holds U+FEFF, which Python keeps; refusing
 * it too only refuses more.
 */
function isPySpace(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const code = ch.charCodeAt(0);
  return (code >= 0x1c && code <= 0x1f) || code === 0x85 || /\s/u.test(ch);
}

function hasStableParts(dir: string): boolean {
  if (!dir.isWellFormed() || isPySpace(dir[0]) || isPySpace(dir.at(-1))) return false;
  return dir.split(/[\\/]/u).every((part, i) => {
    if (part === '' || part === '.' || part === '..') return true;
    if (i === 0 && DRIVE.test(part)) return true;
    const last = part.at(-1);
    return last !== '.' && !isPySpace(last) && !REWRITTEN_CHAR.test(part);
  });
}

/** Whether the path starts at a drive root or a UNC server and share. */
export function isFullyQualified(path: string): boolean {
  if (/^[A-Za-z]:[\\/]/u.test(path)) return true;
  const unc = /^[\\/]{2}([^\\/]+)[\\/]([^\\/]+)/u.exec(path);
  if (!unc) return false;
  const [, server, share] = unc;
  return server !== '?' && server !== '.' && server !== '..' && share !== '.' && share !== '..';
}

/** Checks the folder's Windows root, length and literal spelling without accessing the filesystem. */
export function isFixedDir(dir: string): boolean {
  return dir.length <= MAX_DIR_LENGTH && !dir.includes('\0') && !dir.includes('${') && isFullyQualified(dir) && hasStableParts(dir);
}

/** Cookie folders still appear in yt-dlp arguments, where variables can expand. */
export function isSpelledAsIs(dir: string): boolean {
  return !/[%$]/u.test(dir) && !dir.startsWith('~') && !/^[\\/]{2}[?.][\\/]/u.test(dir) && hasStableParts(dir);
}

/** `dir` located when it is not (and cannot be) the reserved folder; null otherwise. */
function plan(dir: string, reserved: string, fs: DirFs): (Located & { kind: 'found' }) | null {
  // Raw lengths first: the spelling check and dirKey walk the whole string (A5 re-review NON-BLOCKING 1).
  if (dir.length > MAX_DIR_LENGTH || reserved.length > MAX_DIR_LENGTH) return null;
  // yt-dlp escapes the full output path with literalTemplate. The aria2 dir option still expands ${...}.
  if (!isFixedDir(dir)) return null;
  if (dirKey(dir) === dirKey(reserved)) return null;
  const a = locate(dir, fs);
  if (a.kind === 'unknown') return null;
  const b = locate(reserved, fs);
  if (b.kind === 'unknown') return null;
  if (realKey(a) === realKey(b)) return null;
  if (a.dev === b.dev && a.ino === b.ino && sameParts(a.missing, b.missing)) return null;
  return a;
}

/** The check's disk calls plus making one folder. `mkdir` is not recursive and throws EEXIST when the name is taken. */
export interface MakeFs extends DirFs {
  mkdir(path: string): void;
}

export const nodeMakeFs: MakeFs = { ...nodeDirFs, mkdir: (path) => mkdirSync(path) };

/** `made`: `dir` now exists and is the folder made. `refused`: `chooseFolder`. `cannotWrite`: a folder could not be made. */
export type MakeResult = 'made' | 'refused' | 'cannotWrite';

/**
 * Makes the download folder `dir` unless it is (or may be) the reserved folder (A5 re-review, pass 3):
 * - each missing folder is made on its own, not recursively, under the final path of the nearest existing folder;
 * - after each step the name is read with lstat, links not followed: a name that is not a plain folder (a link or
 *   junction someone put there, or a file) is `refused`, so nothing is made through it;
 * - then `dir` itself must exist, pass the reserved check again, and resolve to the folder just made (`refused`
 *   otherwise), so the queue never gets a folder other than the one checked and made.
 * A link retargeted after this returns is the TODO.md residual (A5 R6).
 */
export function makeDownloadDir(dir: string, reserved: string, fs: MakeFs = nodeMakeFs, existingOnly: boolean | 'childOnly' = false): MakeResult {
  const first = plan(dir, reserved, fs);
  // A saved rule is a reference to an existing folder, never a request to create a replacement.
  if (first === null || (existingOnly === true && first.names.length > 0)) return 'refused';
  if (existingOnly === 'childOnly' && first.names.length > 1) return 'refused';
  let at = first.real;
  let leaf: Pick<DirStat, 'dev' | 'ino'> = first;
  for (const name of first.names) {
    at = win32.join(at, name);
    try {
      fs.mkdir(at);
    } catch (err) {
      if ((err as NodeJS.ErrnoException | null)?.code !== 'EEXIST') return 'cannotWrite';
    }
    try {
      // lstat reports a link or junction as not a directory (Node: a reparse point lstats as a symbolic link).
      const entry = fs.lstat(at);
      if (!entry.isDirectory()) return 'refused';
      leaf = entry;
    } catch {
      return 'refused';
    }
  }
  const now = plan(dir, reserved, fs);
  if (now === null || now.names.length > 0 || dirKey(now.real) !== dirKey(at)) return 'refused';
  // A case-sensitive tree can have distinct leaves with the same folded path.
  if (leaf.dev !== now.dev || leaf.ino !== now.ino) return 'refused';
  return 'made';
}

/**
 * Exclude the installer tree even via a junction or another drive spelling. Compare missing names
 * under their nearest existing folder too. Stored destinations can contain literal $ and %.
 */
export function touchesToolDir(dir: string, binDir: string, fs: DirFs = nodeDirFs): boolean {
  if (!isFixedDir(dir)) return true;
  const tools = locate(binDir, fs);
  const target = locate(dir, fs);
  if (tools.kind === 'unknown' || target.kind === 'unknown') return true;
  const root = realKey(tools);
  const path = realKey(target);
  if (path === root || path.startsWith(root + '\\')) return true;
  if (target.dev !== tools.dev) return false;
  if (target.ino === tools.ino) return tools.missing.every((part, i) => target.missing[i] === part);
  if (tools.missing.length > 0) return false;

  // A share or mapped drive can give a child a different final path. Walk its existing
  // parents on this volume by ID. Never guess when an ancestor cannot be identified.
  let at = target.real;
  for (;;) {
    const parent = win32.dirname(at);
    if (at === parent) {
      if (dirKey(at) === dirKey(win32.parse(tools.real).root)) return false;
      // A same-volume share or mapped root can itself be a staging subfolder. Permit a
      // different root only when its ID is a proven ancestor of the tool directory.
      try {
        const boundary = fs.stat(at);
        if (!boundary.isDirectory() || boundary.dev !== tools.dev || !boundary.ino) return true;
        let above = win32.dirname(tools.real);
        for (;;) {
          const ancestor = fs.stat(above);
          if (!ancestor.isDirectory() || ancestor.dev !== tools.dev || !ancestor.ino) return true;
          if (boundary.ino === ancestor.ino) return false;
          const next = win32.dirname(above);
          if (next === above) return true;
          above = next;
        }
      } catch {
        return true;
      }
    }
    try {
      const entry = fs.stat(parent);
      if (!entry.isDirectory() || !entry.dev || !entry.ino) return true;
      if (entry.dev !== tools.dev) return false;
      if (entry.ino === tools.ino) return true;
    } catch {
      return true;
    }
    at = parent;
  }
}

/** The files Fetchly's store writes in its data folder, with the staging copy `writeAtomic` renames over each. */
export const STORE_NAMES: readonly string[] = [
  'jobs.json',
  'jobs.json.tmp',
  'settings.json',
  'settings.json.tmp',
  'pairing.json',
  'pairing.json.tmp',
  'stages.json',
  'stages.json.tmp',
];

const STORE_KEYS = new Set(STORE_NAMES.map(fold));

/**
 * Whether making or downloading into `dir` could touch Fetchly's data folder `appData` (A5 final review): true when
 * `dir` is (or may be) that folder itself, or when `dir` or one of its ancestors is named like a store file and sits
 * directly in it, so a folder made there would stand where the store writes. Same identity rules as `isReservedDir`,
 * fail closed; an ancestor's parent is only looked up when the ancestor has a store file's name.
 */
export function touchesAppData(dir: string, appData: string, fs: DirFs = nodeDirFs): boolean {
  if (isReservedDir(dir, appData, fs)) return true;
  let at = win32.resolve(dir);
  for (;;) {
    const parent = win32.dirname(at);
    if (parent === at) return false;
    if (STORE_KEYS.has(fold(win32.basename(at))) && isReservedDir(parent, appData, fs)) return true;
    at = parent;
  }
}
