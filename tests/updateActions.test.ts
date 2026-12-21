import { expect, it, vi } from 'vitest';
import { updateActions } from '../src/main/updateActions';
import { ipcHandler } from '../src/main/ipc';

function setup() {
  const deps = {
    installed: '0.1.0',
    portable: { check: vi.fn(async () => ({ state: 'available' as const, version: '0.2.0' })),
      save: vi.fn(async () => 'saved' as const) },
    video: vi.fn(async () => 'available' as const), folder: vi.fn(async (): Promise<string | null> => 'chosen'),
    maintain: vi.fn(async () => 'updated' as const),
  };
  return { deps, actions: updateActions(deps) };
}

it('requires a check and a chosen folder, and consumes the successful download once', async () => {
  const { deps, actions } = setup();
  expect(await actions.downloadPortable()).toBe('unavailable');
  expect(deps.folder).not.toHaveBeenCalled();
  await actions.checkUpdates();
  deps.folder.mockResolvedValueOnce(null);
  expect(await actions.downloadPortable()).toBe('cancelled');
  expect(deps.portable.save).not.toHaveBeenCalled();
  const save = actions.downloadPortable();
  expect(await actions.checkUpdates()).toBeNull();
  expect(await actions.updateComponents()).toBe('busy');
  expect(await save).toBe('saved');
  expect(deps.portable.save).toHaveBeenCalledWith('chosen');
  expect(await actions.downloadPortable()).toBe('unavailable');
});

it('keeps partial check results, suppresses concurrent maintenance and never exposes exceptions', async () => {
  const { deps, actions } = setup();
  deps.video.mockRejectedValueOnce(Error('private'));
  expect(await actions.checkUpdates()).toMatchObject({ video: 'unknown', portable: { version: '0.2.0' } });
  deps.maintain.mockRejectedValueOnce(Error('private'));
  const first = actions.updateComponents();
  expect(await actions.updateComponents()).toBe('busy');
  expect(await first).toBe('failed');
  expect(await actions.updateComponents()).toBe('updated');
  expect(deps.maintain).toHaveBeenCalledTimes(2);
});

it.each(['checkUpdates', 'downloadPortable', 'updateComponents', 'updateYtDlp'])(
  'rejects injected arguments and stale senders for %s', name => {
    const frame = { isDestroyed: () => false, detached: false };
    const sender = { mainFrame: frame, isDestroyed: () => false, isCrashed: () => false };
    const handler = vi.fn(() => 'ok');
    const run = ipcHandler(name, handler, () => ({ webContents: sender, isDestroyed: () => false }));
    const event = { sender, senderFrame: frame };
    expect(run(event, 'https://example.invalid')).toMatchObject({ ok: false });
    expect(run({ ...event, senderFrame: { ...frame } })).toMatchObject({ ok: false });
    expect(run({ ...event, sender: {} })).toMatchObject({ ok: false });
    expect(handler).not.toHaveBeenCalled();
    expect(run(event)).toBe('ok');
  });
