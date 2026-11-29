// A3b-2 (A3b review run 3, BLOCKING; plan 4.3): a renderer crash must not disable hand-off delivery until restart.
//
// The bug: `webContents` emits `render-process-gone`; the window object lives on, `win` still points at it, and showWindow() in
// src/main/index.ts only makes a window when `win` is missing or destroyed. So an offer that becomes ready after a crash is shown in a
// dead renderer: nothing mounts, nothing calls handoffTake, and the offer ends `app_unresponsive` at its 10 s deadline, offer after offer.
// index.ts is Electron composition and has no unit tests, so the decision moves into a small pure module that takes a window-like
// object; the spec drives it with fakes that behave as Electron does (a destroyed window throws on every use except isDestroyed()).
//
// Recovery, by case: no window or a destroyed one -> a NEW window (create()); a crashed window that is still alive -> the SAME window,
// reloaded, so its renderer is made again and mounts (App calls handoffTake on mount, X5/X8); a healthy one is only shown. Reload is
// chosen over replacing a crashed window because destroying the old window would emit `closed` and end the offer that is waiting for the
// new renderer (windowGone() on a `ready` slot is `app_unresponsive`).
//
// TEST CONTRACT (the review fixes the behaviour, not the shapes; the specs fix these, the implementation matches them):
//   src/main/windowRecovery.ts   no Electron import (the spec runs in plain Node); BrowserWindow satisfies RecoverableWindow.
//     interface RecoverableWindow {
//       isDestroyed(): boolean;
//       isMinimized(): boolean;
//       restore(): void;
//       show(): void;
//       focus(): void;
//       readonly webContents: { isCrashed(): boolean; reload(): void };
//     }
//     showRecovered<W extends RecoverableWindow>(current: W | null, create: () => W): W
//       1. `current` is null or `current.isDestroyed()`: the window to use is `create()`, called exactly once. A destroyed window is used
//          for nothing but isDestroyed() (Electron throws on any other member, `webContents` included). The window `create` made is not
//          reloaded (it loads itself).
//       2. Otherwise the window to use is `current` and `create` is not called. If `current.webContents.isCrashed()` it is reloaded:
//          `current.webContents.reload()`, once per call, with no memory between calls (a window still crashed at the next call is reloaded
//          again).
//       3. Then, on the window to use: `restore()` if `isMinimized()`, then `show()`, then `focus()`, each once. `reload()` comes before
//          `show()`; `restore()` comes before `show()`; `show()` comes before `focus()`. A window that is not minimized is not restored.
//       4. The window to use is returned (the same object as `current` in case 2, so identity is kept for the `closed` hook).
//     goneIfCurrent<W>(current: () => W | null, w: W, gone: () => void): (...ignored: unknown[]) => void
//       The callback for a window's `closed` and `render-process-gone` events. When it runs, `gone()` is called, with no arguments (the
//       event arguments are ignored), if and only if `current() === w` at that moment. It reads `current()` when it runs, not when it is
//       made, and it can run any number of times. So the callbacks of a window that has been replaced never end a newer offer.
//   src/main/index.ts   showWindow() is `win = showRecovered(win, createWindow)` (or equivalent); the two hooks that call
//                       handoff.windowGone() are made with goneIfCurrent(() => win, w, ...). The last block checks this by reading the source.
//
// Manual checklist rows the docs lane must add (docs/manual-checklist-*.md, with the A3 browser rows):
//   - Renderer killed, window visible: end the app's renderer process (Task Manager, the Fetchly child of type "Renderer"; or DevTools
//     console `process.crash()`). Send a link from the extension. The window reloads, the hand-off dialog appears within 10 s, and the
//     extension sees `opened`.
//   - Renderer killed, window hidden to the tray (closed with its X): the same; the window comes back and shows the dialog.
//   - Renderer killed while a hand-off dialog is showing: that hand-off ends (the extension already had `opened`); a second link then
//     brings the window back to a working renderer and shows its dialog.
//   - Renderer killed while the probe is still running (a slow link): the probe goes on; when it is ready the window is reloaded and shows
//     the dialog, with no second window and no `app_unresponsive`.
//   - After any of these there is one Fetchly window, and quitting from the tray menu still ends the app.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { goneIfCurrent, showRecovered, type RecoverableWindow } from '../src/main/windowRecovery';

interface Fake extends RecoverableWindow {
  readonly name: string;
  /** Every member that was used, in order. */
  readonly calls: string[];
  destroyed: boolean;
  minimized: boolean;
  crashed: boolean;
  /** Whether reload() makes the renderer alive again. */
  heals: boolean;
}

