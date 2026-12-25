// Shared helpers for the real-app checks. Every path derives from the repository root or an
// env var; nothing here touches the owner's real profile (%APPDATA%\fetchly).
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { _electron } from 'playwright-core';
import { processQuery, profileProcesses } from './ownership.mjs';
import { withScratch } from './scratch.mjs';

export const ROOT = resolve(import.meta.dirname, '..', '..');
export const E2E_DIR = process.env.FETCHLY_E2E_DIR ? resolve(process.env.FETCHLY_E2E_DIR) : join(ROOT, '.e2e-real');
export const PROFILE = join(E2E_DIR, 'profile');
export const BIN = join(PROFILE, 'bin');
export const DOWNLOADS = join(E2E_DIR, 'downloads');
const runDownloads = new AsyncLocalStorage();

// Restarts share downloads within a run. A timed-out continuation must never fall back to the shared folder.
export function withRunDownloads(run, idle, options) {
  return withScratch(E2E_DIR, 'downloads', root => runDownloads.run(root, run), idle, options);
}

export function fixtureClip(name) {
  const root = runDownloads.getStore();
  if (!root) throw new Error('A fixture requires an active attempt');
  if (name !== 'names-ar.mp4' && name !== 'clip.webm') throw new Error('Unknown fixture');
  return join(root, name);
}

export async function profileBusy() {
  const { apps, tools } = await inventory();
  if (apps.length || LIVE.size) return 'app';
  return tools.length ? 'tools' : null;
}

export async function scratchIdle() {
  return (await profileBusy()) === null;
}
export const ELECTRON = process.env.FETCHLY_E2E_ELECTRON ?? join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
export const HOOK = join(import.meta.dirname, 'hook.cjs');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function inside(base, path) {
  const r = relative(base, path);
  return isAbsolute(r) || r === '..' || r.startsWith('..' + sep) ? null : r.split(sep).join('/');
}

/** Keep repository-relative names and give external test runs a portable label. */
export function rel(p) {
  if (typeof p !== 'string') return p;
  const scratchPath = inside(E2E_DIR, p);
  if (scratchPath !== null) return scratchPath ? '.e2e-real/' + scratchPath : '.e2e-real';
  return inside(ROOT, p) ?? p;
}

/** The tool may render the same scratch path with either separator. */
export function scrub(text) {
  let out = String(text);
  for (const slash of new Set([sep, '/'])) {
    out = out.replaceAll(E2E_DIR.split(sep).join(slash) + slash, '.e2e-real/');
  }
  for (const base of [ROOT, ROOT.split(sep).join('/')]) out = out.split(base + (base.includes('/') ? '/' : sep)).join('');
  return out;
}

export const DEFAULT_SETTINGS = {
  askEveryTime: false,
  maxConcurrent: 3,
  speedLimitKbps: 0,
  autoResumeOnStart: false,
  preferMp4Max1080: false,
  defaultQuality: { kind: 'best' },
  subtitleLangs: [],
};

