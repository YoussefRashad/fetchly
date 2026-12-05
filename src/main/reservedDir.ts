import { lstatSync, realpathSync, statSync } from 'node:fs';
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
      names.reverse();
      return { kind: 'found', real, dev: target.dev, ino: target.ino, missing: names.map(fold), names };
    } catch {
      return UNKNOWN;
    }
  }
}

function sameParts(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((part, i) => part === b[i]);
}

/** The located folder as one spelling: the final path of the existing ancestor plus the missing parts. */
function realKey(at: Located & { kind: 'found' }): string {
  return dirKey(win32.join(at.real, ...at.missing));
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
  if (dirKey(dir) === dirKey(reserved)) return null;
  const a = locate(dir, fs);
  if (a.kind === 'unknown') return null;
  const b = locate(reserved, fs);
  if (b.kind === 'unknown') return null;
  if (realKey(a) === realKey(b)) return null;
  if (a.dev === b.dev && a.ino === b.ino && sameParts(a.missing, b.missing)) return null;
  return win32.join(a.real, ...a.names);
}
