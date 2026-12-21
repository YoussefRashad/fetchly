import { describe, expect, it, vi } from 'vitest';
import { createHandlers, ipcHandler, type HandlerDeps } from '../src/main/ipc';
import { validateUrl } from '../src/main/probe';
import type { StoredHandoff } from '../src/main/handoff';
import type { ProbeResult } from '../src/shared/types';
import { makeSettings } from './helpers';

const file: ProbeResult = { kind: 'file', fileName: 'x.ZIP', size: null, resumable: false };
const input = { url: 'https://other.example.com/file', probe: file };
const offer: StoredHandoff = {
  url: 'https://files.example.com/play', probe: { kind: 'playlist', title: '100% Hits', entries: [] },
  referer: 'https://files.example.com/secret', userAgent: 'Synthetic', oneShotCookies: null,
};

function setup() {
  const settings = makeSettings({ folderRules: [
    { enabled: true, kind: 'extension', value: 'zip', dir: 'Z:\\Offline' },
    { enabled: true, kind: 'host', value: 'files.example.com', dir: 'D:\\Media' },
  ] });
  const effects = vi.fn();
  let shown = false;
  const deps = {
    getSettings: () => settings, queue: effects, saveSettings: effects, probe: effects, validateUrl,
    handoff: {
      shown: (id: string) => (shown = id === 'live'),
      peek: (id: string) => shown && id === 'live' ? offer : null,
      added: effects, close: effects, declined: effects, take: effects,
    },
  };
  return { ...createHandlers(deps as unknown as HandlerDeps), effects, settings };
}

describe('previewFolder', () => {
  it('resolves saved rules with no queue, probe, or writes and picks up later saves', async () => {
    const api = setup();
    expect(await api.previewFolder(input)).toEqual({
      ok: true, value: { dir: 'Z:\\Offline', ruleIndex: 0, matched: { kind: 'extension', value: 'zip' }, child: null, askEveryTime: false },
    });
    api.settings.folderRules = [];
    api.settings.askEveryTime = true;
    expect(await api.previewFolder(input)).toEqual({
      ok: true, value: { dir: 'D:\\Dl', ruleIndex: null, matched: null, child: null, askEveryTime: true },
    });
    expect(api.effects).not.toHaveBeenCalled();
  });

  it('waits for acknowledgement and uses only the stored URL and probe without exposing headers or consuming the slot', async () => {
    const api = setup();
    const request = { ...input, handoffId: 'live', folderRules: [] };
    expect(await api.previewFolder(request)).toMatchObject({ ok: false, code: 'linkProblem' });
    await api.handoffShown('live');
    for (let i = 0; i < 2; i++) {
      expect(await api.previewFolder(request)).toEqual({
        ok: true, value: { dir: 'D:\\Media', ruleIndex: 1, matched: { kind: 'host', value: 'files.example.com' }, child: '100% Hits', askEveryTime: false },
      });
    }
    expect(await api.previewFolder({ ...request, handoffId: 'expired' })).toMatchObject({ ok: false, code: 'linkProblem' });
    expect(api.effects).not.toHaveBeenCalled();
  });

  it('ignores channel metadata supplied over an acknowledged browser offer', async () => {
    const api = setup();
    const channelId = 'UCAbcdefghijklmnopqr_01A';
    api.settings.folderRules.unshift({ enabled: true, kind: 'channel', value: channelId, dir: 'Z:\\Channel' });
    const probe = { kind: 'media', channelId, title: 'Clip', thumbnail: null, heights: [] };
    const link = { url: 'https://www.youtube.com/watch?v=abcdefghijk', probe };
    expect(await api.previewFolder(link)).toMatchObject({ ok: true, value: { dir: 'Z:\\Channel' } });
    await api.handoffShown('live');
    expect(await api.previewFolder({ ...link, handoffId: 'live' })).toMatchObject({ ok: true, value: { dir: 'D:\\Media' } });
    expect(api.effects).not.toHaveBeenCalled();
  });

  it('rejects malformed arguments, links and probes', async () => {
    const api = setup();
    for (const args of [[], [null], [input, input], [{}], [{ ...input, handoffId: false }], [{ ...input, url: 5 }],
      [{ ...input, probe: { ...file, fileName: '../a.zip' } }], [{ ...input, probe: { kind: 'playlist', title: '', entries: [null] } }]]) {
      expect(await api.previewFolder(...args)).toMatchObject({ ok: false, code: 'badRequest' });
    }
    expect(await api.previewFolder({ ...input, url: 'file:///a.zip' })).toMatchObject({ ok: false, code: 'invalidLink' });
    expect(api.effects).not.toHaveBeenCalled();
  });

  it('refuses a detached sender before resolving a path', () => {
    const api = setup();
    const wrapped = ipcHandler('previewFolder', api.previewFolder, () => null);
    expect(wrapped({ sender: {}, senderFrame: null }, input)).toMatchObject({ ok: false, code: 'badRequest' });
  });
});
