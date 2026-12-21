import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { publicGet } from './publicHttp';
import { validateUrl } from './probe';
import { checkSource, MAX_INPUT, MediaExportError, type MediaRuntime } from './mediaExportTypes';

const FIRST = 16384;
const MiB = 1024 * 1024;

interface Origin {
  size: number;
  url: string;
  validator?: string;
}

export function validatePart(response: Pick<IncomingMessage, 'statusCode' | 'headers'>,
  url: string, start: number, end: number, prior?: Origin): Origin {
  const h = response.headers;
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/u.exec(h['content-range'] ?? '');
  const size = Number(range?.[3]);
  if (response.statusCode !== 206 || Number(range?.[1]) !== start || Number(range?.[2]) !== end ||
      !Number.isSafeInteger(size) || size <= end || end - start + 1 >= size || size > MAX_INPUT ||
      Number(h['content-length']) !== end - start + 1 || h['transfer-encoding'] ||
      (h['content-encoding'] && h['content-encoding'] !== 'identity')) throw new MediaExportError('unsupported');
  const modified = h['last-modified'];
  const date = modified && /^[a-z]{3}, \d{2} [a-z]{3} \d{4} \d\d:\d\d:\d\d GMT$/iu.test(modified)
    ? modified : undefined;
  const validator = h.etag && /^"[\x21\x23-\x7e]{1,200}"$/u.test(h.etag) ? h.etag : date;
  if (prior && (prior.size !== size || prior.url !== url || prior.validator !== validator)) {
    throw new MediaExportError('sourceChanged');
  }
  return { size, url, validator };
}

/**
 * A seekable input backed by bounded, aligned HTTP ranges. FFmpeg only sees a single random
 * loopback URL, never the user's URL. The external transport validates every redirect and peer.
 */
