import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import { expect, it, vi } from 'vitest';
import { withRemote } from '../src/main/mediaExportRemote';
import type { publicGet } from '../src/main/publicHttp';

const { createServer } = vi.hoisted(() => ({ createServer: vi.fn() }));
vi.mock('node:http', async importOriginal => ({
  ...await importOriginal<typeof import('node:http')>(), createServer,
}));

const MiB = 1024 * 1024;
const url = 'https://video.site/test.mp4';

// Only the socket and upstream transport are fake. Exercise the actual seek relay, cache and byte budgets.
function fixture(tag?: string) {
  const bytes = Buffer.alloc(12 * MiB);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  bytes.write('ftyp', 4);
  const requests: number[] = [];
  const read: typeof publicGet = async (raw, { range }) => {
    const [lo, hi] = range!.slice(6).split('-').map(Number) as [number, number];
    const part = bytes.subarray(lo, hi + 1);
    requests.push(part.length);
    const response = Object.assign(Readable.from([part]), {
      statusCode: 206, complete: true,
      headers: { etag: tag, 'content-range': 'bytes ' + lo + '-' + hi + '/' + bytes.length, 'content-length': String(part.length) },
    });
    return { url: raw, response: response as unknown as IncomingMessage };
  };
  let handle: (req: unknown, res: unknown) => void;
  createServer.mockImplementation((_, serve) => {
    handle = serve;
    const socket = Object.assign(new EventEmitter(), {
      listen: () => queueMicrotask(() => socket.emit('listening')),
      address: () => ({ port: 1234 }), close: vi.fn(), closeAllConnections: vi.fn(),
    });
    return socket;
  });
  const seek = (input: string, lo: number, hi: number) => new Promise<Buffer>((resolve, reject) => {
    const { pathname, host } = new URL(input);
    const parts: Buffer[] = [];
    const res = Object.assign(new EventEmitter(), {
      writeHead: () => res,
      write(chunk: Buffer) { parts.push(chunk); return true; },
      end: () => resolve(Buffer.concat(parts)),
      destroy: () => reject(new Error('stream stopped')),
    });
    handle({ method: 'GET', url: pathname, headers: { host, range: 'bytes=' + lo + '-' + hi } }, res);
  });
  const runtime = { ffmpeg: '', signal: new AbortController().signal, publicGet: read };
  return { bytes, runtime, requests, seek };
}

it('distinguishes a changed validator or first block even when length stays the same', async () => {
  const keys: string[] = [];
  for (const [tag, byte] of [['"first"', 1], ['"second"', 1], [undefined, 1], [undefined, 2]] as const) {
    const { runtime, bytes } = fixture(tag);
    bytes[1024] = byte;
    await withRemote(url, { ...runtime, identify: id => { keys.push(id); } }, async () => undefined);
  }
  expect(new Set(keys).size).toBe(4);
});

it('rechecks a low speed share while waiting for the current chunk', async () => {
  const { runtime } = fixture();
  let reads = 0;
  await expect(withRemote(url, {
    ...runtime, signal: AbortSignal.timeout(2500), rateKbps: () => ++reads === 1 ? 0.125 : 0,
  }, async () => 'ready')).resolves.toBe('ready');
  expect(reads).toBeGreaterThan(1);
});

it('serves an unaligned 3 MiB seek with at most 18 requests including the probe, then reuses cached bytes', async () => {
  const { bytes, runtime, requests, seek } = fixture();
  await withRemote(url, runtime, async (input, allow) => {
    allow();
    const start = MiB + 77, end = 4 * MiB + 76;
    expect((await seek(input, start, end)).equals(bytes.subarray(start, end + 1))).toBe(true);
    expect(requests.length).toBeLessThanOrEqual(18);
    expect(requests.reduce((n, count) => n + count, 0)).toBeLessThan(3.5 * MiB);
    const count = requests.length;
    expect((await seek(input, start + 7, end - 5)).equals(bytes.subarray(start + 7, end - 4))).toBe(true);
    expect(requests).toHaveLength(count);
  });
});

it.each([false, true])('stops before the probe or full-source budget is exhausted, encoding %s', async encoding => {
  const { bytes, runtime, requests, seek } = fixture();
  await expect(withRemote(url, runtime, async (input, allow) => {
    if (encoding) allow();
    await seek(input, 0, bytes.length - 1);
  })).rejects.toMatchObject({ code: 'unsupported' });
  const total = requests.reduce((n, count) => n + count, 0);
  expect(total).toBeLessThanOrEqual(encoding ? bytes.length - 1 : 8 * MiB);
  expect(total).toBeGreaterThan(7 * MiB);
});
