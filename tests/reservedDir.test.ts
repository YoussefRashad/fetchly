import { describe, expect, it } from 'vitest';
import { dirKey } from '../src/main/naming';
import { creationPath, isReservedDir, MAX_DIR_LENGTH, MAX_MISSING_PARTS, type DirFs, type DirStat } from '../src/main/reservedDir';

/**
 * An entry of the fake disk. `dir`: a folder (or a link that resolves to one) with its final path and ids.
 * `file`: not a folder. `dangling`: a link or junction whose target is missing. `denied`: lstat is refused.
 * `unresolvable`: lstat works, following it is refused (access denied on a junction's target, S1).
 */
type Entry =
  | { readonly kind: 'dir'; readonly real: string; readonly dev: bigint; readonly ino: bigint }
  | { readonly kind: 'file' }
  | { readonly kind: 'dangling' }
  | { readonly kind: 'denied' }
  | { readonly kind: 'unresolvable' };

function errno(code: string): Error {
  return Object.assign(new Error(code), { code });
}

/** A fake disk keyed by dirKey; it counts lstat calls. Every lookup of a path not listed is ENOENT. */
function fakeFs(entries: Record<string, Entry>) {
  const table = new Map(Object.entries(entries).map(([path, entry]) => [dirKey(path), entry]));
  const calls = { lstat: 0 };
  const stat = (entry: Extract<Entry, { kind: 'dir' | 'file' }>): DirStat => ({
    dev: entry.kind === 'dir' ? entry.dev : 1n,
    ino: entry.kind === 'dir' ? entry.ino : 99n,
    isDirectory: () => entry.kind === 'dir',
  });
  const fs: DirFs = {
    lstat(path) {
      calls.lstat += 1;
      const entry = table.get(dirKey(path));
      if (entry === undefined) throw errno('ENOENT');
      if (entry.kind === 'denied') throw errno('EPERM');
      return { dev: 1n, ino: 1n, isDirectory: () => entry.kind === 'dir' };
    },
    stat(path) {
      const entry = table.get(dirKey(path));
      if (entry === undefined || entry.kind === 'dangling') throw errno('ENOENT');
      if (entry.kind === 'denied' || entry.kind === 'unresolvable') throw errno('EACCES');
      return stat(entry);
    },
    realpath(path) {
      const entry = table.get(dirKey(path));
      if (entry === undefined || entry.kind === 'dangling') throw errno('ENOENT');
      if (entry.kind === 'denied' || entry.kind === 'unresolvable') throw errno('EACCES');
      return entry.kind === 'dir' ? entry.real : path;
    },
  };
  return { fs, calls };
}

const dir = (real: string, ino: bigint, dev = 7n): Entry => ({ kind: 'dir', real, dev, ino });

/** C:\data exists; the reserved folder C:\data\tmp is missing unless a case adds it. */
const DATA = { 'C:\\': dir('C:\\', 5n), 'C:\\data': dir('C:\\data', 10n) };
const RESERVED = 'C:\\data\\tmp';