/** A window that behaves as Electron's: a destroyed one throws on everything but isDestroyed(). */
function fakeWindow(name: string, over: Partial<Pick<Fake, 'destroyed' | 'minimized' | 'crashed' | 'heals'>> = {}): Fake {
  const calls: string[] = [];
  const w: Fake = {
    name,
    calls,
    destroyed: over.destroyed ?? false,
    minimized: over.minimized ?? false,
    crashed: over.crashed ?? false,
    heals: over.heals ?? true,
    isDestroyed: () => {
      calls.push('isDestroyed');
      return w.destroyed;
    },
    isMinimized: () => {
      use('isMinimized');
      return w.minimized;
    },
    restore: () => {
      use('restore');
      w.minimized = false;
    },
    show: () => use('show'),
    focus: () => use('focus'),
    get webContents() {
      if (w.destroyed) throw new Error(`Object has been destroyed (${name}.webContents)`);
      return {
        isCrashed: () => {
          use('isCrashed');
          return w.crashed;
        },
        reload: () => {
          use('reload');
          if (w.heals) w.crashed = false;
        },
      };
    },
  };
  function use(member: string): void {
    if (w.destroyed) throw new Error(`Object has been destroyed (${name}.${member})`);
    calls.push(member);
  }
  return w;
}

const used = (w: Fake, member: string): number => w.calls.filter((c) => c === member).length;
const at = (w: Fake, member: string): number => w.calls.indexOf(member);
const noWindow = (): Fake => {
  throw new Error('create must not be called');
};

describe('showRecovered: which window, and what is done to it (A3b-2)', () => {
  it('a healthy window is shown and focused only: not created, not reloaded, not restored, and the same window comes back', () => {
    const w = fakeWindow('w');
    const create = vi.fn(noWindow);
    expect(showRecovered(w, create)).toBe(w);
    expect(create).not.toHaveBeenCalled();
    expect(used(w, 'show')).toBe(1);
    expect(used(w, 'focus')).toBe(1);
    expect(used(w, 'reload')).toBe(0);
    expect(used(w, 'restore')).toBe(0);
    expect(at(w, 'show')).toBeLessThan(at(w, 'focus'));
  });

  it('a minimized window is restored before it is shown, once', () => {
    const w = fakeWindow('w', { minimized: true });
    expect(showRecovered(w, noWindow)).toBe(w);
    expect(used(w, 'restore')).toBe(1);
    expect(at(w, 'restore')).toBeLessThan(at(w, 'show'));
    expect(used(w, 'show')).toBe(1);
    expect(used(w, 'focus')).toBe(1);
    expect(used(w, 'reload')).toBe(0);
  });

  it('no window yet: one is created, shown and focused, and returned; nothing is reloaded', () => {
    const made = fakeWindow('made');
    const create = vi.fn(() => made);
    expect(showRecovered(null, create)).toBe(made);
    expect(create).toHaveBeenCalledTimes(1);
    expect(used(made, 'show')).toBe(1);
    expect(used(made, 'focus')).toBe(1);
    expect(used(made, 'reload')).toBe(0);
  });

  it('a destroyed window is replaced: one new window, shown and focused; the destroyed one is asked only isDestroyed (it throws on the rest)', () => {
    const dead = fakeWindow('dead', { destroyed: true });
    const made = fakeWindow('made');
    const create = vi.fn(() => made);
    expect(showRecovered(dead, create)).toBe(made);
    expect(create).toHaveBeenCalledTimes(1);
    expect(dead.calls.filter((c) => c !== 'isDestroyed')).toEqual([]);
    expect(used(made, 'show')).toBe(1);
    expect(used(made, 'focus')).toBe(1);
    expect(used(made, 'reload')).toBe(0);
  });

  it('a destroyed window that had crashed first is replaced, not reloaded', () => {
    const dead = fakeWindow('dead', { destroyed: true, crashed: true });
    const made = fakeWindow('made');
    expect(showRecovered(dead, () => made)).toBe(made);
    expect(dead.calls.filter((c) => c !== 'isDestroyed')).toEqual([]);
  });

  it('a crashed window that is still alive is reloaded, not replaced, and then shown and focused: the renderer is made again', () => {
    const w = fakeWindow('w', { crashed: true });
    const create = vi.fn(noWindow);
    expect(showRecovered(w, create)).toBe(w);
    expect(create).not.toHaveBeenCalled();
    expect(used(w, 'reload')).toBe(1);
    expect(used(w, 'show')).toBe(1);
    expect(used(w, 'focus')).toBe(1);
    expect(at(w, 'reload')).toBeLessThan(at(w, 'show'));
    expect(at(w, 'show')).toBeLessThan(at(w, 'focus'));
    expect(w.crashed).toBe(false);
  });

  it('a crashed and minimized window is reloaded, restored, shown and focused', () => {
    const w = fakeWindow('w', { crashed: true, minimized: true });
    expect(showRecovered(w, noWindow)).toBe(w);
    expect(used(w, 'reload')).toBe(1);
    expect(used(w, 'restore')).toBe(1);
    expect(used(w, 'show')).toBe(1);
    expect(used(w, 'focus')).toBe(1);
    expect(at(w, 'reload')).toBeLessThan(at(w, 'show'));
    expect(at(w, 'restore')).toBeLessThan(at(w, 'show'));
    expect(at(w, 'show')).toBeLessThan(at(w, 'focus'));
  });

  it('after the reload the window is healthy: the next call only shows it', () => {
    const w = fakeWindow('w', { crashed: true });
    showRecovered(w, noWindow);
    const before = used(w, 'reload');
    showRecovered(w, noWindow);
    expect(used(w, 'reload')).toBe(before);
    expect(used(w, 'show')).toBe(2);
  });

  it('a window that is still crashed at the next call is reloaded again: no memory between calls, so a failed reload is retried', () => {
    const w = fakeWindow('w', { crashed: true, heals: false });
    showRecovered(w, noWindow);
    showRecovered(w, noWindow);
    expect(used(w, 'reload')).toBe(2);
    expect(used(w, 'show')).toBe(2);
  });

  it('a live window is never replaced, however it looks: create is not called for a crashed, minimized or healthy one', () => {
    const create = vi.fn(noWindow);
    for (const over of [{}, { crashed: true }, { minimized: true }, { crashed: true, minimized: true }]) showRecovered(fakeWindow('w', over), create);
    expect(create).not.toHaveBeenCalled();
  });

  it('a destroyed window is not asked about its renderer first: isDestroyed decides before webContents is touched', () => {
    const dead = fakeWindow('dead', { destroyed: true });
    expect(() => showRecovered(dead, () => fakeWindow('made'))).not.toThrow();
  });
});