export async function withRemote<T>(url: string, runtime: MediaRuntime,
  work: (input: string, allowEncoding: () => void) => Promise<T>): Promise<T> {
  checkSource(runtime);
  try {
    const parsed = new URL(validateUrl(url));
    if (parsed.username || parsed.password) throw new Error();
  } catch {
    throw new MediaExportError('invalid');
  }
  const controller = new AbortController();
  const signal = AbortSignal.any([runtime.signal, controller.signal]);
  let origin: Origin | undefined;
  let reserved = 0;
  let allowance = 8 * MiB;
  // Serialize competing seeks and follow live changes to the queue's speed share.
  let pacing = Promise.resolve();
  async function pace(bytes: number, stop: AbortSignal) {
    while (bytes > 0) {
      stop.throwIfAborted();
      const rate = runtime.rateKbps?.() ?? 0;
      if (!(rate > 0)) return;
      const perMs = rate * 1024 / 1000;
      const start = performance.now();
      await wait(Math.min(250, Math.ceil(bytes / perMs)), undefined, { signal: stop });
      bytes -= (performance.now() - start) * perMs;
    }
  }

  async function part(start: number, end: number): Promise<Buffer> {
    const length = end - start + 1;
    // Reserve before any await, including failed attempts and seek races.
    if (reserved + length > allowance) throw new MediaExportError('unsupported');
    reserved += length;
    const op = new AbortController();
    const stop = AbortSignal.any([signal, op.signal]);
    let timer = setTimeout(() => op.abort(), 45000);
    try {
      const { response, url: final } = await (runtime.publicGet ?? publicGet)(origin?.url ?? url, {
        signal: stop, range: 'bytes=' + start + '-' + end, ifRange: origin?.validator,
      });
      try {
        origin = validatePart(response, final, start, end, origin);
        allowance = Math.min(allowance, origin.size - 1);
        const result = Buffer.alloc(length);
        let offset = 0;
        for await (const chunk of response as AsyncIterable<Buffer>) {
          if (offset + chunk.length > length) throw new MediaExportError('unsupported');
          chunk.copy(result, offset);
          offset += chunk.length;
          if (runtime.rateKbps) {
            clearTimeout(timer);
            const current = pacing.then(() => pace(chunk.length, stop));
            pacing = current.catch(() => undefined);
            await current;
            timer = setTimeout(() => op.abort(), 45000);
          }
          timer.refresh();
        }
        if (offset !== length || !response.complete) throw new MediaExportError('network');
        return result;
      } finally {
        response.destroy();
      }
    } catch (err) {
      checkSource(runtime);
      throw err instanceof MediaExportError ? err : new MediaExportError('network');
    } finally {
      clearTimeout(timer);
    }
  }

  const first = await part(0, FIRST - 1);
  if (!origin || first.toString('ascii', 4, 8) !== 'ftyp') throw new MediaExportError('unsupported');
  // A validator is optional. Also bind the exact initial bytes and final URL,
  // without exposing signed addresses to the renderer.
  runtime.identify?.(createHash('sha256').update(JSON.stringify(origin)).update(first).digest('hex'));
  const size = origin.size;
  // Each range uses a fresh verified connection. Aim for 64 blocks on medium files
  // to bound round trips, retaining the 16 KiB probe and the 1 MiB per-read ceiling.
  const blockSize = Math.max(FIRST, Math.min(MiB, Math.floor(size / 64)));
  const blocks = new Map<number, Promise<Buffer>>();
  const block = (offset: number) => {
    let entry = blocks.get(offset);
    if (!entry) {
      entry = part(offset, Math.min(offset + blockSize, size) - 1);
      blocks.set(offset, entry);
      const oldest = blocks.keys().next().value;
      if (oldest !== undefined && blocks.size * blockSize > 16 * MiB) blocks.delete(oldest);
    }
    return entry;
  };

  const path = '/' + randomUUID() + '.mp4';
  let host = '';
  let failure: MediaExportError | undefined;
  async function relay(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.headers.host !== host || req.url !== path || req.method !== 'GET' ||
        req.headers.origin || req.headers['transfer-encoding'] || req.headers['content-length']) {
      res.writeHead(403).end();
      return;
    }
    const m = /^bytes=(\d+)-(\d*)$/u.exec(req.headers.range ?? '');
    const lo = Number(m?.[1]);
    const hi = m?.[2] ? Number(m[2]) : size - 1;
    if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi) || lo > hi || hi >= size) {
      res.writeHead(416).end();
      return;
    }
    res.writeHead(206, {
      'Content-Range': 'bytes ' + lo + '-' + hi + '/' + size,
      'Accept-Ranges': 'bytes', 'Content-Length': hi - lo + 1, 'Content-Type': 'video/mp4',
      'Cache-Control': 'no-store', Connection: 'close',
    });
    const closed = new AbortController();
    res.on('close', () => closed.abort());
    for (let pos = lo; pos <= hi && !res.destroyed && !signal.aborted;) {
      const start = pos < FIRST ? 0 : FIRST + Math.floor((pos - FIRST) / blockSize) * blockSize;
      const bytes = start === 0 ? first : await block(start);
      if (res.destroyed || signal.aborted) return;
      const piece = bytes.subarray(pos - start, hi + 1 - start);
      if (!res.write(piece)) await once(res, 'drain', { signal: closed.signal });
      pos += piece.length;
    }
    res.end();
  }
  const server = createServer({ maxHeaderSize: 4096 }, (req, res) => {
    void relay(req, res).catch(err => {
      if (!res.destroyed && err instanceof MediaExportError) failure = err;
      res.destroy();
    });
  });
  server.maxConnections = 4;
  const close = () => {
    controller.abort();
    server.close();
    server.closeAllConnections();
  };
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new MediaExportError('failed');
    host = '127.0.0.1:' + address.port;
    checkSource(runtime);
    runtime.signal.addEventListener('abort', close, { once: true });
    return await work('http://' + host + path, () => { allowance = size - 1; });
  } catch (err) {
    checkSource(runtime);
    throw failure ?? err;
  } finally {
    runtime.signal.removeEventListener('abort', close);
    close();
  }
}
