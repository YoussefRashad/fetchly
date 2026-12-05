/**
 * A5 C18, C29: the cookie file of one yt-dlp process (Netscape format), written to `tmp/` and removed when that process
 * closes; and the sweep of `tmp/`. All synchronous, so a start that writes a file spawns in the same turn. No error text
 * here ever holds a cookie field; nothing is logged.
 */
import type { closeSync, lstatSync, openSync, readdirSync, rmSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import type { WireCookie } from '../../shared/protocol';
import { dirKey } from '../naming';
import { isSpelledAsIs } from '../reservedDir';

/** The file I/O the cookie files use; injected so specs can make each step fail. */
export interface CookieFileDeps {
  randomBytes(n: number): Buffer;
  openSync: typeof openSync;
  writeSync: typeof writeSync;
  closeSync: typeof closeSync;
  rmSync: typeof rmSync;
  readdirSync: typeof readdirSync;
  lstatSync: typeof lstatSync;
  /** Called as `statSync(path, { bigint: true })`: the volume and file id of the folder and of each job's folder. */
  statSync: typeof statSync;
  /** The destination folder of every job in the queue (any state); null when no job list is available. */
  jobDirs: () => readonly string[] | null;
}

/** One-process cookie files in one folder. */
export interface CookieFiles {
  /** Writes a new file holding these cookies and returns its path. Throws (a fixed text) when it cannot. */
  write(cookies: readonly WireCookie[]): string;
  /** Removes the file at `path`. Idempotent; never throws. */
  remove(path: string): void;
  /**
   * Deletes every regular file directly in the folder whose name is one `write` makes (`c-<32 hex>.txt`); no recursion,
   * no link followed, nothing when the folder itself is a link. Never throws.
   */
  sweep(): void;
}

const HEADER = '# Netscape HTTP Cookie File';
/** A tab, CR or LF would split a row. */
const ROW_BREAK = /[\t\r\n]/u;
/** The fixed text of a field that cannot be written; it names no field and holds no value. */
const NOT_WRITABLE = 'cookie field not writable';
/** The fixed text of a file that could not be written. */
const NOT_WRITTEN = 'cookie file not written';

/** The name of every cookie file `write` makes; the sweep deletes only names of this form (review A5-09). */
const JAR_NAME = /^c-[0-9a-f]{32}\.txt$/u;

/** The eight fields of a wire cookie, in no particular order: each is checked before any row is made. */
const FIELDS: readonly (keyof WireCookie)[] = ['name', 'value', 'domain', 'hostOnly', 'path', 'secure', 'httpOnly', 'expires'];

/**
 * The Netscape cookie file of `cookies`: the header line, then one LF-ended, tab-separated row per cookie: domain (a
 * leading dot added for a domain cookie that has none; `#HttpOnly_` in front when httpOnly), include-subdomains
 * (`!hostOnly`), path, secure, expiry (`0` for a session cookie), name, value. Throws `cookie field not writable` when
 * any field holds a tab, CR or LF (C1 already refuses them; this is the defence behind it).
 */
export function netscape(cookies: readonly WireCookie[]): string {
  const rows = [HEADER];
  for (const c of cookies) {
    for (const key of FIELDS) {
      if (ROW_BREAK.test(String(c[key]))) throw new Error(NOT_WRITABLE);
    }
    const domain = !c.hostOnly && !c.domain.startsWith('.') ? `.${c.domain}` : c.domain;
    rows.push(
      [
        c.httpOnly ? `#HttpOnly_${domain}` : domain,
        c.hostOnly ? 'FALSE' : 'TRUE',
        c.path,
        c.secure ? 'TRUE' : 'FALSE',
        c.expires === null ? '0' : String(c.expires),
        c.name,
        c.value,
      ].join('\t'),
    );
  }
  return `${rows.join('\n')}\n`;
}

/** The cookie files of the folder `dir` (C18), with their sweep (C29). */
export function createCookieFiles(dir: string, deps: CookieFileDeps): CookieFiles {
  const remove = (path: string): void => {
    // A folder replaced by a link after the write would resolve `path` elsewhere: the file is left to a later sweep of
    // the real folder (review A5-18).
    if (!rootIsPlain()) return;
    try {
      deps.rmSync(path, { force: true });
    } catch {
      // Left to the next sweep.
    }
  };

  /**
   * This folder's volume and file id when no job's destination may be this folder (review A5 R6 backstop), read at sweep
   * time; null otherwise. Fail closed: null when there is no job list, when this folder's ids are unavailable, or when a
   * job folder is spelled in a way the engines rewrite (`isSpelledAsIs`), has the same spelling, the same volume and file
   * id, ids of 0, or ids that cannot be read for a reason other than its absence (ENOENT, ENOTDIR).
   */
  const sweepableId = (): { dev: bigint; ino: bigint } | null => {
    try {
      const dirs = deps.jobDirs();
      if (dirs === null) return null;
      const own = deps.statSync(dir, { bigint: true });
      if (own.dev === 0n || own.ino === 0n) return null;
      const blocked = dirs.some((jobDir) => {
        // yt-dlp gets a job folder verbatim and rewrites such a spelling: the folder stat names is not the one it uses.
        if (!isSpelledAsIs(jobDir)) return true;
        if (dirKey(jobDir) === dirKey(dir)) return true;
        try {
          const st = deps.statSync(jobDir, { bigint: true });
          return st.dev === 0n || st.ino === 0n || (st.dev === own.dev && st.ino === own.ino);
        } catch (err) {
          const code = (err as NodeJS.ErrnoException | null)?.code;
          return code !== 'ENOENT' && code !== 'ENOTDIR';
        }
      });
      return blocked ? null : { dev: own.dev, ino: own.ino };
    } catch {
      return null;
    }
  };

  /** The folder is still the plain directory whose ids the guard read: it has not been swapped since (A5 final review). */
  const stillSame = (id: { dev: bigint; ino: bigint }): boolean => {
    if (!rootIsPlain()) return false;
    try {
      const now = deps.statSync(dir, { bigint: true });
      return now.dev === id.dev && now.ino === id.ino;
    } catch {
      return false;
    }
  };

  /** The folder itself is a real directory, not a link or junction to somewhere else (review A5-08). */
  const rootIsPlain = (): boolean => {
    try {
      const st = deps.lstatSync(dir);
      return st.isDirectory() && !st.isSymbolicLink();
    } catch {
      return false;
    }
  };

  return {
    write(cookies) {
      const bytes = Buffer.from(netscape(cookies), 'utf8');
      if (!rootIsPlain()) throw new Error(NOT_WRITTEN);
      const path = join(dir, `c-${deps.randomBytes(16).toString('hex')}.txt`);
      let fd: number;
      try {
        // `wx`: never opens a file that exists, so a name collision never touches another file.
        fd = deps.openSync(path, 'wx');
      } catch {
        throw new Error(NOT_WRITTEN);
      }
      let open = true;
      try {
        let offset = 0;
        while (offset < bytes.length) {
          const written = deps.writeSync(fd, bytes, offset, bytes.length - offset);
          if (!(written > 0)) throw new Error(NOT_WRITTEN);
          offset += written;
        }
        open = false;
        deps.closeSync(fd);
      } catch {
        // A partial file never stays: closed (once) and removed before the throw.
        if (open) {
          try {
            deps.closeSync(fd);
          } catch {
            // Nothing more can be done with it.
          }
        }
        remove(path);
        throw new Error(NOT_WRITTEN);
      }
      return path;
    },

    remove,

    sweep() {
      // A linked folder is never swept: its listing would be another folder's files.
      if (!rootIsPlain()) return;
      // A job may download into this folder (an Add check misjudged, TODO.md A5 R6): then nothing is deleted.
      const id = sweepableId();
      if (id === null) return;
      // tmp/ (or a link above it) swapped after the guard would list and delete in another folder: each step re-checks
      // and the sweep stops at the first change (A5 final review; a swap between a check and its call is TODO.md A5 R6).
      if (!stillSame(id)) return;
      let names: string[];
      try {
        names = deps.readdirSync(dir);
      } catch {
        return; // a missing or unreadable folder holds nothing to sweep
      }
      for (const name of names) {
        // Only names `write` makes: a user's file kept in this folder is never deleted.
        if (!JAR_NAME.test(name)) continue;
        const path = join(dir, name);
        try {
          // lstat: the entry itself, so a link (or junction) is never followed and never removed.
          if (!deps.lstatSync(path).isFile()) continue;
          if (!stillSame(id)) return;
          deps.rmSync(path, { force: true });
        } catch {
          // One entry that cannot be inspected or removed stops nothing.
        }
      }
    },
  };
}