describe('goneIfCurrent: a window\'s callbacks end the offer only while it is the current window (A3b-2)', () => {
  it('calls gone, once per run, with no arguments, while the window is the current one', () => {
    const w = fakeWindow('w');
    const gone = vi.fn();
    const cb = goneIfCurrent(() => w, w, gone);
    expect(gone).not.toHaveBeenCalled(); // making the callback calls nothing
    cb();
    expect(gone).toHaveBeenCalledTimes(1);
    expect(gone).toHaveBeenLastCalledWith();
    cb();
    expect(gone).toHaveBeenCalledTimes(2);
  });

  it('ignores the arguments of the event: Electron passes the event and the details', () => {
    const w = fakeWindow('w');
    const gone = vi.fn();
    goneIfCurrent(() => w, w, gone)({ preventDefault() {} }, { reason: 'crashed', exitCode: 1 });
    expect(gone).toHaveBeenCalledTimes(1);
    expect(gone).toHaveBeenLastCalledWith();
  });

  it('does nothing when another window is current, or none is', () => {
    const w = fakeWindow('w');
    const other = fakeWindow('other');
    const gone = vi.fn();
    goneIfCurrent(() => other, w, gone)();
    goneIfCurrent(() => null, w, gone)();
    expect(gone).not.toHaveBeenCalled();
  });

  it('reads the current window when it runs, not when it was made', () => {
    const w1 = fakeWindow('w1');
    const w2 = fakeWindow('w2');
    let current: Fake | null = null;
    const gone = vi.fn();
    const cb1 = goneIfCurrent(() => current, w1, gone);
    const cb2 = goneIfCurrent(() => current, w2, gone);
    cb1(); // nothing is current yet
    expect(gone).not.toHaveBeenCalled();
    current = w1;
    cb1();
    expect(gone).toHaveBeenCalledTimes(1);
    cb2();
    expect(gone).toHaveBeenCalledTimes(1);
    current = w2;
    cb1(); // w1 was replaced: its callback is now silent
    expect(gone).toHaveBeenCalledTimes(1);
    cb2();
    expect(gone).toHaveBeenCalledTimes(2);
  });

  it('compares by identity: an equal-looking window is another window', () => {
    const w = fakeWindow('same');
    const twin = fakeWindow('same');
    const gone = vi.fn();
    goneIfCurrent(() => twin, w, gone)();
    expect(gone).not.toHaveBeenCalled();
  });
});

