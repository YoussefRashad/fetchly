import type { IncomingMessage } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { inspectRemoteVideo } from '../src/main/mediaExport';
import { validatePart } from '../src/main/mediaExportRemote';

describe('direct MP4 range transport', () => {
  const origin = 'https://example.org/video.mp4';
  const sample = {
    statusCode: 206,
    headers: { 'content-range': 'bytes 0-16383/100000', 'content-length': '16384', etag: '"first"' },
  };
  it.each([
    { 'content-range': 'bytes 1-16384/100000' },
    { 'content-range': 'bytes 0-16383/*' },
    { 'content-range': 'bytes 0-16383/2147483649' },
    { 'content-range': 'bytes 0-16383/16383' },
    { 'content-range': 'bytes 0-16383/16384' },
    { 'content-length': '16383' },
    { 'transfer-encoding': 'chunked' },
    { 'content-encoding': 'gzip' },
  ])('refuses an ambiguous, shifted or oversized response', headers => {
    expect(() => validatePart({ statusCode: 206, headers: { ...sample.headers, ...headers } }, origin, 0, 16383)).toThrow();
  });
  it('checks the final URL, validator and total at every seek', () => {
    const first = validatePart(sample, origin, 0, 16383);
    const second = {
      statusCode: 206,
      headers: { ...sample.headers, 'content-range': 'bytes 16384-32767/100000' },
    };
    expect(validatePart(second, origin, 16384, 32767, first)).toEqual(first);
    expect(() => validatePart(second, origin + '?changed', 16384, 32767, first)).toThrow('sourceChanged');
    expect(() => validatePart(second, origin, 16384, 32767, { ...first, size: 99999 })).toThrow('sourceChanged');
    expect(() => validatePart(second, origin, 16384, 32767, { ...first, validator: '"old"' })).toThrow('sourceChanged');
  });
  it('destroys a 200 response without reading its body and never falls back to an ordinary GET', async () => {
    const destroy = vi.fn();
    const response = { statusCode: 200, headers: {}, destroy } as unknown as IncomingMessage;
    const publicGet = vi.fn(async () => ({ response, url: origin }));
    await expect(inspectRemoteVideo(origin, { signal: new AbortController().signal, ffmpeg: '', publicGet }))
      .rejects.toMatchObject({ code: 'unsupported' });
    expect(destroy).toHaveBeenCalledOnce();
    expect(publicGet).toHaveBeenCalledExactlyOnceWith(origin, expect.objectContaining({ range: 'bytes=0-16383' }));
  });
  it('never sends authentication from a URL or opens a non-web protocol', async () => {
    const publicGet = vi.fn();
    for (const url of ['https://user@example.org/a.mp4', 'ftp://example.org/a', 'file:///x']) {
      await expect(inspectRemoteVideo(url, { signal: new AbortController().signal, ffmpeg: '', publicGet }))
        .rejects.toMatchObject({ code: 'invalid' });
    }
    expect(publicGet).not.toHaveBeenCalled();
  });
});
