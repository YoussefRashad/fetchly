import { SAXParser, type StartTag } from 'parse5-sax-parser';
import type { PageItem } from '../shared/mediaTasks';
import { publicAddress, publicGet, publicUrl } from './publicHttp';

const HTML_BYTES = 1024 * 1024;
// The selected items must fit a single Smart Paste review, even if the user selects everything.
const ITEM_LIMIT = 50;
const REVIEW_BYTES = 64 * 1024;
const HOST_LIMIT = 12;
const unavailable = () => new Error('Page media unavailable');

async function readPage(raw: string, signal: AbortSignal) {
  const { response, url } = await publicGet(raw, { signal });
  try {
    if (response.statusCode !== 200 || response.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'text/html' ||
        Number(response.headers['content-length']) > HTML_BYTES) throw unavailable();
    // Keep the memory bound independent of how small the server makes each chunk.
    const body = Buffer.alloc(HTML_BYTES);
    let bytes = 0;
    for await (const chunk of response as AsyncIterable<Buffer>) {
      if (signal.aborted || bytes + chunk.length > HTML_BYTES) throw unavailable();
      bytes += chunk.copy(body, bytes);
    }
    return { html: body.toString('utf8', 0, bytes), url };
  } finally {
    response.destroy();
  }
}

function dimensions(tag: StartTag) {
  const hints: Pick<PageItem, 'width' | 'height'> = {};
  for (const { name, value } of tag.attrs) {
    if ((name === 'width' || name === 'height') && /^[1-9]\d{0,4}$/u.test(value)) hints[name] = Number(value);
  }
  return hints;
}

// These are display hints. A page can mislabel a URL. The normal review and file probe still apply.
const extensions = {
  image: /\.(?:avif|bmp|gif|jpe?g|jfif|png|webp|heic|tiff?)$/iu,
  video: /\.(?:avi|mov|mp4|m4v|mkv|webm|ogv|mpeg|mpg)$/iu,
};

// A comma inside the URL (including a data URI) is not a separator. Only accept a
// single positive width or density descriptor. Never turn malformed text into extra links.
function* alternatives(value: string): Generator<{ raw: string; variant?: string }> {
  const space = /[\t\n\f\r ]/u;
  let i = 0;
  while (i < value.length) {
    while (i < value.length && (value[i] === ',' || space.test(value[i]!))) i++;
    const start = i;
    while (i < value.length && !space.test(value[i]!)) i++;
    const end = i;
    let stop = end;
    while (stop > start && value[stop - 1] === ',') stop--;
    if (stop < end) {
      yield { raw: value.slice(start, stop) };
      continue;
    }
    while (i < value.length && value[i] !== ',') i++;
    const descriptor = value.slice(end, i).trim();
    if (!descriptor || /^[1-9]\d*w$/u.test(descriptor) ||
        (/^(?:\d+(?:\.\d+)?|\.\d+)x$/u.test(descriptor) && parseFloat(descriptor) > 0)) {
      const raw = value.slice(start, stop);
      yield descriptor && descriptor.length <= 7 ? { raw, variant: descriptor } : { raw };
    }
  }
}

/** Token events only. No document, script execution, frame traversal, thumbnails or page-specified base URL. */
function collect(html: string, base: string) {
  const parser = new SAXParser();
  const items: PageItem[] = [];
  const hosts = new Map<string, URL>();
  const seen = new Set<string>();
  let bytes = 0;
  let truncated = false;
  let tags = 0;
  let candidates = 0;
  function truncate() {
    truncated = true;
    parser.stop();
  }
  function add(raw: string, kind: PageItem['kind'], hints: Pick<PageItem, 'width' | 'height' | 'variant'>) {
    if (++candidates > 1024) return truncate();
    if (!raw || raw.startsWith('#')) return;
    let target: URL;
    try { target = publicUrl(raw, base); } catch { return; }
    if (!extensions[kind].test(target.pathname) || seen.has(target.href)) return;
    const cost = Buffer.byteLength(target.href) + (items.length ? 1 : 0);
    if (items.length >= ITEM_LIMIT || bytes + cost > REVIEW_BYTES || (!hosts.has(target.hostname) && hosts.size >= HOST_LIMIT)) {
      return truncate();
    }
    hosts.set(target.hostname, target);
    seen.add(target.href);
    bytes += cost;
    items.push({ url: target.href, kind, ...hints });
  }
  let templates = 0;
  let picture = false;
  let video: StartTag | undefined;
  parser.on('startTag', tag => {
    if (++tags > 20_000) return truncate();
    const name = tag.tagName;
    if (name === 'template') templates++;
    if (templates) return;
    if (name === 'picture') picture = true;
    if (name === 'video') video = tag;
    const image = name === 'img' || (name === 'source' && picture);
    if (!image && name !== 'video' && !(name === 'source' && video)) return;
    const attr = (key: string) => tag.attrs.find(a => a.name === key)?.value.trim();
    if (name !== 'source' || !image) {
      const hints = dimensions(name === 'source' && video ? video : tag);
      for (const key of ['src', 'data-src']) {
        const raw = attr(key);
        if (raw) add(raw, image ? 'image' : 'video', hints);
        if (truncated) return;
      }
    }
    if (!image) return;
    // Layout dimensions on the fallback image need not describe its alternatives.
    for (const key of ['srcset', 'data-srcset']) {
      for (const { raw, ...hints } of alternatives(attr(key) ?? '')) {
        add(raw, 'image', hints);
        if (truncated) return;
      }
    }
  });
  parser.on('endTag', ({ tagName }) => {
    if (tagName === 'template' && templates) templates--;
    if (!templates && tagName === 'video') video = undefined;
    if (!templates && tagName === 'picture') picture = false;
  });
  parser.end(html);
  return { items, hosts, truncated };
}

