import { randomBytes } from 'node:crypto';
import { lstatSync, realpathSync, type BigIntStats } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { canPlay } from '../shared/playable';
import type { Job } from '../shared/types';
import { isAbsoluteDir, isUsableDoneName } from './jobs/validate';
import { isStableLeaf } from './naming';
import { finishedLeaf } from './ownedLeaf';
import { folderIdentity, isFixedDir, isReservedDir, touchesAppData, touchesToolDir } from './reservedDir';
import { isWorkFolder, wouldCreateWorkFolder } from './workFolder';

interface PlaybackDeps {
  jobs(): Job[];
  userData: string;
  tmpDir: string;
}

const info = (path: string) => lstatSync(path, { bigint: true });
const same = (a: BigIntStats, b: BigIntStats) =>
  a.dev !== 0n && a.ino !== 0n && a.dev === b.dev && a.ino === b.ino;
const unchanged = (a: BigIntStats, b: BigIntStats) =>
  same(a, b) && b.isFile() && b.nlink === 1n && a.size === b.size &&
  a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;

function source(deps: PlaybackDeps, id: string) {
  const job = deps.jobs().find(j => j.id === id);
  if (!job || !canPlay(job)) return null;
  const { dir, fileName } = job;
  if (!isUsableDoneName(fileName) || !isStableLeaf(fileName) ||
      !isAbsoluteDir(dir) || !/^[a-z]:[\\/]/iu.test(dir) || !isFixedDir(dir)) return null;
  const ext = extname(fileName).toLowerCase();
  const folder = info(dir);
  if (!folder.isDirectory() || realpathSync.native(dir).toLowerCase() !== resolve(dir).toLowerCase() ||
      !folderIdentity(dir) || isReservedDir(dir, deps.tmpDir) || touchesAppData(dir, deps.userData) ||
      touchesToolDir(dir, join(deps.userData, 'bin')) || isWorkFolder(dir, deps.userData) ||
      wouldCreateWorkFolder(dir, deps.userData) || !finishedLeaf(dir, fileName)) return null;

  const path = join(dir, fileName);
  const stat = info(path);
  const size = Number(stat.size);
  if (!unchanged(stat, stat) || size <= 0 || !Number.isSafeInteger(size) ||
      (job.finalBytes !== undefined && job.finalBytes !== size)) return null;

  // Queue snapshots copy the list but retain the actual Job until it is replaced.
  const valid = () => deps.jobs().find(j => j.id === id) === job && job.state === 'done' &&
    job.dir === dir && job.fileName === fileName && same(folder, info(dir)) && unchanged(stat, info(path));
  return { path, stat, size, valid, mime: ext === '.webm' ? 'video/webm' : 'video/mp4' };
}

// Walk only the box headers on the route to the video handler. In particular a
// multi-GB mdat before moov is a seek, never an allocation or a full scan.
async function mp4Video(file: FileHandle, size: number, signal: AbortSignal) {
  const header = Buffer.alloc(28);
  const route = ['moov', 'trak', 'mdia', 'hdlr'];
  let budget = 256;
  let video = false;
  let media = false;
  async function boxes(start: number, end: number, depth: number): Promise<boolean> {
    for (let pos = start; pos < end;) {
      if (signal.aborted) return false;
      const length = Math.min(header.length, end - pos);
      if (--budget < 0 || length < 8 || (await file.read(header, 0, length, pos)).bytesRead !== length) return false;
      const small = header.readUInt32BE(0);
      const type = header.toString('latin1', 4, 8);
      const offset = small === 1 ? 16 : 8;
      if (length < offset) return false;
      const bytes = small === 1 ? Number(header.readBigUInt64BE(8)) : small || end - pos;
      if (bytes < offset || bytes > end - pos) return false;
      if (pos === 0 && (type !== 'ftyp' || bytes < offset + 8)) return false;
      if (depth === 0 && type === 'mdat' && bytes > offset) media = true;
      if (type === route[depth] && !video) {
        if (type === 'hdlr') {
          video = bytes >= offset + 12 && header.toString('latin1', offset + 8, offset + 12) === 'vide';
        } else if (!await boxes(pos + offset, pos + bytes, depth + 1)) return false;
      }
      if (video && media) break;
      pos += bytes;
    }
    return true;
  }
  return await boxes(0, size, 0) && video && media;
}

