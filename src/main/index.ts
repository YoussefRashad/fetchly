import { randomBytes } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, rmSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, powerMonitor, shell, type MessageBoxOptions, type Tray } from 'electron';
import { resolveLang, type Lang } from '../shared/i18n';
import type { AppStatus, Settings } from '../shared/types';
import { applyTheme, followThemeBackground, windowBackground } from './appearance';
import { Binaries } from './binaries';
import { EngineHost } from './engineHost';
import { FileEngine, startAria2 } from './engines/file';
import { MediaEngine } from './engines/media';
import { createResolver } from './fallback';
import { markFromInternet } from './fileSafety';
import { createHandoff, type Handoffs } from './handoff';
import { createHandlers, type Handlers } from './ipc';
import type { Queue } from './jobs/queue';
import { Store } from './jobs/store';
import { createCookieFiles } from './logins/cookieFile';
import { createOneShot } from './logins/oneShot';
import { a5Extras, killThenSweep, resolverProbe } from './logins/wiring';
import { probeUrl, validateUrl } from './probe';
import { createQueueLifecycle } from './queueLifecycle';
import { a3Routes } from './server/handoffRoutes';
import { createPairingStore, loadPairingFile, savePairingFile } from './server/pairing';
import { a1Routes, register } from './server/routes';
import { productionDeps, start as startServer, type RunningServer } from './server/server';
import { attachQueue, createTray, refreshTray, type ShellActions } from './shell';
import { shellStrings } from './shellStrings';
import { killStrays } from './strays';
import { ToolGate } from './toolGate';
import { goneIfCurrent, showRecovered } from './windowRecovery';

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
/** Starts the tools and owns the queue; null until main() ran. */
let host: EngineHost<Queue> | null = null;
let quitting = false;
/** Stops the browser server (its synchronous part closes the listener); null until it started. */
let stopServer: (() => Promise<void>) | null = null;
/** Writes the pairing list if a write is still pending; never throws. null until main() loaded it. */
let flushPairings: (() => void) | null = null;
/** The browser hand-off slot; null until main() made it. */
let handoff: Handoffs | null = null;

