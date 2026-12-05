import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCookieFiles, netscape } from '../../src/main/logins/cookieFile';
import { cookie } from './fixtures';

const deps = {
  randomBytes, openSync: fs.openSync, writeSync: fs.writeSync, closeSync: fs.closeSync,
  rmSync: fs.rmSync, readdirSync: fs.readdirSync, lstatSync: fs.lstatSync, statSync: fs.statSync, jobDirs: () => []
};
describe('C18 Netscape format', () => {
  it('writes ordered LF-terminated rows and all seven columns', () => {
    expect(netscape([cookie, { ...cookie, hostOnly: false, secure: false, httpOnly: true, expires: 37, name: '', path: '/p' },
      { ...cookie, hostOnly: false, domain: '.a.example' }])).toBe([
        '# Netscape HTTP Cookie File', 'a.example\tFALSE\t/\tTRUE\t0\ta5-fixture-name\tfixture-marker',
        '#HttpOnly_.a.example\tTRUE\t/p\tFALSE\t37\t\tfixture-marker',
        '.a.example\tTRUE\t/\tTRUE\t0\ta5-fixture-name\tfixture-marker', '',
      ].join('\n'));
  });
  it.each(Object.keys(cookie))('rejects each row separator in %s with fixed text', key => {
    for (const c of ['\t', '\r', '\n']) {
      expect(() => netscape([{ ...cookie, [key]: cookie.value + c }])).toThrow(/^cookie field not writable$/u);
    }
  });
});
describe('C18/C29 temporary files', () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(join(tmpdir(), 'fetchly-a5-')); });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
  it('creates exclusively with 16 random bytes and never removes an existing collision', () => {
    const random = vi.fn(() => Buffer.alloc(16, 0xaf));
    const open = vi.fn(fs.openSync);
    const files = createCookieFiles(root, { ...deps, openSync: open, randomBytes: random });
    const path = files.write([cookie]);
    expect(random).toHaveBeenCalledWith(16);
    expect(open.mock.calls[0]?.slice(0, 2)).toEqual([path, 'wx']);
    expect(dirname(path)).toBe(root);
    expect(basename(path)).toMatch(/^c-[0-9a-f]{32}\.txt$/u);
    expect(fs.readFileSync(path, 'utf8')).toBe(netscape([cookie]));
    fs.writeFileSync(path, 'already there');
    expect(() => files.write([cookie])).toThrow();
    expect(fs.readFileSync(path, 'utf8')).toBe('already there');
    files.remove(path);
    files.remove(path);
    expect(fs.existsSync(path)).toBe(false);
  });
  it('closes and unlinks after a failed write without exposing the error data', () => {
    const close = vi.fn(fs.closeSync);
    const files = createCookieFiles(root, { ...deps, closeSync: close, writeSync(fd: number) { fs.writeSync(fd, 'partial'); throw Error(cookie.value); } });
    let failure: unknown;
    try { files.write([cookie]); } catch (e) { failure = e; }
    expect(failure).toBeInstanceOf(Error);
    for (const marker of [cookie.name, cookie.value]) expect((failure as Error).message).not.toContain(marker);
    expect(close).toHaveBeenCalledTimes(1);
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it('never returns a path to a truncated jar after a short write', () => {
    let calls = 0;
    const shortWrite = (fd: number, data: string | Uint8Array, ...rest: number[]) => {
      calls++;
      if (calls > 100) throw Error('no progress');
      const bytes = Buffer.from(data);
      const offset = typeof data === 'string' ? 0 : (rest[0] ?? 0);
      const length = typeof data === 'string' ? bytes.length : (rest[1] ?? bytes.length);
      return fs.writeSync(fd, bytes, offset, Math.min(8, length));
    };
    const files = createCookieFiles(root, { ...deps, writeSync: shortWrite as typeof fs.writeSync });
    let path: string;
    try { path = files.write([cookie]); }
    catch {
      expect(calls).toBeGreaterThan(0);
      expect(fs.readdirSync(root)).toEqual([]);
      return;
    }
    expect(fs.readFileSync(path, 'utf8')).toBe(netscape([cookie]));
  });
  const jar = (digit: string) => `c-${digit.repeat(32)}.txt`;

  describe('sweep guard for queued destinations', () => {
    const jars = [jar('a'), jar('b')];
    const sweepId = { dev: 1n, ino: 2n };
    const otherId = { dev: 1n, ino: 3n };
    type Identity = Pick<fs.BigIntStats, 'dev' | 'ino'>;

    function statFor(lookup: (path: fs.PathLike) => Identity): typeof fs.statSync {
      // Only the two bigint identity fields are relevant to this guard.
      return lookup as typeof fs.statSync;
    }
    function failedStatAt(folder: string, code: string | undefined) {
      return statFor(path => {
        if (path === folder) throw Object.assign(Error(), { code });
        return sweepId;
      });
    }
    function remainingJars() {
      return jars.filter(name => fs.existsSync(join(root, name)));
    }
    beforeEach(() => {
      for (const name of jars) fs.writeFileSync(join(root, name), 'keep');
    });

    it.each([
      ['returns null', (): null => null],
      ['throws', () => { throw Error('queue unavailable'); }],
    ] as const)('keeps every jar when jobDirs %s', (_condition, jobDirs) => {
      createCookieFiles(root, { ...deps, jobDirs }).sweep();
      expect(remainingJars()).toEqual(jars);
    });

    it('keeps every jar for a matching spelling despite case, trailing separator and distinct stat identities', () => {
      const jobDirs = () => [root.toUpperCase() + '\\'];
      const statSync = statFor(path => path === root ? sweepId : otherId);
      createCookieFiles(root, { ...deps, jobDirs, statSync }).sweep();
      expect(remainingJars()).toEqual(jars);
    });

    describe.each(['ENOENT', 'distinct ids'])('when stat of a rewritten job folder gives %s', result => {
      it.each([
        ['trailing U+0085', 'other\u0085'], ['trailing dot', 'other.'], ['trailing space', 'other '],
        ['percent', '%TEMP%'], ['dollar', '$HOME'], ['leading tilde', '~/other'],
        ['extended path', '\\\\?\\C:\\other'],
      ])('keeps every jar for a later job with %s', (_spelling, folder) => {
        const jobDirs = () => ['ordinary', folder];
        const statSync = statFor(path => {
          if (path === folder && result === 'ENOENT') throw Object.assign(Error(), { code: 'ENOENT' });
          return path === root ? sweepId : otherId;
        });
        createCookieFiles(root, { ...deps, jobDirs, statSync }).sweep();
        expect(remainingJars()).toEqual(jars);
      });
    });

    it('keeps every jar for a later destination with the same bigint identity under a different name', () => {
      const alias = join(root, 'alias');
      const other = join(root, 'other');
      const stat = vi.fn((path: fs.PathLike) => path === other ? otherId : sweepId);
      createCookieFiles(root, { ...deps, jobDirs: () => [other, alias], statSync: statFor(stat) }).sweep();
      expect(remainingJars()).toEqual(jars);
      for (const path of [root, alias]) expect(stat).toHaveBeenCalledWith(path, { bigint: true });
    });

    it.each(['ENOENT', 'ENOTDIR', 'EACCES'])('keeps every jar when sweep folder stat throws %s', code => {
      const statSync = failedStatAt(root, code);
      createCookieFiles(root, { ...deps, statSync }).sweep();
      expect(remainingJars()).toEqual(jars);
    });

    it.each([
      ['sweep', 'dev'], ['sweep', 'ino'], ['job', 'dev'], ['job', 'ino'],
    ] as const)('keeps every jar when the %s folder reports zero %s', (folder, field) => {
      const job = join(root, 'other');
      const unknown = folder === 'sweep' ? root : job;
      const statSync = statFor(path => path === unknown ? { ...otherId, [field]: 0n } : sweepId);
      createCookieFiles(root, { ...deps, statSync, jobDirs: () => [job] }).sweep();
      expect(remainingJars()).toEqual(jars);
    });

    it.each(['EACCES', 'EPERM', 'EIO', undefined])('keeps every jar when job folder stat fails with %s', code => {
      const job = join(root, 'other');
      const statSync = failedStatAt(job, code);
      createCookieFiles(root, { ...deps, statSync, jobDirs: () => [job] }).sweep();
      expect(remainingJars()).toEqual(jars);
    });

    it.each(['ENOENT', 'ENOTDIR'])('deletes both jars when job folder stat throws %s', code => {
      const job = join(root, 'missing');
      const statSync = failedStatAt(job, code);
      createCookieFiles(root, { ...deps, statSync, jobDirs: () => [job] }).sweep();
      expect(remainingJars()).toEqual([]);
    });

    it.each(['ENOENT', 'ENOTDIR'])('checks the next job after a missing destination reports %s', code => {
      const missing = join(root, 'missing');
      const alias = join(root, 'alias');
      const statSync = failedStatAt(missing, code);
      createCookieFiles(root, { ...deps, statSync, jobDirs: () => [missing, alias] }).sweep();
      expect(remainingJars()).toEqual(jars);
    });

    it.each([
      ['device only', { dev: 2n, ino: 2n }],
      ['inode only', otherId],
    ] as const)('deletes both jars when the job folder differs by %s', (_field, id) => {
      const job = join(root, 'other');
      fs.mkdirSync(job);
      const statSync = statFor(path => path === job ? id : sweepId);
      createCookieFiles(root, { ...deps, statSync, jobDirs: () => [job] }).sweep();
      expect(remainingJars()).toEqual([]);
    });

    it('deletes both jars when the queue is empty', () => {
      createCookieFiles(root, deps).sweep();
      expect(remainingJars()).toEqual([]);
    });

    it.each(['dev', 'ino'] as const)('never lists the root if its %s changes after the guard read', field => {
      const stat = vi.fn(() => ({ ...sweepId, [field]: 9n })).mockReturnValueOnce(sweepId);
      const io = { ...deps, statSync: statFor(stat) };
      const list = vi.spyOn(io, 'readdirSync');
      createCookieFiles(root, io).sweep();
      expect(list.mock.calls.length).toBe(0);
      expect(remainingJars()).toEqual(jars);
    });

    it('never lists the root if lstat fails after the guard read', () => {
      let guardRead = false;
      const statSync = statFor(() => { guardRead = true; return sweepId; });
      const lstatSync = ((path: fs.PathLike) => {
        if (path === root && guardRead) throw Error('unavailable');
        return fs.lstatSync(path);
      }) as typeof fs.lstatSync;
      const io = { ...deps, statSync, lstatSync };
      const list = vi.spyOn(io, 'readdirSync');
      createCookieFiles(root, io).sweep();
      expect(list.mock.calls.length).toBe(0);
      expect(remainingJars()).toEqual(jars);
    });

    it.each(['dev', 'ino', 'link', 'stat error'] as const)(
      'stops after one delete when the root re-check encounters a transient %s change', fault => {
        const names = [...jars, jar('c')];
        fs.writeFileSync(join(root, jar('c')), 'keep');
        const remove = vi.fn(fs.rmSync);
        let inspectCount = 0;
        // The fault lasts only while the second entry is being handled. Continuing would delete the third.
        const faultActive = () => remove.mock.calls.length === 1 && inspectCount === 2;
        const statSync = statFor(() => {
          if (faultActive()) {
            if (fault === 'stat error') throw Error('unavailable');
            if (fault === 'dev' || fault === 'ino') return { ...sweepId, [fault]: 9n };
          }
          return sweepId;
        });
        const lstatSync = ((path: fs.PathLike) => {
          if (path !== root) inspectCount++;
          if (path === root && fault === 'link' && faultActive()) {
            return { isDirectory: () => false, isSymbolicLink: () => true };
          }
          return fs.lstatSync(path);
        }) as typeof fs.lstatSync;
        createCookieFiles(root, { ...deps, statSync, lstatSync, rmSync: remove }).sweep();
        expect(remove).toHaveBeenCalledTimes(1);
        expect(inspectCount).toBe(2);
        const removed = remove.mock.calls[0]![0];
        expect(names.map(name => join(root, name)).filter(path => !fs.existsSync(path))).toEqual([removed]);
      },
    );

    it('uses bigint ids before listing and before each delete when the root stays put', () => {
      const stat = vi.fn(() => sweepId);
      createCookieFiles(root, { ...deps, statSync: statFor(stat) }).sweep();
      expect(remainingJars()).toEqual([]);
      expect(stat).toHaveBeenCalledTimes(4);
      expect(stat.mock.calls).toEqual(Array.from({ length: 4 }, () => [root, { bigint: true }]));
    });

    it('reads jobDirs once per sweep and deletes both jars after the queue becomes empty', () => {
      let destinations: readonly string[] = [root];
      const jobDirs = vi.fn(() => destinations);
      const files = createCookieFiles(root, { ...deps, jobDirs });
      expect(jobDirs).not.toHaveBeenCalled();
      files.sweep();
      expect(remainingJars()).toEqual(jars);
      expect(jobDirs).toHaveBeenCalledTimes(1);
      destinations = [];
      files.sweep();
      expect(remainingJars()).toEqual([]);
      expect(jobDirs).toHaveBeenCalledTimes(2);
    });
  });

  it('preserves the junction target on remove, then sweeps the original jar after the folder is restored', () => {
    const folder = join(root, 'tmp');
    const original = join(root, 'original');
    const target = join(root, 'target');
    fs.mkdirSync(folder);
    fs.mkdirSync(target);
    const files = createCookieFiles(folder, deps);
    const path = files.write([cookie]);
    const targetFile = join(target, basename(path));
    fs.writeFileSync(targetFile, 'keep');

    fs.renameSync(folder, original);
    fs.symlinkSync(target, folder, 'junction');
    files.remove(path);
    expect(fs.readFileSync(targetFile, 'utf8')).toBe('keep');

    fs.unlinkSync(folder);
    fs.renameSync(original, folder);
    expect(fs.existsSync(path)).toBe(true);
    files.sweep();
    expect(fs.existsSync(path)).toBe(false);
    expect(fs.readFileSync(targetFile, 'utf8')).toBe('keep');
  });

  it.each(['unreadable', 'a regular file'])('skips rmSync when the root is %s at remove time', condition => {
    const folder = join(root, 'tmp');
    fs.mkdirSync(folder);
    const io = { ...deps, rmSync: vi.fn(fs.rmSync) };
    const files = createCookieFiles(folder, io);
    const path = files.write([cookie]);
    if (condition === 'unreadable') {
      vi.spyOn(io, 'lstatSync').mockImplementationOnce(() => { throw Error('access denied'); });
    } else {
      fs.renameSync(folder, join(root, 'original'));
      fs.writeFileSync(folder, 'keep');
    }

    files.remove(path);
    expect(io.rmSync).not.toHaveBeenCalled();
  });

  it.each(['junction', 'lstat failure'])('opens and sweeps nothing when the root has a %s', mode => {
    const target = join(root, 'target');
    const folder = join(root, 'tmp');
    fs.mkdirSync(target);
    if (mode === 'junction') fs.symlinkSync(target, folder, 'junction');
    else fs.mkdirSync(folder);
    const stale = join(mode === 'junction' ? target : folder, jar('1'));
    fs.writeFileSync(stale, 'keep');
    const io = {
      ...deps,
      lstatSync: ((path: fs.PathLike) => {
        if (mode === 'lstat failure' && path === folder) throw Error('access denied');
        return fs.lstatSync(path);
      }) as typeof fs.lstatSync,
    };
    const open = vi.spyOn(io, 'openSync');
    const list = vi.spyOn(io, 'readdirSync');
    const files = createCookieFiles(folder, io);
    expect(() => files.write([cookie])).toThrow(/^cookie file not written$/u);
    expect(open).not.toHaveBeenCalled();
    files.sweep();
    expect(list).not.toHaveBeenCalled();
    expect(fs.readFileSync(stale, 'utf8')).toBe('keep');
  });

  it('sweeps only the exact names write makes and preserves user files and near misses', () => {
    const keep = ['old.txt', 'a', 'download.zip', `c-${'a'.repeat(31)}.txt`, jar('b').toUpperCase(), jar('c') + '.part'];
    for (const name of keep) fs.writeFileSync(join(root, name), name);
    const files = createCookieFiles(root, deps);
    const stale = files.write([cookie]);
    files.sweep();
    expect(fs.existsSync(stale)).toBe(false);
    for (const name of keep) expect(fs.readFileSync(join(root, name), 'utf8')).toBe(name);
  });

  it('removes later jars when one directory entry cannot be inspected', () => {
    const blocked = jar('a');
    for (const name of [blocked, jar('b')]) fs.writeFileSync(join(root, name), '');
    const files = createCookieFiles(root, { ...deps, lstatSync: ((path: fs.PathLike) => {
      if (path === join(root, blocked)) throw Error('access denied');
      return fs.lstatSync(path);
    }) as typeof fs.lstatSync });
    files.sweep();
    expect(fs.readdirSync(root)).toEqual([blocked]);
  });
  it('checks the directory entry itself before removing a jar-shaped link to a regular file', () => {
    const path = join(root, jar('a'));
    fs.writeFileSync(path, '');
    // Models lstat on a file symlink without requiring Windows' Create Symbolic Links privilege.
    const link = Object.assign(Object.create(fs.lstatSync(path)), { isFile: () => false, isSymbolicLink: () => true });
    const stat = vi.fn((entry: fs.PathLike) => entry === path ? link : fs.lstatSync(entry));
    const remove = vi.fn(fs.rmSync);
    createCookieFiles(root, { ...deps, lstatSync: stat as typeof fs.lstatSync, rmSync: remove }).sweep();
    expect(stat).toHaveBeenCalledWith(path);
    expect(remove).not.toHaveBeenCalled();
  });
  it('ignores per-jar failure, directories and links and survives unavailable directories', () => {
    const nested = join(root, jar('d'));
    const child = join(nested, jar('e'));
    fs.mkdirSync(nested);
    fs.writeFileSync(child, 'keep');
    fs.symlinkSync(nested, join(root, jar('c')), 'junction');
    for (const file of [jar('a'), jar('b')]) fs.writeFileSync(join(root, file), '');
    const files = createCookieFiles(root, {
      ...deps, rmSync(path, options) {
        if (path === join(root, jar('a'))) throw Error('busy');
        fs.rmSync(path, options);
      }
    });
    files.sweep();
    expect(fs.readdirSync(root).sort()).toEqual([jar('a'), jar('c'), jar('d')]);
    expect(fs.readFileSync(child, 'utf8')).toBe('keep');
    expect(() => files.remove(join(root, jar('a')))).not.toThrow();
    expect(() => createCookieFiles(join(root, 'absent'), deps).sweep()).not.toThrow();
    expect(() => createCookieFiles(root, { ...deps, readdirSync() { throw Error('denied'); } }).sweep()).not.toThrow();
  });
});
