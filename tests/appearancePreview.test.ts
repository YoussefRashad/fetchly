import { describe, expect, it, vi } from 'vitest';
import { createHandlers, ipcHandler, type HandlerDeps } from '../src/main/ipc';
import { makeSettings } from './helpers';

function harness() {
  const saved = makeSettings({ theme: 'light' });
  const previewTheme = vi.fn();
  const saveSettings = vi.fn();
  const deps = { getSettings: () => saved, previewTheme, saveSettings } as unknown as HandlerDeps;
  return { ipc: createHandlers(deps), saved, previewTheme, saveSettings };
}

describe('temporary appearance IPC', () => {
  it('only previews the requested theme and restores the latest saved theme on null', async () => {
    const { ipc, saved, previewTheme, saveSettings } = harness();
    for (const theme of ['dark', 'light', 'system'] as const) {
      expect(await ipc.previewTheme(theme)).toEqual({ ok: true, value: null });
      expect(previewTheme).toHaveBeenLastCalledWith(theme);
    }
    saved.theme = 'dark';
    expect(await ipc.previewTheme(null)).toEqual({ ok: true, value: null });
    expect(previewTheme).toHaveBeenLastCalledWith('dark');
    expect(saveSettings).not.toHaveBeenCalled();
  });
  it('refuses a subframe or stale window when the preview changes', () => {
    const senderFrame = { detached: false, isDestroyed: () => false };
    const sender = { mainFrame: senderFrame, isCrashed: () => false, isDestroyed: () => false };
    const apply = vi.fn();
    const invoke = ipcHandler('previewTheme', apply, () => ({ webContents: sender, isDestroyed: () => false }));
    expect(invoke({ sender, senderFrame: { ...senderFrame } }, 'dark')).toMatchObject({ ok: false, code: 'badRequest' });
    expect(invoke({ sender: { ...sender }, senderFrame }, 'dark')).toMatchObject({ ok: false, code: 'badRequest' });
    expect(apply).not.toHaveBeenCalled();
    invoke({ sender, senderFrame }, 'dark');
    expect(apply).toHaveBeenCalledExactlyOnceWith('dark');
  });

  it('rejects unknown values, missing values and extra arguments', async () => {
    const { ipc, previewTheme } = harness();
    for (const args of [[], ['auto'], [1], [true], [undefined], [{}], ['light', null], [['dark']]]) {
      expect(await Reflect.apply(ipc.previewTheme, null, args)).toMatchObject({ ok: false, code: 'badRequest' });
    }
    expect(previewTheme).not.toHaveBeenCalled();
  });
});
