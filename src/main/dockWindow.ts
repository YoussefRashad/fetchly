import type { BrowserWindow, Rectangle } from 'electron';
import type { DockMode, DockState } from '../shared/types';

type Window = Pick<BrowserWindow,
  'isDestroyed' | 'isMinimized' | 'restore' | 'isMaximized' | 'maximize' | 'unmaximize' |
  'getMinimumSize' | 'setMinimumSize' | 'isResizable' | 'setResizable' | 'isMaximizable' | 'setMaximizable' |
  'isAlwaysOnTop' | 'setAlwaysOnTop' | 'getNormalBounds' | 'getBounds' | 'setBounds' | 'getContentSize' | 'setContentSize'
>;

function capture(w: Window) {
  return {
    w, bounds: w.getNormalBounds(), maximized: w.isMaximized(),
    minimum: w.getMinimumSize(), resizable: w.isResizable(),
    maximizable: w.isMaximizable(), top: w.isAlwaysOnTop(),
  };
}

const sizes = { compact: [320, 94], expanded: [424, 416] } as const;
const clamp = (start: number, size: number, origin: number, span: number) =>
  Math.max(origin, Math.min(start, origin + span - size));

function inside(bounds: Rectangle, area: Rectangle): boolean {
  return bounds.x >= area.x && bounds.y >= area.y &&
    bounds.x + bounds.width <= area.x + area.width && bounds.y + bounds.height <= area.y + area.height;
}

/** Keep the nearer edge fixed on each axis, including on displays to the left of the primary. */
function anchor(start: number, before: number, after: number, origin: number, span: number): number {
  const nearStart = start - origin <= origin + span - start - before;
  return clamp(nearStart ? start : start + before - after, after, origin, span);
}

// A fractional display can skip a DIP. Prefer exact content, otherwise allow
// up to two extra DIPs so none of the controls are clipped.
function fits(actual: number | undefined, target: number) {
  return actual !== undefined && actual >= target && actual <= target + 2;
}

// Windows can round both frame edges outwards when converting DIPs to pixels.
// Correct the requested size, not the rounded measurement. Stop if the OS clamps it.
function sizeWindow(w: Window, bounds: Rectangle, content?: readonly [number, number]): Rectangle {
  let request = bounds;
  let applied = bounds;
  const [targetWidth, targetHeight] = content ?? [bounds.width, bounds.height];
  let fittingWidth: number | undefined;
  let fittingHeight: number | undefined;
  for (let pass = 0; pass < 3; pass++) {
    w.setBounds(request);
    applied = request;
    const measured = w.getBounds();
    const [width, height] = content ? w.getContentSize() : [measured.width, measured.height];
    const dx = targetWidth - width!;
    const dy = targetHeight - height!;
    if (!dx && !dy) return applied;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) break;
    if (fits(width, targetWidth)) fittingWidth = request.width;
    if (fits(height, targetHeight)) fittingHeight = request.height;
    request = { ...request, width: request.width + dx, height: request.height + dy };
  }
  if (content && fittingWidth !== undefined && fittingHeight !== undefined) {
    applied = { ...bounds, width: fittingWidth, height: fittingHeight };
    w.setBounds(applied);
  }
  return applied;
}

function place(w: Window, mode: Exclude<DockMode, 'full'>, area: Rectangle, from: Rectangle): void {
  const [width, height] = sizes[mode];
  w.setResizable(true);
  w.setMinimumSize(0, 0);
  w.setMaximizable(false);
  if (!w.isAlwaysOnTop()) w.setAlwaysOnTop(true);
  // The first call can leave the Windows z-order unchanged on a newly shown window.
  if (!w.isAlwaysOnTop()) {
    w.setAlwaysOnTop(false);
    w.setAlwaysOnTop(true);
  }
  if (!w.isAlwaysOnTop()) throw new Error('Dock cannot stay on top');
  w.setContentSize(width, height);
  w.setResizable(false);
  // Measure the real frame after the style change, not a hardcoded Windows title bar.
  const outer = w.getBounds();
  const [cw, ch] = w.getContentSize();
  const widthOuter = outer.width + width - cw!;
  const heightOuter = outer.height + height - ch!;
  if (widthOuter > area.width || heightOuter > area.height) throw new Error('Dock does not fit');
  let request = sizeWindow(w, {
    x: anchor(from.x, from.width, widthOuter, area.x, area.width),
    y: anchor(from.y, from.height, heightOuter, area.y, area.height),
    width: widthOuter, height: heightOuter,
  }, sizes[mode]);
  // Re-anchor the measured frame. Reusing the successful size request avoids
  // applying fractional rounding twice when moving the window.
  let measured = w.getBounds();
  for (let pass = 0; pass < 2; pass++) {
    if (measured.width > area.width || measured.height > area.height) throw new Error('Dock does not fit');
    // If the exact origin is unavailable, accept the nearest visible position.
    const x = pass === 0 ? anchor(from.x, from.width, measured.width, area.x, area.width)
      : clamp(measured.x, measured.width, area.x, area.width);
    const y = pass === 0 ? anchor(from.y, from.height, measured.height, area.y, area.height)
      : clamp(measured.y, measured.height, area.y, area.height);
    const dx = x - measured.x;
    const dy = y - measured.y;
    if (!dx && !dy) break;
    request = { ...request, x: request.x + dx, y: request.y + dy };
    w.setBounds(request);
    measured = w.getBounds();
  }
  if (!inside(measured, area)) throw new Error('Dock does not fit');
  const [actualWidth, actualHeight] = w.getContentSize();
  if (!fits(actualWidth, width) || !fits(actualHeight, height)) throw new Error('Dock size unavailable');
}

