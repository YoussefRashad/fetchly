import type { Rectangle } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { createDockWindow } from '../src/main/dockWindow';
import { goneIfCurrent, showRecovered } from '../src/main/windowRecovery';

const normal = { x: -1200, y: 100, width: 1120, height: 650 };
function setup() {
  let area = { x: -1280, y: 0, width: 1280, height: 900 };
  const w = {
    bounds: { ...normal }, max: false, mini: false, top: false, resize: true, maximizable: true,
    minimum: [720, 480], destroyed: false, frame: 40,
    isDestroyed: () => w.destroyed,
    isMinimized: () => w.mini,
    isMaximized: () => w.max,
    isAlwaysOnTop: () => w.top,
    isResizable: () => w.resize,
    isMaximizable: () => w.maximizable,
    restore: vi.fn(() => { w.mini = false; }),
    maximize: vi.fn(() => { w.max = true; }),
    unmaximize: vi.fn(() => { w.max = false; }),
    getNormalBounds: (): Rectangle => ({ ...w.bounds }),
    getBounds: (): Rectangle => ({ ...w.bounds }),
    getContentSize: (): number[] => [w.bounds.width - 16, w.bounds.height - w.frame],
    getMinimumSize: (): number[] => [...w.minimum],
    setMinimumSize: vi.fn((width: number, height: number) => { w.minimum = [width, height]; }),
    setAlwaysOnTop: vi.fn((value: boolean) => { w.top = value; }),
    setResizable: vi.fn((value: boolean) => { w.resize = value; }),
    setMaximizable: vi.fn((value: boolean) => { w.maximizable = value; }),
    setContentSize: vi.fn((width: number, height: number) => {
      w.bounds = { ...w.bounds, width: width + 16, height: height + w.frame };
    }),
    setBounds: vi.fn((b: Rectangle) => { w.bounds = { ...b }; }),
    focus: vi.fn(),
    show: vi.fn(),
    webContents: { isCrashed: () => false, reload: vi.fn() },
  };
  const publish = vi.fn();
  const dock = createDockWindow(() => w, () => area, publish);
  return { w, dock, publish, display: (next: Rectangle) => { area = next; dock.displayChanged(); } };
}

