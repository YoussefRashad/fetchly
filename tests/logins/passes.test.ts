import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as reasons from '../../src/main/appReason';
import { runPasses } from '../../src/main/logins/passes';
import { ProbeError, probeUrl } from '../../src/main/probe';
import { classifyError } from '../../src/main/ytdlp/parse';
import type { ResolverDeps } from '../../src/main/fallback';
import type { ProbeResult } from '../../src/shared/types';
import { appText } from '../helpers';
import { cookie } from './fixtures';

const file: ProbeResult = { kind: 'file', fileName: 'test.zip', resumable: true, size: 1 };
const playlist: ProbeResult = { kind: 'playlist', title: 'List', entries: [] };
const media: ProbeResult = { kind: 'media', heights: [720], title: 'Video', thumbnail: null };
const url = 'https://a.example/file';
const headers = { userAgent: 'Test', referer: null };
const signal = new AbortController().signal;
const tool = (s: string) => new ProbeError(reasons.toolReason(s));

describe('C11-C14 probe passes', () => {
  it('retries a cookie-free HTML file refusal as an authenticated fileOnly probe', async () => {
    const exe = { command: process.execPath, prefixArgs: [resolve('tests/fakes/fake-ytdlp.mjs')] };
    const sent: (string | null)[] = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      const header = new Headers(init?.headers).get('Cookie');
      sent.push(header);
      if (header !== `${cookie.name}=${cookie.value}`) return new Response(null, { headers: { 'content-type': 'text/html' } });
      return new Response(null, { status: 206, headers: { 'content-range': 'bytes 0-0/52' } });
    };
    const page = vi.fn<ResolverDeps['probe']>((url, headers, signal, _accept, signIn) =>
      probeUrl(url, exe, fetchImpl, 30000, { headers, signal, ...(signIn && { signIn }) }));
    const held = vi.fn(() => [cookie]);
    vi.stubEnv('FAKE_YTDLP', 'probe-direct');
    try {
      await expect(runPasses(page, url, headers, held, signal)).resolves.toStrictEqual({
        pass: 2, probe: { kind: 'file', fileName: 'file', size: 52, resumable: true },
      });
      await expect(page.mock.results[0]!.value).rejects.toMatchObject({ reason: reasons.WEB_PAGE, fromFile: true });
      expect(page.mock.calls).toEqual([[url, headers, signal], [url, headers, signal, undefined, { cookies: [cookie], tools: 'fileOnly' }]]);
      expect(sent).toEqual([null, `${cookie.name}=${cookie.value}`]);
      expect(held).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllEnvs(); }
  });
  it.each([file, playlist, media])('pass 1 returns $kind without reading cookies', async (result) => {
    const probe = vi.fn<ResolverDeps['probe']>().mockResolvedValue(result);
    const get = vi.fn(() => [cookie]);
    await expect(runPasses(probe, url, headers, get, signal)).resolves.toStrictEqual({ probe: result, pass: 1 });
    expect(probe.mock.calls).toEqual([[url, headers, signal]]);
    expect(get).not.toHaveBeenCalled();
  });
  it.each([
    [new ProbeError(reasons.LOGIN_REQUIRED), 'chain'],
    [new ProbeError(appText(classifyError("Private video. Sign in if you've been granted access").reason)), 'chain'],
    [new ProbeError(reasons.WEB_PAGE, true), 'fileOnly'],
    [new ProbeError(reasons.serverAnswered(403), true), 'fileOnly'],
    [tool('Unable to download webpage: HTTP Error 403: Forbidden'), 'chain'],
    [tool('HTTP Error 401'), 'chain'],
  ] as const)('selects %s -> %s at pass-2 time', async (error, tools) => {
    const order: string[] = [];
    const get = vi.fn(() => { order.push('get'); return [cookie]; });
    const probe = vi.fn<ResolverDeps['probe']>()
      .mockImplementationOnce(() => { order.push('first'); throw error; })
      .mockResolvedValueOnce(file);
    await expect(runPasses(probe, url, headers, get, signal)).resolves.toStrictEqual({ probe: file, pass: 2 });
    expect(order).toEqual(['first', 'get']);
    expect(probe.mock.calls).toStrictEqual([[url, headers, signal], [url, headers, signal, undefined, { cookies: [cookie], tools }]]);
  });
  it.each([new ProbeError(reasons.UNREACHABLE, true), new ProbeError(reasons.UNREACHABLE),
  ...[reasons.STOPPED_EARLY, reasons.TIMED_OUT, reasons.NOT_INSTALLED, reasons.PROTECTED, reasons.serverAnswered(403)].map(r => new ProbeError(r)),
  tool('HTTP Error 402'), tool('HTTP Error 4030'), tool('xHTTP Error 401'), new Error('other'),
  ])('propagates a non-trigger by identity without reading the getter %#', async (e) => {
    const probe = vi.fn<ResolverDeps['probe']>(() => { throw e; });
    const get = vi.fn(() => [cookie]);
    await expect(runPasses(probe, url, headers, get, signal)).rejects.toBe(e);
    expect(get).not.toHaveBeenCalled();
    expect(probe).toHaveBeenCalledTimes(1);
  });
  it('rejects the original error after quit, before consulting the getter', async () => {
    const ctrl = new AbortController();
    const e = new ProbeError(reasons.LOGIN_REQUIRED);
    const get = vi.fn(() => [cookie]);
    const probe = vi.fn<ResolverDeps['probe']>(async () => { ctrl.abort(); throw e; });
    await expect(runPasses(probe, url, headers, get, ctrl.signal)).rejects.toBe(e);
    expect(get).not.toHaveBeenCalled();
  });
  it('a file-origin HTTP 403 line never selects chain', async () => {
    // PLAN-QUESTION: the section 9 negative case conflicts with C12(b) for a synthetic file-origin HTTP Error line.
    const e = new ProbeError(reasons.toolReason('HTTP Error 403'), true);
    const trusted = vi.spyOn(reasons, 'isAppReason').mockReturnValue(true);
    try {
      const probe = vi.fn<ResolverDeps['probe']>().mockRejectedValueOnce(e).mockResolvedValueOnce(media);
      await expect(runPasses(probe, url, headers, () => [cookie], signal)).resolves.toStrictEqual({ probe: media, pass: 2 });
      expect(probe.mock.calls[1]?.[4]?.tools).toBe('fileOnly');
    } finally { trusted.mockRestore(); }
  });
  it('excludes app-classified HTTP Error text from trigger (c)', async () => {
    const e = tool('HTTP Error 403');
    const spy = vi.spyOn(reasons, 'isAppReason').mockReturnValue(true);
    try {
      const get = vi.fn(() => [cookie]);
      await expect(runPasses(vi.fn().mockRejectedValue(e), url, headers, get, signal)).rejects.toBe(e);
      expect(get).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
  it.each([null, []] as const)('rethrows on missing or empty cookies %#', async (list) => {
    const e = new ProbeError(reasons.LOGIN_REQUIRED);
    const get = vi.fn(() => list);
    const probe = vi.fn().mockRejectedValue(e);
    await expect(runPasses(probe, url, headers, get, signal)).rejects.toBe(e);
    expect(get).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledTimes(1);
  });
  it('propagates the last rejection and rejects a signed-in playlist', async () => {
    const e = new ProbeError(reasons.LOGIN_REQUIRED);
    const last = new Error('last');
    const probe = vi.fn().mockRejectedValueOnce(e).mockRejectedValueOnce(last)
      .mockRejectedValueOnce(e).mockResolvedValueOnce(playlist);
    await expect(runPasses(probe, url, headers, () => [cookie], signal)).rejects.toBe(last);
    await expect(runPasses(probe, url, headers, () => [cookie], signal)).rejects.toMatchObject({ reason: reasons.PLAYLIST_SIGN_IN });
  });
});