// WebM stores its document type and track entries before the clusters.
// Limit metadata to a prefix and only descend through these known elements.
function webmVideo(data: Buffer, fileSize: number) {
  function element(start: number, end: number, target: number) {
    let pos = start;
    const limit = Math.min(end, data.length);
    while (pos < limit) {
      // EBML VINT width = leading zero bits of its first byte + 1.
      const idBytes = Math.clz32(data[pos]!) - 23;
      if (idBytes > 4 || pos + idBytes >= limit) return null;
      const id = data.readUIntBE(pos, idBytes);
      pos += idBytes;
      const width = Math.clz32(data[pos]!) - 23;
      if (width > 8 || pos + width > limit) return null;
      let size = data[pos]! & (255 >> width);
      let unknown = size === (255 >> width);
      for (let i = 1; i < width; i++) {
        unknown = unknown && data[pos + i] === 255;
        size = size * 256 + data[pos + i]!;
      }
      pos += width;
      // A finite size must fit its parent and the actual file, even outside our read prefix.
      const container = id === 0x18538067 || id === 0x1f43b675;
      if (unknown && !container) return null;
      if (!unknown && size > end - pos) return null;
      const next = unknown ? end : pos + size;
      if (next > limit && !container) return null;
      if (id === target) return { start: pos, end: next };
      pos = next;
    }
    return null;
  }
  const header = element(0, data.length, 0x1a45dfa3);
  if (!header || data.readUInt32BE() !== 0x1a45dfa3) return false;
  const type = element(header.start, header.end, 0x4282);
  if (!type || data.toString('latin1', type.start, type.end) !== 'webm') return false;
  const segment = element(header.end, fileSize, 0x18538067);
  if (!segment) return false;
  const tracks = element(segment.start, segment.end, 0x1654ae6b);
  const cluster = element(segment.start, segment.end, 0x1f43b675);
  if (!tracks || !cluster || cluster.start === cluster.end) return false;
  for (let pos = tracks.start; pos < tracks.end;) {
    const track = element(pos, tracks.end, 0xae);
    if (!track) return false;
    const kind = element(track.start, track.end, 0x83);
    if (kind && kind.end - kind.start === 1 && data[kind.start] === 1) return true;
    pos = track.end;
  }
  return false;
}

async function isVideo(file: FileHandle, size: number, mime: string, signal: AbortSignal) {
  if (mime === 'video/mp4') return mp4Video(file, size, signal);
  const prefix = Buffer.alloc(Math.min(size, 256 * 1024));
  return (await file.read(prefix, 0, prefix.length, 0)).bytesRead === prefix.length && webmVideo(prefix, size);
}

function byteRange(value: string | null, size: number) {
  if (value === null) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/iu.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const first = Number(match[1]);
  const last = Number(match[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return null;
  const start = match[1] ? first : Math.max(0, size - last);
  const end = match[1] && match[2] ? Math.min(last, size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

const close = (file: FileHandle) => file.close().catch(() => {});

function stream(file: FileHandle, signal: AbortSignal, valid: () => boolean, start: number, end: number) {
  let pos = start;
  let closed = false;
  let cancel: () => void;
  function finish() {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', cancel);
    return close(file);
  }
  return new ReadableStream<Uint8Array>({
    start(controller) {
      cancel = () => {
        if (closed) return;
        controller.error(new Error('Playback stopped'));
        void finish();
      };
      signal.addEventListener('abort', cancel, { once: true });
    },
    async pull(controller) {
      try {
        const chunk = new Uint8Array(Math.min(end - pos + 1, 256 * 1024));
        const { bytesRead } = await file.read(chunk, 0, chunk.length, pos);
        if (closed) return;
        if (!bytesRead || !valid()) return cancel();
        pos += bytesRead;
        controller.enqueue(chunk.subarray(0, bytesRead));
        if (pos > end) {
          controller.close();
          await finish();
        }
      } catch {
        cancel();
      }
    },
    cancel: finish,
  }, { highWaterMark: 0 });
}

export function createVideoPlayback(deps: PlaybackDeps) {
  let generation = new AbortController();
  let active: { url: string; video: NonNullable<ReturnType<typeof source>> } | null = null;

  function clear() {
    active = null;
    generation.abort();
    generation = new AbortController();
  }

  async function openVideo(id: string): Promise<string | null> {
    clear();
    const { signal } = generation;
    try {
      const video = source(deps, id);
      if (!video) return null;
      const file = await open(video.path, 'r');
      try {
        if (signal.aborted || !unchanged(video.stat, await file.stat({ bigint: true })) ||
            !await isVideo(file, video.size, video.mime, signal)) return null;
      } finally {
        await close(file);
      }
      if (signal.aborted || !video.valid()) return null;
      const url = 'fetchly-video://local/' + randomBytes(32).toString('base64url');
      active = { url, video };
      return url;
    } catch {
      return null;
    }
  }

  async function handle(request: Request): Promise<Response> {
    const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    const deny = (status = 404) => new Response(null, { status, headers });
    if (!active || request.url !== active.url) return deny();
    if (request.method !== 'GET' && request.method !== 'HEAD') return deny(405);
    const { video } = active;
    const { size, mime, valid } = video;
    let file: FileHandle | undefined;
    try {
      const signal = AbortSignal.any([generation.signal, request.signal]);
      if (signal.aborted || !valid()) return deny();
      file = await open(video.path, 'r');
      if (!unchanged(video.stat, await file.stat({ bigint: true })) || signal.aborted || !valid()) return deny();
      const range = request.headers.get('range');
      const part = byteRange(range, size);
      headers.set('Accept-Ranges', 'bytes');
      if (!part) {
        headers.set('Content-Range', `bytes */${size}`);
        return deny(416);
      }
      const { start, end } = part;
      headers.set('Content-Type', mime);
      headers.set('Content-Length', String(end - start + 1));
      if (range) headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
      const body = request.method === 'HEAD' ? null : stream(file, signal, valid, start, end);
      const res = new Response(body, { status: range ? 206 : 200, headers });
      if (body) file = undefined; // The stream now owns this descriptor.
      return res;
    } catch {
      return deny();
    } finally {
      if (file) await close(file);
    }
  }

  return { open: openVideo, clear, handle };
}
