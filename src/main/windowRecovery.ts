/**
 * Bringing the app's window back, including after its renderer crashed (A3b-2, plan 4.3). No Electron import: the
 * window is any object with these members, so a BrowserWindow fits and the spec runs on fakes.
 */

/** The members of a window that showRecovered uses. A destroyed window may answer only isDestroyed(). */
export interface RecoverableWindow {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  readonly webContents: { isCrashed(): boolean; reload(): void };
}

/**
 * Shows the window, making one or reviving its renderer first, and returns the window it used. No window or a destroyed
 * one: a new window from `create` (it loads itself). A live window whose renderer crashed: the same window, reloaded, so
 * a renderer mounts again and takes the waiting offer; it is not replaced, because destroying it would emit `closed` and
 * end that offer. Each call decides afresh, so a reload that did not heal is tried again next time.
 */
export function showRecovered<W extends RecoverableWindow>(current: W | null, create: () => W): W {
  let w: W;
  if (current === null || current.isDestroyed()) {
    w = create();
  } else {
    w = current;
    if (w.webContents.isCrashed()) w.webContents.reload();
  }
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
  return w;
}

/**
 * The callback for a window's `closed` and `render-process-gone` events: calls `gone` (with no arguments) only while
 * `w` is still the current window when the event runs, so the late events of a replaced window never end a newer offer.
 */
export function goneIfCurrent<W>(current: () => W | null, w: W, gone: () => void): (...ignored: unknown[]) => void {
  return () => {
    if (current() === w) gone();
  };
}
