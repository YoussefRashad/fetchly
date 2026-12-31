// Offline: synthetic CIM data, fake child handles, no Electron or OS signals.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs, { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

test('Windows CI runs the offline ownership checks along with the other driver tests', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const files = workflow.split(/\r?\n/u).filter(line => /^\s*- run: node --test /u.test(line))
    .flatMap(line => line.trim().split(/\s+/u));
  for (const name of ['ownership', 'scratch', 'experiment']) {
    assert.ok(files.includes('e2e/real/' + name + '.test.mjs'), name);
  }
});

const profile = 'D:\\test runs\\profile';
const electron = 'D:\\test runs\\electron.exe';
const self = { Name: 'node.exe', ProcessId: 99, ExecutablePath: 'D:\\node.exe' };
const app = { Name: 'electron.exe', ProcessId: 101, ExecutablePath: electron, ParentProcessId: 100,
  CommandLine: `"${electron}" "--user-data-dir=${profile}"` };
const select = async rows => (await import('./ownership.mjs')).profileProcesses(rows, 99, electron, profile);

function isolatedRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'fetchly-driver-spec-'));
  const previous = process.env.FETCHLY_E2E_DIR;
  t.after(() => {
    if (previous === undefined) delete process.env.FETCHLY_E2E_DIR;
    else process.env.FETCHLY_E2E_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.FETCHLY_E2E_DIR = root;
  return root;
}

test('a setup window blocks startup without any tools, including quoted and split paths', async () => {
  for (const arg of [`"--user-data-dir=${profile}"`, `--user-data-dir="${profile}"`, `--user-data-dir "${profile}"`,
    '--user-data-dir="D:/TEST runs/profile/"']) {
    const { apps } = await select([self, { ...app, CommandLine: `"${electron}" ${arg} --other` }]);
    assert.deepEqual(apps.map(row => row.pid), [101]);
  }
});

test('a sibling profile and an embedded flag are not exact matches', async () => {
  for (const arg of [`"--user-data-dir=${profile}-extra"`, `"--user-data-dir=${profile}\\subdir"`,
    `"--title=--user-data-dir=${profile}"`, `"--title=other --user-data-dir=${profile}"`]) {
    assert.deepEqual((await select([self, { ...app, CommandLine: `"${electron}" ${arg}` }])).apps, []);
  }
});

test('incomplete or ambiguous process lists are never considered idle', async () => {
  for (const rows of [[], [app], [self, app, app], [self, { ...app, CommandLine: null }],
    [self, { ...app, ExecutablePath: null }], [self, { ...app, CommandLine: app.CommandLine + ' --user-data-dir=D:\\other' }],
    [self, { ...app, CommandLine: app.CommandLine.slice(0, -1) }],
    [self, { Name: 'ffmpeg.exe', ProcessId: 105, ExecutablePath: null }]]) {
    await assert.rejects(select(rows), /inventory/);
  }
});

test('only the scratch bin counts as busy, independent of the tool parent', async () => {
  const tool = { Name: 'aria2c.exe', ProcessId: 106, ParentProcessId: 101,
    ExecutablePath: win32.join(profile, 'bin', 'aria2c.exe'), CommandLine: 'aria2c.exe' };
  const other = { ...tool, ProcessId: 107, ExecutablePath: win32.join(profile, 'bin2', 'aria2c.exe') };
  assert.deepEqual((await select([self, tool, other])).tools.map(row => row.pid), [106]);
});

test('Windows inventory projection keeps inaccessible candidates and excludes unrelated tools', {
  skip: process.platform !== 'win32',
}, async () => {
  const { processQuery } = await import('./ownership.mjs');
  const mock = [
    { ...self, ProcessId: process.pid }, app,
    { ...app, ProcessId: 102, Name: 'alternate.exe' },
    { Name: 'yt-dlp.exe', ProcessId: 103, ExecutablePath: null },
    { Name: 'ffmpeg.exe', ProcessId: 104, ExecutablePath: 'C:\\other\\ffmpeg.exe' },
    { Name: 'tool.exe', ProcessId: 105, ExecutablePath: win32.join(profile, 'bin', 'tool.exe') },
  ];
  const query = processQuery.replace('Get-CimInstance Win32_Process -ErrorAction Stop', '($env:MOCK_ROWS | ConvertFrom-Json)');
  assert.doesNotMatch(query, /Get-CimInstance/i);
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query], {
    // Only stops a hang. A cold CI machine usually starts PowerShell in 3 to 5 s, but has taken over 30.
    timeout: 120000, windowsHide: true, encoding: 'utf8', env: {
      ...process.env, MOCK_ROWS: JSON.stringify(mock), FETCHLY_CHECK_PROFILE: profile,
      FETCHLY_CHECK_BIN: profile + '\\bin\\', FETCHLY_CHECK_EXE: win32.basename(electron),
    },
  });
  assert.deepEqual(JSON.parse(out).map(row => row.ProcessId), [process.pid, 101, 102, 103, 105]);
});

