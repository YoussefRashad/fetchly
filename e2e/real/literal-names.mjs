// Run under the shared suite lock, after updating yt-dlp. Print-only synthetic offline fixture.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const exe = process.argv[2];
if (process.platform !== 'win32' || !exe || !isAbsolute(exe)) {
  throw Error('Expected an absolute path to the trusted Windows yt-dlp executable');
}
if (!existsSync(exe)) {
  console.log('SKIP offline name probes. Windows yt-dlp executable unavailable.');
  process.exit(0);
}
const E = '%(fetchly_nothing|)s%(fetchly_nothing|)s';
const rows = [
  ['a $FOO b', 'a EXPANDED b'],
  ['a ${FOO} b', 'a EXPANDED b'],
  ['a $$FOO b', 'a $EXPANDED b'],
  ['a $$ b', 'a $$ b'],
  ['a %FOO% b', 'a EXPANDED b'],
  ['a %%FOO%% b', 'a %FOO% b'],
  ['a %x $FOO b', 'a %x $FOO b'],
  ['a $ FOO b', 'a $ FOO b'],
  ["a'b $FOO", "a'b $FOO"],
  ['~foo', 'foo', 'C:/out', 'C:/Users'],
  ['a $' + E + 'FOO b', 'a $FOO b'],
  ['a $%(fetchly_nothing|)sx %%FOO%% b', 'a $x %EXPANDED% b'],
  ['a $' + E + 'x %%FOO%% b', 'a $x %FOO% b'],
  [E + '~foo', '~foo'],
  ['subtitle:x', 'a [a]'],
  [E + 'subtitle:x', 'subtitle#x'],
  [E + 'C:/o/a $' + E + 'FOO b', 'a $FOO b', null],
  [E + 'C:/o/~x', '~x', null],
  [E + "C:/o/it's $" + E + 'FOO %%FOO%% b', "it's $FOO %FOO% b", null],
];
for (const [dir, expected] of [['$FOO','EXPANDED'], ['%FOO%','EXPANDED'], ['$$FOO','$FOO'],
  ['%%FOO%%','%FOO%'], ["a'b/$FOO","a'b/$FOO"], ['a%b','a%b']]) {
  rows.push(['x', 'x', 'C:/o/' + dir, 'C:/o/' + expected]);
}
const scratch = mkdtempSync(join(tmpdir(), 'fetchly-probe-'));
const fixture = join(scratch, 'input.json');
const url = 'http://127.0.0.1:1/a.mp4';
const failed = [];
try {
  writeFileSync(fixture, JSON.stringify({
    id: 'a', title: 'a', url, webpage_url: url, ext: 'mp4', extractor: 'generic', extractor_key: 'Generic',
  }), { flag: 'wx' });
  for (const [i, [template, name, path = 'C:/out', dir = path ?? 'C:/o']] of rows.entries()) {
    const run = spawnSync(exe, ['--ignore-config', '--no-plugin-dirs', '--no-cache-dir', '--simulate',
      '--load-info-json', fixture, '--print', 'filename', ...(!path ? [] : ['-P', path]),
      '-o', template + '.%(ext)s'], {
      cwd: scratch, windowsHide: true, timeout: 20000, encoding: 'utf8',
      env: { SystemRoot: process.env.SystemRoot, TEMP: scratch, TMP: scratch,
        USERNAME: 'Example', USERPROFILE: 'C:\\Users\\Example', FOO: 'EXPANDED' },
    });
    if (run.status !== 0 || run.stdout.trimEnd() !== join(dir, name + '.mp4')) failed.push(i + 1);
  }
} finally {
  unlinkSync(fixture);
  rmdirSync(scratch);
}
console.log('Offline name probes passed', rows.length - failed.length, '/', rows.length);
if (failed.length) throw Error('Unexpected yt-dlp behavior on rows ' + failed.join(', '));
