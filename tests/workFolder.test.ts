import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorkFolder, isWorkFolder, sweepWorkFolders } from '../src/main/workFolder';
import { killThenSweep } from '../src/main/logins/wiring';

vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, readdirSync: vi.fn(fs.readdirSync), lstatSync: vi.fn(fs.lstatSync), rmdirSync: vi.fn(fs.rmdirSync) };
});

let root: string;
let data: string;
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'fetchly-work-')));
  data = join(root, 'data');
  mkdirSync(data);
});
afterEach(() => {
  vi.mocked(readdirSync).mockReset();
  vi.mocked(lstatSync).mockReset();
  vi.mocked(rmdirSync).mockReset();
  rmSync(root, { recursive: true, force: true });
});

describe('createWorkFolder', () => {
  it('makes one fresh empty plain directory on first use per run', () => {
    const get = createWorkFolder(data);
    expect(readdirSync(data)).toEqual([]);
    const first = get();
    expect(dirname(first)).toBe(data);
    expect(basename(first)).toMatch(/^ytdlp-work-[A-Za-z0-9]{6}$/u);
    expect(lstatSync(first).isDirectory()).toBe(true);
    expect(lstatSync(first).isSymbolicLink()).toBe(false);
    expect(readdirSync(first)).toEqual([]);
    expect(get()).toBe(first);
    expect(readdirSync(data)).toEqual([basename(first)]);
    expect(createWorkFolder(data)()).not.toBe(first);
  });

  it('caches only a successful mkdtemp and retries after failure', () => {
    const make = vi.fn((prefix: string) => mkdtempSync(prefix))
      .mockImplementationOnce(() => { throw Error('denied'); });
    const get = createWorkFolder(data, { mkdtempSync: make });
    expect(get).toThrow();
    expect(readdirSync(data)).toEqual([]);
    const path = get();
    expect(get()).toBe(path);
    expect(make.mock.calls).toEqual([[join(data, 'ytdlp-work-')], [join(data, 'ytdlp-work-')]]);
  });
});

describe('isWorkFolder', () => {
  it('compares the current folder even when the listing omits it', () => {
    const current = createWorkFolder(data)();
    const alias = join(root, '$alias');
    symlinkSync(current, alias, 'junction');
    vi.mocked(readdirSync).mockReturnValueOnce([]);
    expect(isWorkFolder(alias, data)).toBe(true);
  });

  it('compares links, ignores regular files and only reserves the directory itself', () => {
    const target = join(root, 'target');
    mkdirSync(target);
    symlinkSync(target, join(data, 'ytdlp-work-aB0123'), 'junction');
    writeFileSync(join(data, 'ytdlp-work-012345'), 'keep');
    expect(isWorkFolder(target, data)).toBe(true);
    for (const path of [join(target, 'inside'), join(root, '$Media'), join(root, '100% Media')]) {
      expect(isWorkFolder(path, data)).toBe(false);
    }
  });

  it('compares an entry of unknown type by identity and skips a positively identified regular file', () => {
    const name = 'ytdlp-work-abc123';
    const path = join(data, name);
    const io = {
      readdirSync: () => [name], lstatSync: () => { throw Error('unavailable type'); },
      folderIdentity: (p: string): string | null => p === path ? 'old' : 'distinct',
    };
    expect(isWorkFolder(root, data, io)).toBe(false);
    expect(isWorkFolder(root, data, { ...io, folderIdentity: () => 'same' })).toBe(true);
    writeFileSync(path, 'regular');
    expect(isWorkFolder(root, data, { ...io, lstatSync: () => lstatSync(path), folderIdentity: () => null })).toBe(false);
    sweepWorkFolders(data, () => join(data, 'ytdlp-work-other1'));
    expect(readFileSync(path, 'utf8')).toBe('regular');
  });

  it('fails closed on an unreadable listing, work entry or destination', async () => {
    const work = join(data, 'ytdlp-work-abc123');
    mkdirSync(work);
    vi.mocked(readdirSync).mockImplementationOnce(() => { throw Error('denied'); });
    expect(isWorkFolder(root, data)).toBe(true);
    const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
    for (const denied of [work, root]) {
      vi.mocked(lstatSync).mockImplementation(((p, opts) => {
        if (p === denied) throw Error('denied');
        return fs.lstatSync(p, opts);
      }) as typeof lstatSync);
      expect(isWorkFolder(root, data)).toBe(true);
    }
  });
});