test('termination uses live app-owned handles, never a fresh PID from an inventory', () => {
  const events = new EventEmitter();
  const signals = [];
  const context = {
    require(name) {
      if (name === 'node:diagnostics_channel') return { subscribe: (channel, fn) => events.on(channel, fn) };
      if (name === 'node:path') return win32;
      assert.equal(name, 'electron');
      return { shell: {}, dialog: {}, Tray: class {}, Notification: class {} };
    },
    process: { pid: 400, kill: pid => signals.push(pid) },
    setTimeout: fn => fn(),
  };
  runInNewContext(readFileSync(new URL('./hook.cjs', import.meta.url), 'utf8'), context);
  const hook = context.__e2e;
  const daemon = win32.join(profile, 'bin', 'aria2c.exe');
  function child(pid, spawnfile) {
    const proc = Object.assign(new EventEmitter(), { pid, spawnfile, spawnargs: [spawnfile, '--enable-rpc'],
      exitCode: null, signalCode: null, kill: () => { signals.push(proc); return true; } });
    events.emit('child_process', { process: proc });
    proc.emit('spawn');
    return proc;
  }
  assert.equal(hook.stopDaemon(daemon), false);
  child(100, 'D:\\other\\aria2c.exe');
  const old = child(101, daemon);
  old.emit('exit');
  assert.equal(hook.stopDaemon(daemon), false);
  const fresh = child(101, 'D:\\other\\ffmpeg.exe');
  assert.equal(hook.stopDaemon(daemon), false);
  const mine = child(102, daemon);
  assert.equal(hook.ownsDaemon(daemon, 102, 400), true);
  assert.equal(hook.ownsDaemon(daemon, 102, 399), false);
  assert.equal(hook.ownsDaemon(daemon, 101, 400), false);
  const duplicate = child(103, daemon);
  assert.equal(hook.ownsDaemon(daemon, 102, 400), false);
  assert.equal(hook.stopDaemon(daemon), false);
  duplicate.emit('exit');
  assert.equal(hook.stopDaemon(daemon), true);
  hook.crash();
  assert.deepEqual(signals, [mine, 400]);
  assert.ok(!signals.includes(fresh));
});

test('the real all order installs tools before every dependent check, once', async () => {
  const { ORDER, CHECKS } = await import('./checks.mjs');
  assert.equal(ORDER[0], '1');
  assert.equal(typeof CHECKS[ORDER[0]].run, 'function');
  assert.deepEqual(ORDER.toSorted(), Object.keys(CHECKS).toSorted());
});

