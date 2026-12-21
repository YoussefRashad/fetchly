import { EventEmitter } from 'node:events';
import type { RequestOptions } from 'node:http';
import { beforeEach, expect, it, vi } from 'vitest';
import { publicGet } from '../src/main/publicHttp';

const { request, lookup } = vi.hoisted(() => ({ request: vi.fn(), lookup: vi.fn() }));
vi.mock('node:dns/promises', () => ({ lookup }));
vi.mock('node:http', () => ({ request }));
vi.mock('node:https', () => ({ request }));

const signal = new AbortController().signal;
const page = 'https://media.site/news';
const ip = '8.8.8.8';
const sent = vi.fn();
function reply(statusCode = 200, headers = {}, remoteAddress = ip) {
  request.mockImplementationOnce((options: RequestOptions, receive: (r: unknown) => void) => {
    const socket = Object.assign(new EventEmitter(), { remoteAddress });
    const req = Object.assign(new EventEmitter(), {
      destroy: vi.fn(),
      end: () => {
        sent();
        receive(Object.assign(new EventEmitter(), { statusCode, headers, socket, destroy: vi.fn() }));
      },
    });
    queueMicrotask(() => {
      req.emit('socket', socket);
      socket.emit(options.protocol === 'https:' ? 'secureConnect' : 'connect');
    });
    return req;
  });
}
beforeEach(() => {
  request.mockReset();
  lookup.mockReset().mockResolvedValue([{ address: ip, family: 4 }]);
  sent.mockClear();
});

it.each(['127.1', '0x7f000001', '2130706433', '10.1.2.3', '100.64.0.2', '172.31.0.1', '169.254.169.254',
  '192.168.3.1', '192.0.2.1', '198.18.10.10', '203.0.113.1', '224.0.0.1', '240.0.0.1', '0.0.0.0', '168.63.129.16',
  '[::1]', '[::ffff:7f00:1]', '[fc00::a]', '[fe80::1]', '[2001:db8::1]', '[2002:7f00:1::]', '[64:ff9b::7f00:1]',
  'xxx.local.', 'localhost.', 'printer', 'this.internal', 'example.com:38917', 'name@host.com', 'foo..bar',
])('rejects unsafe authority %s before lookup', async host => {
  await expect(publicGet('https://' + host + '/', { signal })).rejects.toThrow();
  expect(lookup).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});
it('pins the public IP, keeps the TLS hostname, strips fragments and supplies only controlled headers', async () => {
  reply(206);
  const { response, url } = await publicGet(page + '?a=1#skip', { signal, range: 'bytes=0-255' });
  expect(response.statusCode).toBe(206);
  expect(url).toBe(page + '?a=1');
  expect(request.mock.calls[0]![0]).toMatchObject({
    hostname: ip, servername: 'media.site', path: '/news?a=1', agent: false,
    headers: { Host: 'media.site', Range: 'bytes=0-255', 'Accept-Encoding': 'identity' },
  });
  expect(JSON.stringify(request.mock.calls[0]![0].headers)).not.toMatch(/cookie|authorization|referer/i);
});
it('rejects mixed answers even when the first is public', async () => {
  lookup.mockResolvedValueOnce([{ address: ip }, { address: '127.0.0.1' }]);
  await expect(publicGet(page, { signal })).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});
it('accepts a verified IPv6 literal on a default port without DNS', async () => {
  const address = '2001:4860:4860::8888';
  reply(200, {}, address);
  const { url } = await publicGet('http://[' + address + ']:80/path', { signal });
  expect(url).toBe('http://[' + address + ']/path');
  expect(lookup).not.toHaveBeenCalled();
  expect(request.mock.calls[0]![0].hostname).toBe(address);
});
it('preserves ranges and changes SNI on a public CDN redirect', async () => {
  reply(301, { location: 'https://cdn.site/play' });
  reply(206);
  const { url } = await publicGet(page, { signal, range: 'bytes=512-1023' });
  expect(url).toBe('https://cdn.site/play');
  expect(request.mock.calls[1]![0]).toMatchObject({
    servername: 'cdn.site', path: '/play', headers: { Host: 'cdn.site', Range: 'bytes=512-1023' },
  });
});
it('disconnects on the wrong peer before sending HTTP data', async () => {
  reply(200, {}, '1.1.1.1');
  await expect(publicGet(page, { signal })).rejects.toThrow();
  expect(sent).not.toHaveBeenCalled();
});
it('checks a fresh lookup on every hop and refuses changed DNS', async () => {
  reply(302, { location: '../new' });
  lookup.mockResolvedValueOnce([{ address: ip }]).mockResolvedValueOnce([{ address: '10.0.0.1' }]);
  await expect(publicGet(page, { signal })).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
});
it.each(['http://example.com', 'https://127.1/', 'file:///bad', 'https://user@host.com/'])('blocks redirect to %s', async location => {
  reply(301, { location });
  await expect(publicGet(page, { signal })).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
});
it('caps redirect loops', async () => {
  for (let i = 0; i < 4; i++) reply(307, { location: '/news' });
  await expect(publicGet(page, { signal })).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(4);
});
it('stops at the first redirect for a selected direct media file', async () => {
  reply(302, { location: 'https://another.site/test.jpg' });
  await expect(publicGet(page, { signal, noRedirects: true })).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
});
it('rejects compressed bodies despite the identity request', async () => {
  reply(200, { 'content-encoding': 'gzip' });
  await expect(publicGet(page, { signal })).rejects.toThrow();
});
it('cancels a hanging lookup without starting an HTTP request', async () => {
  lookup.mockReturnValueOnce(new Promise(() => {}));
  const ctrl = new AbortController();
  const pending = publicGet(page, { signal: ctrl.signal });
  ctrl.abort();
  await expect(pending).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});