// A quiet profile may still belong to someone else. Only claim a directory we created.
export function ensureTestProfile() {
  mkdirSync(E2E_DIR, { recursive: true });
  let created = false;
  try {
    mkdirSync(PROFILE);
    created = true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const marker = join(PROFILE, '.fetchly-test-profile');
  const stat = lstatSync(PROFILE, { bigint: true });
  const id = ['fetchly-e2e-v1', stat.dev, stat.ino, stat.birthtimeNs].join(':');
  if (stat.isDirectory() && stat.dev && stat.ino) {
    if (created) writeFileSync(marker, id, { flag: 'wx' });
    const info = lstatSync(marker, { throwIfNoEntry: false });
    if (info?.isFile() && info.size === id.length && readFileSync(marker, 'utf8') === id) return;
  }
  throw new Error('Refusing an unowned test profile. Use a fresh FETCHLY_E2E_DIR.');
}

export function resetProfile() {
  ensureTestProfile();
  rmSync(PROFILE, { recursive: true });
}

/** Writes settings.json into the scratch profile; downloadDir is relative to the active run folder. */
export function seedSettings(dir, overrides = {}) {
  ensureTestProfile();
  const downloadDir = join(runDownloads.getStore() ?? DOWNLOADS, dir);
  mkdirSync(downloadDir, { recursive: true });
  const settings = { downloadDir, ...DEFAULT_SETTINGS, ...overrides };
  writeFileSync(join(PROFILE, 'settings.json'), JSON.stringify(settings, null, 2));
  return settings;
}

/** Empties the download list of the scratch profile (jobs.json only). */
export function clearJobs() {
  ensureTestProfile();
  for (const f of ['jobs.json', 'jobs.json.tmp']) rmSync(join(PROFILE, f), { force: true });
}

/** A fresh, empty download folder for one check. */
export function freshDownloadDir(dir) {
  if (!/^[a-z0-9-]+$/iu.test(dir)) throw new Error('Invalid download label');
  const parent = runDownloads.getStore() ?? DOWNLOADS;
  mkdirSync(parent, { recursive: true });
  const p = join(parent, dir);
  mkdirSync(p); // Each attempt has a new root. Never erase an existing check directory.
  return p;
}

export function toolsInstalled() {
  return ['yt-dlp.exe', 'ffmpeg.exe', 'aria2c.exe'].every((f) => existsSync(join(BIN, f)));
}

/**
 * Starts the built app on the scratch profile. Returns { app, page, pid, close }.
 * `confirm` answers window.confirm in the window (true = OK).
 */
export async function launch({ confirm = true, env = undefined, failStrayCheck = false } = {}) {
  if (!existsSync(join(ROOT, 'out', 'main', 'index.js'))) throw new Error('out/ is missing: run npm run build first');
  ensureTestProfile();
  const app = await _electron.launch({
    executablePath: ELECTRON,
    args: ['-r', HOOK, ROOT, `--user-data-dir=${PROFILE}`, ...(failStrayCheck ? ['--fetchly-e2e-fail-stray-check'] : [])],
    cwd: ROOT,
    timeout: 30000,
    ...(env ? { env } : {}),
  });
  const proc = app.process();
  const pid = proc.pid;
  const exited = new Promise((r) => proc.once('exit', (code) => r(code)));
  const ctx = { app, pid, proc, exited, confirmAnswer: confirm, dialogs: [] };
  LIVE.add(ctx);
  void exited.then(() => LIVE.delete(ctx));
  const page = await app.firstWindow();
  ctx.page = page;
  page.on('dialog', (d) => {
    ctx.dialogs.push({ type: d.type(), message: d.message(), answer: ctx.confirmAnswer });
    void (ctx.confirmAnswer ? d.accept() : d.dismiss()).catch(() => undefined);
  });
  ctx.close = () => quitApp(ctx);
  return ctx;
}

const LIVE = new Set();

/** Quits every app this run started that is still running (the runner calls it after each check). */
export async function closeAll() {
  for (const ctx of [...LIVE]) await quitApp(ctx).catch(() => undefined);
}

/** The app's own quit path (the tray's Quit runs app.quit()), then waits for the process to end. */
export async function quitApp(ctx, timeoutMs = 20000) {
  if (!LIVE.has(ctx)) return true;
  await ctx.app.evaluate(({ app }) => setTimeout(() => app.quit(), 0)).catch(() => undefined);
  const done = await Promise.race([ctx.exited.then(() => true), sleep(timeoutMs).then(() => false)]);
  if (!done && LIVE.has(ctx)) await killApp(ctx);
  return done;
}

/** End only the connected Electron main, like "End task". The launcher exits with it.
 * If the connection is lost, leave ambiguous processes and their scratch alone. */
export async function killApp(ctx) {
  if (!LIVE.has(ctx)) throw new Error('No live app handle');
  const t0 = Date.now();
  const main = await ctx.app.evaluate(() => globalThis.__e2e.crash());
  const exited = await Promise.race([ctx.exited.then(() => true), sleep(15000).then(() => false)]);
  if (!exited) throw new Error('Electron launcher still running after ending main');
  await waitFor(async () => (await appProcesses()).length === 0, { timeout: 15000, interval: 300, what: 'the app processes to end' });
  return { code: `main ${main} ended`, ms: Date.now() - t0 };
}

/** End only the daemon spawned by the connected app, through its original child handle. */
export async function killDaemon(ctx) {
  if (!LIVE.has(ctx) || !(await ctx.app.evaluate((_electron, exe) => globalThis.__e2e.stopDaemon(exe), join(BIN, 'aria2c.exe')))) {
    throw new Error('No unique live daemon handle for this app');
  }
}

function powershell(command, env = process.env) {
  return new Promise((res, rej) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { env, windowsHide: true, timeout: 30000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) =>
      err ? rej(new Error('Process query failed')) : res(stdout),
    );
  });
}

