import { linkSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createVideoPlayback } from '../src/main/videoPlayback';
import { makeJob } from './helpers';

// Minimal container metadata. Decoding the compressed frames belongs to Chromium.
function box(type: string, payload: Buffer) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + payload.length);
  header.write(type, 4);
  return Buffer.concat([header, payload]);
}

function mp4(length = 40, track = 'vide') {
  const handler = box('hdlr', Buffer.concat([Buffer.alloc(8), Buffer.from(track), Buffer.alloc(12)]));
  return Buffer.concat([
    box('ftyp', Buffer.from('isom0000mp42')),
    box('mdat', Buffer.alloc(length, 77)),
    box('moov', box('trak', box('mdia', handler))),
  ]);
}

const webm = Buffer.from('1a45dfa3874282847765626d18538067ff1654ae6b85ae838381011f43b67581ff', 'hex');

let root: string;
let player: ReturnType<typeof createVideoPlayback>;
function setup(fileName = 'private.mp4', data = mp4()) {
  root = mkdtempSync(join(realpathSync.native(tmpdir()), 'fetchly-playback-'));
  const userData = join(root, 'profile');
  const dir = join(root, 'downloads');
  const tmpDir = join(userData, 'tmp');
  mkdirSync(tmpDir, { recursive: true });
  mkdirSync(dir);
  const path = join(dir, fileName);
  writeFileSync(path, data);
  const job = makeJob({ id: 'internal-job', state: 'done', dir, fileName });
  const jobs = [job];
  player = createVideoPlayback({ jobs: () => jobs, userData, tmpDir });
  return { fileName, job, jobs, userData, tmpDir, path, data, open: () => player.open(job.id) };
}