test('the daemon check uses the live Playwright session and refuses a stale session', async t => {
  const root = isolatedRoot(t);
  const { _electron } = await import('playwright-core');
  const { launch, killDaemon, E2E_DIR } = await import('./lib.mjs?session');
  assert.equal(E2E_DIR, root);
  const proc = Object.assign(new EventEmitter(), { pid: 123 });
  const calls = [];
  const app = {
    process: () => proc,
    firstWindow: () => new EventEmitter(),
    evaluate(fn, arg) {
      const context = { __e2e: { stopDaemon: path => { calls.push(path); return true; } }, arg };
      return runInNewContext(`(${fn})({}, arg)`, context);
    },
  };
  const start = t.mock.method(_electron, 'launch', async () => app);
  const exists = fs.existsSync;
  const mock = t.mock.method(fs, 'existsSync', path => String(path).endsWith(join('out', 'main', 'index.js')) || exists(path));
  syncBuiltinESMExports();
  try {
    const ctx = await launch();
    await killDaemon(ctx);
    proc.emit('exit', 0);
    await ctx.exited;
    await assert.rejects(killDaemon(ctx), /handle/);
    assert.deepEqual(calls, [join(root, 'profile', 'bin', 'aria2c.exe')]);
    const restart = await launch({ failStrayCheck: true });
    proc.emit('exit', 0);
    await restart.exited;
    const options = start.mock.calls.map(call => call.arguments[0]);
    assert.deepEqual(options.map(o => o.args.includes('--fetchly-e2e-fail-stray-check')), [false, true]);
    assert.equal(options[1].env, undefined);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});

test('generated clips never overwrite shared files, and follow per-attempt retention', async t => {
  const root = isolatedRoot(t);
  const { withRunDownloads, fixtureClip } = await import('./lib.mjs?fixture');
  assert.throws(() => fixtureClip('clip.webm'), /attempt/);
  const paths = [];
  for (const keep of [true, false]) {
    await withRunDownloads(async () => {
      for (const name of ['names-ar.mp4', 'clip.webm']) {
        const clip = fixtureClip(name);
        assert.equal(existsSync(clip), false);
        writeFileSync(clip, 'fake clip');
        paths.push(clip);
      }
    }, () => true, { keep });
  }
  assert.deepEqual(paths.map(path => existsSync(path)), [true, true, false, false]);
  assert.equal(existsSync(join(root, 'serve')), false);
});

test('check 32 can lose one successful stray-check result without masking a real failure', () => {
  const calls = [];
  const childProcess = {
    execFile(file, args, opts, cb) {
      calls.push([file, args, opts]);
      cb(opts.error, 'synthetic output');
    },
  };
  const context = {
    process: { argv: ['electron.exe', '--fetchly-e2e-fail-stray-check'] },
    require(name) {
      if (name === 'node:child_process') return childProcess;
      if (name === 'node:module') return { syncBuiltinESMExports() {} };
      if (name === 'node:diagnostics_channel') return { subscribe() {} };
      assert.equal(name, 'electron');
      return { shell: {}, dialog: {}, Tray: class {}, Notification: class {} };
    },
  };
  runInNewContext(readFileSync(new URL('./hook.cjs', import.meta.url), 'utf8'), context);
  const powershell = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  const command = ['-NoProfile', '-NonInteractive', '-Command', '# Get-CimInstance Win32_Process and Stop-Process fixture'];
  function run(file, args, error = null) {
    let outcome;
    childProcess.execFile(file, args, { error }, err => { outcome = err; });
    return outcome;
  }
  assert.equal(run('yt-dlp.exe', ['--version']), null);
  assert.equal(run(powershell, ['-NoProfile', '-NonInteractive', '-Command', 'Get-Date']), null);
  const realError = Error('real failure');
  assert.equal(run(powershell, command, realError), realError);
  assert.equal(context.__e2e.strayFailureInjected, false);
  assert.match(run(powershell, command)?.message ?? '', /synthetic/i);
  assert.equal(context.__e2e.strayFailureInjected, true);
  assert.equal(run(powershell, command), null);
  assert.equal(calls.length, 5);
});

test('check 32 never attempts IPC with a previous writer or confirms an unrelated IPC error', async () => {
  const { confirmAfterCutOff } = await import('./checks.mjs');
  const daemon = { pid: 400, ppid: 399, name: 'aria2c.exe' };
  for (const writer of [true, false]) {
    let attempts = 0;
    let confirmations = 0;
    const ctx = {
      app: { evaluate: () => true },
      page: {
        evaluate: () => { attempts++; return { ok: false, code: 'closing' }; },
        locator: () => ({ click: () => { confirmations++; } }),
      },
    };
    await assert.rejects(confirmAfterCutOff(ctx, 'job', async () => writer ? [daemon, { name: 'ffmpeg.exe' }] : [daemon]),
      writer ? /shutdown/ : /cut-off refusal/);
    assert.equal(attempts, writer ? 0 : 1);
    assert.equal(confirmations, 0);
  }
});

test('check 32 rechecks after refused IPC and never confirms with an old writer or missing inventory', async () => {
  const { confirmAfterCutOff } = await import('./checks.mjs');
  const daemon = { pid: 400, ppid: 399, name: 'aria2c.exe' };
  const previous = { pid: 401, ppid: 398, name: 'yt-dlp.exe' };
  for (const [scenario, second, clicks] of [
    ['old writer', [daemon, previous], 0],
    ['old daemon', [daemon, { ...daemon, pid: 401 }], 0],
    ['reused PID', [{ ...daemon, ppid: 398 }], 0],
    ['empty', [], 0],
    ['unknown', null, 0],
    ['current daemon only', [daemon], 1],
  ]) {
    const events = [];
    const ctx = {
      app: { evaluate: (fn, target) => runInNewContext(`(${fn})({}, target)`, {
        target, __e2e: { ownsDaemon: (_exe, pid, ppid) => pid === daemon.pid && ppid === daemon.ppid },
      }) },
      page: {
        evaluate: () => { events.push('ipc'); return { ok: false, code: 'cutOff' }; },
        locator: () => ({ click: () => events.push('confirm') }),
      },
    };
    let reads = 0;
    const inspect = async () => {
      events.push('inspect');
      if (++reads === 1) return [daemon];
      if (!second) throw new Error('unknown');
      return second;
    };
    const result = confirmAfterCutOff(ctx, 'job', inspect);
    if (clicks) await result;
    else await assert.rejects(result);
    assert.deepEqual(events, ['inspect', 'ipc', 'inspect', ...(clicks ? ['confirm'] : [])], scenario);
  }
});