describe('the two together, as index.ts wires them (A3b-2)', () => {
  /** createWindow() and showWindow() of index.ts over the fakes: each new window's hooks are made with goneIfCurrent. */
  function rig() {
    const state: { win: Fake | null } = { win: null };
    const windows: Fake[] = [];
    const hooks = new Map<Fake, { closed: (...a: unknown[]) => void; renderProcessGone: (...a: unknown[]) => void }>();
    const gone = vi.fn();
    const create = (): Fake => {
      const w = fakeWindow(`w${windows.length + 1}`);
      windows.push(w);
      hooks.set(w, { closed: goneIfCurrent(() => state.win, w, gone), renderProcessGone: goneIfCurrent(() => state.win, w, gone) });
      return w;
    };
    const showWindow = (): void => {
      state.win = showRecovered(state.win, create);
    };
    return { state, windows, hooks, gone, showWindow };
  }

  it('the review\'s sequence: the renderer crashes, the slot is told, and the next offer\'s showWindow gets a renderer that mounts', () => {
    const r = rig();
    r.showWindow();
    const w = r.windows[0];
    if (!w) throw new Error('no window');
    w.crashed = true; // render-process-gone
    r.hooks.get(w)?.renderProcessGone({}, { reason: 'crashed' });
    expect(r.gone).toHaveBeenCalledTimes(1); // the slot ends, as before
    r.showWindow(); // an offer became ready
    expect(r.windows).toHaveLength(1); // the same window...
    expect(used(w, 'reload')).toBe(1); // ...with its renderer made again
    expect(w.crashed).toBe(false);
    expect(r.state.win).toBe(w);
  });

  it('a destroyed window is replaced, and its late callbacks never end the offer that is waiting for the new one', () => {
    const r = rig();
    r.showWindow();
    const old = r.windows[0];
    if (!old) throw new Error('no window');
    old.destroyed = true;
    r.hooks.get(old)?.closed(); // `closed`: the slot ends, as before
    expect(r.gone).toHaveBeenCalledTimes(1);
    r.showWindow(); // a new offer needs a window
    const fresh = r.windows[1];
    expect(r.windows).toHaveLength(2);
    expect(r.state.win).toBe(fresh);
    r.hooks.get(old)?.closed(); // late and repeated events of the replaced window
    r.hooks.get(old)?.renderProcessGone({}, { reason: 'killed' });
    expect(r.gone).toHaveBeenCalledTimes(1);
    if (!fresh) throw new Error('no second window');
    r.hooks.get(fresh)?.renderProcessGone({}, { reason: 'crashed' }); // the new window's own events do count
    expect(r.gone).toHaveBeenCalledTimes(2);
  });

  it('the window the app made first is current before any callback can run, so its crash is reported', () => {
    const r = rig();
    r.showWindow();
    const w = r.windows[0];
    if (!w) throw new Error('no window');
    r.hooks.get(w)?.closed();
    expect(r.gone).toHaveBeenCalledTimes(1);
  });
});

describe('index.ts uses the helper (source check)', () => {
  // The renderer-crash path cannot run here: this only proves the composition calls the contract's names.
  const raw = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8').replace(/\r\n/gu, '\n');
  const src = raw.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^[ \t]*\/\/.*$/gmu, '');

  it('imports showRecovered and goneIfCurrent from ./windowRecovery', () => {
    const m = /import\s*\{([^}]*)\}\s*from\s*'\.\/windowRecovery'/u.exec(src);
    const names = (m?.[1] ?? '').split(',').map((n) => n.trim());
    expect(names).toContain('showRecovered');
    expect(names).toContain('goneIfCurrent');
  });

  it('showWindow goes through showRecovered, with no inline "make a window only if destroyed"', () => {
    expect(src).toMatch(/\bshowRecovered\(/u);
    expect(src).not.toMatch(/isDestroyed\(\)\s*\)\s*win\s*=\s*createWindow\(\)/u);
  });

  it('the two hooks that end the hand-off are bound to their window with goneIfCurrent, not wired straight to windowGone', () => {
    expect((src.match(/\bgoneIfCurrent\(/gu) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(src).not.toMatch(/'render-process-gone'\s*,\s*\(\)\s*=>\s*handoff\?\.windowGone\(\)/u);
    expect(src).not.toMatch(/'closed'\s*,\s*\(\)\s*=>\s*handoff\?\.windowGone\(\)/u);
  });
});