function createWindow(): BrowserWindow {
  const w = new BrowserWindow({
    // Wide enough that every list column, the date added included, shows at the start size.
    width: 1120,
    height: 650,
    minWidth: 760,
    minHeight: 480,
    backgroundColor: windowBackground(),
    title: 'Fetchly',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // The window shows only the app itself; links open in the real browser.
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//u.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  // A crashed renderer or a destroyed window can no longer show a hand-off dialog (hiding is no such event). Only the
  // current window's events count: a window that was replaced never ends a newer offer.
  w.webContents.on('render-process-gone', goneIfCurrent(() => win, w, () => handoff?.windowGone()));
  w.on('closed', goneIfCurrent(() => win, w, () => handoff?.windowGone()));
  // Closing the window only hides it: downloads keep running, and Quit lives in the tray menu.
  w.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    w.hide();
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void w.loadURL(devUrl);
  else void w.loadFile(join(__dirname, '../renderer/index.html'));
  return w;
}

/** Shows the window: a new one if there is none or it was destroyed, the same one reloaded if its renderer crashed. */
function showWindow(): void {
  win = showRecovered(win, createWindow);
}

function send(channel: string, ...args: unknown[]): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

async function main(): Promise<void> {
  const userData = app.getPath('userData');
  const store = new Store(userData, app.getPath('downloads'));
  const loaded = store.load();
  let settings: Settings = loaded.settings;
  applyTheme(settings.theme);
  followThemeBackground(() => win);
  const lang = (): Lang => resolveLang(settings.language, app.getLocale());
  /** The set-aside jobs file; the notice is worded when the window asks, in the language of that moment. */
  let setAside: string | null = loaded.recoveredCorrupt;

  // The browser pairings, for the effective port only (S12); an unreadable file is set aside with a notice.
  const loadedPairings = loadPairingFile(userData, settings.serverPort);
  /** The pairing file that could not be read (undefined: none), worded after the jobs notice, like it. */
  let pairingAside: string | null | undefined = loadedPairings.aside;
  const serverDeps = productionDeps();
  /** The started server; null until start() resolved, so the store sees no `listening` before that. */
  let runningServer: RunningServer | null = null;
  const pairing = createPairingStore(
    {
      now: serverDeps.now,
      randomBytes: serverDeps.randomBytes,
      safeEqual: serverDeps.safeEqual,
      setTimer: serverDeps.setTimer,
      clearTimer: serverDeps.clearTimer,
      save: (file) => savePairingFile(userData, file),
      serverStatus: () => runningServer?.status() ?? { state: 'error', message: 'The browser connection is starting' },
    },
    loadedPairings.pairings,
  );
  flushPairings = () => pairing.flush();

  const binDir = join(userData, 'bin');
  const binaries = new Binaries(binDir);
  // The start-up cleanup ends every tool started from binDir; the window's own tool runs
  // (probe, version check, yt-dlp update) wait for it instead of being ended by it.
  const tools = new ToolGate();

  // A5: the cookie file of each yt-dlp process given a one-shot sign-in lives in tmp/ until that process closes (C18).
  // A folder that cannot be made is not an error here: every later write then fails closed (C29).
  const tmpDir = join(userData, 'tmp');
  try {
    mkdirSync(tmpDir, { recursive: true });
  } catch {
    // Cookie runs fail closed: a probe stops early, a download fails and may be retried.
  }
  /** The last queue built (wired or not, closed or not): its jobs outlive a failed wiring until the next queue. */
  let lastQueue: Queue | null = null;
  const cookieFiles = createCookieFiles(tmpDir, {
    randomBytes,
    openSync,
    writeSync,
    closeSync,
    rmSync,
    readdirSync,
    lstatSync,
    statSync,
    // A5 R6 backstop: every job folder, read at sweep time; the sweep of tmp/ deletes nothing while any may be tmp/.
    // A jobs.json set aside as corrupt in this run held jobs no list shows: no list is trustworthy then (null).
    jobDirs: () =>
      loaded.recoveredCorrupt !== null ? null : [...loaded.snapshot.jobs, ...(lastQueue?.snapshot().jobs ?? [])].map((j) => j.dir),
  });
  /** A5: the one-shot cookies held for jobs, in main memory only (C21). */
  const oneShot = createOneShot();

  /** The last value from queue.onSaveState: the text of the last failed write of jobs.json, or null. */
  let saveError: string | null = null;

  const appStatus = (): AppStatus => ({ engine: engines.status(), saveError, server: server.status() });
  const pushStatus = (): void => send('fetchly:status', appStatus());

  // Construct, wire and dispose the queue (F2). After a queue whose wiring failed, the next one
  // starts from that queue's final list, not from the list read at start.
  const lifecycle = createQueueLifecycle({
    store,
    initial: loaded.snapshot,
    settings: () => settings,
    engines: (daemon) => ({
      media: new MediaEngine({ command: binaries.path('yt-dlp'), prefixArgs: [] }, binaries.path('ffmpeg'), { cookieFiles }),
      file: new FileEngine(daemon.rpc, { daemonAlive: () => daemon.alive() }),
    }),
    send,
    attachTray: (queue) => {
      lastQueue = queue;
      if (tray) attachQueue(tray, queue, showWindow, lang);
    },
    onSaveState: (error) => {
      if (error === saveError) return;
      saveError = error;
      pushStatus();
    },
    markDownloaded: (path, url) => void markFromInternet(path, url),
    // A5's sign-in step: a job added with a one-shot sign-in starts with the cookies held for it, or fails when none are.
    extrasFor: a5Extras(oneShot),
    // Only the current queue's lists drop the held cookies of removed and done jobs (C21).
    retainOneShot: (jobs) => oneShot.retain(jobs),
  });

  const engines = new EngineHost<Queue>({
    toolsInstalled: async () => (await binaries.status()).every((b) => b.installed),
    // A previous run that was killed may have left its tools writing to the partial files. Once they are gone, the
    // cookie files they may have left in tmp/ are swept too (C29); no cookie probe runs during it (tools.shared).
    killStrays: () => tools.exclusive(killThenSweep(() => killStrays(binDir), cookieFiles.sweep)),
    startAria2: () => startAria2(binaries.path('aria2c'), join(userData, 'aria2')),
    createQueue: lifecycle.createQueue,
    wireQueue: lifecycle.wireQueue,
    disposeQueue: lifecycle.disposeQueue,
    attachDaemon: lifecycle.attachDaemon,
    onStatus: pushStatus,
  });
  host = engines;

  // The browser hand-off slot (A3) and its resolver (A4: the page, then a button hand-off's candidates, within 100 s).
  // Each probe runs under tools.shared, like the pasted-link probe, so the stray cleanup (exclusive) cannot end it; it
  // needs only yt-dlp, so a queue rebuilt meanwhile does not touch it. Waiting behind the cleanup counts against the
  // resolver's budget, whose timers are its own.
  const slot = createHandoff({
    resolve: createResolver({
      // A page's pass 2 (A5) also gets the one-shot cookies and tmp/'s cookie files.
      probe: resolverProbe({
        probeUrl: (...a) => tools.shared(() => probeUrl(...a)),
        exe: () => ({ command: binaries.path('yt-dlp'), prefixArgs: [] }),
        fetch,
        cookieFiles,
      }),
      now: serverDeps.now,
      setTimer: serverDeps.setTimer,
      clearTimer: serverDeps.clearTimer,
    }),
    hasQueue: () => engines.queue() !== null,
    showWindow,
    notify: () => send('fetchly:handoff'),
    randomId: () => Buffer.from(serverDeps.randomBytes(16)).toString('base64url'),
    now: serverDeps.now,
    setTimer: serverDeps.setTimer,
    clearTimer: serverDeps.clearTimer,
  });
  handoff = slot;

  // The browser server: the A1 routes, then the A3 routes, then the one awaited start.
  // Its status is decided (listening, portBusy or error) before any handler or window exists.
  for (const route of a1Routes({ pairing, appVersion: app.getVersion(), engine: () => engines.status().state })) register(route);
  for (const route of a3Routes({ handoff: slot })) register(route);
  // A5 (C29): cookie files a crashed run left in tmp/ are deleted before any hand-off can arrive.
  cookieFiles.sweep();
  const server = await startServer(settings.serverPort, {
    ...serverDeps,
    // A server that fails after it started (or does not start) changes the status: the window is told,
    // after the server's own 'error' listener has recorded the new state.
    createServer: (options, listener) => {
      const created = serverDeps.createServer(options, listener);
      created.on('error', () =>
        setImmediate(() => {
          if (runningServer) pushStatus();
        }),
      );
      return created;
    },
    pairing,
  });
  runningServer = server;
  stopServer = () => server.stop();
  // A sleep cancels an open pairing code, whatever the monotonic clock does across it (S23).
  powerMonitor.on('suspend', () => pairing.cancel());

  const trayActions: ShellActions = { showWindow, queue: () => engines.queue(), quit: () => app.quit() };
  const handlers: Handlers = createHandlers({
    queue: () => engines.queue(),
    status: appStatus,
    retryEngines: () => engines.retry(),
    getSettings: () => settings,
    saveSettings: (s) => {
      settings = s;
      store.saveSettings(s);
      applyTheme(s.theme);
      if (tray) refreshTray(tray, trayActions, lang());
    },
    validateUrl,
    probe: (url) => tools.shared(() => probeUrl(url, { command: binaries.path('yt-dlp'), prefixArgs: [] })),
    binaries: {
      status: () => tools.shared(() => binaries.status()),
      ensureAll: (onProgress) => binaries.ensureAll(onProgress),
      updateYtDlp: () => tools.shared(() => binaries.updateYtDlp()),
    },
    onInstallProgress: (name, pct) => send('fetchly:installProgress', name, pct),
    afterInstall: () => engines.start(),
    pickFolder: async () => {
      if (!win) return null;
      const picked = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
      return picked.canceled ? null : (picked.filePaths[0] ?? null);
    },
    openPath: async (path) => {
      const error = await shell.openPath(path);
      if (error !== '') throw new Error(error);
    },
    confirmOpenRunnable: async (fileName) => {
      if (!win) return false;
      const t = shellStrings(lang());
      const answer = await dialog.showMessageBox(win, {
        type: 'warning',
        title: t.runnableTitle,
        message: t.runnableMessage(fileName),
        detail: t.runnableDetail,
        buttons: [t.runnableOpen, t.runnableCancel],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      return answer.response === 0;
    },
    showItem: (path) => shell.showItemInFolder(path),
    startupNotice: () => {
      const t = shellStrings(lang());
      const parts = [
        setAside === null ? null : t.corruptNotice(setAside),
        pairingAside === undefined ? null : t.pairingNotice(pairingAside),
      ].filter((p): p is string => p !== null);
      setAside = null;
      pairingAside = undefined;
      return parts.length === 0 ? null : parts.join(' ');
    },
    pairing,
    server: {
      status: () => server.status(),
      ensure: async (port) => {
        const next = await server.ensure(port);
        pushStatus();
        return next;
      },
    },
    handoff: slot,
    oneShot,
    reservedDir: tmpDir,
    confirmPortChange: async (count) => {
      const t = shellStrings(lang());
      const options: MessageBoxOptions = {
        type: 'warning',
        title: t.portChangeTitle,
        message: t.portChangeMessage(count),
        detail: t.portChangeDetail,
        buttons: [t.portChangeConfirm, t.portChangeCancel],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      };
      const answer = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
      return answer.response === 0;
    },
  });

  for (const [name, handler] of Object.entries(handlers)) {
    ipcMain.handle(`fetchly:${name}`, (_event, ...args: unknown[]) => (handler as (...a: unknown[]) => unknown)(...args));
  }

  showWindow();
  tray = createTray(trayActions, lang);

  // Never rejects: a missing tool or a failed start is the engine status the window shows.
  await engines.start();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  void app.whenReady().then(main);

  // Stop what is running so partial files are left in a resumable state, then let the app go.
  // A job whose stop is not confirmed in time is already saved as cut off; the next start checks.
  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    // R2-7: the browser server stops first (its listener closes before stop() returns its promise), so no
    // pairing change can land after the last write; then a pending pairing write is flushed.
    const serverStopped = stopServer?.() ?? Promise.resolve();
    flushPairings?.();
    // No hand-off can arrive now. A running probe is aborted (its tree kill outlives the app) and not awaited.
    handoff?.quit();
    const cap = new Promise<void>((r) => setTimeout(r, 5000));
    const tidy = (async () => {
      try {
        await serverStopped;
        await host?.queue()?.shutdown();
      } finally {
        await host?.daemon()?.stop();
      }
    })().catch(() => undefined);
    void Promise.race([tidy, cap]).then(() => app.exit(0));
  });
}
