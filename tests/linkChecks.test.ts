import { afterEach, expect, it, vi } from 'vitest';
import { desktopProbePrefix, linkChecks } from '../src/main/linkChecks';
import type { ProbeResult } from '../src/shared/types';

const url = 'https://www.youtube.com/watch?v=AB_cD123-xy';
const result: ProbeResult = { kind: 'media', title: 'Full result', heights: [720], thumbnail: null };
afterEach(() => vi.unstubAllGlobals());

it.each([url, 'https://youtu.be/AB_cD123-xy', 'https://m.youtube.com/shorts/AB_cD123-xy'])(
  'limits waits and leaves media byte checks to the download for %s', link => {
    expect(desktopProbePrefix(link)).toEqual(['--socket-timeout', '4', '--no-check-formats', '--extractor-retries', '1']);
  },
);

it.each([url + '&list=PL1', url + '&t=12', url + '#other', url + '/', 'http://youtu.be/AB_cD123-xy',
  'https://example.invalid/watch?v=AB_cD123-xy', 'https://youtube.com.example.invalid/shorts/AB_cD123-xy'])(
  'leaves other sources and richer links on the standard path for %s', link => {
    expect(desktopProbePrefix(link)).toEqual([]);
  },
);

function pending() {
  const wait = Promise.withResolvers<ProbeResult>();
  const checks = linkChecks(() => wait.promise);
  const full = checks.run(url, 1);
  return { wait, checks, full };
}

it('restricts preview to the active video, requests its public metadata once and ignores other fields', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ title: 'Preview', thumbnail_url: 'https://example.invalid/image' }));
  vi.stubGlobal('fetch', fetcher);
  const { wait, checks, full } = pending();
  expect(await checks.preview(2)).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  const first = checks.preview(1);
  expect(checks.preview(1)).toBe(first);
  expect(await first).toEqual({ title: 'Preview', thumbnail: 'https://i.ytimg.com/vi/AB_cD123-xy/hqdefault.jpg' });
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [endpoint, options] = fetcher.mock.calls[0]!;
  expect(endpoint.origin + endpoint.pathname).toBe('https://www.youtube.com/oembed');
  expect(endpoint.searchParams.get('url')).toBe(url);
  expect(options).toMatchObject({ redirect: 'error', credentials: 'omit' });
  wait.resolve(result);
  expect(await full).toEqual(result);
  expect(await checks.preview(1)).toBeNull();
});

it.each(['https://example.invalid/watch?v=AB_cD123-xy', url + '&token=private', url + '&list=playlist', 'https://www.youtube.com/watch?v=bad'])(
  'does not send a separate preview request for %s', async link => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const checks = linkChecks(async () => result);
    const full = checks.run(link, 1);
    expect(await checks.preview(1)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    await full;
  },
);

it.each(['network', 'unreadable', 'oversized', 'empty', 'http'])('optional %s failure never fails the full check', async reason => {
  vi.stubGlobal('fetch', async () => {
    if (reason === 'network') throw new Error('offline');
    if (reason === 'http') return new Response(null, { status: 503 });
    if (reason === 'unreadable') return new Response('<html>');
    return Response.json({ title: reason === 'oversized' ? 'X'.repeat(513) : '  ' });
  });
  const { wait, checks, full } = pending();
  expect(await checks.preview(1)).toBeNull();
  wait.resolve(result);
  expect(await full).toBe(result);
});

it('cancels a preview still in flight and discards late replies', async () => {
  const response = Promise.withResolvers<Response>();
  const fetcher = vi.fn().mockReturnValue(response.promise);
  vi.stubGlobal('fetch', fetcher);
  const { wait, checks, full } = pending();
  const early = checks.preview(1);
  checks.cancel(1);
  expect(fetcher.mock.calls[0]![1].signal.aborted).toBe(true);
  response.resolve(Response.json({ title: 'Late response' }));
  wait.resolve(result);
  expect(await early).toBeNull();
  expect(await full).toBeNull();
});