async function inventory() {
  const out = await powershell(processQuery, {
    ...process.env, FETCHLY_CHECK_BIN: BIN + sep, FETCHLY_CHECK_EXE: basename(ELECTRON), FETCHLY_CHECK_PROFILE: PROFILE,
  });
  try {
    return profileProcesses([JSON.parse(out)].flat(), process.pid, ELECTRON, PROFILE);
  } catch {
    throw new Error('Incomplete or ambiguous process inventory');
  }
}

export const appProcesses = async () => (await inventory()).apps;
export const toolProcesses = async () => (await inventory()).tools;

/** Listening TCP ports and UDP endpoints owned by a PID. */
export async function portsOf(pid) {
  const out = await powershell(
    `$t = @(Get-NetTCPConnection -OwningProcess ${Number(pid)} -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,RemoteAddress,RemotePort,State); ` +
      `$u = @(Get-NetUDPEndpoint -OwningProcess ${Number(pid)} -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort); ` +
      `@{ tcp = $t; udp = $u } | ConvertTo-Json -Compress -Depth 4`,
  );
  const r = JSON.parse(out);
  const arr = (v) => (v === null || v === undefined ? [] : [v].flat());
  return { tcp: arr(r.tcp).map((c) => ({ ...c, State: typeof c.State === 'number' ? TCP_STATES[c.State] ?? c.State : c.State })), udp: arr(r.udp) };
}
const TCP_STATES = { 1: 'Closed', 2: 'Listen', 3: 'SynSent', 4: 'SynReceived', 5: 'Established', 6: 'FinWait1', 7: 'FinWait2', 8: 'CloseWait', 9: 'Closing', 10: 'LastAck', 11: 'TimeWait', 12: 'DeleteTCB', 100: 'Bound' };

/** Decodes the first `seconds` of a media file with the profile's ffmpeg; true when it decodes without an error. */
export function decodes(file, seconds = 20) {
  return new Promise((res) => {
    execFile(join(BIN, 'ffmpeg.exe'), ['-v', 'error', '-t', String(seconds), '-i', file, '-f', 'null', '-'], { windowsHide: true, timeout: 120000 }, (err, _o, stderr) =>
      res({ ok: !err && String(stderr).trim() === '', error: scrub(String(stderr).trim().split(/\r?\n/u)[0] ?? '') }),
    );
  });
}

/** Text of the persistent banners shown, by id (engine, save, cutOff). */
export async function bannersShown(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('p.banner.persistent')].map((p) => ({
      id: [...p.classList].find((c) => c.startsWith('banner-'))?.slice(7) ?? '',
      text: p.querySelector('span')?.textContent ?? '',
    })),
  );
}

/** The temporary message banner (role=status), or null. */
export const messageShown = (page) => page.evaluate(() => document.querySelector('p.banner[role=status] span')?.textContent ?? null);

