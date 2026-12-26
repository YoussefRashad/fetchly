import { describe, expect, it, vi } from 'vitest';
import { createHandlers, ipcHandler, type HandlerDeps } from '../src/main/ipc';
import type { DockMode, FetchlyApi } from '../src/shared/types';
import { makeSettings } from './helpers';

function frame() {
  return { isDestroyed: () => false, detached: false };
}
function windowFake() {
  return { isDestroyed: () => false, webContents: { mainFrame: frame(), isDestroyed: () => false, isCrashed: () => false } };
}

it('returns null for rejected previewProbe senders and only calls through for the current main frame', () => {
  const win = windowFake();
  const sender = win.webContents;
  const event = { sender, senderFrame: sender.mainFrame };
  const handler = vi.fn(() => ({ title: 'preview' }));
  const preview = ipcHandler('previewProbe', handler, () => win);
  expect(ipcHandler('previewProbe', handler, () => null)(event)).toBeNull();
  expect(ipcHandler('previewProbe', handler, () => { throw new Error(); })(event)).toBeNull();
  expect(preview({ ...event, sender: {} })).toBeNull();
  expect(preview({ ...event, senderFrame: frame() })).toBeNull();
  expect(handler).not.toHaveBeenCalled();
  expect(preview(event, 'id')).toEqual({ title: 'preview' });
  expect(handler).toHaveBeenCalledExactlyOnceWith('id');
});

it.each(['retryFailed', 'reviewRecovery'])('%s accepts no arguments and only the current main frame', name => {
  const win = windowFake();
  const sender = win.webContents;
  const event = { sender, senderFrame: sender.mainFrame };
  const handler = vi.fn(() => 'accepted');
  const invoke = ipcHandler(name, handler, () => win);
  const bad = { ok: false, code: 'badRequest' };
  expect(invoke({ ...event, sender: {} })).toMatchObject(bad);
  expect(invoke({ ...event, senderFrame: frame() })).toMatchObject(bad);
  expect(invoke(event, undefined)).toMatchObject(bad);
  expect(handler).not.toHaveBeenCalled();
  expect(invoke(event)).toBe('accepted');
  expect(handler).toHaveBeenCalledExactlyOnceWith();
});

// Subscribe callbacks do not cross ipcMain.handle. Every Dock invocation does.
type DockCalls = {
  [K in keyof FetchlyApi as Lowercase<K> extends `${string}dock${string}`
    ? ReturnType<FetchlyApi[K]> extends Promise<unknown> ? K : never
    : never]: Parameters<FetchlyApi[K]>
};
const dockCalls: DockCalls = { dockPlayback: ['item'], getDock: [], setDock: ['compact', 5], setDockSpeed: [5120] };

describe.each(Object.keys(dockCalls))('%s registration', (name) => {
  it('requires the live window and main frame at invocation, before passing any arguments', async () => {
    let current = windowFake();
    const sender = current.webContents;
    const event = { sender, senderFrame: sender.mainFrame };
    const fn = vi.fn();
    const invoke = ipcHandler(name, fn, () => current);
    const bad = { ok: false, code: 'badRequest' };
    expect(await invoke({ ...event, senderFrame: null })).toMatchObject(bad);
    expect(await invoke({ ...event, senderFrame: frame() })).toMatchObject(bad);
    expect(await invoke({ ...event, sender: windowFake().webContents })).toMatchObject(bad);
    sender.mainFrame.detached = true;
    expect(await invoke(event)).toMatchObject(bad);
    sender.mainFrame = frame();
    event.senderFrame.detached = false;
    expect(await invoke(event)).toMatchObject(bad);
    current = windowFake();
    expect(await invoke({ sender, senderFrame: sender.mainFrame })).toMatchObject(bad);
    const live = { sender: current.webContents, senderFrame: current.webContents.mainFrame };
    current.isDestroyed = () => true;
    expect(await invoke(live)).toMatchObject(bad);
    current.isDestroyed = () => false;
    current.webContents.isCrashed = () => true;
    expect(await invoke(live)).toMatchObject(bad);
    current.webContents.isCrashed = () => false;
    expect(fn).not.toHaveBeenCalled();
    await invoke(live, 'compact', 4);
    expect(fn).toHaveBeenCalledExactlyOnceWith('compact', 4);
  });
});

it.each(['resetDock', 'dockMove'])('guards future %s invocations before dispatch', async name => {
  const invoke = ipcHandler(name, () => 'dispatched', () => null);
  expect(await invoke({ sender: {}, senderFrame: null })).toMatchObject({ ok: false, code: 'badRequest' });
});

