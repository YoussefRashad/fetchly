import { randomBytes } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, rmSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, powerMonitor, protocol, screen, shell, type MessageBoxOptions, type Tray } from 'electron';
import { resolveLang, type Lang } from '../shared/i18n';
import type { AppStatus, Settings } from '../shared/types';
import { applyTheme, followThemeBackground, windowBackground } from './appearance';
import { Binaries, MaintenanceBusy } from './binaries';
import { portableUpdates } from './portableUpdates';
import { updateActions } from './updateActions';
import { createDockWindow } from './dockWindow';
import appIcon from './fetchly.png?asset';
import { EngineHost } from './engineHost';
import { stageRecovery } from './stageRecovery';
import { FileEngine, startAria2 } from './engines/file';
import { MediaEngine } from './engines/media';
import { createResolver } from './fallback';
import { markFromInternet } from './fileSafety';
import { createHandoff, type Handoffs } from './handoff';
import { createHandlers, ipcHandler, type Handlers } from './ipc';
import type { Queue } from './jobs/queue';
import { DownloadListUnavailable, SettingsUnavailable, Store } from './jobs/store';
import { createCookieFiles } from './logins/cookieFile';
import { createOneShot } from './logins/oneShot';
import { a5Extras, killThenSweep, resolverProbe } from './logins/wiring';
import { desktopProbePrefix } from './linkChecks';
import { probeUrl, validateUrl } from './probe';
import { createMediaTasks } from './mediaTasks';
import { findPageMedia, validateMediaTargets } from './pageMedia';
import { createQueueLifecycle } from './queueLifecycle';
import { createScheduleMonitor } from './schedule';
import { a3Routes } from './server/handoffRoutes';
import { createPairingStore, loadPairingFile, savePairingFile } from './server/pairing';
import { a1Routes, register } from './server/routes';
import { productionDeps, start as startServer, type RunningServer } from './server/server';
import { settingsWriter } from './settingsWriter';
import { attachQueue, createTray, refreshTray, type ShellActions } from './shell';
import { shellStrings } from './shellStrings';
import { oldPartials } from './oldPartials';
import { dropFinished } from './privateFolder';
import { startupNotice } from './shellText';
import { killStrays } from './strays';
import { ToolGate } from './toolGate';
import { goneIfCurrent, showRecovered } from './windowRecovery';
import { createWorkFolder, isWorkFolder } from './workFolder';

import { createVideoPlayback } from './videoPlayback';

// Only the media loader needs this scheme. Keep fetch, service workers and CSP bypass disabled.
protocol.registerSchemesAsPrivileged([{
  scheme: 'fetchly-video', privileges: { standard: true, secure: true, stream: true },
}]);

let stopVideo: (() => void) | undefined;
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
/** Starts the tools and owns the queue; null until main() ran. */
let host: EngineHost<Queue> | null = null;
let quitting = false;
let stopMedia: (() => Promise<void>) | undefined;
let stopSchedule: (() => void) | undefined;
let stopInstalls: (() => Promise<void>) | undefined;
let stopPortable: (() => Promise<void>) | undefined;
let restoreSavedTheme: (() => void) | null = null;
/** Stops the browser server (its synchronous part closes the listener); null until it started. */
let stopServer: (() => Promise<void>) | null = null;
/** Writes the pairing list if a write is still pending; never throws. null until main() loaded it. */
let flushPairings: (() => void) | null = null;
/** The browser hand-off slot; null until main() made it. */
let handoff: Handoffs | null = null;

const dock = createDockWindow(
  () => win,
  bounds => screen.getDisplayMatching(bounds).workArea,
  state => {
    if (state.mode !== 'expanded') stopVideo?.();
    if (win && !win.isDestroyed() && !win.webContents.isCrashed()) send('fetchly:dock', state);
  },
);

function createWindow(): BrowserWindow {
  const w = new BrowserWindow({
    // Wide enough that every list column, the date added included, shows at the start size.
    width: 1120,
    height: 650,
    minWidth: 720,
    minHeight: 480,
    backgroundColor: windowBackground(),
    title: 'Fetchly',
    icon: appIcon,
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
    if (/^https?:\/\//u.test(url)) void shell.openExternal(url).catch(() => undefined);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  w.webContents.on('did-start-navigation', (event) => {
    if (win === w && event.isMainFrame && !event.isSameDocument) {
      void stopMedia?.();
      restoreSavedTheme?.();
      dock.recover();
    }
  });
  // A crashed renderer or a destroyed window can no longer show a hand-off dialog (hiding is no such event). Only the
  // current window's events count: a window that was replaced never ends a newer offer.
  const gone = (): void => {
    restoreSavedTheme?.();
    dock.recover();
    void stopMedia?.();
    handoff?.windowGone();
  };
  w.webContents.on('render-process-gone', goneIfCurrent(() => win, w, gone));
  w.on('closed', goneIfCurrent(() => win, w, gone));
  const refit = goneIfCurrent(() => win, w, dock.checkPosition);
  w.on('moved', refit);
  w.on('restore', refit);
  // Closing the window only hides it: downloads keep running, and Quit lives in the tray menu.
  w.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    stopVideo?.();
    w.hide();
  });

  return w;
}

