// Offline. No Electron, real tools, or user profile.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, readdirSync } from 'node:fs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ownScratch, withScratch } from './scratch.mjs';

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), 'fetchly-scratch-spec-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sibling = join(base, 'library-batch-older');
  mkdirSync(sibling);
  writeFileSync(join(sibling, 'keep'), 'another run');
  return { base, sibling };
}

for (const fails of [false, true]) {
  test('cleans only its own scratch after ' + (fails ? 'failure' : 'success'), async t => {
    const { base, sibling } = fixture(t);
    let owned;
    const result = withScratch(base, 'library-batch', async dir => {
      owned = dir;
      symlinkSync(sibling, join(dir, 'alias'), 'junction');
      writeFileSync(join(dir, 'probe.bin'), 'fixture');
      if (fails) throw new Error('fixture failed');
    }, async () => true);
    if (fails) await assert.rejects(result, /fixture failed/);
    else await result;
    assert.ok(owned);
    assert.equal(existsSync(owned), false);
    assert.equal(readFileSync(join(sibling, 'keep'), 'utf8'), 'another run');
  });
}

test('retains scratch when ownership changed or shutdown is uncertain', async t => {
  const { base } = fixture(t);
  for (const reason of ['busy', 'unknown', 'replaced']) {
    let owned;
    await assert.rejects(withScratch(base, 'downloads', async dir => {
      owned = dir;
      if (reason === 'replaced') {
        renameSync(dir, dir + '-original');
        mkdirSync(dir);
      }
      writeFileSync(join(dir, 'keep'), 'active');
    }, async () => {
      if (reason === 'unknown') throw new Error('unknown');
      return reason !== 'busy';
    }));
    assert.equal(readFileSync(join(owned, 'keep'), 'utf8'), 'active');
  }
});

test('Library batch claims its profile before creating the tools directory', () => {
  const driver = readFileSync(new URL('./library-batch.mjs', import.meta.url), 'utf8');
  const claim = driver.indexOf("seedSettings('target'");
  assert.ok(claim >= 0 && claim < driver.indexOf('mkdirSync(BIN'));
});

test('an existing unowned E2E profile cannot be reset or reused, even with a copied marker', async t => {
  const { base } = fixture(t);
  const previous = process.env.FETCHLY_E2E_DIR;
  process.env.FETCHLY_E2E_DIR = base;
  t.after(() => {
    if (previous === undefined) delete process.env.FETCHLY_E2E_DIR;
    else process.env.FETCHLY_E2E_DIR = previous;
  });
  const { PROFILE, seedSettings, clearJobs, resetProfile } = await import('./lib.mjs?profile-guard');
  mkdirSync(PROFILE);
  const sentinel = join(PROFILE, 'jobs.json');
  writeFileSync(sentinel, 'preserve me');
  assert.throws(clearJobs, /unowned/);
  assert.throws(() => seedSettings('c1'), /unowned/);
  assert.throws(resetProfile, /unowned/);
  assert.equal(readFileSync(sentinel, 'utf8'), 'preserve me');
  const original = join(base, 'original');
  renameSync(PROFILE, original);
  seedSettings('c1');
  resetProfile();
  seedSettings('c2');
  const owned = join(base, 'owned');
  renameSync(PROFILE, owned);
  renameSync(original, PROFILE);
  copyFileSync(join(owned, '.fetchly-test-profile'), join(PROFILE, '.fetchly-test-profile'));
  assert.throws(resetProfile, /unowned/);
  assert.equal(readFileSync(sentinel, 'utf8'), 'preserve me');
});

test('a late writer stays in its private run even after a timeout', async t => {
  const { base } = fixture(t);
  const previous = process.env.FETCHLY_E2E_DIR;
  process.env.FETCHLY_E2E_DIR = base;
  t.after(() => {
    if (previous === undefined) delete process.env.FETCHLY_E2E_DIR;
    else process.env.FETCHLY_E2E_DIR = previous;
  });
  const { freshDownloadDir, seedSettings, withRunDownloads } = await import('./lib.mjs');
  const existing = freshDownloadDir('c17');
  writeFileSync(join(existing, 'keep'), 'outside');
  let resume, pending, own;
  await assert.rejects(withRunDownloads(async () => {
    own = freshDownloadDir('c17');
    assert.notEqual(own, existing);
    pending = new Promise(resolve => { resume = resolve; }).then(() => seedSettings('c17').downloadDir);
  }, () => false), /writer/);
  resume();
  assert.equal(await pending, own);
  assert.equal(readFileSync(join(existing, 'keep'), 'utf8'), 'outside');
  let next;
  await withRunDownloads(async () => {
    next = freshDownloadDir('c17');
    assert.notEqual(next, own);
    assert.equal(seedSettings('c17').downloadDir, next);
  }, () => true);
  assert.equal(existsSync(next), false);
  assert.ok(existsSync(own));
});

