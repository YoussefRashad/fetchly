import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dirKey } from '../src/main/naming';
import { systemTool } from '../src/main/systemTool';
import {
  creationPath,
  directoryKeys,
  folderIdentity,
  isFixedDir,
  isReservedDir,
  isSpelledAsIs,
  makeDownloadDir,
  MAX_DIR_LENGTH,
  MAX_MISSING_PARTS,
  STORE_NAMES,
  touchesAppData,
  touchesToolDir,
  type DirFs,
  type DirStat,
  type MakeFs,
} from '../src/main/reservedDir';

/**
 * An entry of the fake disk. `dir`: a folder (or a link that resolves to one) with its final path and ids.
 * `file`: not a folder. `dangling`: a link or junction whose target is missing. `denied`: lstat is refused.
 * `unresolvable`: lstat works, following it is refused (access denied on a junction's target, S1).
 * `link`: a link or junction that lstat reports as such (not a directory) and that resolves to a folder.
 */
type Entry =
  | { readonly kind: 'dir'; readonly real: string; readonly dev: bigint; readonly ino: bigint }
  | { readonly kind: 'file' }
  | { readonly kind: 'dangling' }
  | { readonly kind: 'denied' }
  | { readonly kind: 'unresolvable' }
  | { readonly kind: 'link'; readonly real: string; readonly dev: bigint; readonly ino: bigint };

function errno(code: string): Error {
  return Object.assign(new Error(code), { code });
}

/** A fake disk keyed by dirKey; it counts lstat calls. Every lookup of a path not listed is ENOENT. */
function fakeFs(entries: Record<string, Entry>) {
  const table = new Map(Object.entries(entries).map(([path, entry]) => [dirKey(path), entry]));
  const calls = { lstat: 0 };
  const stat = (entry: Extract<Entry, { kind: 'dir' | 'file' | 'link' }>): DirStat => ({
    dev: entry.kind === 'file' ? 1n : entry.dev,
    ino: entry.kind === 'file' ? 99n : entry.ino,
    isDirectory: () => entry.kind !== 'file',
  });
  const fs: DirFs = {
    lstat(path) {
      calls.lstat += 1;
      const entry = table.get(dirKey(path));
      if (entry === undefined) throw errno('ENOENT');
      if (entry.kind === 'denied') throw errno('EPERM');
      if (entry.kind === 'dir') return stat(entry);
      return { dev: 1n, ino: 1n, isDirectory: () => false };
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
      return entry.kind === 'dir' || entry.kind === 'link' ? entry.real : path;
    },
  };
  return { fs, calls, table };
}

const dir = (real: string, ino: bigint, dev = 7n): Entry => ({ kind: 'dir', real, dev, ino });

/** C:\data exists; the reserved folder C:\data\tmp is missing unless a case adds it. */
const DATA = { 'C:\\': dir('C:\\', 5n), 'C:\\data': dir('C:\\data', 10n) };
const RESERVED = 'C:\\data\\tmp';

describe('directoryKeys', () => {
  it('keeps only a lexical reservation for unfixed legacy paths without touching disk', () => {
    const { fs, calls } = fakeFs({});
    const keys = directoryKeys(fs);
    for (const path of ['D:relative', '\\Downloads', 'D:\\invalid?']) {
      expect(keys(path)).toEqual([dirKey(path)]);
    }
    expect(calls.lstat).toBe(0);
  });

  it('matches missing paths by real spelling or volume and file ID, caching only within a scan', () => {
    const { fs, calls } = fakeFs({
      'C:\\real': dir('C:\\real', 10n),
      'C:\\alias': { kind: 'link', real: 'C:\\real', dev: 7n, ino: 10n },
      'D:\\mapped': dir('D:\\mapped', 10n),
      'E:\\other': dir('E:\\other', 10n, 8n),
      'E:\\offline': { kind: 'denied' },
    });
    const keys = directoryKeys(fs);
    const here = keys('C:\\real\\Missing\\Album');
    const count = calls.lstat;
    expect(keys('C:\\real\\Missing\\Album')).toEqual(here);
    expect(calls.lstat).toBe(count);
    expect(keys('C:\\alias\\missing\\album')).toContain(dirKey('C:\\real\\missing\\album'));
    const matches = (path: string) => keys(path).some((k) => here.includes(k));
    expect(matches('D:\\mapped\\missing\\ALBUM')).toBe(true);
    expect(matches('D:\\mapped\\Album')).toBe(false);
    expect(matches('E:\\other\\missing\\Album')).toBe(false);
    expect(keys('E:\\offline')).toContain(dirKey('E:\\offline'));
  });
});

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