async function approvedHosts(hosts: Map<string, URL>, signal: AbortSignal) {
  const approved = new Set<string>();
  const urls = [...hosts.values()];
  for (let i = 0; i < urls.length; i += 3) {
    await Promise.all(urls.slice(i, i + 3).map(async url => {
      try {
        await publicAddress(url, signal);
        approved.add(url.hostname);
      } catch {
        // Unsafe and unresolved candidates stay out of the list.
      }
    }));
    if (signal.aborted) throw unavailable();
  }
  return approved;
}

export async function findPageMedia(raw: string, signal: AbortSignal): Promise<{ items: PageItem[]; truncated: boolean }> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  try {
    if (deadline.aborted) throw unavailable();
    const { html, url } = await readPage(raw, deadline);
    if (deadline.aborted) throw unavailable();
    const { items, hosts, truncated } = collect(html, url);
    const approved = await approvedHosts(hosts, deadline);
    return { items: items.filter(item => approved.has(new URL(item.url).hostname)), truncated };
  } catch {
    throw unavailable();
  }
}

const mediaTypes = {
  image: /^image\/(?:avif|bmp|gif|jpeg|png|webp|heic|tiff)$/u,
  video: /^video\/(?:x-msvideo|quicktime|mp4|x-m4v|x-matroska|webm|ogg|mpeg)$/u,
};

async function checkSelection(raw: string, signal: AbortSignal) {
  const { url, response } = await publicGet(raw, { signal, range: 'bytes=0-0', noRedirects: true });
  try {
    const kind = extensions.video.test(new URL(raw).pathname) ? 'video' : 'image';
    const headers = response.headers;
    const mime = headers['content-type']?.split(';')[0]?.trim().toLowerCase() ?? '';
    const partial = response.statusCode === 206 && /^bytes 0-0\/[1-9]\d*$/u.test(headers['content-range'] ?? '');
    if (url !== raw || (response.statusCode !== 200 && !partial) || !mediaTypes[kind].test(mime) ||
        Number(headers['content-length']) === 0 ||
        (headers['content-disposition'] && headers['content-disposition'].toLowerCase() !== 'inline')) throw unavailable();
  } finally {
    // Close immediately even on servers that ignore the requested range.
    response.destroy();
  }
}

export class MediaSelectionError extends Error {
  constructor(readonly positions: number[]) {
    super('Page media unavailable');
  }
}

/** Explicit handoff only. Recheck the connection and response type of each selected URL.
 * A later transfer is a separate user-confirmed action, with no persisted trust decision. */
export async function validateMediaTargets(urls: string[], signal: AbortSignal): Promise<void> {
  if (!Array.isArray(urls) || !urls.length || urls.length > ITEM_LIMIT || signal.aborted) throw unavailable();
  const hosts = new Set<string>();
  const selected = new Set<string>();
  let bytes = 0;
  for (const raw of urls) {
    const url = publicUrl(raw);
    if (url.href !== raw || (!extensions.video.test(url.pathname) && !extensions.image.test(url.pathname))) throw unavailable();
    hosts.add(url.hostname);
    selected.add(raw);
    bytes += Buffer.byteLength(raw) + (bytes ? 1 : 0);
  }
  if (selected.size !== urls.length || hosts.size > HOST_LIMIT || bytes > REVIEW_BYTES) throw unavailable();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  const failures: number[] = [];
  for (let i = 0; i < urls.length; i += 3) {
    const results = await Promise.allSettled(urls.slice(i, i + 3).map(raw => checkSelection(raw, deadline)));
    if (deadline.aborted) throw unavailable();
    results.forEach((result, index) => {
      if (result.status === 'rejected') failures.push(i + index);
    });
  }
  if (failures.length) throw new MediaSelectionError(failures);
}