describe('work folder sweep', () => {
  it.each([true, false])('preserves occupied folders, links and unrelated entries when cleared=%s', async cleared => {
    const get = createWorkFolder(data);
    const current = get();
    const earlier = 'ytdlp-work-abc123';
    const occupied = 'ytdlp-work-Ab1Cd2';
    const link = 'ytdlp-work-012345';
    const regular = 'ytdlp-work-123456';
    const others = ['ytdlp-work-abc12', 'ytdlp-work-abc1234', 'ytdlp-work-abc_12', 'YTDLP-WORK-Abc234', 'downloads'];
    for (const name of [earlier, occupied, ...others]) mkdirSync(join(data, name));
    writeFileSync(join(data, occupied, 'keep'), 'occupied');
    writeFileSync(join(data, regular), 'regular');
    const target = join(root, 'target');
    mkdirSync(target);
    writeFileSync(join(target, 'sentinel'), 'target');
    symlinkSync(target, join(data, link), 'junction');
    const before = readdirSync(data);
    await killThenSweep(async () => cleared, vi.fn(), () => sweepWorkFolders(data, get))();
    expect(readdirSync(data).sort()).toEqual(before.filter(n => !cleared || n !== earlier).sort());
    expect(lstatSync(current).isDirectory()).toBe(true);
    expect(lstatSync(join(data, link)).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(target, 'sentinel'), 'utf8')).toBe('target');
    expect(readFileSync(join(data, regular), 'utf8')).toBe('regular');
    expect(readFileSync(join(data, occupied, 'keep'), 'utf8')).toBe('occupied');
    expect(isWorkFolder(join(data, occupied), data)).toBe(true);
  });

  it('keeps an unreadable entry and continues sweeping plain empty siblings', async () => {
    const get = createWorkFolder(data);
    get();
    const denied = join(data, 'ytdlp-work-ABC123');
    const plain = join(data, 'ytdlp-work-DEF456');
    mkdirSync(denied);
    mkdirSync(plain);
    const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
    vi.mocked(lstatSync).mockImplementation(((p, opts) => {
      if (p === denied) throw Error('denied');
      return fs.lstatSync(p, opts);
    }) as typeof lstatSync);
    expect(() => sweepWorkFolders(data, get)).not.toThrow();
    expect(readdirSync(data).sort()).toEqual([basename(get()), basename(denied)].sort());
  });

  it('continues past a refused rmdir and swallows a listing error', async () => {
    const get = createWorkFolder(data);
    get();
    const locked = join(data, 'ytdlp-work-AAAAAA');
    const empty = join(data, 'ytdlp-work-BBBBBB');
    mkdirSync(locked);
    mkdirSync(empty);
    const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
    vi.mocked(rmdirSync).mockImplementation(p => {
      if (p === locked) throw Error('busy');
      fs.rmdirSync(p);
    });
    sweepWorkFolders(data, get);
    expect(readdirSync(data).sort()).toEqual([basename(get()), basename(locked)].sort());
    vi.mocked(readdirSync).mockImplementationOnce(() => { throw Error('denied'); });
    expect(() => sweepWorkFolders(data, get)).not.toThrow();
  });
});

describe('work folder identity across launches', () => {
  it.each(['directory', 'junction', 'file', 'missing', 'unreadable', 'zero volume', 'zero inode', 'volume', 'inode'])(
    'rejects a changed %s before rotating and protects both paths', kind => {
      const get = createWorkFolder(data, {
        mkdtempSync: vi.fn((prefix: string) => mkdtempSync(prefix)).mockImplementationOnce(prefix => {
          const path = prefix + 'aB0123';
          mkdirSync(path);
          return path;
        }),
      });
      const high = 2n ** 54n;
      const original = mkdtempSync(join(data, 'ytdlp-work-'));
      const stats = lstatSync(original, { bigint: true });
      const stat = vi.mocked(lstatSync);
      const info = (dev: bigint, ino: bigint) => ({ ...stats, dev, ino, isDirectory: () => true, isSymbolicLink: () => false }) as typeof stats;
      if (kind === 'volume' || kind === 'inode') stat.mockReturnValueOnce(info(high, high));
      const old = get();
      if (kind === 'unreadable') stat.mockImplementationOnce(() => { throw Error('access'); });
      else if (kind === 'volume' || kind === 'inode') stat.mockReturnValueOnce(info(high + BigInt(kind === 'volume'), high + BigInt(kind === 'inode')));
      else if (kind.startsWith('zero')) stat.mockReturnValueOnce(info(kind === 'zero volume' ? 0n : 1n, kind === 'zero inode' ? 0n : 1n));
      else {
        renameSync(old, join(root, 'moved'));
        if (kind === 'directory') mkdirSync(old);
        if (kind === 'junction') symlinkSync(original, old, 'junction');
        if (kind === 'file') writeFileSync(old, 'keep');
      }
      expect(get).toThrow();
      const fresh = get();
      expect(fresh).not.toBe(old);
      expect(get()).toBe(fresh);
      for (const path of [old, fresh]) {
        vi.mocked(readdirSync).mockReturnValueOnce([]);
        expect(isWorkFolder(path, data)).toBe(true);
      }
      if (kind === 'missing') expect(isWorkFolder(root, data)).toBe(false);
      if (kind === 'directory') {
        sweepWorkFolders(data, get);
        expect(lstatSync(old).isDirectory()).toBe(true);
        // Keep the fixed prefix valid so this exercises the case-only identity guard.
        renameSync(old, old.slice(0, -6) + 'AB0123');
        sweepWorkFolders(data, get);
        expect(lstatSync(old).isDirectory()).toBe(true);
      }
    },
  );

  it('rejects a bad first allocation and never hands a retired spelling back out', () => {
    const make = vi.fn((prefix: string) => mkdtempSync(prefix));
    const get = createWorkFolder(data, { mkdtempSync: make });
    vi.mocked(lstatSync).mockImplementationOnce(() => { throw Error('denied'); });
    expect(get).toThrow();
    const path = get();
    expect(make).toHaveBeenCalledTimes(2);
    rmdirSync(path);
    expect(get).toThrow();
    make.mockImplementationOnce(() => { mkdirSync(path); return path; });
    expect(get).toThrow();
    expect(get()).not.toBe(path);
  });
});
