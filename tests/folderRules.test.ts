import { describe, expect, it } from 'vitest';
import { parseFolderRules, resolveFolder } from '../src/main/folderRules';
import type { FolderRule, ProbeResult } from '../src/shared/types';

const host: FolderRule = { enabled: true, kind: 'host', value: 'files.example.com', dir: 'C:\\A' };
const zip: FolderRule = { enabled: true, kind: 'extension', value: 'zip', dir: 'D:\\B' };
const fallback = 'C:\\Downloads';
const file = (fileName: string): ProbeResult => ({ kind: 'file', fileName, size: null, resumable: false });
const url = 'https://FILES.example.com:443/a?name=x.exe';

describe('ordered Smart Folders', () => {
  it('uses the first enabled match in display order with its original index', () => {
    expect(resolveFolder(url, file('report.ZIP'), [host, zip], fallback)).toEqual({
      dir: host.dir, ruleIndex: 0, matched: { kind: 'host', value: host.value }, child: null,
    });
    expect(resolveFolder(url, file('report.ZIP'), [zip, host], fallback)).toMatchObject({ dir: zip.dir, ruleIndex: 0 });
    expect(resolveFolder(url, file('report.ZIP'), [{ ...host, enabled: false }, zip], fallback))
      .toMatchObject({ dir: zip.dir, ruleIndex: 1, matched: { kind: 'extension', value: 'zip' } });
    expect(resolveFolder(url, file('x'), [host], fallback).dir).toBe(host.dir);
    expect(resolveFolder(url, file('x.zip'), [], fallback).dir).toBe(fallback);
  });

  it.each(['files.example.com.evil.net', 'evilfiles.example.com', 'sub.files.example.com', 'files.example.com..', 'elsewhere.net'])(
    'does not match %s, a query or a dotfile', name => {
      expect(resolveFolder('https://' + name + '/a.zip?host=files.example.com', file('.zip'), [host, zip], fallback))
        .toEqual({ dir: fallback, ruleIndex: null, matched: null, child: null });
    });

  it('compares only the last extension of a direct file and shows one sanitized playlist child', () => {
    const other = 'https://other.example.com';
    expect(resolveFolder(other, file('a.tar.GZ'), [{ ...zip, value: 'tar' }, { ...zip, value: 'gz' }], fallback).ruleIndex).toBe(1);
    expect(resolveFolder(other, { kind: 'media', title: 'x.zip', heights: [], thumbnail: null }, [zip], fallback).dir).toBe(fallback);
    expect(resolveFolder(other, { kind: 'playlist', title: '100% Hits.zip', entries: [] }, [zip], fallback))
      .toEqual({ dir: fallback, ruleIndex: null, matched: null, child: '100 Hits.zip' });
  });

  it('normalizes one DNS dot, IDNA, and extension case, retaining only declared fields', () => {
    const rules = parseFolderRules([{ ...host, value: 'BÜCHER.Example.', extra: true }, { ...zip, value: '.ZIP' }]);
    expect(rules).toEqual([{ ...host, value: 'xn--bcher-kva.example' }, zip]);
    for (const name of ['bücher.example', 'XN--BCHER-KVA.example.']) {
      expect(resolveFolder('https://' + name, file('a.zip'), rules!, fallback).dir).toBe(host.dir);
    }
  });

  it.each(['localhost', 'test.localhost.', 'host.internal', 'pc.local', 'x.home.arpa', 'intranet', 'https://a.com', 'a.com:443',
    'user@a.com', 'a.com/', 'a.com\\', 'a.com?', 'a.com#', '*.example.com', 'a..com', 'a.com..', 'a.com\n', 'a b.com',
    'a_.com', 'a-.com', '-a.com', 'a%2ecom', '8.8.8.8', '0x08080808', '127.1', '[::1]', 'a'.repeat(64) + '.com',
    ('a'.repeat(63) + '.').repeat(3) + 'a'.repeat(62)])('rejects invalid host %j', value => {
    expect(parseFolderRules([{ ...host, value }])).toBeNull();
  });

  it.each(['', '.', '..gz', 'tar.gz', 'a/b', 'a+', 'a_b', 'z-ip', 'é', '١', 'zip\n', 'a'.repeat(17)])('rejects extension %j', value => {
    expect(parseFolderRules([{ ...zip, value }])).toBeNull();
  });

  it('rejects malformed, sparse or oversized lists without partially applying rules', () => {
    const full = Array.from({ length: 32 }, () => ({ ...zip, value: '0123456789abcdef' }));
    expect(parseFolderRules(full)).toEqual(full);
    expect(parseFolderRules([])).toEqual([]);
    for (const invalid of [null, {}, [host, null], new Array(1), [...full, host], [{ ...zip, enabled: 1 }], [{ ...zip, kind: 'other' }],
      [{ ...zip, kind: 'constructor' }], [{ ...zip, kind: ['extension'] }],
      [{ ...zip, value: 42 }], [{ ...zip, dir: 'C:relative' }], [{ ...zip, dir: 'C:\\unsafe.' }]]) {
      expect(parseFolderRules(invalid)).toBeNull();
    }
  });
});
