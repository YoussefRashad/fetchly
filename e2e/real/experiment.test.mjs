// Offline. Only disposable Node fixtures, no real browsers, tools or Electron.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { noScratchProcesses, withExperiment } from './experiment.mjs';
import { ownScratch } from './scratch.mjs';
import { packagePreview } from '../../scripts/package-preview.mjs';

function fixture(t) {
  const { root, dispose } = ownScratch(tmpdir(), 'fetchly-preview-test');
  t.after(dispose);
  return root;
}

test('a launcher closes before disposal, evidence and siblings survive', async t => {
  const parent = fixture(t);
  const other = join(parent, 'packcheck-older');
  mkdirSync(other);
  let evidence;
  const root = await withExperiment(parent, 'packcheck', async (dir, scope) => {
    writeFileSync(join(dir, 'copy.bin'), 'temporary');
    evidence = join(scope.evidence, 'shot.png');
    writeFileSync(evidence, 'proof');
    const child = scope.spawn(process.execPath, ['-e',
      "process.stdin.once('data',()=>process.exit(0));process.stdout.write(require('node:os').tmpdir())", dir],
    { windowsHide: true });
    try {
      const [temp] = await once(child.stdout, 'data');
      assert.equal(temp.toString(), join(dir, 'temp'));
      assert.equal(await noScratchProcesses(dir), false);
    } finally {
      child.stdin.end('done');
    }
    return dir;
  });
  assert.equal(existsSync(root), false);
  assert.ok(existsSync(other));
  assert.equal(readFileSync(evidence, 'utf8'), 'proof');
});

test('a regular failure cleans up, a failed browser launch retains its profile', async t => {
  const parent = fixture(t);
  await assert.rejects(withExperiment(parent, 'browser', async () => { throw Error('fixture'); }), /fixture/);
  assert.deepEqual(readdirSync(parent), []);
  await assert.rejects(withExperiment(parent, 'browser', async (root, scope) => {
    await scope.launch(async () => { throw Error('launch'); });
  }), error => error.cause.message === 'launch' && /writer/.test(error.errors[1].message));
  assert.equal(readdirSync(parent).length, 1);
});

const name = 'Fetchly-0.1.0-beta.2-portable-x64.exe';
function build(root) {
  mkdirSync(join(root, 'win-unpacked'));
  writeFileSync(join(root, 'win-unpacked', 'Fetchly.exe'), 'inner');
  writeFileSync(join(root, name), 'portable');
}
function verify(exe, tree) {
  assert.equal(readFileSync(exe, 'utf8'), 'portable');
  assert.equal(readFileSync(join(tree, 'Fetchly.exe'), 'utf8'), 'inner');
}
const idle = () => true;

test('verification only leaves no package even when two wrappers have different bytes', async t => {
  const parent = fixture(t);
  const check = bytes => packagePreview(parent, name, root => {
    build(root);
    writeFileSync(join(root, name), bytes);
  }, exe => assert.equal(readFileSync(exe, 'utf8'), bytes), { verifyOnly: true, idle });
  const first = await check('one');
  assert.match(first, /^[a-f0-9]{64}$/u);
  assert.notEqual(await check('two'), first);
  assert.deepEqual(readdirSync(parent), []);
  await assert.rejects(packagePreview(parent, name, build, verify, { keep: true, verifyOnly: true }));
  assert.deepEqual(readdirSync(parent), []);
});

test('repeat previews reuse identical verified bytes and preserve the release tree', async t => {
  const parent = fixture(t);
  build(parent);
  const run = () => packagePreview(parent, name, build, verify, { idle });
  const output = await run();
  assert.equal(await run(), output);
  assert.match(readFileSync(output + '.sha256', 'utf8'), /^[a-f0-9]{64} {2}Fetchly-/u);
  assert.equal(readdirSync(parent).length, 4);
  verify(join(parent, name), join(parent, 'win-unpacked'));
  const retained = await packagePreview(parent, name, build, verify, { keep: true, idle });
  assert.ok(existsSync(retained));
  assert.equal(readdirSync(parent).length, 5);
});

