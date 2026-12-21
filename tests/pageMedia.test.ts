import { Readable } from 'node:stream';
import { beforeEach, expect, it, vi } from 'vitest';
import { findPageMedia, validateMediaTargets } from '../src/main/pageMedia';

const { get, lookup } = vi.hoisted(() => ({ get: vi.fn(), lookup: vi.fn() }));
vi.mock('node:dns/promises', () => ({ lookup }));
vi.mock('../src/main/publicHttp', async importOriginal => ({
  ...await importOriginal<typeof import('../src/main/publicHttp')>(), publicGet: get,
}));

const signal = new AbortController().signal;
const page = 'https://media.site/journal';
const base = 'https://media.site/photos/index.html';
function serve(html: string, headers = {}, statusCode = 200) {
  const response = Object.assign(Readable.from([Buffer.from(html)]), {
    statusCode, headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  });
  get.mockResolvedValueOnce({ response, url: base });
  return response;
}

beforeEach(() => {
  get.mockReset();
  lookup.mockReset().mockResolvedValue([{ address: '8.8.8.8', family: 4 }]);
});

it('finds the six distinct items in the design sample, resolves against the final page and never fetches the media', async () => {
  serve('<video src="dunes.mp4" width="640" height="480"></video><img src="oasis.jpg"><img src="evening.jpg">' +
    '<video><source src="pyramids.mp4"></video><img src="blue-hour.jpg"><img src="sunset.jpg">' +
    '<img src="oasis.jpg#same"><img src="data:,skip">');
  const { items, truncated } = await findPageMedia(page, signal);
  expect(truncated).toBe(false);
  expect(items).toHaveLength(6);
  expect(items.filter(i => i.kind === 'video')).toHaveLength(2);
  expect(items[0]).toEqual({ url: 'https://media.site/photos/dunes.mp4', width: 640, height: 480, kind: 'video' });
  expect(get).toHaveBeenCalledTimes(1);
  expect(lookup).toHaveBeenCalledTimes(1);
});

it('ignores active content, frames, unsupported schemes, credentials, templates and internal links', async () => {
  serve('<script>"<img src=script.jpg>"</script><iframe src="remote.html"><img src=a.jpg></iframe>' +
    '<template><img src=t.jpg></template><!-- <video src=m.mp4> --><img src="//127.1/a.jpg">' +
    '<img src="https://user@host.net/p.jpg"><video src="blob:opaque"></video>' +
    '<img src="x.exe"><a href="hello.png">text</a><audio><source src="notVideo.mp4"></audio>');
  expect(await findPageMedia(page, signal)).toEqual({ items: [], truncated: false });
  expect(lookup).not.toHaveBeenCalled();
});

it('finds picture alternatives, responsive images and lazy video files in document order', async () => {
  serve('<picture><source type="image/avif" srcset="a.avif 1x, b.avif 2x">' +
    '<img src="fallback.jpg" srcset="fallback.jpg 320w, wide.jpg 1280w" width="320" height="200"></picture>' +
    '<img data-src="next.jpg" data-srcset="next.jpg 1x, next@2x.jpg 2x">' +
    '<video data-src="movie.mp4" width="640"><source data-src="movie.webm"></video>');
  const { items } = await findPageMedia(page, signal);
  expect(items.map(i => [i.kind, i.url.slice(i.url.lastIndexOf('/') + 1)])).toEqual([
    ['image', 'a.avif'], ['image', 'b.avif'], ['image', 'fallback.jpg'], ['image', 'wide.jpg'],
    ['image', 'next.jpg'], ['image', 'next@2x.jpg'], ['video', 'movie.mp4'], ['video', 'movie.webm'],
  ]);
  expect(items[2]).toMatchObject({ width: 320, height: 200 });
  expect(items[3]).not.toHaveProperty('width');
  expect(items[7]?.width).toBe(640);
  expect(get).toHaveBeenCalledOnce();
});

it('keeps bounded display hints for image variants without copying arbitrary descriptors', async () => {
  serve('<img srcset="/small/photo.jpg 480w, /large/photo.jpg 1280w, /retina/photo.jpg 1.5x, /huge/photo.jpg 123456789w">');
  const { items } = await findPageMedia(page, signal);
  expect(items.map(i => i.variant)).toEqual(['480w', '1280w', '1.5x', undefined]);
});