export function createDockWindow(
  current: () => Window | null,
  workArea: (bounds: Rectangle) => Rectangle,
  publish: (state: DockState) => void,
) {
  let state: DockState = { mode: 'full', revision: 0 };
  let saved: ReturnType<typeof capture> | null = null;
  let busy = false;
  let recoveryPending = false;

  function update(mode: DockMode): DockState {
    state = { mode, revision: state.revision + 1 };
    try {
      publish(state);
    } catch {
      // A crashed or navigating renderer will read the authoritative state at mount.
    }
    return state;
  }

  function restore(): DockState | null {
    const original = saved;
    saved = null;
    if (original && original.w === current() && !original.w.isDestroyed()) {
      const { w, bounds, minimum, resizable, maximizable, top, maximized } = original;
      // One native failure must not skip the rest of the escape path.
      function attempt(action: () => void): void {
        try {
          action();
        } catch {
          // Retain the snapshot for the next explicit Open, never a timed retry.
          saved = original;
        }
      }
      attempt(() => { if (w.isMinimized()) w.restore(); });
      attempt(() => { if (w.isMaximized()) w.unmaximize(); });
      attempt(() => w.setResizable(true));
      attempt(() => w.setMinimumSize(minimum[0]!, minimum[1]!));
      attempt(() => w.setAlwaysOnTop(top));
      let target = bounds;
      attempt(() => {
        const area = workArea(bounds);
        const width = Math.max(minimum[0]!, Math.min(bounds.width, area.width));
        const height = Math.max(minimum[1]!, Math.min(bounds.height, area.height));
        target = {
          x: clamp(bounds.x, width, area.x, area.width),
          y: clamp(bounds.y, height, area.y, area.height),
          width, height,
        };
      });
      attempt(() => sizeWindow(w, target));
      attempt(() => w.setResizable(resizable));
      attempt(() => w.setMaximizable(maximizable));
      if (maximized) attempt(() => w.maximize());
    }
    const next = update('full');
    return saved ? null : next;
  }

  // BrowserWindow mutations are synchronous on Windows. A nested recovery (e.g. renderer
  // loss during a native event) wins over the in-flight request before it can return.
  function transition(mode: DockMode): DockState | null {
    busy = true;
    try {
      const w = current();
      if (mode === 'full' || !w || w.isDestroyed() || (saved && saved.w !== w)) return restore();
      if (w.isMinimized()) {
        // Both hover timers can fire after minimize. Only an explicit Open restores Dock.
        if (state.mode !== 'full') return state;
        w.restore();
      }
      saved ??= capture(w);
      if (w.isMaximized()) w.unmaximize();
      const from = w.getBounds();
      place(w, mode, workArea(from), from);
      if (recoveryPending || w !== current() || w.isDestroyed()) return restore();
      return update(mode);
    } catch {
      restore();
      return null;
    } finally {
      recoveryPending = false;
      busy = false;
    }
  }

  function displayChanged(): void {
    if (busy || state.mode === 'full') return;
    const w = current();
    // Changing displays must not pull a minimized window into the foreground.
    if (w && !w.isDestroyed() && w.isMinimized()) return;
    transition(state.mode);
  }

  return {
    state: () => state,
    request(mode: DockMode, revision: number): DockState | null {
      if (busy || revision !== state.revision) return null;
      return mode === state.mode && !(mode === 'full' && saved) ? state : transition(mode);
    },
    recover(): void {
      if (busy) recoveryPending = true;
      else transition('full');
    },
    displayChanged,
    checkPosition(): void {
      // A user drag can cross to a differently scaled display without changing the
      // display configuration. Ignore programmatic moves already in bounds.
      if (busy || state.mode === 'full') return;
      const w = current();
      if (!w || w.isDestroyed() || w.isMinimized()) return;
      try {
        const bounds = w.getBounds();
        const area = workArea(bounds);
        const [cw, ch] = w.getContentSize();
        const [expectedWidth, expectedHeight] = sizes[state.mode];
        if (!fits(cw, expectedWidth) || !fits(ch, expectedHeight) || !inside(bounds, area)) displayChanged();
      } catch {
        transition('full');
      }
    },
  };
}