describe('isReservedDir', () => {
  describe('refuses (true)', () => {
    it('the same spelling, before any disk lookup', () => {
      const { fs, calls } = fakeFs({});
      expect(isReservedDir('c:/DATA/tmp/', RESERVED, fs)).toBe(true);
      expect(calls.lstat).toBe(0);
    });

    it('S1: a path whose lookup is refused part-way, not its readable ancestor plus the name', () => {
      const { fs } = fakeFs({ ...DATA, 'C:\\links': dir('C:\\links', 20n), 'C:\\links\\j': { kind: 'denied' } });
      expect(isReservedDir('C:\\links\\j', RESERVED, fs)).toBe(true);
      expect(isReservedDir('C:\\links\\j\\tmp', RESERVED, fs)).toBe(true);
    });

    it('S1: an existing junction that cannot be followed (access denied on its target)', () => {
      const { fs } = fakeFs({ ...DATA, 'C:\\links': dir('C:\\links', 20n), 'C:\\links\\j': { kind: 'unresolvable' } });
      expect(isReservedDir('C:\\links\\j', RESERVED, fs)).toBe(true);
      expect(isReservedDir('C:\\links\\j\\tmp', RESERVED, fs)).toBe(true);
    });

    it('S3: a dangling link to the missing reserved folder, as the destination itself', () => {
      const { fs } = fakeFs({ ...DATA, 'C:\\links': dir('C:\\links', 20n), 'C:\\links\\cookies': { kind: 'dangling' } });
      expect(isReservedDir('C:\\links\\cookies', RESERVED, fs)).toBe(true);
      expect(isReservedDir('C:\\links\\cookies\\sub', RESERVED, fs)).toBe(true);
    });

    it('S2: a UNC share of the reserved folder: other final path, same volume and file id', () => {
      const { fs } = fakeFs({
        ...DATA,
        [RESERVED]: dir(RESERVED, 11n),
        '\\\\host\\share\\tmp': dir('\\\\host\\share\\tmp', 11n),
      });
      expect(isReservedDir('\\\\host\\share\\tmp', RESERVED, fs)).toBe(true);
    });

    it('S2: the missing reserved folder below a UNC share of its parent, names compared case-folded', () => {
      const { fs } = fakeFs({ ...DATA, '\\\\host\\data': dir('\\\\host\\data', 10n) });
      expect(isReservedDir('\\\\host\\data\\TMP', RESERVED, fs)).toBe(true);
    });

    it('a junction to the parent of the missing reserved folder (final path match)', () => {
      const { fs } = fakeFs({ ...DATA, 'C:\\j': dir('C:\\data', 10n) });
      expect(isReservedDir('C:\\j\\Tmp', RESERVED, fs)).toBe(true);
    });

    it('a missing name Windows would create as another name or as a stream', () => {
      const { fs } = fakeFs(DATA);
      for (const name of ['tmp.', 'tmp ', 'tmp. .', 'tmp:x']) expect(isReservedDir(`C:\\data\\${name}`, RESERVED, fs)).toBe(true);
    });

    it('a folder with no file id (identity unavailable)', () => {
      const { fs } = fakeFs({ ...DATA, 'D:\\': dir('D:\\', 0n, 8n) });
      expect(isReservedDir('D:\\', RESERVED, fs)).toBe(true);
    });

    it('a share spelling with the same file id and no volume id (A5 re-review)', () => {
      // libuv reports dev 0 when Windows cannot give the volume id; the final paths differ, so only ids could match.
      const existing = { ...DATA, 'C:\\data\\tmp': dir('C:\\data\\tmp', 20n), '\\\\host\\share\\tmp': dir('\\\\host\\share\\tmp', 20n, 0n) };
      expect(isReservedDir('\\\\host\\share\\tmp', RESERVED, fakeFs(existing).fs)).toBe(true);
      // The parent shared, the reserved leaf still missing.
      const parent = { ...DATA, '\\\\host\\data': dir('\\\\host\\data', 10n, 0n) };
      expect(isReservedDir('\\\\host\\data\\tmp', RESERVED, fakeFs(parent).fs)).toBe(true);
    });

    it('any folder with no volume id, and any folder while the reserved one has none', () => {
      const { fs } = fakeFs({ ...DATA, 'E:\\dl': dir('E:\\dl', 40n, 0n) });
      expect(isReservedDir('E:\\dl', RESERVED, fs)).toBe(true);
      const noDev = fakeFs({ 'C:\\': dir('C:\\', 5n), 'C:\\data': dir('C:\\data', 10n, 0n), 'C:\\dl': dir('C:\\dl', 30n) });
      expect(isReservedDir('C:\\dl', RESERVED, noDev.fs)).toBe(true);
    });

    it('a path through a file, and a drive that does not exist', () => {
      const { fs } = fakeFs({ ...DATA, 'C:\\a.txt': { kind: 'file' } });
      expect(isReservedDir('C:\\a.txt\\b', RESERVED, fs)).toBe(true);
      expect(isReservedDir('Q:\\downloads', RESERVED, fs)).toBe(true);
    });

    it('any folder while the reserved folder itself cannot be located', () => {
      const { fs } = fakeFs({ 'C:\\': dir('C:\\', 5n), 'C:\\data': { kind: 'denied' }, 'C:\\dl': dir('C:\\dl', 30n) });
      expect(isReservedDir('C:\\dl', RESERVED, fs)).toBe(true);
    });

    it('S4: more than MAX_MISSING_PARTS missing folders, with bounded lookups', () => {
      const { fs, calls } = fakeFs(DATA);
      const deep = `C:\\data\\${Array.from({ length: MAX_MISSING_PARTS + 1 }, (_, i) => `d${i}`).join('\\')}`;
      expect(isReservedDir(deep, RESERVED, fs)).toBe(true);
      expect(calls.lstat).toBe(MAX_MISSING_PARTS + 1);
    });

    it('S4: a path longer than MAX_DIR_LENGTH, with no lookup of it', () => {
      const { fs, calls } = fakeFs(DATA);
      expect(isReservedDir(`C:\\data\\${'a'.repeat(MAX_DIR_LENGTH)}`, RESERVED, fs)).toBe(true);
      expect(calls.lstat).toBe(0);
    });
  });

  describe('accepts (false)', () => {
    it('a missing folder next to the missing reserved folder, and a subfolder of it', () => {
      const { fs } = fakeFs(DATA);
      expect(isReservedDir('C:\\data\\tmp-downloads', RESERVED, fs)).toBe(false);
      expect(isReservedDir('C:\\data\\tmp\\downloads', RESERVED, fs)).toBe(false);
    });

    it('an existing folder with a different file id on the same volume', () => {
      const { fs } = fakeFs({ ...DATA, [RESERVED]: dir(RESERVED, 11n), 'C:\\dl': dir('C:\\dl', 30n) });
      expect(isReservedDir('C:\\dl', RESERVED, fs)).toBe(false);
    });

    it('the same file id on another volume', () => {
      const { fs } = fakeFs({ ...DATA, [RESERVED]: dir(RESERVED, 11n), 'E:\\dl': dir('E:\\dl', 11n, 9n) });
      expect(isReservedDir('E:\\dl', RESERVED, fs)).toBe(false);
    });

    it('a UNC share of the parent with a different missing name', () => {
      const { fs } = fakeFs({ ...DATA, '\\\\host\\data': dir('\\\\host\\data', 10n) });
      expect(isReservedDir('\\\\host\\data\\videos', RESERVED, fs)).toBe(false);
    });

    it('exactly MAX_MISSING_PARTS missing folders', () => {
      const { fs } = fakeFs(DATA);
      const deep = `C:\\data\\${Array.from({ length: MAX_MISSING_PARTS }, (_, i) => `d${i}`).join('\\')}`;
      expect(isReservedDir(deep, RESERVED, fs)).toBe(false);
    });
  });
});

describe('creationPath', () => {
  it('the final path of the nearest existing ancestor plus the missing folders as spelled', () => {
    const { fs } = fakeFs({ ...DATA, 'C:\\j': dir('C:\\dl', 30n) });
    expect(creationPath('C:\\j\\New\\Sub', RESERVED, fs)).toBe('C:\\dl\\New\\Sub');
    expect(creationPath('C:\\j', RESERVED, fs)).toBe('C:\\dl');
  });

  it('null exactly when isReservedDir is true', () => {
    const { fs } = fakeFs({ ...DATA, 'C:\\j': dir('C:\\data', 10n), 'C:\\x': { kind: 'unresolvable' } });
    for (const d of [RESERVED, 'C:\\j\\TMP', 'C:\\x', 'C:\\data\\tmp.', 'C:\\j\\videos']) {
      expect(creationPath(d, RESERVED, fs) === null, d).toBe(isReservedDir(d, RESERVED, fs));
    }
    expect(creationPath('C:\\j\\videos', RESERVED, fs)).toBe('C:\\data\\videos');
  });
});