it('preload exposes typed calls, strips the event and unsubscribes the same listener', async () => {
  const expose = vi.fn();
  const ipcRenderer = { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() };
  vi.doMock('electron', () => ({ contextBridge: { exposeInMainWorld: expose }, ipcRenderer }));
  try {
    await import('../src/preload/index');
    const api: FetchlyApi = expose.mock.calls[0]![1];
    expect(expose).toHaveBeenCalledWith('fetchly', api);
    for (const name of Object.keys(dockCalls) as (keyof DockCalls)[]) {
      await Reflect.apply(api[name], api, dockCalls[name]);
      expect(ipcRenderer.invoke).toHaveBeenLastCalledWith(`fetchly:${name}`, ...dockCalls[name]);
    }
    expect(ipcRenderer.invoke).toHaveBeenCalledTimes(Object.keys(dockCalls).length);
    await api.retryFailed();
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('fetchly:retryFailed');
    await api.reviewRecovery();
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('fetchly:reviewRecovery');
    const changed = vi.fn();
    const stop = api.onDock(changed);
    const listener = ipcRenderer.on.mock.calls[0]![1];
    const state = { mode: 'compact', revision: 6 };
    listener({}, state);
    expect(changed).toHaveBeenCalledExactlyOnceWith(state);
    stop();
    expect(ipcRenderer.removeListener).toHaveBeenCalledExactlyOnceWith('fetchly:dock', listener);
  } finally {
    vi.doUnmock('electron');
  }
});

it('plays by job id only while expanded and allows cleanup after restore', async () => {
  let mode: DockMode = 'full';
  const playback = { open: vi.fn(async () => 'fetchly-video://local/fixture'), clear: vi.fn() };
  const dock = { state: () => ({ mode, revision: 7 }) };
  const h = createHandlers({ dock, playback, getSettings: () => makeSettings() } as unknown as HandlerDeps);
  const rejected = { ok: false, code: 'badRequest' };
  expect(await h.dockPlayback('job-1')).toMatchObject(rejected);
  mode = 'expanded';
  for (const args of [[], [''], [undefined], [1], [false], [{}], ['a/b'], ['file:///fake'], ['id', null], ['x'.repeat(129)]]) {
    expect(await h.dockPlayback(...args)).toMatchObject(rejected);
  }
  expect(playback.open).not.toHaveBeenCalled();
  expect(await h.dockPlayback('job-1')).toEqual({ ok: true, value: 'fetchly-video://local/fixture' });
  expect(playback.open).toHaveBeenCalledExactlyOnceWith('job-1');
  playback.open.mockRejectedValueOnce(new Error('private fixture'));
  expect(await h.dockPlayback('job-2')).toMatchObject(rejected);
  mode = 'compact';
  expect(await h.dockPlayback(null)).toEqual({ ok: true, value: null });
  expect(playback.clear).toHaveBeenCalledTimes(1);
  expect(await h.dockPlayback('job-1')).toMatchObject(rejected);
});

it('leaves existing handler signatures alone', async () => {
  const fn = vi.fn();
  await ipcHandler('job', fn, () => null)({ sender: {}, senderFrame: null }, 'id', 'pause');
  expect(fn).toHaveBeenCalledExactlyOnceWith('id', 'pause');
});

it('checks arity, mode and revision before handing off to native code', async () => {
  const state = { mode: 'full', revision: 4 } as const;
  const dock = { state: () => state, request: vi.fn((mode: DockMode, revision: number) => revision === 4 ? { mode, revision: 5 } : null) };
  const h = createHandlers({ dock, getSettings: () => makeSettings() } as unknown as HandlerDeps);
  expect(await h.getDock()).toEqual({ ok: true, value: state });
  expect(await h.getDock(undefined)).toMatchObject({ ok: false });
  for (const args of [[], ['compact'], ['full', 4, true], ['mini', 4], ['expanded', '4'], [4, 4],
    [{ mode: 'compact' }, 4], ['compact', -1], ['expanded', 4.1], ['compact', NaN], ['expanded', Infinity]]) {
    expect(await h.setDock(...args)).toMatchObject({ ok: false, code: 'badRequest' });
  }
  expect(dock.request).not.toHaveBeenCalled();
  expect(await h.setDock('expanded', 3)).toMatchObject({ ok: false });
  expect(await h.setDock('compact', 4)).toEqual({ ok: true, value: { mode: 'compact', revision: 5 } });
});