describe('native Dock', () => {
  it('unmaximizes before shrinking and restores original flags after repeated toggles', () => {
    const { dock, w, publish } = setup();
    w.max = true;
    expect(dock.state()).toEqual({ mode: 'full', revision: 0 });
    expect(dock.request('compact', 0)).toEqual({ mode: 'compact', revision: 1 });
    expect(w.getContentSize()).toEqual([320, 94]);
    expect(w.unmaximize).toHaveBeenCalledBefore(w.setMinimumSize);
    expect(w).toMatchObject({ max: false, resize: false, top: true, maximizable: false });
    w.bounds = { x: -340, y: 756, width: 336, height: 134 };
    expect(dock.request('expanded', 1)).toEqual({ mode: 'expanded', revision: 2 });
    expect(w.bounds).toEqual({ x: -444, y: 434, width: 440, height: 456 });
    expect(dock.request('compact', 2)?.revision).toBe(3);
    expect(w.bounds).toEqual({ x: -340, y: 756, width: 336, height: 134 });
    expect(dock.request('full', 3)?.revision).toBe(4);
    expect(w).toMatchObject({ bounds: normal, minimum: [720, 480], max: true, resize: true, top: false, maximizable: true });
    expect(w.setBounds).toHaveBeenCalledBefore(w.maximize);
    expect(publish).toHaveBeenLastCalledWith({ mode: 'full', revision: 4 });
    expect(w.focus).not.toHaveBeenCalled();
    expect(w.show).not.toHaveBeenCalled();
  });

  it('compensates for a frame that changes when the resize border is removed', () => {
    const { dock, w } = setup();
    w.setResizable.mockImplementation((value) => {
      w.resize = value;
      w.frame = value ? 40 : 36;
    });
    dock.request('compact', 0);
    expect(w.bounds.height).toBe(130);
    expect(w.getContentSize()).toEqual([320, 94]);
    dock.request('expanded', 1);
    expect(w.getContentSize()).toEqual([424, 416]);
  });

  it('reasserts topmost when Windows ignores the first level change', () => {
    const { dock, w } = setup();
    w.setAlwaysOnTop.mockImplementationOnce(() => {});
    expect(dock.request('compact', 0)?.mode).toBe('compact');
    expect(w.top).toBe(true);
    dock.recover();
    expect(w.top).toBe(false);
  });

  it('rolls back when Windows cannot make the window topmost', () => {
    const { dock, w } = setup();
    w.setAlwaysOnTop.mockImplementation(() => {});
    expect(dock.request('expanded', 0)).toBeNull();
    expect(w).toMatchObject({ bounds: normal, resize: true, top: false, minimum: [720, 480] });
  });

  it('compensates for fractional DPI rounding without growing on each restore', () => {
    const { dock, w } = setup();
    w.setBounds.mockImplementation(b => { w.bounds = { ...b, width: b.width + 2, height: b.height + 1 }; });
    for (let cycle = 0; cycle < 3; cycle++) {
      expect(dock.request('compact', dock.state().revision)?.mode).toBe('compact');
      expect(w.getContentSize()).toEqual([320, 94]);
      const previous = dock.state();
      dock.checkPosition();
      expect(dock.state()).toEqual(previous);
      dock.recover();
      expect(w.bounds).toEqual(normal);
    }
  });

  it('uses the next fitting DIP when the display cannot represent the requested height', () => {
    const { dock, w } = setup();
    w.setBounds.mockImplementation(b => {
      w.bounds = { ...b, height: b.height >= 134 ? 135 : 132 };
    });
    expect(dock.request('compact', 0)?.mode).toBe('compact');
    expect(w.getContentSize()).toEqual([320, 95]);
    dock.checkPosition();
    expect(dock.state().revision).toBe(1);
  });

  it('keeps the measured bottom and right edges anchored when DPI skips a size', () => {
    const { dock, w } = setup();
    w.bounds = { x: -1120, y: 250, width: 1120, height: 650 };
    w.setBounds.mockImplementation(b => {
      // Both requested dimensions fall between representable sizes.
      w.bounds = { ...b, width: b.width % 2 ? b.width : b.width + 1, height: b.height % 2 ? b.height : b.height + 1 };
    });
    for (const mode of ['compact', 'expanded', 'compact', 'expanded'] as const) {
      const previous = dock.request(mode, dock.state().revision);
      expect(previous?.mode).toBe(mode);
      expect(w.bounds.x + w.bounds.width).toBe(0);
      expect(w.bounds.y + w.bounds.height).toBe(900);
      for (let i = 0; i < 3; i++) dock.checkPosition();
      expect(dock.state()).toEqual(previous);
    }
  });

  it('recovers full mode if the measured frame is larger than the work area', () => {
    const { dock, w, display } = setup();
    dock.request('compact', 0);
    w.setBounds.mockImplementation(b => {
      w.bounds = { ...b, height: b.height >= 134 ? 135 : 132 };
    });
    display({ x: 0, y: 0, width: 900, height: 134 });
    expect(dock.state().mode).toBe('full');
    expect(w).toMatchObject({ top: false, resize: true, minimum: [720, 480] });
  });

  it('accepts the nearest in-bounds position when both size and origin skip a DIP', () => {
    const { dock, w } = setup();
    w.bounds = { x: -1120, y: 250, width: 1120, height: 650 };
    w.setBounds.mockImplementation(b => {
      w.bounds = { ...b, x: Math.floor(b.x / 2) * 2, width: b.width % 2 ? b.width : b.width + 1, height: b.height + 1 };
    });
    expect(dock.request('compact', 0)).toEqual({ mode: 'compact', revision: 1 });
    expect(w.bounds).toEqual({ x: -338, y: 766, width: 337, height: 134 });
    dock.checkPosition();
    expect(dock.state().revision).toBe(1);
  });

  it('exits Dock when the OS refuses to move its frame inside the work area', () => {
    const { dock, w } = setup();
    w.setBounds.mockImplementation(b => { w.bounds = w.resize ? b : { ...b, y: 767 }; });
    expect(dock.request('compact', 0)).toBeNull();
    expect(w).toMatchObject({ bounds: normal, top: false, resize: true });
    dock.checkPosition();
    expect(dock.state()).toEqual({ mode: 'full', revision: 1 });
  });

  it('gives a forced recovery precedence over an in-flight resize', () => {
    const { dock, w, publish } = setup();
    w.setBounds.mockImplementationOnce((b) => { w.bounds = b; dock.recover(); });
    expect(dock.request('compact', 0)).toEqual({ mode: 'full', revision: 1 });
    expect(publish).toHaveBeenCalledExactlyOnceWith({ mode: 'full', revision: 1 });
    expect(w.bounds).toEqual(normal);
  });

  it('restores a minimized window, retaining custom flags and minimum', () => {
    const { dock, w } = setup();
    Object.assign(w, { mini: true, resize: false, top: true, minimum: [800, 500], maximizable: false });
    dock.request('compact', 0);
    expect(w.restore).toHaveBeenCalledOnce();
    dock.recover();
    expect(w).toMatchObject({ bounds: normal, minimum: [800, 500], top: true, resize: false, maximizable: false });
  });

  it.each(['expanded', 'compact'] as const)('ignores a late resize from %s while minimized and honors Open', mode => {
    const { dock, w } = setup();
    dock.request(mode, 0);
    w.mini = true;
    const target = mode === 'compact' ? 'expanded' : 'compact';
    expect(dock.request(target, 1)).toEqual({ mode, revision: 1 });
    expect(w.mini).toBe(true);
    expect(dock.state()).toEqual({ mode, revision: 1 });
    expect(dock.request('full', 1)).toEqual({ mode: 'full', revision: 2 });
    expect(w).toMatchObject({ bounds: normal, mini: false, top: false });
  });

  it('invalidates outstanding requests on forced return, even from full', () => {
    const { dock, w } = setup();
    dock.recover();
    expect(dock.request('compact', 0)).toBeNull();
    expect(w.setContentSize).not.toHaveBeenCalled();
    dock.request('compact', 1);
    w.mini = true;
    dock.recover();
    expect(dock.request('expanded', 2)).toBeNull();
    expect(w).toMatchObject({ bounds: normal, top: false, mini: false });
  });

  it('recomputes the frame and clamps Dock and restored bounds after monitor removal', () => {
    const { dock, w, display } = setup();
    dock.request('expanded', 0);
    w.frame = 54;
    display({ x: 12, y: 30, width: 980, height: 620 });
    expect(w.getContentSize()).toEqual([424, 416]);
    expect(w.bounds.x).toBe(12);
    dock.recover();
    expect(w.bounds).toEqual({ x: 12, y: 30, width: 980, height: 620 });
  });

  it('returns to full mode when the work area cannot hold the framed Dock', () => {
    const { dock, w, display } = setup();
    dock.request('expanded', 0);
    display({ x: 0, y: 20, width: 930, height: 450 });
    expect(dock.state().mode).toBe('full');
    expect(w).toMatchObject({ minimum: [720, 480], resize: true, top: false, bounds: { x: 0, y: 20 } });
  });

  it('rolls back a partial native failure and rejects a reentrant transition', () => {
    const { dock, w } = setup();
    w.max = true;
    let nested;
    w.setContentSize.mockImplementationOnce(() => {
      nested = dock.request('expanded', 0);
      throw new Error('native');
    });
    expect(dock.request('compact', 0)).toBeNull();
    expect(nested).toBeNull();
    expect(dock.state()).toEqual({ mode: 'full', revision: 1 });
    expect(w).toMatchObject({ bounds: normal, minimum: [720, 480], max: true, resize: true, top: false });
  });

  it('keeps a minimized Dock minimized during a monitor change and refits on restore', () => {
    const { dock, w, display } = setup();
    dock.request('compact', 0);
    w.mini = true;
    display({ x: 40, y: 60, width: 1000, height: 600 });
    expect(w.restore).not.toHaveBeenCalled();
    w.restore();
    dock.checkPosition();
    expect(w.bounds.x).toBe(40);
    const revision = dock.state().revision;
    dock.checkPosition();
    expect(dock.state().revision).toBe(revision);
  });

  it('restores a crashed renderer before showing and ignores events from a replaced window', () => {
    const { dock, w } = setup();
    let current = w;
    const gone = goneIfCurrent(() => current, w, dock.recover);
    dock.request('expanded', 0);
    w.webContents.isCrashed = () => true;
    gone();
    expect(w.bounds).toEqual(normal);
    expect(dock.state()).toEqual({ mode: 'full', revision: 2 });
    showRecovered(w, () => { throw new Error('unexpected replacement'); });
    expect(w.webContents.reload).toHaveBeenCalledOnce();
    current = setup().w;
    gone();
    expect(dock.state().revision).toBe(2);
  });

  it('preserves an escape path and retries the original geometry on the next tray Open after a failed exit', () => {
    const { dock, w } = setup();
    dock.request('compact', 0);
    w.setBounds.mockImplementationOnce(() => { throw new Error('native failure'); });
    expect(dock.request('full', 1)).toBeNull();
    expect(w).toMatchObject({ resize: true, minimum: [720, 480], top: false });
    dock.recover();
    expect(w.bounds).toEqual(normal);
    expect(dock.state().mode).toBe('full');
  });

  it('does not touch a destroyed window while recovering the next full state', () => {
    const { dock, w } = setup();
    dock.request('compact', 0);
    w.destroyed = true;
    w.setBounds.mockClear();
    dock.recover();
    expect(dock.state()).toEqual({ mode: 'full', revision: 2 });
    expect(w.setBounds).not.toHaveBeenCalled();
  });
});
