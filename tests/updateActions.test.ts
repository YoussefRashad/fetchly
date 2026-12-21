import { expect, it, vi } from 'vitest';
import { updateActions } from '../src/main/updateActions';
import { ipcHandler } from '../src/main/ipc';

function setup() {
  const deps = {
    portable: { check: vi.fn(async () => ({ state: 'available' as const, version: '0.2.0' })),
      save: vi.fn(async () => 'saved' as const) },
    support: vi.fn(async () => ({ names: ['ffmpeg' as const], incomplete: false })), folder: vi.fn(async (): Promise<string | null> => 'chosen'),
    maintain: vi.fn(async () => 1),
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
  deps.support.mockRejectedValueOnce(Error('private'));
  expect(await actions.checkUpdates()).toMatchObject({ support: false, incomplete: true, portable: { version: '0.2.0' } });
  expect(await actions.updateComponents()).toBe('failed');
  expect(deps.maintain).not.toHaveBeenCalled();
  await actions.checkUpdates();
  deps.maintain.mockRejectedValueOnce(Error('private'));
  const first = actions.updateComponents();
  expect(await actions.updateComponents()).toBe('busy');
  expect(await first).toBe('failed');
  expect(deps.maintain).toHaveBeenCalledWith(['ffmpeg']);
  expect(await actions.updateComponents()).toBe('failed');
  await actions.checkUpdates();
  expect(await actions.updateComponents()).toBe('updated');
  expect(deps.maintain).toHaveBeenCalledTimes(2);
});

it('consumes a no-op maintenance offer without claiming replacements', async () => {
  const { deps, actions } = setup();
  await actions.checkUpdates();
  deps.maintain.mockResolvedValueOnce(0);
  expect(await actions.updateComponents()).toBe('current');
  expect(await actions.updateComponents()).toBe('failed');
  expect(deps.maintain).toHaveBeenCalledOnce();
});

it.each(['installBinaries', 'checkUpdates', 'downloadPortable', 'updateComponents', 'updateYtDlp'])(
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
