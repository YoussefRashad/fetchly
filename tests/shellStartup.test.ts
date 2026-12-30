import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { shellStrings } from '../src/main/shellStrings';

it.each([
  ['drains pending work on Quit after renderer failure', 'renderer'],
  ['drains pending work on Quit after tray failure', 'tray'],
  ['drains pending work on Quit after startup', 'none'],
  ['ends aria2 on Quit while the queue still waits for it', 'aria2'],
  ['denies new windows even if Windows rejects the external releases link', 'link'],
] as const)('%s', async (_description, failure) => {
  vi.resetModules();
  const dir = mkdtempSync(join(tmpdir(), 'fetchly-shell-'));
  const lang = failure === 'renderer' ? 'ar' : 'en';
  const showErrorBox = vi.fn();
  const stop = vi.fn(async () => {});
  const exit = vi.fn();
  const engineStart = vi.fn();
  const pendingQueue = Promise.withResolvers<void>();
  const daemonStop = vi.fn<(graceMs?: number) => Promise<void>>(async () => { pendingQueue.resolve(); });
  const pendingUpdate = Promise.withResolvers<void>();
  const pendingStart = Promise.withResolvers<void>();
  let boot!: () => Promise<void>;
  let openWindow!: (details: { url: string }) => { action: string };
  const opened: string[] = [];
  async function openExternal(url: string): Promise<void> {
    opened.push(url);
    throw new Error('no browser available');
  }
  let beforeQuit!: (event: { preventDefault(): void }) => void;
  const preventDefault = vi.fn();
  const quit = vi.fn(() => beforeQuit({ preventDefault }));
  const load = () => {
    const ready = failure === 'renderer' ? Promise.reject(new Error('private diagnostic')) : Promise.resolve();
    void ready.catch(() => undefined);
    return ready;
  };
  vi.doMock('electron', () => ({
    app: {
      setAppUserModelId: vi.fn(), requestSingleInstanceLock: () => true, getPath: () => dir,
      getVersion: () => '1.0.0', getLocale: () => lang, quit, exit,
      whenReady: () => ({ then: (fn: typeof boot) => { boot = fn; } }),
      on: (name: string, fn: typeof beforeQuit) => { if (name === 'before-quit') beforeQuit = fn; },
    },
    shell: { openExternal },
    BrowserWindow: class {
      webContents = {
        on: vi.fn(), send: vi.fn(),
        setWindowOpenHandler: (handler: typeof openWindow) => { openWindow = handler; },
      };
      isMinimized = () => false;
      isDestroyed = () => false;
      loadFile = load;
      loadURL = load;
      on = vi.fn();
      show = vi.fn();
      focus = vi.fn();
    },
    Tray: class {
      constructor() { if (failure === 'tray') throw new Error('private diagnostic'); }
      setToolTip = vi.fn();
      setContextMenu = vi.fn();
      on = vi.fn();
    },
    Menu: { buildFromTemplate: vi.fn() },
    nativeTheme: { on: vi.fn() }, screen: { on: vi.fn() }, dialog: { showErrorBox },
    ipcMain: { handle: vi.fn() }, powerMonitor: { on: vi.fn(), removeListener: vi.fn() },
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  }));
  vi.doMock('../src/main/server/server', async original => ({
    ...await original<typeof import('../src/main/server/server')>(), start: async () => ({ stop }),
  }));
  vi.doMock('../src/main/portableUpdates', () => ({ portableUpdates: () => ({ shutdown: () => pendingUpdate.promise }) }));
  vi.doMock('../src/main/engineHost', () => ({
    EngineHost: class {
      start = engineStart;
      stopStarting = () => pendingStart.promise;
      queue = () => failure === 'aria2' ? { shutdown: () => pendingQueue.promise } : null;
      daemon = () => failure === 'aria2' ? { stop: daemonStop } : null;
    },
  }));
  vi.useFakeTimers();
  try {
    await import('../src/main/index');
    await boot();
    if (failure === 'link') {
      const url = 'https://github.com/YoussefRashad/fetchly/releases';
      expect(openWindow({ url: 'file:///untrusted.exe' })).toEqual({ action: 'deny' });
      expect(openWindow({ url })).toEqual({ action: 'deny' });
      expect(opened).toEqual([url]);
      // Let Vitest surface any unhandled rejection before this case finishes.
      await vi.advanceTimersByTimeAsync(1);
      expect(quit).not.toHaveBeenCalled();
      return;
    }
    if (failure === 'aria2') {
      pendingUpdate.resolve();
      pendingStart.resolve();
      quit();
      await vi.advanceTimersByTimeAsync(3499);
      expect(daemonStop).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2);
      // One second at most to answer, and nothing after the exit: the last call ends it at once.
      const [grace, last] = daemonStop.mock.calls.map(([ms]) => ms);
      expect(grace).toBeGreaterThan(1000);
      expect(grace).toBeLessThanOrEqual(1250);
      expect(last).toBe(0);
      expect(daemonStop.mock.invocationCallOrder.at(-1)).toBeLessThan(exit.mock.invocationCallOrder[0]!);
      expect(exit).toHaveBeenCalledExactlyOnceWith(0);
      return;
    }
    if (failure === 'none') {
      expect(showErrorBox).not.toHaveBeenCalled();
      expect(engineStart).toHaveBeenCalledOnce();
      quit();
      quit();
      expect(stop).toHaveBeenCalledOnce();
      expect(preventDefault).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(4999);
      expect(exit).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(exit).toHaveBeenCalledExactlyOnceWith(0);
      return;
    }
    expect(showErrorBox).toHaveBeenCalledExactlyOnceWith('Fetchly', shellStrings(lang).startupFailed);
    expect(engineStart).not.toHaveBeenCalled();
    expect(quit).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(preventDefault).toHaveBeenCalledOnce();
    (failure === 'tray' ? pendingStart : pendingUpdate).resolve();
    await vi.advanceTimersByTimeAsync(1);
    expect(exit).not.toHaveBeenCalled();
    pendingUpdate.resolve();
    pendingStart.resolve();
    await vi.advanceTimersByTimeAsync(1);
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  } finally {
    vi.useRealTimers();
    vi.doUnmock('electron');
    vi.doUnmock('../src/main/server/server');
    vi.doUnmock('../src/main/engineHost');
    vi.doUnmock('../src/main/portableUpdates');
    rmSync(dir, { recursive: true, force: true });
  }
});