describe('touchesToolDir', () => {
  const bin = 'C:\\data\\bin';
  const alias = 'D:\\alias';
  const entries = { ...DATA, [bin]: dir(bin, 22n), [alias]: dir(alias, 22n) };

  it('identifies the tools by volume and id, including existing children with another final spelling', () => {
    const child = alias + '\\stage';
    const { fs } = fakeFs({ ...entries, [child]: dir(child, 25n) });
    for (const path of [alias, child, child + '\\new', 'c:/DATA/BIN/new']) {
      expect(touchesToolDir(path, bin, fs)).toBe(true);
    }
  });

  it('refuses a same-volume share or mapped root that may hide a tool subdirectory', () => {
    for (const share of ['\\\\server\\stage\\', 'Z:\\']) {
      const leaf = share + 'inside';
      const { fs } = fakeFs({ ...entries, [share]: dir(share, 60n), [leaf]: dir(leaf, 61n) });
      for (const spelling of [share, leaf, leaf + '\\missing']) {
        expect(touchesToolDir(spelling, bin, fs)).toBe(true);
      }
    }
  });

  it('permits an ordinary sibling through a share proven to start above bin or on another volume', () => {
    const share = '\\\\server\\data\\';
    const leaf = share + 'safe';
    for (const [volume, id] of [[7n, 10n], [9n, 60n]] as const) {
      const { fs } = fakeFs({ ...entries, [share]: dir(share, id, volume), [leaf]: dir(leaf, 61n, volume) });
      expect(touchesToolDir(leaf, bin, fs)).toBe(false);
    }
  });

  it('checks the missing suffix below an alias of the data folder and preserves literal stored names', () => {
    const { fs } = fakeFs({ ...DATA, [alias]: dir(alias, 10n) });
    expect(touchesToolDir(alias + '\\BIN\\part', bin, fs)).toBe(true);
    expect(touchesToolDir(alias + '\\bin2', bin, fs)).toBe(false);
    expect(touchesToolDir('C:\\data\\$old%\\bin', bin, fs)).toBe(false);
  });

  it('refuses an uncertain identity on either side', () => {
    expect(touchesToolDir(alias, bin, fakeFs({ ...entries, [alias]: { kind: 'denied' } }).fs)).toBe(true);
    expect(touchesToolDir('C:\\downloads', bin, fakeFs({ ...DATA, [bin]: { kind: 'denied' } }).fs)).toBe(true);
  });
});

describe('touchesAppData', () => {
  const appData = 'C:\\data';
  const entries = { ...DATA, 'D:\\alias': dir('D:\\alias', 10n), 'D:\\other': dir('D:\\other', 20n) };
  const storeNames = ['jobs.json', 'jobs.json.tmp', 'settings.json', 'settings.json.tmp', 'pairing.json', 'pairing.json.tmp', 'stages.json', 'stages.json.tmp'];

  it('exports the store filenames and their atomic write filenames', () => {
    expect(STORE_NAMES).toEqual(storeNames);
  });

  it.each(storeNames)('reserves %s directly under the data folder', name => {
    expect(touchesAppData(appData + '\\' + name, appData, fakeFs(entries).fs)).toBe(true);
  });

  it.each([
    [appData, true],
    ['c:/DATA/', true],
    ['D:\\alias', true],
    ['C:\\data\\JOBS.JSON', true],
    ['C:\\data\\settings.json.tmp\\sub', true],
    ['D:\\alias\\pairing.json', true],
    ['C:\\data\\Downloads', false],
    ['D:\\other\\jobs.json.tmp', false],
    ['C:\\data\\jobs.json.tmpx', false],
  ] as const)('classifies %s as %s', (path, expected) => {
    expect(touchesAppData(path, appData, fakeFs(entries).fs)).toBe(expected);
  });

  it('fails closed when the leaf is identifiable but the parent of a store name is not', () => {
    const leaf = 'D:\\opaque\\settings.json.tmp\\sub';
    const { fs } = fakeFs({ ...entries, [leaf]: dir(leaf, 31n), 'D:\\opaque': { kind: 'denied' } });
    expect(isReservedDir(leaf, appData, fs)).toBe(false);
    expect(touchesAppData(leaf, appData, fs)).toBe(true);
  });

  it('checks identity only once for an ordinary path', () => {
    const path = 'D:\\other\\downloads\\series\\episodes';
    const baseline = fakeFs(entries);
    expect(isReservedDir(path, appData, baseline.fs)).toBe(false);
    const { fs, calls } = fakeFs(entries);
    expect(touchesAppData(path, appData, fs)).toBe(false);
    expect(calls.lstat).toBe(baseline.calls.lstat);
  });
});

