/**
 * A5 C18, C29: the cookie file of one yt-dlp process (Netscape format), written to `tmp/` and removed when that process
 * closes; and the sweep of `tmp/`. All synchronous, so a start that writes a file spawns in the same turn. No error text
 * here ever holds a cookie field; nothing is logged.
 */
import type { closeSync, lstatSync, openSync, readdirSync, readSync, rmSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import type { WireCookie } from '../../shared/protocol';
import { MAX_DIR_LENGTH } from '../reservedDir';

/** The file I/O the cookie files use; injected so specs can make each step fail. */
export interface CookieFileDeps {
  randomBytes(n: number): Buffer;
  openSync: typeof openSync;
  writeSync: typeof writeSync;
  closeSync: typeof closeSync;
  rmSync: typeof rmSync;
  readdirSync: typeof readdirSync;
  lstatSync: typeof lstatSync;
  /** Called as `statSync(path, { bigint: true })`: the volume and file id of the folder. */
  statSync: typeof statSync;
  /** Reads the start of a candidate file, to find Fetchly's marker. */
  readSync: typeof readSync;
}

/** One-process cookie files in one folder. */
export interface CookieFiles {
  /** Writes a new file holding these cookies and returns its path. Throws (a fixed text) when it cannot. */
  write(cookies: readonly WireCookie[]): string;
  /** Removes the file at `path`. Idempotent; never throws. */
  remove(path: string): void;
  /**
   * Deletes every regular file directly in the folder that `write` made: a name of the form `c-<32 hex>.txt`, at most
   * JAR_MAX_BYTES, starting with JAR_MARKER. No recursion, no link followed, nothing when the folder itself is a link,
   * and it stops when the folder changes during the sweep. Never throws.
   */
  sweep(): void;
}

const HEADER = '# Netscape HTTP Cookie File';
/** Line 2 of every file `write` makes: a comment yt-dlp skips, which the sweep looks for (A5 final review). */
const MARKER_LINE = '# Fetchly one-shot cookie jar v1';
/** The first bytes of every file `write` makes. The sweep deletes no file that does not start with exactly these. */
export const JAR_MARKER = `${HEADER}\n${MARKER_LINE}\n`;
const MARKER_BYTES = Buffer.from(JAR_MARKER, 'utf8');
/** The largest file `write` makes and the sweep deletes. */
export const JAR_MAX_BYTES = 1_048_576;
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
  const rows = [HEADER, MARKER_LINE];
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

  /** This folder's volume and file id, read once per sweep; null when unavailable (an id of 0 is unknown). */
  const rootId = (): { dev: bigint; ino: bigint } | null => {
    try {
      const own = deps.statSync(dir, { bigint: true });
      return own.dev === 0n || own.ino === 0n ? null : { dev: own.dev, ino: own.ino };
    } catch {
      return null;
    }
  };

  /**
   * Whether the regular file at `path` (lstat `size`) is one `write` made: within the size bounds and starting with
   * exactly JAR_MARKER, read with one bounded read. Any failure (open, read or close) is false; the file is always closed.
   */
  const isOwnJar = (path: string, size: number): boolean => {
    if (size < MARKER_BYTES.length || size > JAR_MAX_BYTES) return false;
    let fd: number;
    try {
      fd = deps.openSync(path, 'r');
    } catch {
      return false;
    }
    let own: boolean;
    try {
      const head = Buffer.alloc(MARKER_BYTES.length);
      const read = deps.readSync(fd, head, 0, head.length, 0);
      own = read === head.length && head.equals(MARKER_BYTES);
    } catch {
      own = false;
    }
    try {
      deps.closeSync(fd);
    } catch {
      return false; // a file that cannot be closed is left for a later sweep
    }
    return own;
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
      // The sweep deletes nothing larger: a bigger file would stay in tmp/ after a crash.
      if (bytes.length > JAR_MAX_BYTES) throw new Error(NOT_WRITTEN);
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
      if (dir.length > MAX_DIR_LENGTH) return;
      // A linked folder is never swept: its listing would be another folder's files.
      if (!rootIsPlain()) return;
      const id = rootId();
      if (id === null) return;
      // tmp/ (or a link above it) swapped after its ids were read would list and delete in another folder: each step re-checks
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
          const entry = deps.lstatSync(path);
          if (!entry.isFile()) continue;
          // Only a file Fetchly wrote: a download (or anything else) given a jar name is never deleted (A5 final review).
          if (!isOwnJar(path, entry.size)) continue;
          if (!stillSame(id)) return;
          deps.rmSync(path, { force: true });
        } catch {
          // One entry that cannot be inspected or removed stops nothing.
        }
      }
    },
  };
}