test('reports both the original failure and a refused cleanup', async t => {
  const { base } = fixture(t);
  const failure = new Error('failed check');
  await assert.rejects(withScratch(base, 'downloads', async () => {
    throw failure;
  }, () => false), error => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.cause, failure);
    assert.equal(error.errors[0], failure);
    assert.match(error.errors[1].message, /writer/);
    return true;
  });
});

test('a failed report write preserves the scenario and previous evidence', async t => {
  const { base } = fixture(t);
  const report = join(base, 'evidence.json');
  writeFileSync(report, 'previous');
  let owned;
  await assert.rejects(withScratch(base, 'batch', root => {
    owned = root;
    writeFileSync(join(root, 'fixture'), 'download');
  }, () => true, {
    saveEvidence: () => writeFileSync(report, 'new', { flag: 'wx' }),
  }), { code: 'EEXIST' });
  assert.equal(readFileSync(join(owned, 'fixture'), 'utf8'), 'download');
  assert.equal(readFileSync(report, 'utf8'), 'previous');
});

test('retains a requested scenario, with its report outside the disposable directory', async t => {
  const { base } = fixture(t);
  const report = join(base, 'result.json');
  const run = dir => {
    writeFileSync(join(dir, 'fixture'), 'download');
    writeFileSync(report, 'verified');
    return dir;
  };
  const kept = await withScratch(base, 'batch', run, () => true, { keep: true });
  const removed = await withScratch(base, 'batch', run, () => true);
  assert.equal(readFileSync(join(kept, 'fixture'), 'utf8'), 'download');
  assert.equal(existsSync(removed), false);
  assert.equal(readFileSync(report, 'utf8'), 'verified');
});

test('a replacement junction at the root cannot redirect disposal', async t => {
  const { base, sibling } = fixture(t);
  const scratch = ownScratch(base, 'downloads');
  renameSync(scratch.root, scratch.root + '-old');
  symlinkSync(sibling, scratch.root, 'junction');
  assert.equal(await scratch.dispose(), false);
  assert.equal(readFileSync(join(scratch.root, 'keep'), 'utf8'), 'another run');
});

test('a transient lock cannot redirect a retry to the original name', async t => {
  const { base } = fixture(t);
  const fs = process.getBuiltinModule('node:fs');
  const remove = t.mock.method(fs, 'rmSync', (...args) => {
    if (remove.mock.callCount()) return rmSync(...args);
    throw Object.assign(new Error('locked'), { code: 'EBUSY' });
  });
  const isolated = await import('./scratch.mjs?lock');
  const scratch = isolated.ownScratch(base, 'downloads');
  const done = scratch.dispose();
  mkdirSync(scratch.root);
  writeFileSync(join(scratch.root, 'keep'), 'new owner');
  assert.equal(await done, true);
  assert.equal(remove.mock.callCount(), 2);
  assert.equal(readFileSync(join(scratch.root, 'keep'), 'utf8'), 'new owner');
});

function offlineDriver(t, checks, args = ['all'], idle = true, busy = false) {
  const { base } = fixture(t);
  // Run the real driver with offline checks and inert process hooks.
  copyFileSync(new URL('./run.mjs', import.meta.url), join(base, 'run.mjs'));
  const evidence = JSON.stringify(new URL('./evidence.mjs', import.meta.url).href);
  writeFileSync(join(base, 'evidence.mjs'), `export * from ${evidence};`);
  const lib = JSON.stringify(new URL('./lib.mjs', import.meta.url).href);
  writeFileSync(join(base, 'lib.mjs'), `
    export * from ${lib};
    export const closeAll = async () => {};
    export const toolProcesses = async () => ${busy === true ? '[{ pid: 123 }]' : '[]'};
    export const appProcesses = async () => ${busy === 'app' ? '[{ pid: 123 }]' : '[]'};
    export const profileBusy = async () => {
      if (${busy === 'unknown'}) throw Error('private query details');
      return (await toolProcesses()).length ? 'tools' : (await appProcesses()).length ? 'app' : null;
    };
    export const scratchIdle = async () => ${idle}, sleep = async () => {};
  `);
  writeFileSync(join(base, 'checks.mjs'), checks);
  const result = spawnSync(process.execPath, [join(base, 'run.mjs'), ...args], {
    env: { ...process.env, FETCHLY_E2E_DIR: base }, timeout: 10000, windowsHide: true,
  });
  return { result, base };
}

