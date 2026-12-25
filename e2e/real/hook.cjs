/*
 * Loaded into the Electron main process with `-r` before the app's own code (Electron's
 * default_app runs every `-r` module first). Test-only; the app under test is unchanged.
 *
 * - Stubs everything that would reach the owner's desktop: shell.openPath,
 *   shell.showItemInFolder, shell.openExternal and dialog.showMessageBox. Each call is
 *   recorded in globalThis.__e2e.calls; showMessageBox answers globalThis.__e2e.messageBoxResponse
 *   (default 1, the Cancel button of the app's "Open a file that can run a program?" box).
 * - Records the tray's context menu and tooltip, so a check can run a tray menu item's own
 *   click handler (not a native click) and read the tooltip.
 * - Records every Notification shown, and keeps the object so a check can emit its click.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const electron = require('electron');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { subscribe } = require('node:diagnostics_channel');

const state = {
  calls: [],
  messageBoxResponse: 1,
  trayMenu: null,
  trayTooltips: [],
  notifications: [],
  strayFailureInjected: false,
};
globalThis.__e2e = state;

// Check 32 only. Let the app clean up its previous writers. Simulate losing the
// positive result once, without changing PATH, SystemRoot or other subprocesses.
if (process.argv?.includes('--fetchly-e2e-fail-stray-check')) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const childProcess = require('node:child_process');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { syncBuiltinESMExports } = require('node:module');
  const original = childProcess.execFile;
  childProcess.execFile = function (file, args, options, callback) {
    if (!/[\\/]powershell\.exe$/iu.test(file) || args?.[2] !== '-Command' ||
        !args[3]?.includes('Get-CimInstance Win32_Process') || !args[3].includes('Stop-Process') ||
        typeof callback !== 'function') return original.apply(this, arguments);
    return original.call(this, file, args, options, (error, ...output) => {
      if (error || state.strayFailureInjected) return callback(error, ...output);
      state.strayFailureInjected = true;
      childProcess.execFile = original;
      syncBuiltinESMExports();
      callback(new Error('Synthetic stray check failure'));
    });
  };
  syncBuiltinESMExports();
}

// Crash checks operate inside this Playwright session. Keep the native child handle
// from spawn through exit. A later process reusing its PID cannot inherit this handle.
const daemons = new Set();
subscribe('child_process', ({ process: child }) => {
  child.once('spawn', () => {
    if (!child.spawnargs.includes('--enable-rpc')) return;
    daemons.add(child);
    child.once('exit', () => daemons.delete(child));
  });
});
function daemon(exe) {
  const active = [...daemons].filter(child => child.spawnfile.toLowerCase() === exe.toLowerCase() &&
    child.exitCode === null && child.signalCode === null);
  return active.length === 1 ? active[0] : null;
}
state.ownsDaemon = (exe, pid, ppid) => process.pid === ppid && Number.isInteger(pid) && daemon(exe)?.pid === pid;
state.stopDaemon = exe => daemon(exe)?.kill() ?? false;
state.crash = () => {
  const pid = process.pid;
  setTimeout(() => process.kill(process.pid, 'SIGKILL'), 50);
  return pid;
};

const record = (name, args) => state.calls.push({ name, args, at: Date.now() });

electron.shell.openPath = async (path) => {
  record('shell.openPath', [path]);
  return '';
};
electron.shell.showItemInFolder = (path) => {
  record('shell.showItemInFolder', [path]);
};
electron.shell.openExternal = async (url) => {
  record('shell.openExternal', [url]);
};
// Electron also routes the window's window.confirm() through dialog.showMessageBox (buttons
// OK, Cancel). Those answer state.confirmResponse (default 0 = OK); the app's own box answers
// state.messageBoxResponse.
state.confirmResponse = 0;
const APP_BOX_TITLE = 'Open a file that can run a program?';
electron.dialog.showMessageBox = async (...args) => {
  const options = args.find((a) => a && typeof a === 'object' && Array.isArray(a.buttons)) ?? {};
  const appBox = options.title === APP_BOX_TITLE;
  const response = appBox ? state.messageBoxResponse : state.confirmResponse;
  record('dialog.showMessageBox', [
    { kind: appBox ? 'app' : 'window.confirm', title: options.title, message: options.message, buttons: options.buttons, defaultId: options.defaultId, cancelId: options.cancelId, response },
  ]);
  return { response, checkboxChecked: false };
};

const setContextMenu = electron.Tray.prototype.setContextMenu;
electron.Tray.prototype.setContextMenu = function (menu) {
  state.trayMenu = menu;
  return setContextMenu.call(this, menu);
};
const setToolTip = electron.Tray.prototype.setToolTip;
electron.Tray.prototype.setToolTip = function (text) {
  state.trayTooltips.push({ text, at: Date.now() });
  if (state.trayTooltips.length > 500) state.trayTooltips.shift();
  return setToolTip.call(this, text);
};

const show = electron.Notification.prototype.show;
electron.Notification.prototype.show = function () {
  state.notifications.push({ title: this.title, body: this.body, at: Date.now(), note: this });
  return show.call(this);
};