it('keeps commas inside responsive URLs and rejects malformed descriptors and unsafe alternatives', async () => {
  serve('<img srcset="data:image/png,fake.png 2x, http://127.1/x.jpg 3x, a.jpg?x=1,2 1.5x, b.jpg 0w, c.jpg 1w 2x, d.jpg, e.jpg 2x">' +
    '<source srcset="orphan.png"><audio><source data-src="audio.mp4"></audio>' +
    '<template><picture><source srcset="bad.png"></picture></template>' +
    '<picture><source srcset="a.jpg?x=1,2#copy 2x"></picture><source srcset="gone.png">');
  expect((await findPageMedia(page, signal)).items.map(i => i.url)).toEqual([
    'https://media.site/photos/a.jpg?x=1,2', 'https://media.site/photos/d.jpg', 'https://media.site/photos/e.jpg',
  ]);
  expect(lookup).toHaveBeenCalledTimes(1);
});

it('bounds repeated alternatives inside a single srcset before further processing', async () => {
  serve('<img srcset="' + 'dup.png 1x, '.repeat(1500) + 'skip.png 2x">');
  expect(await findPageMedia(page, signal)).toEqual({
    items: [{ kind: 'image', url: 'https://media.site/photos/dup.png', variant: '1x' }], truncated: true,
  });
});

it('preserves separate queries, decodes HTML entities and treats dimensions as bounded hints', async () => {
  serve('<img src="/a.jpg?a=1&amp;b=2" width="-2" height="90000000"><img src="/a.jpg?a=2&amp;b=2">');
  expect((await findPageMedia(page, signal)).items).toEqual([
    { url: 'https://media.site/a.jpg?a=1&b=2', kind: 'image' },
    { url: 'https://media.site/a.jpg?a=2&b=2', kind: 'image' },
  ]);
});