test('the CLI records a timeout without starting a retry or another check', t => {
  const { result, base } = offlineDriver(t, `
    import { writeFileSync, appendFileSync } from 'node:fs';
    import { join } from 'node:path';
    import { freshDownloadDir, E2E_DIR } from './lib.mjs';
    const check = { timeoutMs: 5, async run() {
      appendFileSync(join(E2E_DIR, 'starts'), '1');
      const dir = freshDownloadDir('c17');
      await new Promise(resolve => setTimeout(resolve, 35));
      writeFileSync(join(dir, 'late'), 'active');
    } };
    export const CHECKS = { a: check, b: check }, ORDER = ['a', 'b'];
  `);
  assert.equal(result.status, 1);
  assert.equal(readFileSync(join(base, 'starts'), 'utf8'), '1');
  const { checks } = JSON.parse(readFileSync(join(base, 'results.json'), 'utf8'));
  assert.match(checks.a.evidence, /took longer/);
  assert.equal(checks.b, undefined);
  const dir = readdirSync(base).find(name => name.startsWith('downloads-'));
  assert.equal(readFileSync(join(base, dir, 'c17', 'late'), 'utf8'), 'active');
});

test('the CLI hides the external tool path when refusing a busy profile', t => {
  const { result } = offlineDriver(t, 'export const CHECKS = { a: {} }, ORDER = ["a"];', ['a'], true, true);
  assert.equal(result.status, 2);
  assert.match(result.stderr.toString(), /tools from \.e2e-real\/profile\/bin are already running/);
  assert.ok(!result.stderr.toString().includes('fetchly-scratch-spec-'));
});

for (const busy of ['app', 'unknown']) {
  test('refuses to start before profile writes or reports: ' + busy, t => {
    const { result, base } = offlineDriver(t, `
      import { seedSettings } from './lib.mjs';
      export const CHECKS = { 1: { async run() {
        seedSettings('c1');
        return { status: 'pass', evidence: 'fixture' };
      } } }, ORDER = ['1'];
    `, ['all'], true, busy);
    assert.equal(result.status, 2);
    assert.doesNotMatch(result.stderr.toString(), /private query details|fetchly-scratch-spec-/);
    assert.equal(existsSync(join(base, 'profile')), false);
    assert.equal(existsSync(join(base, 'results.json')), false);
    assert.equal(readdirSync(base).some(name => name.startsWith('downloads-')), false);
  });
}

test('the CLI keeps an external scratch path out of its console and evidence', t => {
  const { result, base } = offlineDriver(t, `
    import { join } from 'node:path';
    import { E2E_DIR, rel } from './lib.mjs';
    const path = join(E2E_DIR, 'downloads-test', 'sample.mp4');
    export const CHECKS = { a: { async run() {
      return { status: 'pass', evidence: [path, rel(path), path.replaceAll('\\\\', '/')].join(' ') };
    } } }, ORDER = ['a'];
  `);
  assert.equal(result.status, 0);
  const evidence = JSON.parse(readFileSync(join(base, 'results.json'), 'utf8')).checks.a.evidence;
  for (const output of [evidence, result.stdout.toString()]) {
    assert.ok(!output.includes('fetchly-scratch-spec-'));
    assert.ok(output.includes('downloads-test/sample.mp4'));
  }
});

for (const [scenario, args, status, attempts] of [
  ['no retry', ['--no-retry'], 1, '1'],
  ['duplicate check IDs', ['--no-retry', 'a', 'a'], 1, '1'],
  ['retry fails', [], 1, '11'],
  ['retry succeeds', [], 0, '11'],
]) {
  test('the CLI returns the final check status when ' + scenario, t => {
    const { result, base } = offlineDriver(t, `
      import { appendFileSync } from 'node:fs';
      import { join } from 'node:path';
      import { E2E_DIR } from './lib.mjs';
      let starts = 0;
      export const CHECKS = { a: { async run() {
        appendFileSync(join(E2E_DIR, 'starts'), '1');
        return { status: ++starts === 2 && ${scenario !== 'retry fails'} ? 'pass' : 'fail', evidence: 'fixture' };
      } } }, ORDER = ['a'];
    `, args);
    assert.equal(readFileSync(join(base, 'starts'), 'utf8'), attempts);
    const { checks } = JSON.parse(readFileSync(join(base, 'results.json'), 'utf8'));
    assert.equal(checks.a.status, status === 0 ? 'pass' : 'fail');
    assert.equal(result.status, status);
  });
}

for (const [label, previous] of [
  ['checks array', '{"runs":[],"checks":[]}'],
  ['non-array runs', '{"runs":{},"checks":{}}'],
  ['null checks', '{"runs":[],"checks":null}'],
]) {
  test('the CLI preserves an invalid report before starting checks: ' + label, t => {
    const { result, base } = offlineDriver(t, `
      import { writeFileSync } from 'node:fs';
      import { join } from 'node:path';
      import { E2E_DIR } from './lib.mjs';
      writeFileSync(join(E2E_DIR, 'results.json'), ${JSON.stringify(previous)});
      export const CHECKS = { a: { async run() {
        writeFileSync(join(E2E_DIR, 'started'), '1');
        return { status: 'pass', evidence: 'fixture' };
      } } }, ORDER = ['a'];
    `);
    assert.equal(result.status, 1);
    assert.match(result.stderr.toString(), /Invalid results\.json/);
    assert.equal(existsSync(join(base, 'started')), false);
    assert.equal(readFileSync(join(base, 'results.json'), 'utf8'), previous);
  });
}

