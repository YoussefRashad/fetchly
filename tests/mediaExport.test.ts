import { describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';

vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(), spawn: vi.fn(),
}));
import { exportVideo, inspectLocalVideo, inspectRemoteVideo } from '../src/main/mediaExport';
import { inspect, mediaFacts, encodeArgs, validateRange } from '../src/main/mediaExportFfmpeg';

describe('media exports', () => {
  const runtime = { signal: new AbortController().signal, ffmpeg: 'ffmpeg' };
  const path = 'C:\\Video\\رحلة 100% $.mp4';
  it.each([
    [3199971767, 'decode'], [-1094995529, 'decode'], [1, 'failed'], [null, 'failed'],
  ] as const)('maps invalid video data to an actionable message without diagnostics (exit %s)', async (exit, code) => {
    const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), stdout: new EventEmitter() });
    vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>);
    const pending = inspect({ ...runtime, ffmpeg: resolve('ffmpeg.exe') }, path, false);
    child.stderr.emit('data', Buffer.from('private tool details'));
    child.emit('close', exit);
    await expect(pending).rejects.toMatchObject({ code, message: code });
  });

  it('refuses forged presets, invalid paths and pre-cancelled work before spawning', async () => {
    await expect(exportVideo({ kind: 'convert', height: 1 as 720, path }, runtime)).rejects.toMatchObject({ code: 'invalid' });
    await expect(inspectLocalVideo('relative.mp4', runtime)).rejects.toMatchObject({ code: 'invalid' });
    await expect(inspectRemoteVideo('file:///x', runtime)).rejects.toMatchObject({ code: 'invalid' });
    await expect(exportVideo({ kind: 'convert', height: 720, path }, {
      ...runtime, signal: AbortSignal.abort(),
    })).rejects.toMatchObject({ code: 'cancelled' });
  });

  it.each([[0, 0], [-1, 1000], [2, 1], [100, 1099], [0, 300001], [0, NaN], [0, 0.1], [0, Infinity]])(
    'rejects invalid local range %s to %s', (start, end) => {
      expect(() => validateRange(start, end, 1200000, false)).toThrow();
    });
  it('requires partial retrieval for a remote clip and supports minutes 10 through 18', () => {
    expect(() => validateRange(600000, 1080000, 1200000, true)).not.toThrow();
    expect(() => validateRange(600000, 1200000, 1200000, true)).not.toThrow();
    expect(() => validateRange(0, 1200000, 1200000, true)).toThrow();
    expect(() => validateRange(0, 1200001, 1200000, true)).toThrow();
    expect(() => validateRange(0, 300000, 300000, false)).not.toThrow();
  });
  const video = '    Stream #0:0[0x1](und): Video: h264 (High), yuv420p(progressive), 1920x1080, 30 fps\n';
  const audio = '    Stream #0:1[0x2](und): Audio: aac, 44100 Hz\n';
  const duration = '  Duration: 00:01:13.52, start: 0.000000, bitrate: 1000 kb/s\n';
  it('requires one regular video and known finite duration, preserving optional audio', () => {
    expect(mediaFacts(duration + video + audio)).toEqual({ durationMs: 73520, hasAudio: true });
    expect(mediaFacts(duration + video).hasAudio).toBe(false);
    for (const bad of [video, duration + audio, duration + video + video,
      duration + video.replace('30 fps', '(attached pic)'), duration + video.replace('1920', '9600'),
      duration + video.replace('progressive', 'bt2020nc/bt2020/smpte2084')]) {
      expect(() => mediaFacts(bad)).toThrow();
    }
  });
  it('uses a local MOV-only input and fixed encoding switches for separate copies', () => {
    const args = encodeArgs({ kind: 'convert', height: 480, path }, path);
    expect(args[args.indexOf('-i') + 1]).toBe(path);
    expect(args[args.indexOf('-protocol_whitelist') + 1]).toBe('file');
    expect(args).toEqual(expect.arrayContaining(['-n', 'mov', '-enable_drefs', '-use_absolute_path', '0:a:0?', 'libx264', 'aac']));
    expect(args).not.toContain('output.mp4');
    expect(args.slice(-3)).toEqual(['-fd', '3', 'fd:']);
    expect(args[args.indexOf('-vf') + 1]).toContain('480');
  });
  it('passes only the loopback input and trims a non-keyframe range precisely', () => {
    const args = encodeArgs({ kind: 'remote', dir: 'unused', url: 'https://example.org/a', startMs: 1240, endMs: 8760 },
      'http://127.0.0.1:1/example');
    expect(args).not.toContain('https://example.org/a');
    expect(args[args.indexOf('-ss') + 1]).toBe('1.240');
    expect(args[args.indexOf('-t') + 1]).toBe('7.520');
    expect(args[args.indexOf('-protocol_whitelist') + 1]).toBe('http,tcp');
  });
});