test('a failed builder cleans its incomplete tree only if idle', async t => {
  const parent = fixture(t);
  const fail = root => {
    mkdirSync(join(root, 'win-unpacked'));
    throw Error('build');
  };
  await assert.rejects(packagePreview(parent, name, fail, verify, { idle }), /build/);
  assert.deepEqual(readdirSync(parent), []);
  await assert.rejects(packagePreview(parent, name, fail, verify, { idle: () => false }));
  assert.equal(readdirSync(parent).length, 1);
});

test('changed artifacts, verification errors and unknown writers prevent cleanup', async t => {
  const parent = fixture(t);
  await assert.rejects(packagePreview(parent, name, build, exe => writeFileSync(exe, 'different'), { idle }),
    /Preview changed during verification/);
  const failure = Error('verification');
  let checked = false;
  await assert.rejects(packagePreview(parent, name, build, () => { throw failure; },
    { idle: () => { checked = true; return true; } }), error => error === failure);
  assert.equal(checked, true);
  await assert.rejects(packagePreview(parent, name, build, verify, { idle: () => false }), /writer/);
  const stages = readdirSync(parent).filter(p => p.startsWith('preview-'));
  assert.equal(stages.length, 3);
  for (const dir of stages) assert.ok(existsSync(join(parent, dir, 'win-unpacked', 'Fetchly.exe')));
});

test('a preview never replaces an existing artifact or mismatched checksum', async t => {
  const parent = fixture(t);
  const run = () => packagePreview(parent, name, build, verify, { idle });
  const output = await run();
  writeFileSync(output + '.sha256', 'old evidence');
  await assert.rejects(run(), /Preview checksum mismatch/);
  assert.equal(readFileSync(output + '.sha256', 'utf8'), 'old evidence');
  writeFileSync(output, 'other build');
  await assert.rejects(run(), /Preview content mismatch/);
  assert.equal(readFileSync(output, 'utf8'), 'other build');
  await assert.rejects(packagePreview(parent, '../' + name, build, verify), /Invalid/);
});

for (const swapped of [false, true]) {
  test('an interrupted preview checksum write ' + (swapped ? 'preserves a replacement' : 'allows retry'), async t => {
    const parent = fixture(t);
    const full = Object.assign(Error('disk full'), { code: 'ENOSPC' });
    let sidecar;
    function writeChecksum(fd, text) {
      writeFileSync(fd, text.slice(0, 12));
      sidecar = join(parent, readdirSync(parent).find(file => file.endsWith('.sha256')));
      if (swapped) {
        renameSync(sidecar, sidecar + '.moved');
        writeFileSync(sidecar, 'replacement', { flag: 'wx' });
      }
      throw full;
    }
    await assert.rejects(packagePreview(parent, name, build, verify, { idle, writeChecksum }), error => error === full);
    if (swapped) {
      assert.equal(readFileSync(sidecar, 'utf8'), 'replacement');
    } else {
      assert.equal(existsSync(sidecar), false);
      const output = await packagePreview(parent, name, build, verify, { idle });
      assert.equal(output + '.sha256', sidecar);
      assert.match(readFileSync(sidecar, 'utf8'), /^[a-f0-9]{64} {2}Fetchly-/u);
    }
  });
}

test('preflight rejects an unreviewed runtime dependency before writing notices', t => {
  const root = fixture(t);
  const version = '0.1.0';
  const added = 'node_modules/parent/node_modules/new-runtime';
  mkdirSync(join(root, 'extension'));
  writeFileSync(join(root, 'extension', 'manifest.json'), JSON.stringify({ version }));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version }));
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify({
    version, packages: { '': { version }, [added]: { version: '1.0.0' } },
  }));
  const result = spawnSync(process.execPath, [resolve(import.meta.dirname, '../../scripts/release-preflight.mjs')],
    { cwd: root, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing runtime dependency notice/);
  assert.equal(existsSync(join(root, 'out', 'notices', 'NOTICES.txt')), false);
});