/**
 * Calls the running aria2 daemon of this run over its JSON-RPC. The port and the per-run
 * secret are read from the command line of the aria2c under the scratch bin folder; the
 * secret is never written to results.
 */
export async function aria2Rpc(method, params = []) {
  const prefix = (BIN + '\\').toLowerCase();
  const out = await powershell(
    `Get-CimInstance Win32_Process -Filter "Name='aria2c.exe'" | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress`,
  );
  const list = out.trim() === '' ? [] : [JSON.parse(out)].flat();
  const mine = list.find((p) => p.ExecutablePath && p.ExecutablePath.toLowerCase().startsWith(prefix));
  if (!mine) throw new Error('no aria2c from the scratch profile is running');
  const port = /--rpc-listen-port=(\d+)/u.exec(mine.CommandLine)?.[1];
  const secret = /--rpc-secret=([0-9a-f]+)/u.exec(mine.CommandLine)?.[1];
  const res = await fetch(`http://127.0.0.1:${port}/jsonrpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 'e2e', method, params: [`token:${secret}`, ...params] }),
  });
  const body = await res.json();
  if (body.error) throw new Error(`aria2 ${method}: ${body.error.message}`);
  return body.result;
}

export async function waitFor(fn, { timeout = 60000, interval = 500, what = 'condition' } = {}) {
  const until = Date.now() + timeout;
  let last;
  for (;;) {
    last = await fn();
    if (last) return last;
    if (Date.now() > until) throw new Error(`timed out after ${Math.round(timeout / 1000)} s waiting for ${what}`);
    await sleep(interval);
  }
}

// ---- window ----

export const snapshot = (page) => page.evaluate(() => window.fetchly.snapshot());
export const appStatus = (page) => page.evaluate(() => window.fetchly.status());
export const binaries = (page) => page.evaluate(() => window.fetchly.binaries());
export const hookState = (app) =>
  app.evaluate(() => {
    const s = globalThis.__e2e;
    return {
      calls: s.calls,
      trayTooltips: s.trayTooltips,
      notifications: s.notifications.map(({ title, body, at }) => ({ title, body, at })),
      trayMenu: s.trayMenu ? s.trayMenu.items.map((i) => i.label).filter(Boolean) : null,
    };
  });

/** Runs the click handler of a tray menu item by its label (the app's own handler; not a native click). */
export async function trayClick(app, label) {
  const ok = await app.evaluate((_e, l) => {
    const item = globalThis.__e2e.trayMenu?.items.find((i) => i.label === l);
    if (!item) return false;
    item.click();
    return true;
  }, label);
  if (!ok) throw new Error(`tray menu has no item "${label}"`);
}

/**
 * Waits until the window shows either the install screen or the main view. The engine state
 * starts as "starting" (main view) before the app has looked for the tools, so by default this
 * also waits until the state has settled (notInstalled, ready or error); `settle: false` returns
 * at the first view, for a check that acts while the tools start.
 */
export async function waitForShell(page, timeout = 60000, { settle = true } = {}) {
  await page.waitForSelector('main.install, header.urlbar', { timeout });
  if (settle) {
    await waitFor(async () => (await appStatus(page)).engine.state !== 'starting', { timeout, interval: 200, what: 'the tool check at start' });
    await page.waitForSelector('main.install, header.urlbar', { timeout: 10000 });
  }
  return (await page.locator('main.install').count()) > 0 ? 'install' : 'main';
}

/** Waits until the engines are ready (status ready). */
export const waitReady = (page, timeout = 60000) =>
  waitFor(async () => (await appStatus(page)).engine.state === 'ready', { timeout, what: 'the download tools to be ready' });

/**
 * Types a link in the add bar and presses Add. Resolves to { dialog: true } when the add
 * dialog opened, or { error } with the text shown under the bar.
 */
export async function submitUrl(page, url, timeout = 90000) {
  const input = page.locator('header.urlbar input');
  await input.fill(url);
  await page.locator('header.urlbar button[type=submit]').click();
  const handle = await page.waitForSelector('.dialog, header.urlbar p.error', { timeout });
  const cls = await handle.evaluate((el) => el.className);
  if (cls.includes('dialog')) return { dialog: true };
  return { error: (await handle.textContent()).trim() };
}

export async function setQuality(page, value) {
  await page.locator('.dialog select').first().selectOption(value);
}

export async function clickButton(scope, name) {
  await scope.getByRole('button', { name, exact: true }).click();
}

/** Presses Download in the add dialog and waits until it closes. */
export async function confirmAdd(page) {
  await page.locator('.dialog .dialog-actions button.primary').click();
  await page.waitForSelector('.dialog', { state: 'detached', timeout: 30000 });
}

/** Probes, picks a quality (if given) and adds; returns the error text or null. */
export async function addUrl(page, url, { quality = null, timeout = 90000 } = {}) {
  const r = await submitUrl(page, url, timeout);
  if (r.error) return r.error;
  if (quality) await setQuality(page, quality);
  await confirmAdd(page);
  return null;
}

export const jobs = async (page) => (await snapshot(page)).jobs;

/** Waits for a job matching `pred` (given the job list) and returns it. */
export function waitJob(page, pred, { timeout = 300000, what = 'a job' } = {}) {
  return waitFor(
    async () => {
      const list = await jobs(page);
      return list.find((j) => pred(j, list)) ?? null;
    },
    { timeout, what, interval: 500 },
  );
}

export const pct = (j) => (j.bytesTotal ? Math.floor((j.bytesDone / j.bytesTotal) * 100) : null);

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/** Rows whose shown name is exactly the job's (the name JobRow.tsx shows). */
function rowsNamed(page, job) {
  const name = job.fileName ?? (job.index !== null && job.baseName ? job.baseName : job.title);
  return page.locator('li.job').filter({ has: page.locator('.job-name', { hasText: new RegExp(`^${escapeRe(name)}$`, 'u') }) });
}

/** The row of a job in the list (by its shown name), for reading it. */
export function rowOf(page, job) {
  return rowsNamed(page, job).first();
}

/**
 * Clicks a button on the job's row. Two jobs of one video share a shown title while they run,
 * so among rows of that name the one that has this button is taken.
 */
export async function jobButton(page, job, label) {
  if (['Cancel', 'Remove from list', 'Delete file'].includes(label)) {
    const row = rowsNamed(page, job).and(page.locator('[data-queue-id=' + JSON.stringify(job.id) + ']'));
    await row.locator('[data-action=more]').click();
    await row.getByRole('menuitem', { name: label, exact: true }).click();
    return;
  }
  const button = (scope) => scope.getByRole('button', { name: label, exact: true });
  await button(rowsNamed(page, job).filter({ has: button(page) }).first()).click();
}

export async function openSettings(page) {
  await page.locator('nav.rail button[aria-label=Settings]').click();
  await page.waitForSelector('.dialog');
}

/** Read only readiness flags in the scratch app. Raw tool versions stay out of the UI and logs. */
export async function toolsReady(page) {
  return page.evaluate(async () => {
    const rows = await window.fetchly.binaries();
    return ['yt-dlp', 'ffmpeg', 'aria2c'].every(name => rows.some(row => row.name === name && row.installed && row.version));
  });
}

export function readJson(p, fallback = null) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Files in a folder (non-recursive unless asked), as names relative to it. */
export async function listFiles(dir, recursive = false) {
  const { readdirSync, statSync } = await import('node:fs');
  if (!existsSync(dir)) return [];
  const out = [];
  const walk = (d, prefix) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      const isDir = statSync(full).isDirectory();
      if (isDir && recursive) walk(full, `${prefix}${name}/`);
      else out.push(`${prefix}${name}${isDir ? '/' : ''}`);
    }
  };
  walk(dir, '');
  return out;
}

/** ffprobe is not installed by the app; ffmpeg -i prints the streams of a file. */
export function mediaInfo(file) {
  return new Promise((res) => {
    execFile(join(BIN, 'ffmpeg.exe'), ['-hide_banner', '-i', file], { windowsHide: true, timeout: 30000 }, (_err, _out, stderr) => {
      const lines = String(stderr)
        .split(/\r?\n/u)
        .filter((l) => /Stream #|Duration:|Input #/u.test(l))
        .map((l) => scrub(l.trim()));
      res({
        lines,
        video: lines.find((l) => /Video:/u.test(l)) ?? null,
        audio: lines.find((l) => /Audio:/u.test(l)) ?? null,
        duration: /Duration: ([\d:.]+)/u.exec(lines.join(' '))?.[1] ?? null,
      });
    });
  });
}

/** Runs the scratch profile's yt-dlp (never the owner's) and returns stdout. */
export function ytdlp(args, timeout = 120000) {
  return new Promise((res, rej) => {
    execFile(join(BIN, 'yt-dlp.exe'), args, { windowsHide: true, timeout, maxBuffer: 128 * 1024 * 1024, encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } }, (err, stdout, stderr) =>
      err ? rej(new Error(`${err.message}\n${stderr}`)) : res(stdout),
    );
  });
}

/**
 * A throwaway HTTP server on 127.0.0.1 for content made by the check itself (a feed, a page,
 * a small file). `routes` maps a path to { type, body } (body: string, Buffer or a function
 * returning one); Range requests are answered. Resolves to { base, hits, close }.
 */
export async function localServer(routes) {
  const { createServer } = await import('node:http');
  const hits = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    hits.push({ method: req.method, path, range: req.headers.range ?? null });
    const route = routes[path];
    if (!route) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    const raw = typeof route.body === 'function' ? route.body() : route.body;
    const body = Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8');
    const headers = { 'content-type': route.type, 'accept-ranges': 'bytes', ...(route.headers ?? {}) };
    const range = /bytes=(\d+)-(\d*)/u.exec(req.headers.range ?? '');
    if (range) {
      const start = Number(range[1]);
      const end = range[2] === '' ? body.length - 1 : Math.min(Number(range[2]), body.length - 1);
      res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${body.length}`, 'content-length': end - start + 1 });
      res.end(req.method === 'HEAD' ? undefined : body.subarray(start, end + 1));
    } else {
      res.writeHead(200, { ...headers, 'content-length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    hits,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

/** An RSS feed; yt-dlp's generic extractor reads each item as a playlist entry (link -> url, title -> title). */
export function rssFeed(title, items) {
  const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const body = items
    .map((i) => `<item><title>${esc(i.title)}</title><link>${esc(i.link)}</link>${i.description ? `<description>${esc(i.description)}</description>` : ''}</item>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${esc(title)}</title><link>http://127.0.0.1/</link><description>e2e feed</description>\n${body}\n</channel></rss>\n`;
}

/** Makes a short test clip with the profile's ffmpeg (lavfi test pattern + tone); resolves to the path. */
export function makeClip(out, args) {
  return new Promise((res, rej) => {
    execFile(join(BIN, 'ffmpeg.exe'), ['-hide_banner', '-v', 'error', '-y', ...args, out], { windowsHide: true, timeout: 180000 }, (err, _o, stderr) =>
      err ? rej(new Error(`ffmpeg: ${String(stderr).trim().split(/\r?\n/u)[0]}`)) : res(out),
    );
  });
}

export function zoneIdentifier(file) {
  try {
    return readFileSync(`${file}:Zone.Identifier`, 'utf8');
  } catch (e) {
    return `(no Zone.Identifier stream: ${e.code ?? e.message})`;
  }
}