test('report replacement failure leaves the old destination and no staging file', async t => {
  const { replaceReport } = await import('./evidence.mjs');
  const { base, sibling } = fixture(t);
  const before = readdirSync(base);
  assert.throws(() => replaceReport(sibling, { status: 'pass' }));
  assert.deepEqual(readdirSync(base), before);
  assert.equal(readFileSync(join(sibling, 'keep'), 'utf8'), 'another run');
});

test('a busy scratch directory identifies the stalled phase and stops later checks', t => {
  const { result, base } = offlineDriver(t, `
    const check = { async run() { return { status: 'pass', evidence: 'fixture' }; } };
    export const CHECKS = { a: check, b: check }, ORDER = ['a', 'b'];
  `, ['all'], false);
  assert.equal(result.status, 1);
  const { checks } = JSON.parse(readFileSync(join(base, 'results.json'), 'utf8'));
  assert.equal(checks.a.status, 'fail');
  assert.match(checks.a.evidence, /writer check incomplete/);
  assert.equal(checks.b, undefined);
  assert.ok(readdirSync(base).some(name => name.startsWith('downloads-')));
});

test('failed teardown and an unavailable final report cannot leave a recorded pass', t => {
  const { result, base } = offlineDriver(t, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const rename = fs.renameSync;
    let published = false;
    fs.renameSync = (from, to) => {
      if (to.endsWith('results.json')) {
        if (published) throw Error('final report unavailable');
        published = true;
      }
      return rename(from, to);
    };
    syncBuiltinESMExports();
    export const CHECKS = { a: { async run() {
      return { status: 'pass', evidence: 'before cleanup' };
    } } }, ORDER = ['a'];
  `, ['a'], false);
  assert.equal(result.status, 1);
  assert.match(result.stderr.toString(), /final report unavailable/);
  const { checks } = JSON.parse(readFileSync(join(base, 'results.json'), 'utf8'));
  assert.equal(checks.a.status, 'pending');
  assert.equal(checks.a.evidence, 'before cleanup');
});

test('the CLI cleans a partial write and preserves the last complete report', t => {
  const { result, base } = offlineDriver(t, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import { join } from 'node:path';
    import { E2E_DIR } from './lib.mjs';
    const write = fs.writeFileSync;
    write(join(E2E_DIR, 'results.json'), '{"runs":[],"checks":{}}');
    fs.writeFileSync = (fd, ...args) => {
      if (typeof fd !== 'number') return write(fd, ...args);
      write(fd, 'partial');
      throw new Error('synthetic write failure');
    };
    syncBuiltinESMExports();
    export const CHECKS = { a: { async run() {
      return { status: 'pass', evidence: 'fixture' };
    } } }, ORDER = ['a'];
  `);
  assert.equal(result.status, 1);
  assert.match(result.stderr.toString(), /synthetic write failure/);
  assert.equal(readFileSync(join(base, 'results.json'), 'utf8'), '{"runs":[],"checks":{}}');
  assert.deepEqual(readdirSync(base).filter(file => file.endsWith('.tmp')), []);
});

for (const scenario of ['idle', 'busy', 'unknown', 'replaced', 'check and cleanup fail']) {
  test('batch evidence survives teardown when ' + scenario, async t => {
    const { withBatchReport } = await import('./evidence.mjs');
    const { base } = fixture(t);
    let owned;
    const result = withBatchReport(base, async root => {
      owned = root;
      if (scenario === 'check and cleanup fail') throw new TypeError('private check details');
      if (scenario === 'replaced') {
        renameSync(root, root + '-old');
        mkdirSync(root);
      }
    }, () => {
      if (scenario === 'unknown') throw new Error('private query details');
      return scenario === 'idle' || scenario === 'replaced';
    }, () => ({ verified: 50 }), false);
    if (scenario === 'idle') await result;
    else await assert.rejects(result);
    const report = JSON.parse(readFileSync(owned + '.json', 'utf8'));
    assert.equal(report.cleanup, scenario === 'idle' ? 'removed' : 'failed');
    assert.equal(report.verified, 50);
    assert.deepEqual(report.errors, scenario === 'idle' ? [] :
      scenario === 'check and cleanup fail' ? ['TypeError', 'Error'] : ['Error']);
  });
}
