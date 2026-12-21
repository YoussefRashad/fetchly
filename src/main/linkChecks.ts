import type { ProbePreview, ProbeResult } from '../shared/types';
import { videoId } from '../shared/youtube';

// Only the foreground metadata lookup needs a short wait. Downloads, height checks,
// browser offers and signed-in requests keep their usual retries and validation.
export function desktopProbePrefix(url: string): string[] {
  return videoId(url) ? ['--socket-timeout', '4', '--no-check-formats', '--extractor-retries', '1'] : [];
}

async function earlyTitle(id: string, signal: AbortSignal): Promise<ProbePreview | null> {
  try {
    // Only a validated video ID goes to the original provider. Never follow a redirect or send cookies.
    const endpoint = new URL('https://www.youtube.com/oembed');
    endpoint.searchParams.set('url', 'https://www.youtube.com/watch?v=' + id);
    endpoint.searchParams.set('format', 'json');
    const res = await fetch(endpoint, {
      credentials: 'omit', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (!data || typeof data !== 'object' || !('title' in data) || typeof data.title !== 'string' ||
        !data.title.trim() || data.title.length > 512 || signal.aborted) return null;
    return { title: data.title, thumbnail: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg' };
  } catch {
    // Optional metadata never decides whether a link works or which qualities are available.
    return null;
  }
}

interface Pending {
  token: number;
  video: string | null;
  stop: AbortController;
  preview?: Promise<ProbePreview | null>;
}

export function validToken(token: unknown): token is number {
  return typeof token === 'number' && Number.isSafeInteger(token) && token > 0;
}

/** One foreground check in the window. Browser hand-offs have their own lifetime and never share this cache. */
export function linkChecks(probe: (url: string, signal?: AbortSignal) => Promise<ProbeResult>) {
  const recent = new Map<string, { result: ProbeResult; expires: number }>();
  let pending: Pending | undefined;
  return {
    async run(url: string, token: number): Promise<ProbeResult | null> {
      pending?.stop.abort();
      pending = undefined;
      const video = videoId(url);
      const hit = video && recent.get(url);
      if (hit && hit.expires > Date.now()) return hit.result;
      const request: Pending = { token, video, stop: new AbortController() };
      pending = request;
      try {
        const result = await probe(url, request.stop.signal);
        if (request.stop.signal.aborted) return null;
        if (video && result.kind === 'media') {
          if (recent.size >= 12) recent.delete(recent.keys().next().value!);
          const entry = { result, expires: Date.now() + 60_000 };
          recent.set(url, entry);
          setTimeout(() => {
            if (recent.get(url) === entry) recent.delete(url);
          }, 60_000).unref();
        }
        return result;
      } finally {
        if (pending === request) pending = undefined;
        request.stop.abort();
      }
    },
    preview(token: number): Promise<ProbePreview | null> {
      if (!pending?.video || pending.token !== token || pending.stop.signal.aborted) return Promise.resolve(null);
      return pending.preview ??= earlyTitle(pending.video, pending.stop.signal);
    },
    cancel(token: number) {
      if (pending?.token === token) pending.stop.abort();
    },
  };
}