function send(channel: string, ...args: unknown[]): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

async function main(): Promise<void> {
  const userData = app.getPath('userData');
  const getWorkFolder = createWorkFolder(userData);
  const store = new Store(userData, () => app.getPath('downloads'));
  let loaded;
  try {
    loaded = store.load();
  } catch (error) {
    if (error instanceof SettingsUnavailable) {
      dialog.showErrorBox('Fetchly', shellStrings(resolveLang('system', app.getLocale())).settingsUnavailable);
    } else if (error instanceof DownloadListUnavailable) {
      dialog.showErrorBox('Fetchly', shellStrings(resolveLang(error.language, app.getLocale())).listUnavailable);
    } else {
      throw error;
    }
    app.quit();
    return;
  }
  // Looked for before any download starts.
  const left = oldPartials(loaded.snapshot.jobs);
  void dropFinished(loaded.snapshot.jobs);
  let settings: Settings = loaded.settings;
  // A reload or crash can discard Settings before React runs its preview cleanup.
  restoreSavedTheme = () => applyTheme(settings.theme);
  restoreSavedTheme();
  followThemeBackground(() => win);
  const lang = (): Lang => resolveLang(settings.language, app.getLocale());

  function startupFailed(): void {
    if (quitting) return;
    try {
      dialog.showErrorBox('Fetchly', shellStrings(lang()).startupFailed);
    } catch {
      // The native dialog can also be unavailable. Never expose the load error.
    } finally {
      app.quit();
    }
  }

  async function showWindow(): Promise<void> {
    if (quitting) return;
    let opened: BrowserWindow | undefined;
    try {
      dock.recover();
      opened = showRecovered(win, createWindow);
      if (opened === win) return;
      win = opened;
      const devUrl = process.env['ELECTRON_RENDERER_URL'];
      if (devUrl) await win.loadURL(devUrl);
      else await win.loadFile(join(__dirname, '../renderer/index.html'));
    } catch {
      // A replaced window's late rejection must not close its replacement.
      if (!opened || opened === win) startupFailed();
    }
  }

  // The browser pairings, for the effective port only (S12); an unreadable file is set aside with a notice.
  const loadedPairings = loadPairingFile(userData, settings.serverPort);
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
  const binaries = new Binaries(binDir, { getWorkFolder });
  stopInstalls = () => binaries.shutdown();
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
  const cookieFiles = createCookieFiles(tmpDir, {
    randomBytes,
    openSync,
    writeSync,
    closeSync,
    rmSync,
    readdirSync,
    lstatSync,
    statSync,
    readSync,
  });
  /** A5: the one-shot cookies held for jobs, in main memory only (C21). */
  const oneShot = createOneShot();

  /** The last value from queue.onSaveState: the text of the last failed write of jobs.json, or null. */
  let saveError: string | null = null;

  const schedule = createScheduleMonitor(() => settings, () => engines.queue(), () => pushStatus());
  const recovery = stageRecovery(userData, () => pushStatus(), target => {
    const queue = engines.queue();
    if (!queue) throw Error('Queue unavailable');
    return queue.reservesPath(target);
  });
  const reviewRecovery = (id?: string) => recovery.review(async entry => {
    const parent = win;
    if (!parent || parent.isDestroyed() || quitting) return 'later';
    const t = shellStrings(lang());
    const message = entry.complete ? t.keptComplete : t.keptPartial;
    const response = await dialog.showMessageBox(parent, {
      title: t.keptDownload, message, type: 'question', noLink: true,
      detail: [entry.file, '', t.recoveryTarget, entry.target].join('\n'),
      buttons: [t.keepAs, t.discardStage, t.keepLater], defaultId: 2, cancelId: 2,
    });
    if (quitting || parent !== win || parent.isDestroyed()) return 'later';
    if (response.response === 0) return 'save';
    if (response.response !== 1) return 'later';
    const confirm = await dialog.showMessageBox(parent, {
      message: t.discardConfirm, detail: entry.file, type: 'warning', noLink: true,
      buttons: [t.discardStage, t.keepLater], defaultId: 1, cancelId: 1,
    });
    return !quitting && parent === win && !parent.isDestroyed() && confirm.response === 0 ? 'discard' : 'later';
  }, id);
  const appStatus = (): AppStatus => {
    const state = engines.queue() ? recovery.status() : undefined;
    return { engine: engines.status(), saveError, server: server.status(), schedule: schedule.status(),
      ...(state ? { recovery: state } : {}) };
  };
  const pushStatus = (): void => send('fetchly:status', appStatus());

  /** A finished download never takes the name of another job. */
  const reserved = (path: string, jobId: string): boolean => engines.queue()?.reservesPath(path, jobId) ?? false;

  // Construct, wire and dispose the queue (F2). After a queue whose wiring failed, the next one
  // starts from that queue's final list, not from the list read at start.
  const lifecycle = createQueueLifecycle({
    binDir,
    store,
    initial: loaded.snapshot,
    settings: () => settings,
    engines: (daemon) => ({
      media: new MediaEngine({ command: binaries.path('yt-dlp'), prefixArgs: [] }, binaries.path('ffmpeg'), { cookieFiles, getWorkFolder, reserved }),
      file: new FileEngine(daemon.rpc, { reserved, daemonAlive: () => daemon.alive(), stageChanged: recovery.change, reviewDiscarded: reviewRecovery }),
    }),
    send,
    attachTray: (queue) => {
      if (tray) attachQueue(tray, queue, showWindow, lang);
    },
    onSaveState: (error) => {
      if (error === saveError) return;
      saveError = error;
      pushStatus();
    },
    markDownloaded: (path, url) => void markFromInternet(path, url),
    // A5's sign-in step: a job added with a one-shot sign-in starts with the cookies held for it, or fails when none are.
    extrasFor: a5Extras(oneShot, (dir) => isWorkFolder(dir, userData)),
    // Only the current queue's lists drop the held cookies of removed and done jobs (C21).
    retainOneShot: (jobs) => oneShot.retain(jobs),
  });

  const engines = new EngineHost<Queue>({
    toolsInstalled: async () => (await binaries.status()).every((b) => b.installed),
    // Sweep leftover cookies only after confirming the old writers are gone, before releasing the tool gate.
    killStrays: () => tools.exclusive(killThenSweep(() => killStrays(binDir), cookieFiles.sweep)),
    startAria2: signal => startAria2(binaries.path('aria2c'), join(userData, 'aria2'), signal),
    createQueue: (daemon, cleared) => {
      recovery.ready(cleared);
      return lifecycle.createQueue(daemon, cleared);
    },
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
        getWorkFolder,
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
  if (quitting) return stopServer();
  // A sleep cancels an open pairing code, whatever the monotonic clock does across it (S23).
  powerMonitor.on('suspend', () => pairing.cancel());

  const trayActions: ShellActions = { showWindow, queue: () => engines.queue(), quit: () => app.quit() };
  const pickFolder = async () => {
    if (!win) return null;
    const picked = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    return picked.canceled ? null : (picked.filePaths[0] ?? null);
  };
  const playback = createVideoPlayback({
    jobs: () => engines.queue()?.snapshot().jobs ?? [],
    userData, tmpDir,
  });
  stopVideo = playback.clear;
  protocol.handle('fetchly-video', request => {
    if (quitting || !win || win.isDestroyed() || dock.state().mode !== 'expanded') {
      return new Response(null, { status: 404 });
    }
    return playback.handle(request);
  });
  const media = createMediaTasks({
    ready: () => !quitting && engines.status().state === 'ready',
    jobs: () => engines.queue()?.snapshot().jobs ?? [],
    settings: () => settings,
    canStart: () => schedule.status().startsAllowed,
    reserveRemote: () => quitting ? null : engines.queue()?.reserveRemote() ?? null,
    find: findPageMedia,
    validate: validateMediaTargets,
    runtime: {
      ffmpeg: binaries.path('ffmpeg'),
      reservesPath: path => engines.queue()?.reservesPath(path) ?? true,
    },
    progress: (id, pct) => send('fetchly:mediaProgress', id, pct),
    shared: fn => tools.shared(fn),
    pickFolder, userData, tmpDir, getWorkFolder,
    reveal: path => shell.showItemInFolder(path),
  });
  stopMedia = media.reset;
  const idle = () => {
    const queue = engines.queue();
    return !quitting && !media.busy() && !!queue && engines.status().state === 'ready' &&
      !queue.snapshot().jobs.some(j => ['queued', 'probing', 'downloading', 'merging'].includes(j.state));
  };
  const portable = portableUpdates(app.getVersion());
  stopPortable = portable.shutdown;
  const handlers: Handlers = createHandlers({
    playback,
    mediaTask: media.run,
    dock,
    updates: updateActions({
      portable,
      support: () => tools.shared(() => binaries.checkSupport()),
      folder: pickFolder,
      // Keep startup cleanup out, but do not put link probes behind large asset downloads.
      maintain: selected => tools.shared(async () => {
        try {
          return await binaries.updateComponents(idle, selected, (name, pct) => send('fetchly:installProgress', name, pct));
        } catch (error) {
          return error instanceof MaintenanceBusy ? 'busy' : 'failed';
        }
      }),
    }),
    queue: () => engines.queue(),
    status: appStatus,
    reviewRecovery: () => reviewRecovery(),
    retryEngines: () => engines.retry(),
    getSettings: () => settings,
    previewTheme: applyTheme,
    saveSettings: settingsWriter(
      (s) => store.saveSettings(s),
      (s) => {
        settings = s;
        schedule.publish();
      },
      (s) => {
        applyTheme(s.theme);
        if (tray) refreshTray(tray, trayActions, lang());
      },
    ),
    validateUrl,
    probe: (url, signal) => tools.shared(() =>
      probeUrl(url, { command: binaries.path('yt-dlp'), prefixArgs: desktopProbePrefix(url) }, fetch, 30000,
        { signal, preferDirectFile: true, getWorkFolder })),
    binaries: {
      status: () => tools.shared(() => binaries.status()),
      ensureAll: (onProgress) => binaries.ensureAll(onProgress),
      updateYtDlp: () => tools.shared(() => binaries.updateYtDlp(idle)),
    },
    onInstallProgress: (name, pct) => send('fetchly:installProgress', name, pct),
    afterInstall: () => engines.start(),
    pickFolder,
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
    startupNotice: startupNotice(lang, loaded.recoveredCorrupt, loadedPairings.aside, settings.downloadDir, left),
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
    appDataDir: userData,
    getWorkFolder,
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
    ipcMain.handle(`fetchly:${name}`, ipcHandler(name, handler as (...a: unknown[]) => unknown, () => win));
  }

  screen.on('display-removed', dock.displayChanged);
  screen.on('display-metrics-changed', dock.displayChanged);
  try {
    tray = createTray(trayActions, lang);
  } catch {
    return startupFailed();
  }
  app.on('second-instance', showWindow);
  await showWindow();
  if (quitting) return;
  stopSchedule = schedule.watch(powerMonitor);

  // Never rejects: a missing tool or a failed start is the engine status the window shows.
  await engines.start();
}

// Keep Windows taskbar grouping consistent with electron-builder, including development launches.
if (process.platform === 'win32') app.setAppUserModelId('io.github.youssefrashad.fetchly');
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void app.whenReady().then(main);

  /** The whole Quit, and the part of it kept for ending aria2. */
  const QUIT_MS = 5000;
  const QUIT_KILL_MS = 250;

  // Stop what is running so partial files are left in a resumable state, then let the app go.
  // A job whose stop is not confirmed in time is already saved as cut off; the next start checks.
  app.on('before-quit', (event) => {
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    stopVideo?.();
    stopSchedule?.();
    // R2-7: the browser server stops first (its listener closes before stop() returns its promise), so no
    // pairing change can land after the last write; then a pending pairing write is flushed.
    const serverStopped = stopServer?.() ?? Promise.resolve();
    flushPairings?.();
    // No hand-off can arrive now. A running probe is aborted (its tree kill outlives the app) and not awaited.
    handoff?.quit();
    const mediaStopped = stopMedia?.();
    const installsStopped = stopInstalls?.();
    const portableStopped = stopPortable?.();
    const startupStopped = host?.stopStarting();
    const from = performance.now();
    const cap = new Promise<void>((r) => setTimeout(r, QUIT_MS));
    const queueStopped = (async () => {
      await serverStopped;
      await host?.queue()?.shutdown();
    })();
    const tidy = (async () => {
      // aria2 must end within the cap even when it no longer answers the queue. Its end then settles the queue's stops.
      await Promise.race([queueStopped.catch(() => undefined), new Promise<void>((r) => setTimeout(r, 3500))]);
      // Timers can fire late, so its grace comes from what is really left.
      await host?.daemon()?.stop(Math.max(0, from + QUIT_MS - QUIT_KILL_MS - performance.now()));
      await queueStopped;
    })();
    const stopped = Promise.allSettled([tidy, installsStopped, mediaStopped, portableStopped, startupStopped]);
    void Promise.race([stopped, cap]).then(() => {
      // Kills it at once if it still runs: nothing may write after the app is gone.
      void host?.daemon()?.stop(0);
      app.exit(0);
    });
  });
}