afterEach(() => {
  player?.clear();
  if (root) rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

function request(url: string, range?: string, method = 'GET') {
  return player.handle(new Request(url, { method, headers: range ? { range } : {} }));
}

describe.runIf(process.platform === 'win32')('local video playback', () => {
  it.each([
    ['private.MP4', mp4(), 'video/mp4'],
    ['private.m4v', mp4(), 'video/mp4'],
    ['private.webm', webm, 'video/webm'],
  ] as const)('serves %s only through its opaque URL', async (name, data, mime) => {
    const { open, job } = setup(name, data);
    job.kind = 'file';
    const url = (await open())!;
    expect(url).toMatch(/^fetchly-video:\/\/local\/[a-z0-9_-]{32,}$/iu);
    expect(url).not.toContain(job.id);
    expect(url).not.toContain('private');
    const res = await request(url);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe(mime);
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(data);
    for (const invalid of [url + '?x', url + '/a', url + '#a', url.replace('local', 'remote')]) {
      const denied = await request(invalid);
      expect(denied.status).toBe(404);
      expect(denied.body).toBeNull();
    }
    expect((await request(url, undefined, 'POST')).status).toBe(405);
  });

  it('supports HEAD and bounded, open, clamped and suffix seeks', async () => {
    const { open, data } = setup();
    const url = (await open())!;
    const head = await request(url, undefined, 'HEAD');
    expect(head.body).toBeNull();
    expect(head.headers.get('content-length')).toBe(String(data.length));
    const last = data.length - 1;
    for (const [range, start, end] of [
      ['bytes=0-0', 0, 0], ['bytes=7-16', 7, 16], ['bytes=10-', 10, last],
      ['bytes=2-999', 2, last], ['bytes=-12', last - 11, last], ['bytes=-999', 0, last],
    ] as const) {
      const res = await request(url, range);
      expect(res.status).toBe(206);
      expect(res.headers.get('content-range')).toBe(`bytes ${start}-${end}/${data.length}`);
      expect(res.headers.get('content-length')).toBe(String(end - start + 1));
      expect(Buffer.from(await res.arrayBuffer())).toEqual(data.subarray(start, end + 1));
    }
    const part = await request(url, 'bytes=0-1', 'HEAD');
    expect(part.status).toBe(206);
    expect(part.body).toBeNull();
    for (const bad of ['items=0-2', 'bytes=-', 'bytes=-0', 'bytes=5-4', 'bytes=0-1,3-4',
      'bytes=1e2-', 'bytes=99999999999999999999-', `bytes=${data.length}-`]) {
      const res = await request(url, bad);
      expect(res.status).toBe(416);
      expect(res.headers.get('content-range')).toBe(`bytes */${data.length}`);
      expect(res.body).toBeNull();
    }
  });

  it('revokes the previous URL, including stale opens and in-flight requests', async () => {
    const { open } = setup();
    const stale = open();
    const current = open();
    expect(await stale).toBeNull();
    const url = (await current)!;
    expect(url).toBeTruthy();
    const pending = request(url);
    const next = await open();
    expect(next).toBeTruthy();
    expect(next).not.toBe(url);
    expect((await pending).status).toBe(404);
    expect((await request(url)).status).toBe(404);
    const late = open();
    player.clear();
    expect(await late).toBeNull();
    expect((await request(next!)).status).toBe(404);
  });

  it.each(['clear', 'abort', 'replace', 'remove', 'modify'])('stops streaming on %s', async reason => {
    const { open, jobs, path } = setup('video.mp4', mp4(2 ** 20));
    const url = (await open())!;
    const abort = new AbortController();
    const res = await player.handle(new Request(url, { signal: abort.signal }));
    const reader = res.body!.getReader();
    expect((await reader.read()).value!.byteLength).toBeLessThan(2 ** 20);
    if (reason === 'clear') player.clear();
    if (reason === 'abort') abort.abort();
    if (reason === 'replace') await open();
    if (reason === 'remove') jobs.pop();
    if (reason === 'modify') writeFileSync(path, 'changed');
    await expect(reader.read()).rejects.toThrow('Playback stopped');
  });

  it('cancels one read without revoking subsequent seeks', async () => {
    const { open } = setup();
    const url = (await open())!;
    const abort = new AbortController();
    abort.abort();
    expect((await player.handle(new Request(url, { signal: abort.signal }))).body).toBeNull();
    await (await request(url)).body!.cancel();
    expect((await request(url, 'bytes=2-5', 'HEAD')).status).toBe(206);
  });

  it('supports concurrent seeks and MP4 extended box sizes', async () => {
    const normal = mp4();
    const extended = Buffer.alloc(16);
    extended.writeUInt32BE(1);
    extended.write('mdat', 4);
    extended.writeBigUInt64BE(48n, 8);
    const data = Buffer.concat([normal.subarray(0, 20), extended, Buffer.alloc(32, 4), normal.subarray(68)]);
    const { open } = setup('video.mp4', data);
    const url = (await open())!;
    const [a, b] = await Promise.all([request(url, 'bytes=0-8'), request(url, 'bytes=-4')]);
    expect(Buffer.from(await b.arrayBuffer())).toEqual(data.subarray(-4));
    expect(Buffer.from(await a.arrayBuffer())).toEqual(data.subarray(0, 9));
  });

  it.each(['missing', 'replaced', 'renamed', 'removed', 'state', 'link', 'directory', 'different job'])(
    'rejects a %s source on the next seek', async reason => {
      const { open, jobs, job, path, data } = setup();
      const url = (await open())!;
      expect(url).toBeTruthy();
      if (reason === 'missing') rmSync(path);
      if (reason === 'replaced') {
        renameSync(path, path + '.old');
        writeFileSync(path, data);
      }
      if (reason === 'renamed') job.fileName = 'else.mp4';
      if (reason === 'removed') jobs.pop();
      if (reason === 'different job') jobs[0] = { ...job };
      if (reason === 'state') job.state = 'paused';
      if (reason === 'link') linkSync(path, path + '.other');
      if (reason === 'directory') {
        renameSync(job.dir, job.dir + '.old');
        symlinkSync(job.dir + '.old', job.dir, 'junction');
      }
      const res = await request(url);
      expect(res.status).toBe(404);
      expect(res.body).toBeNull();
    });

  it('refuses missing, unfinished, unsafe or mismatched files', async () => {
    const { open, job, path, data, fileName, userData, tmpDir } = setup();
    const dir = job.dir;
    expect(await player.open('unknown')).toBeNull();
    job.state = 'queued';
    expect(await open()).toBeNull();
    job.state = 'done';
    for (const unsafe of [null, '../private.mp4', 'NUL.mp4', 'x:y.mp4', 'private.mp4.']) {
      job.fileName = unsafe;
      expect(await open()).toBeNull();
    }
    job.fileName = fileName;
    for (const unsafe of [tmpDir, userData, join(userData, 'bin'), join(userData, 'ytdlp-work-abc123')]) {
      mkdirSync(unsafe, { recursive: true });
      writeFileSync(join(unsafe, fileName), data);
      job.dir = unsafe;
      expect(await open()).toBeNull();
    }
    job.dir = dir;
    job.finalBytes = data.length + 1;
    expect(await open()).toBeNull();
    job.finalBytes = data.length;
    linkSync(path, path + '.other');
    expect(await open()).toBeNull();
  });

  it('rejects an audio-only job even when a video occupies its path', async () => {
    const { job, open } = setup();
    job.quality = { kind: 'audio', format: 'm4a' };
    expect(await open()).toBeNull();
  });

  it('allows an unknown-length segment and a valid cluster beyond the metadata prefix', async () => {
    const data = Buffer.concat([webm.subarray(0, 31), Buffer.from([0x24, 0, 0]), Buffer.alloc(262144)]);
    expect(await setup('large.webm', data).open()).toBeTruthy();
  });

  it.each([
    ['audio.mp4', mp4(4, 'soun')], ['wrong.webm', mp4()], ['wrong.mp4', webm],
    ['empty.mp4', Buffer.alloc(0)], ['fake.mp4', Buffer.from('xxxxftypisom<html>vide')],
    ['short.mp4', mp4().subarray(0, 25)], ['audio.webm', webm.subarray(0, 24)],
    ['cluster-past-eof.webm', Buffer.from(webm).fill(0x82, 31, 32)],
    ['segment-past-eof.webm', Buffer.from(webm).fill(0xfa, 16, 17)],
    ['cluster-past-parent.webm', Buffer.from(webm).fill(0x8f, 16, 17)],
    ['truncated.webm', webm.subarray(0, -6)], ['audio-only.webm', Buffer.from(webm).fill(2, 26, 27)],
    ['broken.webm', Buffer.from(webm).fill(0, 4, 5)], ['broken.mp4', Buffer.from(mp4()).fill(0, 0, 4)],
    ['other.exe', mp4()], ['other.mkv', webm],
  ] as const)('refuses %s', async (name, data) => {
    expect(await setup(name, data).open()).toBeNull();
  });
});
