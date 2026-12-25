// Opt-in Windows check. Run as a standalone process under the shared suite lock.
// Only the support binaries are copied from the real-test fixture. The app uses a new profile.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { combinedFailure } from './scratch.mjs';
import { errorNames, withBatchReport } from './evidence.mjs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const scratch = resolve(import.meta.dirname, '../../.e2e-real');
const files = Array.from({ length: 50 }, (_, i) => 'part-' + String(i + 1).padStart(2, '0') + '.zip');
const payloads = files.map((_, index) => randomBytes(index < 4 ? 32 * 1024 * 1024 : 65536));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const active = new Map();
const peak = new Map();
let maxFiles = 0;
let started = false;
let hold = true;
let stage = 'profile';
let stopped = true;
let verified = 0;

function monitor(response, index) {
  const count = (active.get(index) ?? 0) + 1;
  active.set(index, count);
  peak.set(index, Math.max(count, peak.get(index) ?? 0));
  maxFiles = Math.max(maxFiles, active.size);
  let sending = true;
  function finish() {
    if (!sending) return;
    sending = false;
    const left = active.get(index) - 1;
    if (left) active.set(index, left);
    else active.delete(index);
  }
  response.once('close', finish);
  return finish;
}

async function serve(req, res) {
  const index = files.indexOf(req.url.slice(1));
  if (index < 0) return res.writeHead(404).end();
  const bytes = payloads[index];
  const ranges = index !== 3;
  const range = ranges && /^bytes=(\d+)-(\d*)$/u.exec(req.headers.range ?? '');
  let offset = range ? Number(range[1]) : 0;
  const end = range && range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
  if (offset > end) return res.writeHead(416).end();
  res.writeHead(range ? 206 : 200, {
    'Content-Type': 'application/zip', 'Content-Length': end - offset + 1,
    'Accept-Ranges': ranges ? 'bytes' : 'none',
    ...(range ? { 'Content-Range': 'bytes ' + offset + '-' + end + '/' + bytes.length } : {}),
  });
  if (req.method === 'HEAD') return res.end();
  // Count actual transfers, excluding probes and sockets that have already sent the final byte.
  const finish = started ? monitor(res, index) : () => {};
  const initial = offset;
  try {
    while (offset <= end && !res.destroyed) {
      // Keep the first three transfers open until Pause all, independent of machine speed.
      if (started && hold && offset - initial >= 1024 * 1024) {
        await sleep(25);
        continue;
      }
      const next = Math.min(end + 1, offset + 65536);
      res.write(bytes.subarray(offset, next));
      offset = next;
      if (offset <= end) await sleep(5);
    }
    res.end();
  } finally {
    finish();
  }
}

async function check(root) {
  const tools = join(scratch, 'profile', 'bin');
  // lib resolves its profile once at import time. This process never opens another profile.
  process.env.FETCHLY_E2E_DIR = root;
  const { BIN, seedSettings, launch, waitFor, appStatus, snapshot } = await import('./lib.mjs');
  const { downloadDir } = seedSettings('target', { language: 'en', sound: false });
  mkdirSync(BIN);
  for (const name of ['yt-dlp.exe', 'aria2c.exe', 'ffmpeg.exe']) copyFileSync(join(tools, name), join(BIN, name));
  const server = createServer((req, res) => { void serve(req, res).catch(() => res.destroy()); });
  let ctx;
  async function open() {
    stopped = false;
    ctx = await launch();
    await waitFor(async () => (await appStatus(ctx.page)).engine.state === 'ready', { what: 'engine readiness' });
    assert.ok(await ctx.page.evaluate(async expected => (await window.fetchly.getSettings()).downloadDir === expected, downloadDir));
    await ctx.page.locator('[data-control=library]').click();
    return ctx.page;
  }
  let primary;
  const states = async () => (await snapshot(ctx.page)).jobs.map(job => job.state);
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const base = 'http://127.0.0.1:' + server.address().port + '/';
    stage = 'review';
    const page = await open();
    assert.equal((await states()).length, 0);
    await page.locator('[data-tool=batch]').click();
    await page.fill('.paste-review textarea', files.map(file => base + file).join('\n'));
    await page.locator('[data-paste=apply]').click();
    await page.locator('[data-paste=files]').click();
    const add = page.locator('[data-paste=queue-files]:enabled');
    await add.waitFor({ timeout: 120000 });
    assert.equal(await page.locator('.file-choice input:checked').count(), 50);
    assert.equal((await states()).length, 0);
    stage = 'enqueue';
    started = true;
    await add.click();
    await page.locator('.paste-review').waitFor({ state: 'hidden', timeout: 60000 });
    await waitFor(async () => (await states()).length === 50 && active.size === 3, { what: 'three active files' });
    stage = 'clip capacity';
    const inspect = () => page.evaluate(() => window.fetchly.mediaTask({
      id: 'capacity-test', action: 'inspectLink', url: 'http://127.0.0.1/video.mp4',
    }));
    assert.deepEqual(await inspect(), { ok: false, code: 'capacity' });
    stage = 'pause';
    const all = () => ctx.page.locator('.library-heading button').first();
    await all().click();
    await waitFor(async () => (await states()).every(s => s === 'paused') && !active.size, { what: 'paused transfers' });
    assert.deepEqual(await inspect(), { ok: false, code: 'network' });
    assert.equal(peak.size, 3, 'Pause all should not start waiting transfers');
    assert.ok(await ctx.close());
    stopped = true;
    ctx = undefined;
    stage = 'restart';
    await open();
    assert.deepEqual(await states(), Array(50).fill('paused'));
    assert.equal(peak.size, 3);
    stage = 'resume';
    hold = false;
    await all().click();
    await waitFor(async () => (await states()).every(s => s === 'done' || s === 'failed'), {
      what: 'finished transfers', timeout: 180000,
    });
    assert.deepEqual(await states(), Array(50).fill('done'));
    stage = 'integrity';
    for (const [i, file] of files.entries()) {
      assert.equal(digest(readFileSync(join(downloadDir, file))), digest(payloads[i]));
      verified++;
    }
    assert.equal(maxFiles, 3);
    assert.equal(peak.get(3), 1);
    for (const i of [0, 1, 2]) assert.ok(peak.get(i) > 1 && peak.get(i) <= 8);
  } catch (error) {
    primary = error;
  }
  server.close();
  server.closeAllConnections();
  if (ctx) {
    try {
      assert.ok(await ctx.close());
      stopped = true;
    } catch (error) {
      if (primary) throw combinedFailure(primary, error);
      throw error;
    }
  }
  if (primary) throw primary;
}

mkdirSync(scratch, { recursive: true });
const keep = process.argv.includes('--keep-scratch');
const peaks = () => files.slice(0, 4).map((_, i) => peak.get(i));
try {
  await withBatchReport(scratch, check, async () => {
    if (!stopped) return false;
    const { scratchIdle } = await import('./lib.mjs');
    return scratchIdle();
  }, () => ({ stage, verified, maxFiles, peaks: peaks(), keep }), keep);
  console.log('PASS 50 files, pause, restart, resume, all hashes, 3 active, connection peaks', peaks());
} catch (error) {
  console.error('FAIL Library batch', stage, ...errorNames(error));
  process.exitCode = 1;
}
