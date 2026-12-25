import { describe, expect, it, vi } from 'vitest';
import { createMediaTasks, type MediaTaskDeps } from '../src/main/mediaTasks';
import { createHandlers, type HandlerDeps, ipcHandler } from '../src/main/ipc';
import type { MediaRuntime } from '../src/main/mediaExport';
import type { MediaRequest } from '../src/shared/mediaTasks';
import { join, resolve } from 'node:path';

const mocks = vi.hoisted(() => ({ inspect: vi.fn(), export: vi.fn(), mkdir: vi.fn(() => 'made') }));
vi.mock('../src/main/mediaExport', async original => ({
  ...await original<typeof import('../src/main/mediaExport')>(),
  inspectRemoteVideo: mocks.inspect, exportVideo: mocks.export,
}));
vi.mock('../src/main/reservedDir', async original => ({
  ...await original<typeof import('../src/main/reservedDir')>(),
  isFixedDir: () => true, isReservedDir: () => false, touchesAppData: () => false,
  touchesToolDir: () => false, folderIdentity: () => 'dir', makeDownloadDir: mocks.mkdir,
}));
vi.mock('../src/main/workFolder', async original => ({
  ...await original<typeof import('../src/main/workFolder')>(),
  isWorkFolder: () => false, wouldCreateWorkFolder: () => false,
}));

const id = 'media-1';
const url = 'https://example.org/demo.mp4';
const inspect: MediaRequest = { id, action: 'inspectLink', url };
const save: MediaRequest = { id, action: 'remote', url, startMs: 1000, endMs: 3000 };
function session(dir = resolve('.'), reservesPath: (path: string) => boolean = () => false) {
  const release = vi.fn();
  const reserveRemote = vi.fn<MediaTaskDeps['reserveRemote']>(() => ({ release, rateKbps: () => 12.5 }));
  mocks.mkdir.mockClear();
  const progress = vi.fn(() => { throw new Error('window gone'); });
  const deps = {
    ready: () => true, canStart: () => true, shared: (fn: () => Promise<unknown>) => fn(), reserveRemote, progress,
    runtime: { reservesPath }, settings: () => ({ downloadDir: dir, askEveryTime: false }), userData: dir, tmpDir: dir,
  };
  mocks.inspect.mockReset().mockImplementation(async (_url, rt: MediaRuntime) => {
    rt.identify?.('checked');
    return 7000;
  });
  mocks.export.mockReset().mockImplementation(async (_req, rt: MediaRuntime) => {
    rt.identify?.('checked');
    rt.onProgress?.(50);
    return { path: join(dir, 'clip.mp4'), bytes: 456 };
  });
  return { ...createMediaTasks(deps as unknown as MediaTaskDeps), release, reserveRemote, progress };
}

describe('clip session', () => {
  it.each(['', 'subfolder'])('never creates a queued file as a clip folder or ancestor %s', async part => {
    const pending = resolve('missing-queued-file.mp4');
    const s = session(join(pending, part), path => path === pending);
    await s.run(inspect);
    expect(await s.run(save)).toMatchObject({ ok: false, code: 'folder' });
    expect(mocks.mkdir).not.toHaveBeenCalled();
    expect(mocks.export).not.toHaveBeenCalled();
    // Only inspection takes a slot. Folder refusal must happen before acquiring another.
    expect(s.reserveRemote).toHaveBeenCalledOnce();
    expect(s.release).toHaveBeenCalledOnce();
  });

  it('requires a matching inspection and releases its slot even after an exception', async () => {
    const s = session();
    expect(await s.run(save)).toMatchObject({ ok: false, code: 'sourceChanged' });
    expect(await s.run(inspect)).toEqual({ ok: true, durationMs: 7000 });
    expect(s.release).toHaveBeenCalledOnce();
    expect(mocks.inspect.mock.calls[0]?.[1].rateKbps()).toBe(12.5);
    expect(await s.run({ ...save, id: 'other' })).toMatchObject({ ok: false, code: 'sourceChanged' });
    expect(await s.run({ ...save, url: url + '?2' })).toMatchObject({ ok: false, code: 'sourceChanged' });
    mocks.export.mockImplementationOnce(async (_req, rt: MediaRuntime) => rt.identify?.('changed'));
    expect(await s.run(save)).toMatchObject({ ok: false, code: 'sourceChanged' });
    expect(s.release).toHaveBeenCalledTimes(2);
    expect(s.busy()).toBe(false);
  });

  it('survives progress errors and forgets the identity on close and reset', async () => {
    const s = session();
    await s.run(inspect);
    expect(await s.run(save)).toEqual({ ok: true, fileName: 'clip.mp4', bytes: 456, sourceBytes: undefined });
    expect(s.progress).toHaveBeenCalledWith(id, 50);
    expect(s.release).toHaveBeenCalledTimes(2);
    expect(s.busy()).toBe(false);
    await s.run({ id, action: 'forget' });
    expect(await s.run(save)).toMatchObject({ code: 'sourceChanged' });
    await s.run(inspect);
    await s.reset();
    expect(await s.run(save)).toMatchObject({ code: 'sourceChanged' });
  });

  it('refuses a full queue, then releases a cancelled inspection once', async () => {
    const s = session();
    s.reserveRemote.mockReturnValueOnce(null);
    expect(await s.run(inspect)).toEqual({ ok: false, code: 'capacity' });
    expect(mocks.inspect).not.toHaveBeenCalled();
    mocks.inspect.mockImplementationOnce(async (_url, rt: MediaRuntime) => {
      await Promise.resolve(); // Let IPC return before the next renderer command.
      await s.run({ id, action: 'cancel' });
      rt.identify?.('late');
      return 5000;
    });
    expect(await s.run(inspect)).toEqual({ ok: false, code: 'cancelled' });
    expect(s.release).toHaveBeenCalledOnce();
    expect(await s.run(save)).toMatchObject({ code: 'sourceChanged' });
  });

  it('uses the regular IPC envelope and rejects a stale sender before invoking media operations', async () => {
    const s = session();
    const handlers = createHandlers({ mediaTask: s.run, getSettings: () => ({ serverPort: 4567 }) } as unknown as HandlerDeps);
    const denied = ipcHandler('mediaTask', handlers.mediaTask, () => null);
    expect(denied({ sender: null, senderFrame: null }, inspect)).toMatchObject({ ok: false, code: 'badRequest' });
    expect(mocks.inspect).not.toHaveBeenCalled();
    expect(await handlers.mediaTask(inspect)).toEqual({ ok: true, value: { ok: true, durationMs: 7000 } });
    expect(await handlers.mediaTask(inspect, null)).toMatchObject({ ok: true, value: { ok: false, code: 'invalid' } });
  });
});