it('skips an unsafe media origin and rejects a changed DNS answer at handoff', async () => {
  serve('<img src="//tracker.site/i.png"><video src="film.mp4"></video>');
  lookup.mockImplementation(async (name: string) => [{ address: name.startsWith('tracker.') ? '10.0.0.1' : '8.8.8.8' }]);
  const { items } = await findPageMedia(page, signal);
  expect(items.map(i => i.kind)).toEqual(['video']);
  lookup.mockResolvedValueOnce([{ address: '169.254.169.254' }]);
  const actual = await vi.importActual<typeof import('../src/main/publicHttp')>('../src/main/publicHttp');
  get.mockImplementationOnce(actual.publicGet);
  await expect(validateMediaTargets(items.map(i => i.url), signal)).rejects.toThrow();
  expect(lookup).toHaveBeenCalledTimes(3);
});
it('caps result count and review bytes before IPC', async () => {
  serve(Array.from({ length: 51 }, (_, i) => '<img src="' + i + '.png">').join(''));
  const first = await findPageMedia(page, signal);
  expect(first.items).toHaveLength(50);
  expect(first.truncated).toBe(true);
  serve(Array.from({ length: 20 }, (_, i) => '<img src="' + i + '.jpg?' + 'x'.repeat(7000) + '">').join(''));
  const second = await findPageMedia(page, signal);
  expect(second.truncated).toBe(true);
  expect(Buffer.byteLength(second.items.map(i => i.url).join('\n'))).toBeLessThanOrEqual(65536);
});
it.each([
  [404, {}], [200, { 'content-type': 'application/json' }], [200, { 'content-length': '20000000' }],
])('rejects unsupported HTTP responses %i %j', async (status, headers) => {
  const body = serve('<img src="a.jpg">', headers, status);
  await expect(findPageMedia(page, signal)).rejects.toThrow();
  expect(body.destroyed).toBe(true);
});
it('enforces actual streamed byte cap', async () => {
  const body = serve('x'.repeat(1024 * 1024 + 1));
  await expect(findPageMedia(page, signal)).rejects.toThrow();
  expect(body.destroyed).toBe(true);
});
it('limits parse work even when a page contains only repeated or unusable candidates', async () => {
  serve('<img src=duplicate.jpg>'.repeat(2000));
  const result = await findPageMedia(page, signal);
  expect(result.truncated).toBe(true);
  expect(result.items).toHaveLength(1);
});
it('bounds independent DNS checks on pages full of third-party images', async () => {
  serve(Array.from({ length: 20 }, (_, i) => '<img src="//site' + i + '.com/i.jpg">').join(''));
  const result = await findPageMedia(page, signal);
  expect(result.truncated).toBe(true);
  expect(result.items).toHaveLength(12);
  expect(lookup).toHaveBeenCalledTimes(12);
});
it('does nothing if cancelled before start', async () => {
  await expect(findPageMedia(page, AbortSignal.abort())).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
});
it('does not expose private network errors', async () => {
  get.mockRejectedValueOnce(new Error('Private error details'));
  await expect(findPageMedia(page, signal)).rejects.toThrow(/^Page media unavailable$/u);
});
const image = 'https://media.site/picture.jpg';
function mediaResponse(headers: Record<string, string | undefined>, url = image, statusCode = 200) {
  const response = { headers, statusCode, destroy: vi.fn() };
  get.mockResolvedValueOnce({ response, url });
  return response;
}
it('checks only selected URLs, asks for one byte, and never buffers media at handoff', async () => {
  const first = mediaResponse({ 'content-type': 'image/jpeg' });
  const movie = 'https://media.site/v.mp4?quality=hd';
  const second = mediaResponse({ 'content-type': 'video/mp4', 'content-range': 'bytes 0-0/9000' }, movie, 206);
  await validateMediaTargets([image, movie], signal);
  expect(get).toHaveBeenCalledTimes(2);
  expect(get).toHaveBeenCalledWith(image, expect.objectContaining({ range: 'bytes=0-0', noRedirects: true }));
  expect(first.destroy).toHaveBeenCalledOnce();
  expect(second.destroy).toHaveBeenCalledOnce();
});
it.each([
  { 'content-type': 'text/html' },
  { 'content-type': 'video/mp4' },
  { 'content-type': 'image/svg+xml' },
  { 'content-type': 'image/jpeg', 'content-disposition': 'attachment; filename="unsafe.exe"' },
  { 'content-type': 'image/jpeg', 'content-length': '0' },
])('refuses unsafe responses at handoff %j', async headers => {
  const response = mediaResponse(headers);
  await expect(validateMediaTargets([image], signal)).rejects.toThrow();
  expect(response.destroy).toHaveBeenCalledOnce();
});
it('reports rejected positions across batches without leaking URLs or skipping good selections', async () => {
  const urls = [image, image + '?a', image + '?b', image + '?c'];
  mediaResponse({ 'content-type': 'image/jpeg' });
  get.mockRejectedValueOnce(new Error('private'));
  mediaResponse({ 'content-type': 'image/png' }, urls[2]);
  mediaResponse({ 'content-type': 'text/html' }, urls[3]);
  await expect(validateMediaTargets(urls, signal)).rejects.toMatchObject({
    message: 'Page media unavailable', positions: [1, 3],
  });
  expect(get).toHaveBeenCalledTimes(4);
});

it('refuses changed destinations at handoff', async () => {
  const response = mediaResponse({ 'content-type': 'image/jpeg' }, 'https://another.site/image.jpg');
  await expect(validateMediaTargets([image], signal)).rejects.toThrow();
  expect(response.destroy).toHaveBeenCalledOnce();
});
it('refuses duplicate and oversized selections before network access', async () => {
  await expect(validateMediaTargets([image, image], signal)).rejects.toThrow();
  await expect(validateMediaTargets(Array(51).fill(image), signal)).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
});
it('sends no more than three checks together and cancels pending checks', async () => {
  const controller = new AbortController();
  get.mockImplementation((_raw, { signal: active }) => new Promise((_, reject) => {
    active.addEventListener('abort', () => reject(new Error('cancelled')));
  }));
  const items = Array.from({ length: 5 }, (_, i) => image + '?' + i);
  const pending = validateMediaTargets(items, controller.signal);
  expect(get).toHaveBeenCalledTimes(3);
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(get).toHaveBeenCalledTimes(3);
});
