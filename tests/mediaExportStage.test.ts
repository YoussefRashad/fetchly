import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, linkSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportVideo, inspectLocalVideo, type MediaRuntime } from '../src/main/mediaExport';
import { encode, inspect } from '../src/main/mediaExportFfmpeg';

vi.mock('../src/main/mediaExportFfmpeg', async importOriginal => ({
  ...await importOriginal<typeof import('../src/main/mediaExportFfmpeg')>(),
  encode: vi.fn(),
  inspect: vi.fn(),
}));

describe('local media export publication', () => {
  let dir: string;
  const name = 'رحلة $ 100%.mp4';
  const output = 'رحلة $ 100% 480p.mp4';
  const request = () => ({ kind: 'convert', path: join(dir, name), height: 480 } as const);
  let rt: MediaRuntime;
  beforeEach(() => {
    vi.resetAllMocks();
    dir = mkdtempSync(join(realpathSync.native(tmpdir()), 'fetchly-export-'));
    writeFileSync(request().path, 'source');
    rt = { signal: new AbortController().signal, ffmpeg: 'unused' };
    vi.mocked(inspect).mockResolvedValue({ durationMs: 3000, hasAudio: false });
    vi.mocked(encode).mockImplementation(async (_rt, _req, input, dest, _info, beforeDecode) => {
      expect(input).not.toBe(request().path);
      expect(readFileSync(input, 'utf8')).toBe('source');
      writeFileSync(dest, 'export');
      beforeDecode();
    });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('measures the verified source and final copy separately when a conversion grows', async () => {
    writeFileSync(request().path, 'abc');
    vi.mocked(encode).mockImplementationOnce(async (_rt, _req, _input, dest, _info, beforeDecode) => {
      writeFileSync(dest, 'larger');
      beforeDecode();
    });
    expect(await exportVideo(request(), rt)).toEqual({ path: join(dir, output), bytes: 6, sourceBytes: 3 });
  });

  it('respects both disk collisions and live queue reservations, preserving the source', async () => {
    writeFileSync(join(dir, output), 'existing');
    rt.reservesPath = path => path.endsWith(' (2).mp4');
    const { path } = await exportVideo(request(), rt);
    expect(path).toBe(join(dir, 'رحلة $ 100% 480p (3).mp4'));
    expect(readFileSync(path, 'utf8')).toBe('export');
    expect(readFileSync(request().path, 'utf8')).toBe('source');
    expect(readFileSync(join(dir, output), 'utf8')).toBe('existing');
    expect(readdirSync(dir)).toHaveLength(3);
  });

  it('preserves a 24-hour endpoint in a clip filename instead of wrapping to midnight', async () => {
    vi.mocked(inspect).mockResolvedValueOnce({ durationMs: 86400000, hasAudio: false });
    const { path } = await exportVideo({ kind: 'clip', path: request().path, startMs: 86398500, endMs: 86400000 }, rt);
    expect(path).toBe(join(dir, 'رحلة $ 100% 23-59-58.500 - 24-00-00.mp4'));
  });

  it('notices a different local file at the checked path before encoding', async () => {
    const identify = vi.fn();
    await inspectLocalVideo(request().path, { ...rt, identify });
    renameSync(request().path, join(dir, 'original.mp4'));
    writeFileSync(request().path, 'second');
    await inspectLocalVideo(request().path, { ...rt, identify });
    expect(encode).not.toHaveBeenCalled();
    expect(identify).toHaveBeenCalledTimes(2);
    expect(identify.mock.calls[0]?.[0]).not.toEqual(identify.mock.calls[1]?.[0]);
  });

  it('refuses a hard-linked input before opening an encoder', async () => {
    linkSync(request().path, join(dir, 'alias.mp4'));
    await expect(exportVideo(request(), rt)).rejects.toMatchObject({ code: 'unsupported' });
    expect(inspect).not.toHaveBeenCalled();
    expect(encode).not.toHaveBeenCalled();
  });

  it('rejects a replaced input even when the path and size are unchanged', async () => {
    vi.mocked(inspect).mockImplementationOnce(async () => {
      renameSync(request().path, join(dir, 'moved.mp4'));
      writeFileSync(request().path, 'second');
      return { durationMs: 3000, hasAudio: false };
    });
    await expect(exportVideo(request(), rt)).rejects.toMatchObject({ code: 'sourceChanged' });
    expect(encode).not.toHaveBeenCalled();
    expect(readdirSync(dir)).toHaveLength(2);
  });

  it('aborts publication on cancellation or a source removed during validation', async () => {
    const abort = new AbortController();
    rt.signal = abort.signal;
    vi.mocked(encode).mockImplementationOnce(async (_rt, _req, _input, dest, _info, beforeDecode) => {
      writeFileSync(dest, 'encoded');
      beforeDecode();
      abort.abort();
    });
    await expect(exportVideo(request(), rt)).rejects.toMatchObject({ code: 'cancelled' });
    expect(readdirSync(dir)).toEqual([name]);
  });

  it('does not publish or unlink a foreign staging file substituted during verification', async () => {
    let outputPath = '';
    vi.mocked(encode).mockImplementationOnce(async (_rt, _req, _input, dest, _info, beforeDecode) => {
      writeFileSync(dest, 'encoded');
      beforeDecode();
      outputPath = dest;
      renameSync(dest, dest + '.elsewhere');
      writeFileSync(dest, 'foreign');
    });
    await expect(exportVideo(request(), rt)).rejects.toMatchObject({ code: 'sourceChanged' });
    expect(readFileSync(outputPath, 'utf8')).toBe('foreign');
    expect(readdirSync(dir)).not.toContain(output);
  });

  it.each(['failed', 'complete'])('never adopts an unrelated encoder output on %s', async outcome => {
    let path = '';
    vi.mocked(encode).mockImplementationOnce(async (_rt, _req, _input, dest, _info, beforeDecode) => {
      path = dest;
      if (existsSync(dest)) renameSync(dest, dest + '.moved');
      writeFileSync(dest, 'other file');
      if (outcome === 'failed') throw new Error('encoder stopped');
      beforeDecode();
    });
    await expect(exportVideo(request(), rt)).rejects.toMatchObject({ code: outcome === 'failed' ? 'failed' : 'sourceChanged' });
    expect(readFileSync(path, 'utf8')).toBe('other file');
    expect(readdirSync(dir)).not.toContain(output);
  });

  it('maps disk exhaustion without propagating raw errors and cleans partial exports', async () => {
    vi.mocked(encode).mockImplementationOnce(async (_rt, _req, _input, dest) => {
      writeFileSync(dest, 'partial');
      throw Object.assign(new Error('private diagnostics'), { code: 'ENOSPC' });
    });
    await expect(exportVideo(request(), rt)).rejects.toMatchObject({ code: 'space', message: 'space' });
    expect(readdirSync(dir)).toEqual([name]);
  });
});
