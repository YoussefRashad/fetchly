import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCookieFiles, netscape } from '../../src/main/logins/cookieFile';
import { cookie } from './fixtures';

const deps = {
  randomBytes, openSync: fs.openSync, writeSync: fs.writeSync, closeSync: fs.closeSync,
  rmSync: fs.rmSync, readdirSync: fs.readdirSync, lstatSync: fs.lstatSync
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
  it('removes later files when one directory entry cannot be inspected', () => {
    for (const name of ['a', 'b']) fs.writeFileSync(join(root, name), '');
    const files = createCookieFiles(root, { ...deps, lstatSync: ((path: fs.PathLike) => {
      if (path === join(root, 'a')) throw Error('access denied');
      return fs.lstatSync(path);
    }) as typeof fs.lstatSync });
    files.sweep();
    expect(fs.readdirSync(root)).toEqual(['a']);
  });
  it('checks the directory entry itself before removing a link to a regular file', () => {
    const path = join(root, 'simulated-file-link');
    fs.writeFileSync(path, '');
    // Models lstat on a file symlink without requiring Windows' Create Symbolic Links privilege.
    const link = Object.assign(Object.create(fs.lstatSync(path)), { isFile: () => false, isSymbolicLink: () => true });
    const stat = vi.fn((entry: fs.PathLike) => { expect(entry).toBe(path); return link; });
    const lstatSync: typeof fs.lstatSync = stat as typeof fs.lstatSync;
    const remove = vi.fn(fs.rmSync);
    createCookieFiles(root, { ...deps, lstatSync, rmSync: remove }).sweep();
    expect(stat).toHaveBeenCalledWith(path);
    expect(remove).not.toHaveBeenCalled();
  });
  it('ignores per-file failure, directories and links and survives unavailable directories', () => {
    const nested = join(root, 'nested');
    fs.mkdirSync(nested);
    fs.writeFileSync(join(nested, 'child'), 'keep');
    fs.symlinkSync(nested, join(root, 'junction'), 'junction');
    for (const file of ['a', 'b']) fs.writeFileSync(join(root, file), '');
    const files = createCookieFiles(root, {
      ...deps, rmSync(path, options) {
        if (path === join(root, 'a')) throw Error('busy');
        fs.rmSync(path, options);
      }
    });
    files.sweep();
    expect(fs.readdirSync(root).sort()).toEqual(['a', 'junction', 'nested']);
    expect(fs.existsSync(join(nested, 'child'))).toBe(true);
    expect(() => files.remove(join(root, 'a'))).not.toThrow();
    expect(() => createCookieFiles(join(root, 'absent'), deps).sweep()).not.toThrow();
    expect(() => createCookieFiles(root, { ...deps, readdirSync() { throw Error('denied'); } }).sweep()).not.toThrow();
  });
});