describe('creationPath', () => {
  it('the final path of the nearest existing ancestor plus the missing folders as spelled', () => {
    const { fs } = fakeFs({ ...DATA, 'C:\\j': dir('C:\\dl', 30n), 'C:\\dl': dir('C:\\dl', 30n) });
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

/**
 * The fake disk plus a non-recursive mkdir: a taken name is EEXIST, a new folder gets its own path and a fresh file id.
 * `before` runs inside each mkdir call first (a link put there between two steps); `fail` makes mkdir throw that code.
 */
function makeFs(entries: Record<string, Entry>, opts: { before?: (path: string, table: Map<string, Entry>) => void; fail?: string } = {}) {
  const { fs, table } = fakeFs(entries);
  const made: string[] = [];
  let ino = 1000n;
  const m: MakeFs = {
    ...fs,
    mkdir(path) {
      made.push(path);
      opts.before?.(path, table);
      if (opts.fail !== undefined) throw errno(opts.fail);
      if (table.has(dirKey(path))) throw errno('EEXIST');
      table.set(dirKey(path), dir(path, (ino += 1n)));
    },
  };
  return { fs: m, made, table };
}

describe('makeDownloadDir', () => {
  it.each(['100%', 'Games$', '$HOME', '%TEMP%', 'موسيقى $9 100%'])('keeps the literal destination %s at creation and reuse', leaf => {
    const path = 'C:\\data\\' + leaf;
    const { fs, made } = makeFs(DATA);
    expect(isSpelledAsIs(path)).toBe(false); // Cookie paths still go to yt-dlp as arguments.
    expect(creationPath(path, RESERVED, fs)).toBe(path);
    expect(makeDownloadDir(path, RESERVED, fs)).toBe('made');
    expect(makeDownloadDir(path, RESERVED, fs, true)).toBe('made');
    expect(made).toEqual([path]);
  });

  it('keeps substitution and reserved aliases blocked even in literal folders', () => {
    const alias = 'C:\\data\\100% $';
    const { fs, made } = makeFs({ ...DATA, [RESERVED]: dir(RESERVED, 41n), [alias]: dir(RESERVED, 41n) });
    for (const folder of [alias, 'C:\\data\\${HOME}', 'C:\\data\\${']) {
      expect(makeDownloadDir(folder, RESERVED, fs)).toBe('refused');
    }
    expect(made).toEqual([]);
  });

  it.each(['existing', 'created', 'raced'])('refuses a case-only leaf switch after %s folder acceptance', mode => {
    const upper = 'C:\\data\\Film', lower = 'C:\\data\\film';
    const { fs, table } = makeFs(mode === 'existing' ? { ...DATA, [upper]: dir(upper, 50n) } : DATA, {
      before(path, disk) { if (mode === 'raced') disk.set(dirKey(path), dir(upper, 50n)); },
    });
    const lstat = fs.lstat;
    let reads = 0;
    fs.lstat = path => {
      if (path === upper && ++reads === (mode === 'existing' ? 2 : 3)) table.set(dirKey(path), dir(lower, 51n));
      return lstat(path);
    };
    expect(makeDownloadDir(upper, RESERVED, fs)).toBe('refused');
  });

  it('a playlist may create one child but never recreate the missing rule base', () => {
    const { fs, made } = makeFs({ ...DATA, 'C:\\dl': dir('C:\\dl', 30n) });
    expect(makeDownloadDir('C:\\dl\\offline\\Series', RESERVED, fs, 'childOnly')).toBe('refused');
    expect(made).toEqual([]);
    expect(makeDownloadDir('C:\\dl\\Series', RESERVED, fs, 'childOnly')).toBe('made');
    expect(made).toEqual(['C:\\dl\\Series']);
  });

  it('never recreates a missing rule target and still accepts an existing one', () => {
    const { fs, made } = makeFs({ ...DATA, 'C:\\dl': dir('C:\\dl', 30n) });
    expect(makeDownloadDir('C:\\dl', RESERVED, fs, true)).toBe('made');
    expect(makeDownloadDir('C:\\dl\\offline', RESERVED, fs, true)).toBe('refused');
    expect(made).toEqual([]);
  });

  it('makes each missing folder on its own, in order, under the nearest existing folder (through a junction: tests/ipc.test.ts)', () => {
    const { fs, made } = makeFs({ ...DATA, 'C:\\dl': dir('C:\\dl', 30n) });
    expect(makeDownloadDir('C:\\dl\\New\\Sub', RESERVED, fs)).toBe('made');
    expect(made).toEqual(['C:\\dl\\New', 'C:\\dl\\New\\Sub']);
  });

  it('makes nothing for a folder that exists', () => {
    const { fs, made } = makeFs({ ...DATA, 'C:\\dl': dir('C:\\dl', 30n) });
    expect(makeDownloadDir('C:\\dl', RESERVED, fs)).toBe('made');
    expect(made).toEqual([]);
  });

  it('refuses the reserved folder, and any folder it cannot place, before any mkdir', () => {
    const { fs, made } = makeFs({ ...DATA, 'C:\\x': { kind: 'unresolvable' } });
    for (const d of [RESERVED, 'C:\\DATA\\tmp\\', 'C:\\x\\a', 'C:\\data\\tmp.']) expect(makeDownloadDir(d, RESERVED, fs), d).toBe('refused');
    expect(made).toEqual([]);
  });

  it('refuses a link put where a missing folder was, and makes nothing through it (pass 3)', () => {
    const { fs, made, table } = makeFs(DATA, {
      before: (path, t) => {
        if (dirKey(path) === dirKey('C:\\gap')) t.set(dirKey(path), { kind: 'link', real: 'C:\\data', dev: 7n, ino: 10n });
      },
    });
    expect(makeDownloadDir('C:\\gap\\tmp', RESERVED, fs)).toBe('refused');
    expect(made).toEqual(['C:\\gap']);
    expect(table.has(dirKey(RESERVED))).toBe(false);
  });

  it('accepts a plain folder someone else made first (EEXIST)', () => {
    const { fs } = makeFs(DATA, {
      before: (path, t) => {
        if (!t.has(dirKey(path))) t.set(dirKey(path), dir(path, 500n));
      },
    });
    expect(makeDownloadDir('C:\\data\\videos', RESERVED, fs)).toBe('made');
  });

  it('refuses a file put where a missing folder was', () => {
    const { fs } = makeFs(DATA, { before: (path, t) => t.set(dirKey(path), { kind: 'file' }) });
    expect(makeDownloadDir('C:\\data\\videos', RESERVED, fs)).toBe('refused');
  });

  it('cannotWrite when mkdir fails other than EEXIST', () => {
    for (const code of ['EACCES', 'EPERM', 'ENOSPC']) {
      expect(makeDownloadDir('C:\\data\\videos', RESERVED, makeFs(DATA, { fail: code }).fs), code).toBe('cannotWrite');
    }
  });

  it('refuses when the folder named is not the folder made (NON-BLOCKING 3)', () => {
    // The fake disk looks up exact paths. After the move, j\new and b\new name the same existing folder.
    const { fs } = makeFs(
      {
        ...DATA,
        'C:\\a': dir('C:\\a', 40n),
        'C:\\b': dir('C:\\b', 41n),
        'C:\\b\\new': dir('C:\\b\\new', 42n),
        'C:\\j': dir('C:\\a', 40n),
      },
      {
        before: (_path, t) => {
          t.set(dirKey('C:\\j'), dir('C:\\b', 41n));
          t.set(dirKey('C:\\j\\new'), dir('C:\\b\\new', 42n));
        },
      },
    );
    expect(makeDownloadDir('C:\\j\\new', RESERVED, fs)).toBe('refused');
  });

  it('refuses when the folder made resolves to the reserved folder afterwards', () => {
    const { fs } = makeFs(
      { ...DATA, 'C:\\a': dir('C:\\a', 40n), 'C:\\j': dir('C:\\a', 40n) },
      { before: (_path, t) => t.set(dirKey('C:\\j'), dir('C:\\data', 10n)) },
    );
    expect(makeDownloadDir('C:\\j\\tmp', RESERVED, fs)).toBe('refused');
  });
});

describe('locate pairs one folder only (A5 re-review, fresh pass B1)', () => {
  it('refuses when the final path names a folder other than the one whose ids were read', () => {
    // C:\j was followed to ids 7/50, but realpath gave a UNC spelling of C:\data (ids 7/10), the reserved parent.
    const { fs } = fakeFs({ ...DATA, 'C:\\j': dir('\\\\host\\data', 50n), '\\\\host\\data': dir('\\\\host\\data', 10n) });
    expect(isReservedDir('C:\\j\\tmp', RESERVED, fs)).toBe(true);
    expect(isReservedDir('C:\\j\\videos', RESERVED, fs)).toBe(true);
  });

  it('refuses when only the volume id differs between the final path and the followed folder', () => {
    const { fs } = fakeFs({ ...DATA, 'C:\\j': dir('\\\\host\\data', 10n, 8n), '\\\\host\\data': dir('\\\\host\\data', 10n) });
    expect(isReservedDir('C:\\j\\videos', RESERVED, fs)).toBe(true);
  });

  it('refuses when the final path cannot be looked up', () => {
    const { fs } = fakeFs({ ...DATA, 'C:\\j': dir('C:\\gone', 30n) });
    expect(isReservedDir('C:\\j\\videos', RESERVED, fs)).toBe(true);
  });

  it('refuses when stat fails after realpath worked (NON-BLOCKING 2)', () => {
    const base = fakeFs({ ...DATA, 'C:\\dl': dir('C:\\dl', 30n) }).fs;
    const fs: DirFs = {
      ...base,
      stat(path) {
        if (dirKey(path) === dirKey('C:\\dl')) throw errno('EACCES');
        return base.stat(path);
      },
    };
    expect(base.realpath('C:\\dl')).toBe('C:\\dl');
    expect(isReservedDir('C:\\dl\\videos', RESERVED, fs)).toBe(true);
  });
});

describe('isSpelledAsIs (A5 re-review, fresh pass B2)', () => {
  const pythonWhitespace = [
    0x0009, 0x000a, 0x000b, 0x000c, 0x000d,
    0x001c, 0x001d, 0x001e, 0x001f, 0x0020, 0x0085, 0x00a0, 0x1680,
    0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a,
    0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
  ];
  describe.each(pythonWhitespace.map(code => ({
    label: code.toString(16).toUpperCase().padStart(4, '0'),
    ch: String.fromCodePoint(code),
  })))('Python white space U+$label', ({ ch }) => {
    it('refuses it at the end of the path', () => {
      expect(isSpelledAsIs('C:\\data\\tmp' + ch)).toBe(false);
    });

    it('refuses it at the start of the path', () => {
      expect(isSpelledAsIs(ch + 'downloads\\sub')).toBe(false);
    });

    it('refuses it at the end of a middle part', () => {
      expect(isSpelledAsIs('C:\\data' + ch + '\\x')).toBe(false);
    });
  });

  it.each([
    'C:\\downloads',
    'C:\\Users\\me\\Videos\\New folder',
    'C:/downloads/sub',
    'C:\\a\\.\\b',
    'C:\\a\\..\\b',
    '\\\\host\\share\\dl',
    'C:\\',
    'C:\\name.with.dots\\x',
  ])('accepts %s', (d) => {
    expect(isSpelledAsIs(d)).toBe(true);
  });

  it.each([
    ['a trailing space on the leaf', 'C:\\data\\tmp '],
    ['a trailing dot on the leaf', 'C:\\data\\tmp.'],
    ['a trailing space mid-path', 'C:\\data \\tmp'],
    ['a trailing tab', 'C:\\data\\tmp\t'],
    ['leading white space', ' C:\\data'],
    ['a %VAR%', 'C:\\%APPDATA%\\x'],
    ['a $VAR', 'C:\\$HOME\\x'],
    ['a leading ~', '~\\Downloads'],
    ['an extended prefix', '\\\\?\\C:\\data\\tmp'],
    ['a device prefix', '\\\\.\\C:\\data'],
    ['a device prefix with no drive', '\\\\.\\UNC\\host\\share\\dl'],
    ['a forward-slash device prefix', '//./pipe/dl'],
    ['a stream colon', 'C:\\data\\tmp:x'],
    ['a colon mid-path', 'C:\\a\\C:\\b'],
    ['a wildcard', 'C:\\data\\t?p'],
    ['an angle bracket', 'C:\\data\\<tmp>'],
    ['a pipe', 'C:\\data\\a|b'],
    ['a double quote', 'C:\\data\\"tmp"'],
  ])('refuses %s', (_name, d) => {
    expect(isSpelledAsIs(d)).toBe(false);
  });

  it('refuses an existing folder the engine would read as the reserved folder', () => {
    // An existing `tmp ` (made through \\?\) has its own ids; yt-dlp strips -P and writes to `tmp`.
    const { fs } = fakeFs({ ...DATA, 'C:\\data\\tmp ': dir('C:\\data\\tmp ', 60n) });
    expect(isReservedDir('C:\\data\\tmp ', RESERVED, fs)).toBe(true);
    expect(makeDownloadDir('C:\\data\\tmp ', RESERVED, makeFs({ ...DATA, 'C:\\data\\tmp ': dir('C:\\data\\tmp ', 60n) }).fs)).toBe('refused');
  });

  it('refuses an existing folder whose trailing U+0085 the engine strips', () => {
    const spelling = 'C:\\data\\tmp\u0085';
    const { fs } = fakeFs({ ...DATA, [RESERVED]: dir(RESERVED, 11n), [spelling]: dir(spelling, 60n) });
    expect(isReservedDir(spelling, RESERVED, fs)).toBe(true);
  });
});

describe('makeDownloadDir lstat failure (NON-BLOCKING 2)', () => {
  it.each([
    ['after mkdir', false],
    ['after EEXIST', true],
  ])('refuses, and makes no child, when lstat fails right %s', (_name, taken) => {
    const v = 'C:\\data\\v';
    const made = makeFs(DATA, {
      // EEXIST: someone made `v` first.
      before: (path, t) => {
        if (taken && dirKey(path) === dirKey(v)) t.set(dirKey(v), dir(v, 70n));
      },
    });
    const fs: MakeFs = {
      ...made.fs,
      lstat(path) {
        // The check's lstat calls run before any mkdir; the one after making `v` fails.
        if (made.made.length > 0 && dirKey(path) === dirKey(v)) throw errno('EACCES');
        return made.fs.lstat(path);
      },
    };
    expect(makeDownloadDir('C:\\data\\v\\w', RESERVED, fs)).toBe('refused');
    expect(made.made).toEqual([v]);
  });
});

const lookup = vi.hoisted(() => vi.fn(() => { throw new Error('unexpected filesystem lookup'); }));
vi.mock('node:fs', async importOriginal => ({
  ...await importOriginal<typeof import('node:fs')>(),
  existsSync: lookup, lstatSync: lookup, statSync: lookup, realpathSync: Object.assign(lookup, { native: lookup }),
}));

describe('isFixedDir', () => {
  it.each(['D:\\bad\ud800', 'D:\\\udfff\\..\\ok'])('rejects malformed UTF-16 before even looking up %j', folder => {
    const { fs, calls } = fakeFs(DATA);
    expect(isFixedDir(folder)).toBe(false);
    expect(isSpelledAsIs(folder)).toBe(false);
    expect(isReservedDir(folder, RESERVED, fs)).toBe(true);
    expect(folderIdentity(folder, fs)).toBeNull();
    expect(touchesToolDir(folder, RESERVED, fs)).toBe(true);
    expect(calls.lstat).toBe(0);
    expect(isFixedDir('D:\\😀')).toBe(true);
  });
  beforeEach(() => { lookup.mockClear(); });
  afterEach(() => {
    expect(lookup).not.toHaveBeenCalled();
  });
  const longest = 'a'.repeat(MAX_DIR_LENGTH - 3);
  const accepted = [
    ['drive root', 'D:\\', 'D:\\n'],
    ['forward slashes', 'D:/x', 'D:\\x\\n'],
    ['parent part', 'd:\\a\\..\\b', 'd:\\b\\n'],
    ['current part', 'D:\\.\\b', 'D:\\b\\n'],
    ['share root', '\\\\server\\share', '\\\\server\\share\\n'],
    ['UNC subfolder', '\\\\server\\share\\x\\', '\\\\server\\share\\x\\n'],
    ['parents above a share root', '//server/share/../../', '\\\\server\\share\\n'],
    ['literal dollar', 'D:\\a$b', 'D:\\a$b\\n'],
    ['literal braces', 'D:\\a{b}', 'D:\\a{b}\\n'],
    ['literal percent, tilde and Unicode', 'D:\\~صور\\%TEMP%', 'D:\\~صور\\%TEMP%\\n'],
    ['maximum length', 'D:\\' + longest, 'D:\\' + longest + '\\n'],
  ] as const;

  it.each(accepted)('accepts %s', (_label, folder) => {
    expect(isFixedDir(folder)).toBe(true);
  });

  const refused: [string, string][] = [
    ['empty', ''], ['relative', 'Downloads'], ['current drive', '\\Downloads'], ['current drive slash', '/Downloads'],
    ['bare drive', 'D:'], ['drive relative', 'D:x'], ['non-letter drive', '1:\\x'],
    ['no UNC server', '\\\\'], ['no share', '\\\\files'], ['empty share', '\\\\files\\'],
    ['three initial separators', '///server/share'], ['four initial separators', '\\\\\\\\server\\share'],
    ['dot share', '\\\\server\\.'], ['parent share', '\\\\server\\..'], ['device', '\\\\.\\C:\\x'],
    ['extended', '\\\\?\\C:\\x'], ['dot server', '\\\\.\\share'], ['parent server', '\\\\..\\share'],
    ['part ends in dot', 'D:\\a.\\b'], ['part ends in space', 'D:\\a \\b'],
    ['part ends in U+0085', 'D:\\a\u0085\\b'], ['part ends in U+001F', 'D:\\a\u001f\\b'],
    ['rewritten server', '\\\\host.\\share'], ['rewritten share', '\\\\host\\share.\\child'],
    ['leading space', ' D:\\x'], ['trailing space', 'D:\\x '], ['NUL in cancelled part', 'D:\\a\0\\..\\b'],
    ['too long', 'D:\\' + longest + 'b'], ['incomplete substitution', 'D:\\a${b'], ['substitution', 'D:\\${HOME}'],
    ...Array.from('<>:"|?*', (ch): [string, string] => ['part contains ' + ch, 'D:\\a' + ch + 'b\\child']),
  ];

  it.each(refused)('refuses %s', (_label, folder) => {
    expect(isFixedDir(folder)).toBe(false);
  });

  function checkPaths(): void {
    for (const [label, folder, expected] of accepted) {
      expect(isFixedDir(folder), label).toBe(true);
      expect(win32.join(folder, 'n'), label).toBe(expected);
      expect(win32.resolve(folder, 'n'), label).toBe(expected);
    }
  }

  function checkFrom(cwd: string): void {
    const original = process.cwd();
    try {
      process.chdir(cwd);
      checkPaths();
    } finally {
      process.chdir(original);
    }
  }

  it('joins and resolves every accepted spelling to the expected path before and after chdir', () => {
    checkPaths();
    const other = mkdtempSync(join(tmpdir(), 'fetchly-cwd-'));
    try {
      checkFrom(other);
    } finally {
      rmdirSync(other);
    }
  });

  it('keeps the same full paths on a second local drive', ({ skip }) => {
    if (process.platform !== 'win32') return skip('Local Windows drives are unavailable');
    const powershell = systemTool('powershell.exe');
    if (!powershell) throw Error('Missing trusted PowerShell path');
    const cwd = mkdtempSync(join(tmpdir(), 'fetchly-drive-check-'));
    const namesake = join(cwd, 'powershell.exe');
    let roots: string[];
    try {
      writeFileSync(namesake, 'Not an executable', { flag: 'wx' });
      roots = execFileSync(powershell, [
        '-NoProfile', '-NonInteractive', '-Command',
        '[IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -in "Fixed","Removable","Ram","CDRom" -and $_.IsReady } | ForEach-Object { $_.Name }',
      ], { cwd, encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/u);
    } finally {
      unlinkSync(namesake);
      rmdirSync(cwd);
    }
    const other = roots.find(root => root && root.toLowerCase() !== win32.parse(process.cwd()).root.toLowerCase());
    if (!other) return skip('Only one ready local drive is available');
    checkFrom(other);
  });
});

describe('folderIdentity', () => {
  it('identifies aliases by volume and file id, preserving the folded sequence of missing parts', () => {
    const names = ['C:\\data', 'C:\\DATA', 'C:\\DATA~1', 'C:\\junction', '\\\\host\\share\\data'];
    const { fs } = fakeFs({ ...DATA, [names[2]!]: dir(names[0]!, 10n),
      [names[3]!]: { kind: 'link', real: names[0]!, dev: 7n, ino: 10n },
      [names[4]!]: dir(names[4]!, 10n), 'C:\\other': dir('C:\\other', 11n), 'E:\\data': dir('E:\\data', 10n, 8n) });
    const id = folderIdentity(names[0]!, fs);
    expect(typeof id).toBe('string');
    const missing = folderIdentity(join(names[0]!, 'New', 'ß'), fs);
    expect(typeof missing).toBe('string');
    for (const name of names) {
      expect(folderIdentity(name, fs)).toBe(id);
      expect(folderIdentity(join(name, 'NEW', 'SS'), fs)).toBe(missing);
    }
    expect(new Set([id, missing, folderIdentity('C:\\data\\SS\\NEW', fs),
      folderIdentity('C:\\other', fs), folderIdentity('E:\\data', fs)]).size).toBe(5);
  });

  it('returns null for unavailable or inconsistent ids and beyond the missing-part limit', () => {
    for (const [ino, dev] of [[0n, 7n], [10n, 0n], [11n, 7n], [10n, 8n]] as const) {
      const { fs } = fakeFs({ ...DATA, 'C:\\alias': dir('C:\\data', ino, dev) });
      expect(folderIdentity('C:\\alias', fs)).toBeNull();
    }
    const { fs } = fakeFs(DATA);
    const atLimit = 'C:\\data' + '\\x'.repeat(MAX_MISSING_PARTS);
    expect(typeof folderIdentity(atLimit, fs)).toBe('string');
    expect(folderIdentity(atLimit + '\\x', fs)).toBeNull();
  });

  it('rejects unfixed paths before any disk call', () => {
    const fs = { lstat: vi.fn(), realpath: vi.fn(), stat: vi.fn() };
    for (const path of ['', '\\Downloads', 'D:100% Media', 'D:$Media', '\\\\server', 'D:\\' + 'a'.repeat(MAX_DIR_LENGTH)]) {
      expect(folderIdentity(path, fs)).toBeNull();
    }
    for (const op of Object.values(fs)) expect(op).not.toHaveBeenCalled();
  });
});
