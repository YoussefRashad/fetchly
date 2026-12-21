import { spawn } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { killTree } from './killTree';
import { checkSource, MAX_OUTPUT, MediaExportError, type MediaExportRequest, type MediaRuntime } from './mediaExportTypes';

export function validateRange(start: number, end: number, duration: number, remote: boolean): void {
  if (![start, end, duration].every(Number.isSafeInteger) || start < 0 || end > duration ||
      end - start < 1000 || (remote ? end - start === duration : end - start > 300000)) {
    throw new MediaExportError('invalid');
  }
}

export function mediaFacts(output: string): { durationMs: number; hasAudio: boolean } {
  const input = output.split(/^Stream mapping:|^Output #/mu, 1)[0] ?? '';
  const duration = /^ {2}Duration: (\d{2,}):(\d\d):(\d\d)\.(\d{2,3})/mu.exec(input);
  const durationMs = duration && ((Number(duration[1]) * 60 + Number(duration[2])) * 60 +
    Number(duration[3])) * 1000 + Number(duration[4]?.padEnd(3, '0'));
  const streams = input.split('\n').filter(line => /^ +Stream #0:\d+/u.test(line));
  const videos = streams.filter(line => line.includes(': Video:'));
  const video = videos[0] ?? '';
  const dims = /,\s*(\d+)x(\d+)\b/u.exec(video);
  if (!durationMs || !Number.isSafeInteger(durationMs) || durationMs > 86400000 || videos.length !== 1 ||
      /attached pic|smpte2084|arib-std-b67|bt2020|unknown codec/iu.test(video) ||
      !dims || Math.min(Number(dims[1]), Number(dims[2])) < 2 ||
      Math.max(Number(dims[1]), Number(dims[2])) > 4096 || Number(dims[1]) * Number(dims[2]) > 4096 * 2160) {
    throw new MediaExportError('unsupported');
  }
  return { durationMs, hasAudio: streams.some(line => line.includes(': Audio:')) };
}

function readArgs(input: string, remote: boolean, startMs?: number): string[] {
  return [
    '-hide_banner', '-nostdin', '-n', '-xerror', '-nostats', '-progress', 'pipe:1',
    '-protocol_whitelist', remote ? 'http,tcp' : 'file',
    '-f', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0',
    '-probesize', '1048576', '-analyzeduration', '1000000', '-threads', '2',
    ...(remote ? ['-seekable', '1'] : []),
    ...(startMs === undefined ? [] : ['-ss', (startMs / 1000).toFixed(3)]),
    '-i', input, '-map', '0:V:0', '-map', '0:a:0?', '-sn', '-dn',
  ];
}

export function encodeArgs(req: MediaExportRequest, input: string): string[] {
  const scale = req.kind === 'convert'
    ? "scale=-2:'min(ih," + req.height + ")':flags=lanczos," : '';
  return [
    ...readArgs(input, req.kind === 'remote', req.kind === 'convert' ? undefined : req.startMs),
    ...(req.kind === 'convert' ? [] : ['-t', ((req.endMs - req.startMs) / 1000).toFixed(3)]),
    '-map_metadata', '-1', '-map_chapters', '-1',
    '-vf', scale + 'pad=ceil(iw/2)*2:ceil(ih/2)*2',
    '-threads', '2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', req.kind === 'convert' ? '25' : '21',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-fs', String(MAX_OUTPUT), '-f', 'mp4', '-fd', '3', 'fd:',
  ];
}

/** Bound retained diagnostics and never propagate raw messages, argv or process errors. */
async function run(rt: MediaRuntime, args: string[], timeoutMs: number, targetMs?: number, outputFd?: number) {
  checkSource(rt);
  if (!isAbsolute(rt.ffmpeg)) throw new MediaExportError('failed');
  const proc = spawn(rt.ffmpeg, args, {
    windowsHide: true, shell: false, stdio: outputFd === undefined ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe', outputFd],
    env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP },
  });
  let stopped = false;
  const stop = () => {
    if (stopped || proc.exitCode !== null || proc.signalCode !== null) return;
    stopped = true;
    killTree(proc);
  };
  const timer = setTimeout(stop, timeoutMs);
  rt.signal.addEventListener('abort', stop, { once: true });
  let info = '';
  let line = '';
  let timeMs = 0;
  let frames = 0;
  let space = false;
  proc.stderr!.on('data', (chunk: Buffer) => {
    if (info.length < 65536) info += chunk.toString().slice(0, 65536 - info.length);
    if (/no space left|disk is full/iu.test(chunk.toString())) space = true;
  });
  proc.stdout!.on('data', (chunk: Buffer) => {
    const lines = (line + chunk.toString()).split('\n');
    line = (lines.pop() ?? '').slice(-256);
    for (const value of lines) {
      const time = /^out_time_us=(\d+)/u.exec(value);
      if (time) {
        timeMs = Number(time[1]) / 1000;
        if (targetMs) rt.onProgress?.(Math.min(98, Math.floor(timeMs * 98 / targetMs)));
      }
      const frame = /^frame=(\d+)/u.exec(value);
      if (frame) frames = Number(frame[1]);
    }
  });
  try {
    const code = await new Promise<number | null>(resolve => {
      proc.once('error', stop);
      proc.once('close', resolve);
    });
    checkSource(rt);
    if (space) throw new MediaExportError('space');
    // AVERROR_INVALIDDATA is a signed 32-bit result. Windows may expose it unsigned.
    if (!stopped && code !== null && (code | 0) === -1094995529) throw new MediaExportError('decode');
    if (stopped || code !== 0 || !frames) throw new MediaExportError('failed');
    return { info, timeMs };
  } finally {
    clearTimeout(timer);
    rt.signal.removeEventListener('abort', stop);
  }
}

export async function inspect(rt: MediaRuntime, input: string, remote: boolean) {
  const result = await run(rt, [...readArgs(input, remote), '-frames:v', '1', '-an', '-f', 'null', '-'], 30000);
  return mediaFacts(result.info);
}

export async function encode(rt: MediaRuntime, req: MediaExportRequest, input: string, output: string,
  expected: { durationMs: number; hasAudio: boolean }, beforeDecode: () => void, outputFd: number): Promise<void> {
  const target = req.kind === 'convert' ? expected.durationMs : req.endMs - req.startMs;
  await run(rt, encodeArgs(req, input), 900000, target, outputFd);
  beforeDecode();
  // FFmpeg can return success when its size cap shortens a file. Decode and check both clocks.
  const checked = await run(rt, [...readArgs(output, false), '-f', 'null', '-'], 900000);
  const facts = mediaFacts(checked.info);
  if (facts.hasAudio !== expected.hasAudio || Math.abs(facts.durationMs - target) > 125 ||
      Math.abs(checked.timeMs - target) > 125) throw new MediaExportError('failed');
}
