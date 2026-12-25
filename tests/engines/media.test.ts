import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { cancelUnfixed, engineQueue } from './queueFixture';
import { cookie } from '../logins/fixtures';
import { testCookieFiles } from '../logins/fileFixture';
import { FOLDER_NOT_FIXED } from '../../src/main/extras';
import { parseSnapshotFile } from '../../src/main/jobs/validate';
import { GENERIC_FAILURE, SIGN_IN_HIDDEN, WEB_PAGE } from '../../src/main/appReason';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createWorkFolder } from '../../src/main/workFolder';
import { existsSync, renameSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { testScratch } from '../testScratch';
import { join, resolve, win32 } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineEvent, RunExtras, StartContext } from '../../src/main/engines/engine';
import { isPartialOf, MediaEngine, type Exe } from '../../src/main/engines/media';
import { heightProbeArgs, literalTemplate } from '../../src/main/ytdlp/args';
import * as parser from '../../src/main/ytdlp/parse';
import type { Job } from '../../src/shared/types';
import { makeJob, makeSettings } from '../helpers';
import { sleep, waitFor } from '../wait';

// A3: every process the engine starts goes through this spy, which runs the real spawn, so a spec can read the options
// a start was given (the spawn rule of plan 3.3: `shell: false` is stated, not left to the default).
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const tracked = (...args: Parameters<typeof actual.spawn>) => {
    const child = actual.spawn(...args);
    children.add(child);
    child.once('close', () => children.delete(child));
    return child;
  };
  return { ...actual, spawn: vi.fn(tracked) };
});

vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, lstatSync: vi.fn(fs.lstatSync), readdirSync: vi.fn(fs.readdirSync), existsSync: vi.fn(fs.existsSync), rmSync: vi.fn(fs.rmSync), statSync: vi.fn(fs.statSync) };
});

const FAKE_PATH = resolve('tests/fakes/fake-ytdlp.mjs');
const FAKE: Exe = { command: process.execPath, prefixArgs: [FAKE_PATH] };
const ctx: StartContext = { settings: makeSettings(), rateLimitBytes: null, extras: null };
/** The existing yt-dlp probe output cap (bytes). */
const PROBE_CAP = 64 * 1024 * 1024;
const UNCONFIRMED = 'could not confirm that the download stopped';

let dir: string;
let engine: MediaEngine;
let events: EngineEvent[];
let running: Job[];
const children = new Set<ChildProcess>();
/** Calls of the kill injected by makeEngine, in order. */
let kills: ChildProcess[];
/** When false, the kill injected by makeEngine does nothing (a tree that will not end). */
let killWorks: boolean;

function start(scenario: string, over: Partial<Job> = {}, context: StartContext = ctx): Job {
  process.env['FAKE_YTDLP'] = scenario;
  const job = makeJob({ dir, baseName: 'Clip', ...over });
  running.push(job);
  engine.start(job, context);
  return job;
}

/**
 * Replaces the engine with one whose kill the test watches and can switch off. `probeOutputCap` (Task D, item 4) is
 * passed through to the engine with the rest of `opts`.
 */
function makeEngine(opts: { getWorkFolder?: () => string; deferRelease?: (fn: () => void) => void; cookieFiles?: ReturnType<typeof testCookieFiles>; probeTimeoutMs?: number; stopTimeoutMs?: number; probeOutputCap?: number } = {}, exe: Exe = FAKE): MediaEngine {
  engine = new MediaEngine(exe, 'C:\\bin\\ffmpeg.exe', {
    ...opts,
    kill: (child) => {
      kills.push(child);
      if (killWorks) child.kill();
    },
  });
  engine.on((e) => events.push(e));
  return engine;
}

/** Turns on the args log and returns a reader for its lines. */
function argsLog(): () => string[][] {
  const log = join(dir, 'args.log');
  process.env['FAKE_YTDLP_ARGS'] = log;
  return () =>
    existsSync(log)
      ? readFileSync(log, 'utf8')
          .split('\n')
          .filter((l) => l !== '')
          .map((l) => JSON.parse(l) as string[])
      : [];
}

const lastLine = (lines: string[][]): string[] => {
  const line = lines.at(-1);
  if (!line) throw new Error('no args line');
  return line;
};
const valueOf = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

/** A yt-dlp stand-in whose height probe prints `output` verbatim; every other run is the fake. */
function scriptedProbe(output: Buffer | string): Exe {
  const outFile = join(dir, 'probe-output.bin');
  writeFileSync(outFile, output);
  const script = join(dir, 'scripted-ytdlp.mjs');
  writeFileSync(
    script,
    [
      "import { readFileSync } from 'node:fs';",
      'const args = process.argv.slice(2);',
      "if (args.includes('-J') && args.includes('--no-playlist')) process.stdout.write(readFileSync(" +
        JSON.stringify(outFile) +
        '));',
      `else await import(${JSON.stringify(pathToFileURL(FAKE_PATH).href)});`,
    ].join('\n'),
  );
  return { command: process.execPath, prefixArgs: [script] };
}

/** A JSON object of exactly `bytes` bytes whose only format is 720p. */
function paddedProbe(bytes: number): Buffer {
  const head = '{"formats":[{"height":720}],"pad":"';
  const tail = '"}';
  return Buffer.from(head + 'x'.repeat(bytes - head.length - tail.length) + tail);
}

/** How the height check of `overCapProbe` ends. */
type ProbeEnd =
  | 'hang' // stays until it is killed
  | { exit: number } // exits with this code at once
  | { exit: number; holdUntil: string }; // exits with this code once that file exists: the spec releases it

interface ProbeScript {
  /** The height-check output, written first in one piece. */
  output: Buffer | string;
  /** Further bytes written after `output` (default none), a megabyte at a time. */
  more?: number;
  /** Written to stderr before the end. */
  stderr?: string;
  end: ProbeEnd;
}

/**
 * A yt-dlp stand-in for the over-cap specs; every run that is not the height check is the fake. Its height check
 * writes `output` in one piece, then `more` further bytes (each write finished before the next starts, so a parent
 * that stops reading blocks it), then `stderr`, then ends as `end` says. `holdUntil` is the lingering child without a
 * clock: it lives exactly until the spec creates the file. `aliveAtDownload()` has, for each download that started,
 * whether the height check's process was still alive when that download began (false = it had already ended).
 */
function overCapProbe(script: ProbeScript): { exe: Exe; aliveAtDownload: () => boolean[] } {
  const outFile = join(dir, 'overcap-output.bin');
  const cfgFile = join(dir, 'overcap-config.json');
  const pidFile = join(dir, 'overcap-probe.pid');
  const aliveLog = join(dir, 'overcap-alive.log');
  writeFileSync(outFile, script.output);
  writeFileSync(cfgFile, JSON.stringify({ more: script.more ?? 0, stderr: script.stderr ?? '', end: script.end }));
  const file = join(dir, 'overcap-ytdlp.mjs');
  writeFileSync(
    file,
    [
      "import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';",
      'const args = process.argv.slice(2);',
      'const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));',
      "if (args.includes('-J') && args.includes('--no-playlist')) {",
      `  const cfg = JSON.parse(readFileSync(${JSON.stringify(cfgFile)}, 'utf8'));`,
      `  writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`,
      '  const write = (data, stream = process.stdout) => new Promise((resolve) => stream.write(data, () => resolve()));',
      `  await write(readFileSync(${JSON.stringify(outFile)}));`,
      '  if (cfg.more > 0) await pause(30);', // a later write is a later chunk, most of the time
      '  for (let left = cfg.more; left > 0; left -= 1048576) await write(Buffer.alloc(Math.min(left, 1048576), 0x79));',
      "  if (cfg.stderr !== '') await write(cfg.stderr, process.stderr);",
      "  if (cfg.end === 'hang') setInterval(() => {}, 1000);",
      '  else {',
      '    while (cfg.end.holdUntil !== undefined && !existsSync(cfg.end.holdUntil)) await pause(20);',
      '    process.exit(cfg.end.exit);',
      '  }',
      '} else {',
      '  let alive = true;',
      `  try { process.kill(Number(readFileSync(${JSON.stringify(pidFile)}, 'utf8')), 0); } catch { alive = false; }`,
      `  appendFileSync(${JSON.stringify(aliveLog)}, (alive ? 'alive' : 'ended') + '\\n');`,
      `  await import(${JSON.stringify(pathToFileURL(FAKE_PATH).href)});`,
      '}',
    ].join('\n'),
  );
  return {
    exe: { command: process.execPath, prefixArgs: [file] },
    aliveAtDownload: () =>
      existsSync(aliveLog)
        ? readFileSync(aliveLog, 'utf8')
            .split('\n')
            .filter((l) => l !== '')
            .map((l) => l === 'alive')
        : [],
  };
}

/** Best with no known height: the one download line has the mkv format and is not a height check. */
function expectMkvFallback(lines: string[][]): void {
  expect(lines).toHaveLength(1);
  const download = lastLine(lines);
  expect(download).not.toContain('-J');
  expect(valueOf(download, '-f')).toBe('bv*+ba/b');
  expect(valueOf(download, '--merge-output-format')).toBe('mkv');
}

const ended = () => events.find((e) => e.type === 'done' || e.type === 'error');
const probedEvents = () => events.filter((e) => e.type === 'probed');
const errorEvents = () => events.filter((e) => e.type === 'error');

beforeEach(() => {
  dir = testScratch('media');
  engine = new MediaEngine(FAKE, 'C:\\bin\\ffmpeg.exe');
  events = [];
  running = [];
  kills = [];
  killWorks = true;
  engine.on((e) => events.push(e));
});

afterEach(async () => {
  killWorks = true;
  const stops = await Promise.allSettled(running.map(job => engine.stop(job.id)));
  delete process.env['FAKE_YTDLP'];
  delete process.env['FAKE_YTDLP_COOKIE_LOG'];
  delete process.env['FAKE_YTDLP_ARGS'];
  vi.unstubAllEnvs();
  delete process.env['FAKE_YTDLP_CWD'];
  delete process.env['FAKE_YTDLP_HEIGHTS'];
  const errors = stops.filter(result => result.status === 'rejected').map(result => result.reason);
  if (errors.length) throw new AggregateError(errors, 'Media shutdown incomplete');
  if (children.size) await waitFor(() => children.size === 0);
});

describe('FR17.3 media completion on disk', () => {
  function report(name: string, baseName: string = 'Clip') {
    // Simulate the clean process exit with a lossy or misleading after_move line.
    makeEngine({}, {
      command: process.execPath,
      prefixArgs: ['-e', 'console.log(process.argv[1])', '--', 'FETCHLY_FILE 720 ' + join(dir, name)],
    });
    start('ok', { baseName, quality: { kind: 'max', height: 720 } });
    return waitFor(ended);
  }

  it.each(['mp4', 'm4a'])('recovers the real Arabic %s name when stdout lost its letters', async ext => {
    const base = 'تجربة اسم عربي (2)';
    const blank = '   (2).' + ext;
    writeFileSync(join(dir, base + '.' + ext), 'payload');
    writeFileSync(join(dir, blank), '');
    expect(await report(blank, base)).toMatchObject({ type: 'done', fileName: base + '.' + ext, actualHeight: 720 });
  });

  it('recovers a one-word Arabic stem when the reported name is just the extension', async () => {
    writeFileSync(join(dir, 'فيديو.mp4'), 'payload');
    expect(await report('.mp4', 'فيديو')).toMatchObject({ type: 'done', fileName: 'فيديو.mp4' });
  });

  it.each(['avi', 'aac', 'm4v', 'ts'])('keeps an explicitly reported single-stream %s file', async ext => {
    const name = 'Clip.' + ext;
    writeFileSync(join(dir, name), 'payload');
    expect(await report(name)).toMatchObject({ type: 'done', fileName: name });
  });

  it('prefers the exact reported extension for an Arabic name containing literal template characters', async () => {
    const base = '03 - عرض 100% $5';
    writeFileSync(join(dir, base + '.m4a'), 'audio');
    writeFileSync(join(dir, base + '.mp4'), 'video');
    expect(await report(base + '.mp4', base)).toMatchObject({ type: 'done', fileName: base + '.mp4', actualHeight: 720 });
  });

  it.each(['Clip.mp4', 'Clip.f137.mp4', 'Clip.mp4.part', 'Clip.extra.mp4', 'Other.mp4', 'Clip.exe'])(
    'rejects empty, partial or unrelated reported files (%s)', async name => {
      writeFileSync(join(dir, name), name === 'Clip.mp4' ? '' : 'unrelated');
      expect(await report(name)).toMatchObject({ type: 'error', reason: 'finished without a file' });
    },
  );

  it.each(['.mp4', 'Else.mp4', 'فيديو.exe'])('rejects conflicting Arabic output evidence for %s', async printed => {
    writeFileSync(join(dir, 'فيديو.mp4'), 'prior file');
    writeFileSync(join(dir, printed), 'different file');
    expect(await report(printed, 'فيديو')).toMatchObject({ type: 'error', reason: 'finished without a file' });
  });

  it('does not accept a missing reported file on a clean exit', async () => {
    expect(await report('Clip.mp4')).toMatchObject({ type: 'error', reason: 'finished without a file' });
    expect(existsSync(join(dir, 'Clip.mp4'))).toBe(false);
  });

  it('never substitutes a different format for a missing or empty reported output', async () => {
    writeFileSync(join(dir, 'Clip.mp3'), 'other format');
    writeFileSync(join(dir, 'Clip.mp4'), '');
    expect(await report('Clip.mp4')).toMatchObject({ type: 'error', reason: 'finished without a file' });
  });

  it('keeps a collision suffix when checking an Arabic audio title', async () => {
    writeFileSync(join(dir, 'فيديو.m4a'), 'other job');
    writeFileSync(join(dir, 'فيديو (2).m4a'), 'mine');
    expect(await report(' (2).m4a', 'فيديو (2)')).toMatchObject({ type: 'done', fileName: 'فيديو (2).m4a' });
  });

  it('does not treat a nested file as one in the destination directory', async () => {
    mkdirSync(join(dir, 'other'));
    writeFileSync(join(dir, 'other', 'Clip.mp4'), 'other');
    expect(await report(join('other', 'Clip.mp4'))).toMatchObject({ type: 'error', reason: 'finished without a file' });
  });

  it('skips empty files when the tool prints no path', async () => {
    writeFileSync(join(dir, 'Clip.mkv'), '');
    writeFileSync(join(dir, 'Clip.mp4'), 'finished');
    start('nofile');
    expect(await waitFor(ended)).toMatchObject({ type: 'done', fileName: 'Clip.mp4' });
  });
});

describe('isPartialOf', () => {
  it.each([
    'Clip.mp4.part',
    'Clip.f137.mp4',
    'Clip.f140.m4a.part',
    'Clip.mp4.ytdl',
    'Clip.mp4.part-Frag3',
    'Clip.mp4.part-Frag3.part',
    'clip.MP4.PART',
    'CLIP.f137.MP4',
    'Clip.mp4.part.ytdl',
    'Clip.f137.mp4.part-Frag12',
    'Clip.abcde.part',
  ])('%s is a partial-name candidate for Clip', (name) => {
    expect(isPartialOf(name, 'Clip')).toBe(true);
  });

  it.each([
    'Clip.extra.mp4.part',
    'Clip.mp4',
    'Clip.en.vtt',
    'Clip 2.mp4.part',
    'Clip.temp.mp4',
    'Clip.f137.x.mp4',
    'Clip.toolongext.part',
    'Clip.abcdef.part',
    'Clip.part',
    'Clip.f.mp4',
    'Clip.mp4.part-Frag',
    'Clip.mp4.partial',
    'Clip.mp4.part.extra',
    'Clip',
    'Cli.mp4.part',
  ])('%s does not belong to job Clip', (name) => {
    expect(isPartialOf(name, 'Clip')).toBe(false);
  });

  it('reads the base name literally, not as a pattern', () => {
    expect(isPartialOf('a+b.mp4.part', 'a+b')).toBe(true);
    expect(isPartialOf('aab.mp4.part', 'a+b')).toBe(false);
    expect(isPartialOf('x.mp4.part', '.')).toBe(false);
  });
});

describe('MediaEngine', () => {
  it('runs the height check and download in the getter’s folder', async () => {
    const work = mkdtempSync(join(dir, 'ytdlp-work-'));
    const getWorkFolder = vi.fn(() => work);
    makeEngine({ getWorkFolder });
    const log = join(dir, 'cwd.log');
    process.env['FAKE_YTDLP_CWD'] = log;
    vi.stubEnv('FAKE_REQUIRE_NO_PLUGINS', '1');
    vi.stubEnv('YTDLP_NO_PLUGINS', '');
    start('ok');
    expect(await waitFor(ended)).toMatchObject({ type: 'done' });
    expect(readFileSync(log, 'utf8').trimEnd().split('\n')).toEqual([work, work]);
  });

  it('releases a cookie-free job after a synchronous spawn failure and starts the next job', async () => {
    makeEngine({ stopTimeoutMs: 200 });
    vi.mocked(spawn).mockImplementationOnce(() => { throw new TypeError('invalid command'); });
    const failed = makeJob({ dir, baseName: 'Clip', sourceHeight: 720 });
    engine.start(failed, ctx);
    const failure = { jobId: failed.id, type: 'error', outcome: 'failed', reason: GENERIC_FAILURE, retryable: false };
    expect(events).toEqual([failure]);
    await expect(engine.stop(failed.id)).resolves.toBeUndefined();
    expect(kills).toHaveLength(0);

    const next = start('ok', { baseName: 'Next', sourceHeight: 720 });
    expect(await waitFor(() => events.find(e => e.jobId === next.id && e.type === 'done')))
      .toMatchObject({ fileName: 'Next.mp4' });
    expect(errorEvents()).toEqual([failure]);
  });

  it('the fake evaluates only unescaped extension fields and keeps the template suffix', () => {
    execFileSync(FAKE.command, [...FAKE.prefixArgs, '-o', 'Clip.%(ext)s.%%(ext)s'], {
      cwd: dir, env: { ...process.env, FAKE_YTDLP: 'ok' },
    });
    expect(existsSync(join(dir, 'Clip.mp4.%(ext)s'))).toBe(true);
  });

  it('reports progress, the merge, then the finished file', async () => {
    const job = start('ok');
    await waitFor(ended);
    expect(events.map((e) => e.type)).toEqual(['progress', 'progress', 'progress', 'merging', 'done']);
    expect(events[1]).toEqual({ jobId: job.id, type: 'progress', bytesDone: 500, bytesTotal: 1000, speed: 1000, eta: 5 });
    expect(events[4]).toEqual({ jobId: job.id, type: 'done', fileName: 'Clip.mp4', actualHeight: 1080,
      finalBytes: readFileSync(join(job.dir, 'Clip.mp4')).length });
  });

  it('names the file from the base name fixed on the job', async () => {
    start('ok', { baseName: '03 - Intro' });
    const done = await waitFor(ended);
    expect(done).toMatchObject({ type: 'done', fileName: '03 - Intro.mp4' });
    expect(existsSync(join(dir, '03 - Intro.mp4'))).toBe(true);
  });

  it('passes a base name containing a percent sign through intact', async () => {
    start('ok', { baseName: '100% real' });
    expect(await waitFor(ended)).toMatchObject({ type: 'done', fileName: '100% real.mp4' });
  });

  it('reports a dropped connection as a retryable failure and keeps the partial file', async () => {
    start('drop');
    expect(await waitFor(ended)).toMatchObject({
      type: 'error',
      outcome: 'failed',
      retryable: true,
      reason: 'unable to download video data: HTTP Error 503',
    });
    expect(existsSync(join(dir, 'Clip.mp4.part'))).toBe(true);
  });

  it('reports a private video as skipped', async () => {
    start('private');
    expect(await waitFor(ended)).toMatchObject({ type: 'error', outcome: 'skipped', reason: 'private', retryable: false });
  });

  it('reports a video yt-dlp calls unavailable as removed and skipped, never retried', async () => {
    start('removed');
    expect(await waitFor(ended)).toMatchObject({ type: 'error', outcome: 'skipped', reason: 'removed', retryable: false });
  });

  it('stops a running download quietly and keeps the partial file', async () => {
    const job = start('hang');
    await waitFor(() => events.some((e) => e.type === 'progress'));
    const t0 = Date.now();
    await engine.stop(job.id);
    expect(Date.now() - t0).toBeLessThan(3000);
    const seen = events.length;
    await sleep(200);
    expect(events.length).toBe(seen); // the process is gone: no more progress
    expect(ended()).toBeUndefined();
    expect(existsSync(join(dir, 'Clip.mp4.part'))).toBe(true);
  });

  it('can start the same job again after a stop', async () => {
    const job = start('hang');
    await waitFor(() => events.some((e) => e.type === 'progress'));
    await engine.stop(job.id);
    process.env['FAKE_YTDLP'] = 'ok';
    engine.start(job, ctx);
    expect(await waitFor(ended)).toMatchObject({ type: 'done' });
  });

  it('stopping a job that is not running does nothing', async () => {
    await expect(engine.stop('nobody')).resolves.toBeUndefined();
  });

  it('discard removes only the partial files of that job', async () => {
    writeFileSync(join(dir, 'notes.txt'), 'mine');
    writeFileSync(join(dir, 'Clip.mp4'), 'finished earlier');
    writeFileSync(join(dir, 'Clip.f137.mp4'), 'video stream');
    writeFileSync(join(dir, 'Clip.f140.m4a.part'), 'audio stream');
    writeFileSync(join(dir, 'Clip.mp4.ytdl'), 'state');
    writeFileSync(join(dir, 'Clip 2.mp4.part'), 'another job');
    const job = start('hang');
    await waitFor(() => events.some((e) => e.type === 'progress'));
    await engine.discard(job);
    expect(existsSync(join(dir, 'Clip.mp4.part'))).toBe(false);
    expect(existsSync(join(dir, 'Clip.f137.mp4'))).toBe(false);
    expect(existsSync(join(dir, 'Clip.f140.m4a.part'))).toBe(false);
    expect(existsSync(join(dir, 'Clip.mp4.ytdl'))).toBe(false);
    expect(readFileSync(join(dir, 'notes.txt'), 'utf8')).toBe('mine');
    expect(readFileSync(join(dir, 'Clip.mp4'), 'utf8')).toBe('finished earlier');
    expect(existsSync(join(dir, 'Clip 2.mp4.part'))).toBe(true);
    expect(ended()).toBeUndefined();
  });

  it('discard copes with a download folder that no longer exists', async () => {
    await expect(engine.discard(makeJob({ dir: join(dir, 'gone'), baseName: 'Clip' }))).resolves.toBeUndefined();
  });

  it('fails when the process ends cleanly without producing a file', async () => {
    start('nofile');
    expect(await waitFor(ended)).toMatchObject({
      type: 'error',
      outcome: 'failed',
      reason: 'finished without a file',
      retryable: false,
    });
  });

  it('treats a clean exit as done when the finished file is already there', async () => {
    writeFileSync(join(dir, 'Clip.mkv'), 'already downloaded');
    writeFileSync(join(dir, 'Clip.en.vtt'), 'subtitles');
    start('nofile');
    expect(await waitFor(ended)).toMatchObject({ type: 'done', fileName: 'Clip.mkv', actualHeight: null });
  });

  it('says so when yt-dlp is not installed', async () => {
    engine = new MediaEngine({ command: join(dir, 'missing.exe'), prefixArgs: [] }, 'ffmpeg');
    engine.on((e) => events.push(e));
    start('ok');
    expect(await waitFor(ended)).toMatchObject({
      type: 'error',
      outcome: 'failed',
      reason: 'yt-dlp is not installed',
      retryable: false,
    });
  });

  it('passes the quality, subtitles and rate limit to yt-dlp', async () => {
    const log = join(dir, 'args.log');
    process.env['FAKE_YTDLP_ARGS'] = log;
    start(
      'ok',
      { quality: { kind: 'max', height: 720 }, subtitleLangs: ['ar'] },
      { settings: makeSettings({ preferMp4Max1080: true }), rateLimitBytes: 307200, extras: null },
    );
    await waitFor(ended);
    const args = JSON.parse(readFileSync(log, 'utf8').trim().split('\n').at(-1) ?? '') as string[];
    expect(args[args.indexOf('-f') + 1]).toContain('height<=?720');
    expect(args[args.indexOf('--sub-langs') + 1]).toBe('ar');
    expect(args[args.indexOf('--limit-rate') + 1]).toBe('307200');
    expect(args[args.indexOf('--ffmpeg-location') + 1]).toBe('C:\\bin\\ffmpeg.exe');
  });

  it('refuses to start a job that has no base name or quality', () => {
    process.env['FAKE_YTDLP'] = 'ok';
    engine.start(makeJob({ dir, baseName: null }), ctx);
    expect(events[0]).toMatchObject({ type: 'error', outcome: 'failed', retryable: false });
  });

  it('says so when yt-dlp is not installed and no height check runs', async () => {
    engine = new MediaEngine({ command: join(dir, 'missing.exe'), prefixArgs: [] }, 'ffmpeg');
    engine.on((e) => events.push(e));
    start('ok', { sourceHeight: 720 });
    expect(await waitFor(ended)).toMatchObject({
      type: 'error',
      outcome: 'failed',
      reason: 'yt-dlp is not installed',
      retryable: false,
    });
  });
});

describe('MediaEngine partial and finished files', () => {
  it('discard leaves the partial file of a job whose name extends this one', async () => {
    writeFileSync(join(dir, 'Clip.mp4.part'), 'mine');
    writeFileSync(join(dir, 'Clip.extra.mp4.part'), 'job Clip.extra');
    await engine.discard(makeJob({ dir, baseName: 'Clip' }));
    expect(existsSync(join(dir, 'Clip.mp4.part'))).toBe(false);
    expect(readFileSync(join(dir, 'Clip.extra.mp4.part'), 'utf8')).toBe('job Clip.extra');
  });

  it('discard removes a case-renamed partial through its expected spelling', async () => {
    writeFileSync(join(dir, 'clip.MP4.PART'), 'mine');
    writeFileSync(join(dir, 'CLIP.mp4'), 'finished');
    await engine.discard(makeJob({ dir, baseName: 'Clip' }));
    expect(rmSync).toHaveBeenCalledWith(join(dir, 'Clip.mp4.part'), expect.anything());
    expect(existsSync(join(dir, 'clip.MP4.PART'))).toBe(false);
    expect(existsSync(join(dir, 'CLIP.mp4'))).toBe(true);
  });

  it('does not take an unrelated file for the finished download', async () => {
    writeFileSync(join(dir, 'Clip.txt'), 'notes');
    start('nofile');
    expect(await waitFor(ended)).toMatchObject({ type: 'error', outcome: 'failed', reason: 'finished without a file', retryable: false });
  });

  it('does not take a folder for the finished download', async () => {
    mkdirSync(join(dir, 'Clip.mp4'));
    start('nofile');
    expect(await waitFor(ended)).toMatchObject({ type: 'error', outcome: 'failed', reason: 'finished without a file', retryable: false });
  });

  it('does not take a stream file or a longer name for the finished download', async () => {
    writeFileSync(join(dir, 'Clip.f137.mp4'), 'stream');
    writeFileSync(join(dir, 'Clip.extra.mp4'), 'another job');
    writeFileSync(join(dir, 'Clip.mp4.part'), 'partial');
    start('nofile');
    expect(await waitFor(ended)).toMatchObject({ type: 'error', reason: 'finished without a file' });
  });

  it('takes the first finished file by lower-cased name', async () => {
    writeFileSync(join(dir, 'Clip.mp4'), 'a');
    writeFileSync(join(dir, 'Clip.MKV'), 'b');
    start('nofile');
    expect(await waitFor(ended)).toMatchObject({ type: 'done', fileName: 'Clip.mkv', actualHeight: null });
  });

  it('sorts eligible exact spellings by lower-cased name', async () => {
    writeFileSync(join(dir, 'Clip.mp4'), 'a');
    writeFileSync(join(dir, 'Clip.mkv'), 'b');
    vi.mocked(readdirSync).mockReturnValueOnce(['Clip.mp4', 'Clip.mkv'] as unknown as ReturnType<typeof readdirSync>);
    start('nofile');
    expect(await waitFor(ended)).toMatchObject({ type: 'done', fileName: 'Clip.mkv' });
  });

  it('takes a case-renamed finished file through its expected spelling', async () => {
    writeFileSync(join(dir, 'CLIP.webm'), 'a');
    start('nofile');
    expect(await waitFor(ended)).toMatchObject({ type: 'done', fileName: 'Clip.webm' });
  });

  it.each(['mp4', 'mkv', 'webm', 'm4a', 'mp3', 'opus', 'ogg', 'flac', 'wav', 'mov', 'FLAC'])(
    'takes Clip.%s as the finished download',
    async (ext) => {
      writeFileSync(join(dir, `Clip.${ext}`), 'a');
      start('nofile');
      expect(await waitFor(ended)).toMatchObject({ type: 'done', fileName: `Clip.${ext.toLowerCase()}` });
    },
  );

  it.each(['avi', 'mp44', 'json', 'part'])('does not take Clip.%s as the finished download', async (ext) => {
    writeFileSync(join(dir, `Clip.${ext}`), 'a');
    start('nofile');
    expect(await waitFor(ended)).toMatchObject({ type: 'error', reason: 'finished without a file' });
  });
});

describe('MediaEngine height check before a Best download', () => {
  it('checks the real height before a Best download and reports it', async () => {
    const lines = argsLog();
    process.env['FAKE_YTDLP_HEIGHTS'] = '1080,720';
    const job = start('ok');
    await waitFor(ended);
    expect(events[0]).toEqual({ jobId: job.id, type: 'probed', sourceHeight: 1080 });
    expect(probedEvents()).toHaveLength(1);
    expect(lines()).toHaveLength(2);
    expect(lines()[0]).toEqual(heightProbeArgs(job.url, null));
    const download = lastLine(lines());
    expect(valueOf(download, '-f')).toContain('vcodec^=avc1');
    expect(valueOf(download, '--merge-output-format')).toBe('mp4');
    expect(events.map((e) => e.type)).toEqual(['probed', 'progress', 'progress', 'progress', 'merging', 'done']);
  });

  it('uses mkv for a source above 1080p', async () => {
    const lines = argsLog();
    process.env['FAKE_YTDLP_HEIGHTS'] = '2160,1080';
    const job = start('ok');
    await waitFor(ended);
    expect(events[0]).toEqual({ jobId: job.id, type: 'probed', sourceHeight: 2160 });
    expect(valueOf(lastLine(lines()), '--merge-output-format')).toBe('mkv');
  });

  it('reports the highest height whatever order the site lists them in', async () => {
    process.env['FAKE_YTDLP_HEIGHTS'] = '360,1081,720';
    const job = start('ok');
    await waitFor(ended);
    expect(events[0]).toEqual({ jobId: job.id, type: 'probed', sourceHeight: 1081 });
  });

  it('a default Best job runs the height check and then the download', async () => {
    const lines = argsLog();
    start('ok');
    await waitFor(ended);
    expect(lines()).toHaveLength(2);
    expect(probedEvents()).toHaveLength(0);
    expect(events.map((e) => e.type)).toEqual(['progress', 'progress', 'progress', 'merging', 'done']);
    expect(valueOf(lastLine(lines()), '--merge-output-format')).toBe('mkv');
  });

  it('reports no height when the site offers none above zero', async () => {
    const lines = argsLog();
    process.env['FAKE_YTDLP_HEIGHTS'] = '0';
    start('ok');
    await waitFor(ended);
    expect(probedEvents()).toHaveLength(0);
    expect(lines()).toHaveLength(2);
    expect(valueOf(lastLine(lines()), '--merge-output-format')).toBe('mkv');
  });

  it('reports no height when the height check answers with a playlist', async () => {
    makeEngine({}, scriptedProbe(JSON.stringify({ _type: 'playlist', title: 'L', entries: [{ url: 'https://e.com/1' }] })));
    const lines = argsLog();
    start('ok');
    await waitFor(ended);
    expect(probedEvents()).toHaveLength(0);
    expect(ended()).toMatchObject({ type: 'done' });
    expect(valueOf(lastLine(lines()), '--merge-output-format')).toBe('mkv');
  });

  it('skips the height check when the height is known', async () => {
    const lines = argsLog();
    start('ok', { sourceHeight: 720 });
    await waitFor(ended);
    expect(lines()).toHaveLength(1);
    expect(probedEvents()).toHaveLength(0);
    expect(valueOf(lastLine(lines()), '--merge-output-format')).toBe('mp4');
  });

  it('skips the height check for a job that already has data', async () => {
    const lines = argsLog();
    start('ok', { bytesDone: 10, sourceHeight: null });
    await waitFor(ended);
    expect(lines()).toHaveLength(1);
    expect(valueOf(lastLine(lines()), '--merge-output-format')).toBe('mkv');
  });

  it('runs no height check with "always mp4"', async () => {
    const lines = argsLog();
    start('ok', {}, { settings: makeSettings({ preferMp4Max1080: true }), rateLimitBytes: null, extras: null });
    await waitFor(ended);
    expect(lines()).toHaveLength(1);
  });

  it('runs no height check for a fixed quality', async () => {
    const lines = argsLog();
    start('ok', { quality: { kind: 'max', height: 720 } });
    await waitFor(ended);
    expect(lines()).toHaveLength(1);
  });

  it('runs no height check for audio', async () => {
    const lines = argsLog();
    start('ok', { quality: { kind: 'audio', format: 'm4a' } });
    await waitFor(ended);
    expect(lines()).toHaveLength(1);
  });

  it('reports why the height check failed', async () => {
    const lines = argsLog();
    process.env['FAKE_YTDLP_HEIGHTS'] = 'fail';
    start('ok');
    expect(await waitFor(ended)).toMatchObject({ type: 'error', outcome: 'failed', reason: 'login required', retryable: false });
    await sleep(200);
    expect(lines()).toHaveLength(1);
    expect(events).toHaveLength(1);
  });

  it('gives up the height check after its time limit', async () => {
    makeEngine({ probeTimeoutMs: 300 });
    // Observe launch in the parent. A busy child may be killed before it writes its args log.
    const launches = vi.mocked(spawn).mock.calls.length;
    process.env['FAKE_YTDLP_HEIGHTS'] = 'hang';
    const job = start('ok');
    const failure = await waitFor(ended);
    expect(failure).toEqual({ jobId: job.id, type: 'error', outcome: 'failed', reason: 'timed out reading the link', retryable: true });
    // The probe child was killed and had ended before the failure was reported.
    expect(kills).toHaveLength(1);
    const child = kills[0];
    if (!child) throw new Error('the probe was not killed');
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
    expect(child.spawnargs).toContain('-J');
    await expect(engine.stop(job.id)).resolves.toBeUndefined();
    expect(spawn).toHaveBeenCalledTimes(launches + 1);
    expect(events).toHaveLength(1);
    expect(kills).toHaveLength(1);
  });

  it('reports the time limit only once the probe has really ended', async () => {
    makeEngine({ probeTimeoutMs: 200 });
    killWorks = false;
    argsLog();
    process.env['FAKE_YTDLP_HEIGHTS'] = 'hang';
    const job = start('ok');
    await waitFor(() => kills.length === 1);
    await sleep(200);
    expect(ended()).toBeUndefined();
    kills[0]?.kill();
    expect(await waitFor(ended)).toMatchObject({ jobId: job.id, reason: 'timed out reading the link', retryable: true });
  });

  it('reports unreadable height information as a retryable failure', async () => {
    const lines = argsLog();
    process.env['FAKE_YTDLP_HEIGHTS'] = 'garbage';
    start('ok');
    expect(await waitFor(ended)).toMatchObject({
      type: 'error',
      outcome: 'failed',
      reason: 'could not read the video information',
      retryable: true,
    });
    await sleep(200);
    expect(lines()).toHaveLength(1);
  });

  it('reports height information that is JSON but not an object as unreadable', async () => {
    makeEngine({}, scriptedProbe('[1080]'));
    const lines = argsLog();
    start('ok');
    expect(await waitFor(ended)).toMatchObject({ type: 'error', reason: 'could not read the video information', retryable: true });
    await sleep(200);
    expect(lines()).toHaveLength(0);
  });

  it('reads height information of exactly the output cap', async () => {
    makeEngine({}, scriptedProbe(paddedProbe(PROBE_CAP)));
    const job = start('ok');
    await waitFor(ended, 20000);
    expect(events[0]).toEqual({ jobId: job.id, type: 'probed', sourceHeight: 720 });
    expect(ended()).toMatchObject({ type: 'done' });
  }, 30000);

  // Task D, item 4, spec 1 (replaces "refuses height information one byte over the output cap"): over the cap the
  // height is only a container hint, so the job downloads with no known height instead of failing and being retried.
  it('downloads with no known height when the height information is one byte over the output cap', async () => {
    makeEngine({}, scriptedProbe(paddedProbe(PROBE_CAP + 1)));
    const lines = argsLog();
    start('ok');
    expect(await waitFor(ended, 20000)).toMatchObject({ type: 'done' });
    expect(probedEvents()).toHaveLength(0);
    expect(errorEvents()).toEqual([]);
    expectMkvFallback(lines());
  }, 30000);

  it('stop during the height check starts no download', async () => {
    const lines = argsLog();
    process.env['FAKE_YTDLP_HEIGHTS'] = 'hang';
    const job = start('ok');
    await waitFor(() => lines().length === 1);
    await expect(engine.stop(job.id)).resolves.toBeUndefined();
    await sleep(200);
    expect(events).toEqual([]);
    expect(lines()).toHaveLength(1);
  });
});

// Task D, item 4 (frozen plan docs/plans/2026-11-23-d-housekeeping.md, "Item 4"). A height check whose output passes
// the cap ends its child once (killChild) and the job downloads with no known height (mkv, `bv*+ba/b`), whatever the
// time limit, the exit code or a signal say; a pending stop still wins. The download starts only on the child's
// 'close'. Specs 2-8 use a 1 KiB cap (`probeOutputCap`), so none of them moves 64 MiB. Amendment 10 makes spec 5 assert the kill
// order; amendment 11 adds specs 10 and 11 for the failing fallback and the second run (docs/plans/2026-11-23-d-housekeeping-amendment-1.md).
describe('MediaEngine height check over the output cap (Task D, item 4)', () => {
  const SMALL_CAP = 1024;
  const OVER = paddedProbe(SMALL_CAP + 1);
  /** Waits on a condition; the generous limit only matters when a spec fails. */
  const LONG = 10_000;
  const BUDGET = 30_000;

  it('2. the child hangs after cap + 1: it is killed once and has ended before the download starts, and the job is done', async () => {
    const probe = overCapProbe({ output: OVER, end: 'hang' });
    makeEngine({ probeOutputCap: SMALL_CAP }, probe.exe);
    const lines = argsLog();
    start('ok');
    await waitFor(() => lines().length === 1, LONG);
    // Sampled the moment the download line is visible.
    const child = kills[0];
    const endedAtDownload = child !== undefined && (child.exitCode !== null || child.signalCode !== null);
    expect(kills).toHaveLength(1);
    expect(child?.spawnargs, 'the one kill is the height check').toContain('-J');
    expect(endedAtDownload, 'the height check had ended before the download line was logged').toBe(true);
    expect(await waitFor(ended, LONG)).toMatchObject({ type: 'done' });
    expect(probe.aliveAtDownload()).toEqual([false]);
    expect(probedEvents()).toHaveLength(0);
    expect(errorEvents()).toEqual([]);
    expectMkvFallback(lines());
    expect(kills, 'no second kill').toHaveLength(1);
  }, BUDGET);

  it('3. the kill does nothing and the child lives on: no download while it lives, the download once it has exited', async () => {
    killWorks = false;
    const release = join(dir, 'release.flag');
    const probe = overCapProbe({ output: OVER, end: { exit: 0, holdUntil: release } });
    makeEngine({ probeOutputCap: SMALL_CAP }, probe.exe);
    const lines = argsLog();
    start('ok');
    await waitFor(() => kills.length === 1, LONG);
    await sleep(250);
    // The stand-in cannot exit before the file exists, so it lives at this sample whatever the machine's load.
    const child = kills[0];
    expect(child?.exitCode).toBeNull();
    expect(child?.signalCode).toBeNull();
    expect(lines(), 'no download while the height check lives').toEqual([]);
    expect(events).toEqual([]);
    writeFileSync(release, '');
    expect(await waitFor(ended, LONG)).toMatchObject({ type: 'done' });
    expect(child?.exitCode, 'it ended by itself').toBe(0);
    expect(probe.aliveAtDownload(), 'the download began after the height check had ended').toEqual([false]);
    expect(probedEvents()).toHaveLength(0);
    expect(errorEvents()).toEqual([]);
    expectMkvFallback(lines());
    expect(kills).toHaveLength(1);
  }, BUDGET);

  it('4. a stop after the cap and before the child ends: no download and no event', async () => {
    killWorks = false;
    const probe = overCapProbe({ output: OVER, end: 'hang' });
    makeEngine({ probeOutputCap: SMALL_CAP }, probe.exe);
    const lines = argsLog();
    const job = start('ok');
    await waitFor(() => kills.length === 1, LONG);
    expect(lines()).toEqual([]);
    killWorks = true;
    await expect(engine.stop(job.id)).resolves.toBeUndefined();
    expect(events).toEqual([]);
    await sleep(200);
    expect(lines()).toEqual([]);
    expect(events).toEqual([]);
    expect(probe.aliveAtDownload()).toEqual([]);
    expect(kills, 'the cap kill, then the stop').toHaveLength(2);
    expect(kills[1]).toBe(kills[0]);
  }, BUDGET);

  // Amendment 10 (review finding 2): spec 5 asserts the order. The first kill is the cap kill and comes before the time limit; the
  // second is the timer's, at or after it, and kills the same child. Elapsed time is the one clock the plan allows here. A red run
  // on a loaded machine is re-run alone before it counts.
  it('5. the cap kills first, before the time limit; the timer then kills the same child again; over-cap still wins over the time limit', async () => {
    const TIME_LIMIT = 3000;
    killWorks = false;
    const probe = overCapProbe({ output: OVER, end: 'hang' });
    makeEngine({ probeOutputCap: SMALL_CAP, probeTimeoutMs: TIME_LIMIT }, probe.exe);
    const lines = argsLog();
    const t0 = Date.now();
    start('ok');
    await waitFor(() => kills.length >= 1, LONG);
    const firstKillAfter = Date.now() - t0;
    expect(kills, 'only the first kill so far').toHaveLength(1);
    expect(firstKillAfter, 'the first kill is the cap kill: it comes before the time limit').toBeLessThan(TIME_LIMIT);
    expect(kills[0]?.spawnargs, 'the first kill is the height check').toContain('-J');
    expect(lines()).toEqual([]);
    expect(events).toEqual([]);
    await waitFor(() => kills.length >= 2, LONG);
    const secondKillAfter = Date.now() - t0;
    expect(secondKillAfter, 'the second kill is the timer: it comes at or after the time limit').toBeGreaterThanOrEqual(TIME_LIMIT);
    expect(kills[1], 'the timer kills the same child').toBe(kills[0]);
    expect(lines()).toEqual([]);
    expect(events).toEqual([]);
    kills[0]?.kill(); // the tree finally ends, by hand
    expect(await waitFor(ended, LONG)).toMatchObject({ type: 'done' });
    expect(errorEvents(), 'no "timed out reading the link"').toEqual([]);
    expect(probe.aliveAtDownload()).toEqual([false]);
    expect(probedEvents()).toHaveLength(0);
    expectMkvFallback(lines());
    expect(kills).toHaveLength(2);
  }, BUDGET);

  // Over-cap wins over the exit code and over a signal: no `login required`, no `could not read ...`, no timeout.
  it.each<{ name: string; killOn: boolean; end: ProbeEnd; stderr: string; exitCode: number | null; signal: boolean }>([
    { name: 'the child exits 0 by itself and the kill does nothing', killOn: false, end: { exit: 0 }, stderr: '', exitCode: 0, signal: false },
    {
      name: 'the child exits 1 with "ERROR: Sign in" on stderr and the kill does nothing',
      killOn: false,
      end: { exit: 1 },
      stderr: 'ERROR: Sign in\n',
      exitCode: 1,
      signal: false,
    },
    { name: 'the kill works and the child ends by signal', killOn: true, end: 'hang', stderr: '', exitCode: null, signal: true },
  ])('6. $name: the job is done with one mkv download', async ({ killOn, end, stderr, exitCode, signal }) => {
    killWorks = killOn;
    const probe = overCapProbe({ output: OVER, stderr, end });
    makeEngine({ probeOutputCap: SMALL_CAP }, probe.exe);
    const lines = argsLog();
    start('ok');
    expect(await waitFor(ended, LONG)).toMatchObject({ type: 'done' });
    expect(errorEvents(), 'no login required, no unreadable, no timeout').toEqual([]);
    expect(probedEvents()).toHaveLength(0);
    expectMkvFallback(lines());
    expect(probe.aliveAtDownload()).toEqual([false]);
    expect(kills, 'the cap kill, once').toHaveLength(1);
    const child = kills[0];
    expect(child?.exitCode).toBe(exitCode);
    expect(child?.signalCode !== null, 'ended by a signal').toBe(signal);
  }, BUDGET);

  it('7. the stream keeps flowing after the cap: 4 MB more are drained and the job is done', async () => {
    killWorks = false;
    const probe = overCapProbe({ output: OVER, more: 4 * 1024 * 1024, end: { exit: 0 } });
    makeEngine({ probeOutputCap: SMALL_CAP }, probe.exe);
    const lines = argsLog();
    start('ok');
    // A parent that stopped reading would block the child on its write and never see it end.
    expect(await waitFor(ended, LONG)).toMatchObject({ type: 'done' });
    expect(errorEvents()).toEqual([]);
    expect(probedEvents()).toHaveLength(0);
    expectMkvFallback(lines());
    expect(probe.aliveAtDownload()).toEqual([false]);
    expect(kills[0]?.exitCode, 'the child wrote everything and ended by itself').toBe(0);
  }, BUDGET);

  it('8. boundary: output of exactly probeOutputCap bytes is read, with the height and the mp4 format', async () => {
    const probe = overCapProbe({ output: paddedProbe(SMALL_CAP), end: { exit: 0 } });
    makeEngine({ probeOutputCap: SMALL_CAP }, probe.exe);
    const lines = argsLog();
    const job = start('ok');
    expect(await waitFor(ended, LONG)).toMatchObject({ type: 'done' });
    expect(events[0]).toEqual({ jobId: job.id, type: 'probed', sourceHeight: 720 });
    expect(errorEvents()).toEqual([]);
    expect(kills, 'under or at the cap nothing is killed').toHaveLength(0);
    expect(lines()).toHaveLength(1);
    expect(valueOf(lastLine(lines()), '--merge-output-format')).toBe('mp4');
  }, BUDGET);

  it('8b. boundary: the cap counts the whole output, so one more byte in a later write is over it', async () => {
    const probe = overCapProbe({ output: paddedProbe(SMALL_CAP), more: 1, end: { exit: 0 } });
    makeEngine({ probeOutputCap: SMALL_CAP }, probe.exe);
    const lines = argsLog();
    start('ok');
    expect(await waitFor(ended, LONG)).toMatchObject({ type: 'done' });
    expect(errorEvents()).toEqual([]);
    expect(probedEvents()).toHaveLength(0);
    expectMkvFallback(lines());
  }, BUDGET);

  it('8c. boundary: a cap of 0 is a cap (not the default): any output is over it', async () => {
    const probe = overCapProbe({ output: OVER, end: { exit: 0 } });
    makeEngine({ probeOutputCap: 0 }, probe.exe);
    const lines = argsLog();
    start('ok');
    expect(await waitFor(ended, LONG)).toMatchObject({ type: 'done' });
    expect(errorEvents()).toEqual([]);
    expect(probedEvents()).toHaveLength(0);
    expectMkvFallback(lines());
  }, BUDGET);

  it('9. kept: output under the cap that cannot be read stays a retryable failure, with no download', async () => {
    const probe = overCapProbe({ output: 'this is not json', end: { exit: 0 } });
    makeEngine({ probeOutputCap: SMALL_CAP }, probe.exe);
    const lines = argsLog();
    start('ok');
    expect(await waitFor(ended, LONG)).toMatchObject({ type: 'error', outcome: 'failed', reason: 'could not read the video information', retryable: true });
    await sleep(200);
    expect(lines()).toEqual([]);
    expect(kills).toHaveLength(0);
  }, BUDGET);

  // Amendment 11 (review finding 3), edge cases of the plan's "Edge cases" list that had no spec.
  // The fallback download ends with the stand-in's own failure: 'private' (outcome skipped, not retryable). It is not one of the
  // reasons the height check itself could give (unreadable, time limit, login required), so a mix-up of the two shows.
  const FALLBACK_FAILURE = { type: 'error', outcome: 'skipped', reason: 'private', retryable: false } as const;
  // The one job-wide fact both specs rely on: the job is not probed again only when it has data (bytesDone > 0). That counterpart
  // is covered by 'skips the height check for a job that already has data' in 'MediaEngine height check' above.

  // 3a: the fallback fails. Its own reason is the one error; no probed event, one mkv download line, one kill.
  it.each<{ name: string; killOn: boolean; end: ProbeEnd; stderr: string }>([
    { name: 'the kill ends the child by signal', killOn: true, end: 'hang', stderr: '' },
    { name: 'the child exits 0 by itself and the kill does nothing', killOn: false, end: { exit: 0 }, stderr: '' },
    {
      name: 'the child exits 1 with "ERROR: Sign in" on stderr and the kill does nothing',
      killOn: false,
      end: { exit: 1 },
      stderr: 'ERROR: Sign in\n',
    },
  ])('10. (amendment 11, 3a) the fallback download fails, $name: its own reason is the one error', async ({ killOn, end, stderr }) => {
    killWorks = killOn;
    const probe = overCapProbe({ output: OVER, stderr, end });
    makeEngine({ probeOutputCap: SMALL_CAP }, probe.exe);
    const lines = argsLog();
    const job = start('private');
    expect(await waitFor(ended, LONG)).toEqual({ jobId: job.id, ...FALLBACK_FAILURE });
    await sleep(200); // nothing follows the failure
    // Exactly this one event: not "could not read the video information", "timed out reading the link" or "login required",
    // no second error, no probed.
    expect(events).toEqual([{ jobId: job.id, ...FALLBACK_FAILURE }]);
    expectMkvFallback(lines());
    expect(probe.aliveAtDownload()).toEqual([false]);
    expect(kills, 'the cap kill, once').toHaveLength(1);
    expect(kills[0]?.spawnargs, 'the one kill is the height check').toContain('-J');
  }, BUDGET);

  it('10b. (amendment 11, 3a) the fallback download fails after the time limit also fired: still its own reason, not "timed out reading the link"', async () => {
    killWorks = false;
    const probe = overCapProbe({ output: OVER, end: 'hang' });
    makeEngine({ probeOutputCap: SMALL_CAP, probeTimeoutMs: 300 }, probe.exe);
    const lines = argsLog();
    const job = start('private');
    await waitFor(() => kills.length >= 2, LONG); // the cap kill and the timer kill; neither ends the child
    expect(lines()).toEqual([]);
    kills[0]?.kill(); // the tree finally ends, by hand
    expect(await waitFor(ended, LONG)).toEqual({ jobId: job.id, ...FALLBACK_FAILURE });
    await sleep(200);
    expect(events).toEqual([{ jobId: job.id, ...FALLBACK_FAILURE }]);
    expectMkvFallback(lines());
    expect(probe.aliveAtDownload()).toEqual([false]);
    expect(kills).toHaveLength(2);
    expect(kills[1]).toBe(kills[0]);
  }, BUDGET);

  // 3b: a second run of the same job (bytesDone is still 0) is probed again, cut at the cap again and falls back again.
  it('11. (amendment 11, 3b) a second run with bytesDone 0 spawns a second height check, kills it at the cap, and downloads again with no known height', async () => {
    const probe = overCapProbe({ output: OVER, end: 'hang' });
    makeEngine({ probeOutputCap: SMALL_CAP }, probe.exe);
    const lines = argsLog();
    const job = start('private');
    expect(await waitFor(ended, LONG)).toEqual({ jobId: job.id, ...FALLBACK_FAILURE });
    expect(job.bytesDone, 'the job to run again has no data').toBe(0);
    expect(job.sourceHeight).toBeNull();
    expect(kills).toHaveLength(1);
    expectMkvFallback(lines());

    engine.start(job, ctx); // the same job again, as a re-queue does
    await waitFor(() => errorEvents().length >= 2, LONG);
    await sleep(200); // nothing follows the second failure
    expect(kills, 'one kill for each run').toHaveLength(2);
    const [first, second] = kills;
    expect(second, 'a different child from the first').not.toBe(first);
    expect(second?.pid).not.toBe(first?.pid);
    expect(first?.spawnargs).toContain('-J');
    expect(second?.spawnargs, 'the second run spawned its own height check').toContain('-J');
    expect(probe.aliveAtDownload(), 'each download began after its height check had ended').toEqual([false, false]);
    const all = lines();
    expect(all, 'a second download line').toHaveLength(2);
    for (const line of all) expectMkvFallback([line]);
    expect(events, 'two failures of its own, no probed').toEqual([
      { jobId: job.id, ...FALLBACK_FAILURE },
      { jobId: job.id, ...FALLBACK_FAILURE },
    ]);
  }, BUDGET);
});

describe('MediaEngine stop and discard', () => {
  it('a second stop while the first is pending resolves with it', async () => {
    makeEngine();
    const job = start('hang');
    await waitFor(() => events.some((e) => e.type === 'progress'));
    const first = engine.stop(job.id);
    const second = engine.stop(job.id);
    expect(second).toBe(first);
    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
    expect(kills).toHaveLength(1);
  });

  it('stop fails and keeps the job when the process does not end', async () => {
    makeEngine({ stopTimeoutMs: 200 });
    killWorks = false;
    const lines = argsLog();
    const job = start('hang');
    await waitFor(() => events.some((e) => e.type === 'progress'));
    const before = events.length;
    const t0 = Date.now();
    await expect(engine.stop(job.id)).rejects.toThrow(UNCONFIRMED);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(190);
    expect(events.length).toBe(before); // suppressed while the stop was pending
    expect(kills).toHaveLength(1);
    // The engine still owns the job and keeps reporting it.
    await waitFor(() => events.length > before);
    expect(events.slice(before).every((e) => e.type === 'progress')).toBe(true);
    const logged = lines().length;
    engine.start(job, ctx);
    await sleep(300);
    expect(lines()).toHaveLength(logged);
    // A later stop tries again.
    killWorks = true;
    await expect(engine.stop(job.id)).resolves.toBeUndefined();
    expect(kills).toHaveLength(2);
    const seen = events.length;
    await sleep(200);
    expect(events.length).toBe(seen);
    expect(ended()).toBeUndefined();
  });

  it('after a stop that failed, the download reports its own end', async () => {
    makeEngine({ stopTimeoutMs: 200 });
    killWorks = false;
    const lines = argsLog();
    const job = start('hang');
    await waitFor(() => events.some((e) => e.type === 'progress'));
    await expect(engine.stop(job.id)).rejects.toThrow(UNCONFIRMED);
    kills[0]?.kill(); // the process ends by itself, not through a stop
    expect(await waitFor(ended)).toMatchObject({ jobId: job.id, type: 'error', outcome: 'failed', retryable: true });
    // The job is released: it can start again.
    const logged = lines().length;
    process.env['FAKE_YTDLP'] = 'ok';
    engine.start({ ...job, bytesDone: 100 }, ctx);
    await waitFor(() => events.some((e) => e.type === 'done'));
    expect(lines()).toHaveLength(logged + 1);
  });

  it('a stop resolves when the process ends by itself before the time limit', async () => {
    makeEngine({ stopTimeoutMs: 3000 });
    killWorks = false;
    const job = start('hang');
    await waitFor(() => events.some((e) => e.type === 'progress'));
    const stopped = engine.stop(job.id);
    await sleep(100);
    kills[0]?.kill();
    await expect(stopped).resolves.toBeUndefined();
    await sleep(200);
    expect(ended()).toBeUndefined();
  });

  it('a stop during the height check that failed can be tried again', async () => {
    makeEngine({ stopTimeoutMs: 200 });
    killWorks = false;
    const lines = argsLog();
    process.env['FAKE_YTDLP_HEIGHTS'] = 'hang';
    const job = start('ok');
    await waitFor(() => lines().length === 1);
    await expect(engine.stop(job.id)).rejects.toThrow(UNCONFIRMED);
    killWorks = true;
    await expect(engine.stop(job.id)).resolves.toBeUndefined();
    expect(kills).toHaveLength(2);
    await sleep(200);
    expect(events).toEqual([]);
    expect(lines()).toHaveLength(1);
  });

  it('discard deletes nothing when the stop is not confirmed', async () => {
    makeEngine({ stopTimeoutMs: 200 });
    killWorks = false;
    writeFileSync(join(dir, 'Clip.f137.mp4'), 'stream');
    const job = start('hang');
    await waitFor(() => events.some((e) => e.type === 'progress'));
    expect(existsSync(join(dir, 'Clip.mp4.part'))).toBe(true);
    await expect(engine.discard(job)).rejects.toThrow(UNCONFIRMED);
    expect(existsSync(join(dir, 'Clip.mp4.part'))).toBe(true);
    expect(existsSync(join(dir, 'Clip.f137.mp4'))).toBe(true);
    killWorks = true;
    await expect(engine.discard(job)).resolves.toBeUndefined();
    expect(existsSync(join(dir, 'Clip.mp4.part'))).toBe(false);
    expect(existsSync(join(dir, 'Clip.f137.mp4'))).toBe(false);
  });
});

// A3 Task T2 (plan 3.3, section 6): the headers of ctx.extras on the two yt-dlp starts, `shell: false`, and the promise
// that headers are independent of the per-process cookie file.
describe('MediaEngine headers (A3)', () => {
  const REFERER = 'https://a.example/watch';
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
  /** PA3-6: every character a shell could treat as special, accepted and passed byte for byte. */
  const PA3_6 = 'Mozilla/5.0 "q" \\ %PATH% ^ & | < > ` $(x) ; --output=evil -o x';
  const FOUR = ['--add-headers', `Referer:${REFERER}`, '--add-headers', `User-Agent:${UA}`];
  const extrasOf = (referer: string | null, userAgent: string | null): RunExtras => ({ referer, userAgent, cookies: null });
  const withExtras = (extras: RunExtras | null): StartContext => ({ ...ctx, extras });
  const spawnCalls = (): [string, string[], Record<string, unknown>][] =>
    vi.mocked(spawn).mock.calls as unknown as [string, string[], Record<string, unknown>][];

  /** `args` without the contiguous `run`, or `args` itself when it holds none. */
  function without(args: string[], run: string[]): string[] {
    for (let i = 0; i + run.length <= args.length; i += 1) {
      if (run.every((v, k) => args[i + k] === v)) return [...args.slice(0, i), ...args.slice(i + run.length)];
    }
    return args;
  }
  /** The headers in `args` as their `--add-headers <value>` pairs, in order. */
  const headerValues = (args: string[]): string[] => args.flatMap((a, i) => (a === '--add-headers' ? [args[i + 1] ?? ''] : []));

  /** Runs a default Best job (so a height check runs first) and returns its two argument lists. */
  async function runBest(extras: RunExtras | null, over: Partial<Job> = {}): Promise<{ check: string[]; download: string[] }> {
    const lines = argsLog();
    const before = events.length;
    start('ok', over, withExtras(extras));
    await waitFor(() => events.slice(before).some((e) => e.type === 'done' || e.type === 'error'));
    const all = lines();
    return { check: all[all.length - 2] ?? [], download: all[all.length - 1] ?? [] };
  }

  beforeEach(() => {
    vi.mocked(spawn).mockClear();
  });

  it('puts both headers on the height check and on the download: four elements before --, nothing else changed', async () => {
    const headed = await runBest(extrasOf(REFERER, UA));
    expect(headed.check.slice(-2)).toEqual(['--', 'https://example.com/watch?v=1']);
    expect(headed.download.slice(-2)).toEqual(['--', 'https://example.com/watch?v=1']);
    for (const args of [headed.check, headed.download]) {
      const at = args.findIndex((_a, i) => FOUR.every((v, k) => args[i + k] === v));
      expect(at).toBeGreaterThanOrEqual(0);
      expect(at + 4).toBeLessThanOrEqual(args.indexOf('--'));
    }
    const plain = await runBest(null);
    expect(without(headed.check, FOUR)).toEqual(plain.check);
    expect(without(headed.download, FOUR)).toEqual(plain.download);
    expect(plain.check).toEqual(heightProbeArgs('https://example.com/watch?v=1', null));
  });

  it('carries the headers of a download that has no height check as well', async () => {
    const lines = argsLog();
    start('ok', { sourceHeight: 720 }, withExtras(extrasOf(REFERER, UA)));
    await waitFor(ended);
    expect(lines()).toHaveLength(1);
    expect(headerValues(lastLine(lines()))).toEqual([`Referer:${REFERER}`, `User-Agent:${UA}`]);
  });

  it.each([
    ['a Referer only', extrasOf(REFERER, null), [`Referer:${REFERER}`]],
    ['a User-Agent only', extrasOf(null, UA), [`User-Agent:${UA}`]],
  ])('sends %s, and only that header, on both starts', async (_name, extras, expected) => {
    const { check, download } = await runBest(extras);
    expect(headerValues(check)).toEqual(expected);
    expect(headerValues(download)).toEqual(expected);
  });

  it('sends no header for extras null and for extras with two null values: the same argument lists', async () => {
    const none = await runBest(null);
    const allNull = await runBest(extrasOf(null, null));
    expect(allNull).toEqual(none);
    expect(headerValues(none.check)).toEqual([]);
    expect(headerValues(none.download)).toEqual([]);
    expect(none.check).not.toContain('--add-headers');
    expect(none.download).not.toContain('--add-headers');
  });

  it("passes PA3-6's User-Agent as exactly one element on each start, byte for byte, and adds no other element", async () => {
    const headed = await runBest(extrasOf(null, PA3_6));
    const plain = await runBest(null);
    for (const [got, base] of [
      [headed.check, plain.check],
      [headed.download, plain.download],
    ] as const) {
      expect(got.filter((a) => a === `User-Agent:${PA3_6}`)).toHaveLength(1);
      expect(got).toHaveLength(base.length + 2);
      expect(without(got, ['--add-headers', `User-Agent:${PA3_6}`])).toEqual(base);
    }
  });

  it.each([
    ['a Referer with CR LF', extrasOf('https://a.example/p\r\nX: y', null)],
    ['a Referer with a query', extrasOf('https://a.example/p?token=1', null)],
    ['a Referer with a double quote', extrasOf('https://a.example/p"q', null)],
    ['a User-Agent with LF', extrasOf(null, 'a\nb')],
    ['a User-Agent with NUL', extrasOf(null, 'a\u0000b')],
    ['a User-Agent of 513 characters', extrasOf(null, 'a'.repeat(513))],
    ['a User-Agent that is not a string', extrasOf(null, 7 as unknown as string)],
  ])('adds no element for %s, even handed straight to the engine', async (_name, extras) => {
    const plain = await runBest(null);
    const got = await runBest(extras);
    expect(got).toEqual(plain);
  });

  it('starts every process with shell false stated, the command of the exe unchanged and its prefix first', async () => {
    await runBest(extrasOf(REFERER, UA));
    const calls = spawnCalls();
    expect(calls).toHaveLength(2); // the height check and the download
    for (const [command, args, options] of calls) {
      expect(command).toBe(FAKE.command);
      expect(args.slice(0, FAKE.prefixArgs.length)).toEqual(FAKE.prefixArgs);
      expect(options['shell']).toBe(false);
      expect(options['windowsHide']).toBe(true);
    }
  });

  it('states shell false for the download that has no height check too', async () => {
    start('ok', { sourceHeight: 720 }, withExtras(extrasOf(REFERER, UA)));
    await waitFor(ended);
    const calls = spawnCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[2]['shell']).toBe(false);
    expect(calls[0]?.[0]).toBe(FAKE.command);
  });

  it('C24 reads cookies to write a separate jar for each Best process', async () => {
    const files = testCookieFiles(dir);
    const remove = vi.fn(files.remove);
    makeEngine({ cookieFiles: { ...files, remove } });
    const log = join(dir,'observed.jsonl');
    process.env['FAKE_YTDLP_COOKIE_LOG'] = log;
    const got = await runBest({ referer: REFERER, userAgent: UA, cookies: { origin: 'oneShot', cookies: [{ ...cookie, httpOnly: true }] } });
    expect(ended()?.type).toBe('done');
    const rows = readFileSync(log,'utf8').trim().split('\n').map(s => JSON.parse(s) as { path:string; original:string });
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map(row => row.path)).size).toBe(2);
    for (const [i,args] of [got.check, got.download].entries()) {
      const row = rows[i]!;
      expect(valueOf(args,'--cookies')).toBe(row.path);
      for (const marker of [cookie.name, cookie.value]) expect(args.join(' ')).not.toContain(marker);
      expect(row.original).toContain(cookie.value);
      expect(row.original).toContain('#HttpOnly_');
      expect(row.original).not.toContain('\r');
      expect(remove).toHaveBeenCalledWith(row.path);
      expect(existsSync(row.path)).toBe(false);
    }
  });

  it('gives each start the headers of its own context: a later job with none gets none, and a restart gets what it is given', async () => {
    const first = await runBest(extrasOf(REFERER, UA));
    expect(headerValues(first.download)).toHaveLength(2);
    const second = await runBest(null);
    expect(headerValues(second.download)).toEqual([]);
    expect(headerValues(second.check)).toEqual([]);

    // The same job stopped and started again with other headers.
    const lines = argsLog();
    const seen = lines().length; // the log is shared with the two runs above
    process.env['FAKE_YTDLP'] = 'hang';
    const job = makeJob({ dir, baseName: 'Again', sourceHeight: 720 });
    running.push(job);
    engine.start(job, withExtras(extrasOf(REFERER, null)));
    await waitFor(() => lines().length >= seen + 1);
    await engine.stop(job.id);
    process.env['FAKE_YTDLP'] = 'ok';
    engine.start(job, withExtras(extrasOf(null, UA)));
    await waitFor(() => lines().length >= seen + 2);
    expect(headerValues(lines()[seen] ?? [])).toEqual([`Referer:${REFERER}`]);
    expect(headerValues(lines()[seen + 1] ?? [])).toEqual([`User-Agent:${UA}`]);
  });

  it('a hostile User-Agent through the real process arrives whole: the log of the process holds it as one argument', async () => {
    const { download } = await runBest(extrasOf(REFERER, PA3_6));
    expect(download.filter((a) => a === `User-Agent:${PA3_6}`)).toHaveLength(1);
    expect(download.filter((a) => a.startsWith('--output'))).toEqual([]);
  });
});

describe('C24-C28 one-shot media and plain-file runs', () => {
  const signed: StartContext = { ...ctx, extras: { referer: null, userAgent: null, cookies: { origin: 'oneShot', cookies: [cookie] } } };
  const plain: Partial<Job> = { kind: 'file', baseName: null, quality: null, fileName: '50%.zip', oneShotLogin: true };
  it.each(['height', 'download', 'plain'])('bounds %s stderr in UTF-8 bytes while retaining both ends', phase => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
    vi.mocked(spawn).mockReturnValueOnce(child as unknown as ChildProcess);
    const classify = vi.spyOn(parser, 'classifyError');
    try {
      makeEngine({ cookieFiles: testCookieFiles(dir) });
      if (phase === 'plain') start('unused', plain, signed);
      else start('unused', phase === 'height' ? {} : { sourceHeight: 720 });
      const prefix = 'ERROR: Sign in\n';
      const suffix = '\nERROR: unsupported URL';
      const data = Buffer.from(prefix + '😀'.repeat(40000) + suffix);
      for (let i = 0; i < data.length; i += 503) child.stderr.write(data.subarray(i, i + 503));
      child.emit('close', 1);
      const evidence = classify.mock.calls[0]![0];
      expect(Buffer.byteLength(evidence)).toBeLessThanOrEqual(64 * 1024);
      expect(evidence.startsWith(prefix)).toBe(true);
      expect(evidence.endsWith(suffix)).toBe(true);
      expect(evidence.isWellFormed() && !evidence.includes('\ufffd')).toBe(true);
      expect(ended()).toMatchObject({ type: 'error', reason: 'login required', retryable: false });
    } finally { classify.mockRestore(); }
  });

  it('keeps a complete 64 KiB stderr intact across the midpoint of an emoji', () => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
    vi.mocked(spawn).mockReturnValueOnce(child as unknown as ChildProcess);
    start('unused', { sourceHeight: 720 });
    const message = 'x'.repeat(32767) + '😀' + 'y'.repeat(32765);
    const classify = vi.spyOn(parser, 'classifyError');
    try {
      child.stderr.write(message);
      child.emit('close', 1);
      expect(classify.mock.calls[0]![0] === message).toBe(true);
    } finally { classify.mockRestore(); }
  });

  it.each(['ERROR: synthetic', 'DRM'])('does not invent a line or word at the suffix cut (%s)', text => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
    vi.mocked(spawn).mockReturnValueOnce(child as unknown as ChildProcess);
    start('unused', { sourceHeight: 720 });
    child.stderr.write('x'.repeat(90000) + text.padEnd(32767));
    child.emit('close', 1);
    expect(ended()).toMatchObject({ type: 'error', reason: GENERIC_FAILURE, retryable: true });
  });

  it('still classifies a real final error after one oversized chunk', () => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
    vi.mocked(spawn).mockReturnValueOnce(child as unknown as ChildProcess);
    start('unused', { sourceHeight: 720 });
    child.stderr.write('x'.repeat(100000) + '\nERROR: actual failure');
    child.emit('close', 1);
    expect(ended()).toMatchObject({ type: 'error', reason: 'actual failure', retryable: true });
  });
  it.each([
    { ...plain, fileName: 'bad.zip\u0085' }, { ...plain, fileName: 'bad\udfff.zip' }, { ...plain, fileName: 'LPT².pdf' },
    { baseName: 'COM¹' }, { baseName: 'bad\ud800' }, { dir: 'D:\\\ud800' },
  ])('refuses a rewritten stored output before writing cookies or spawning %j', async over => {
    const files = testCookieFiles(dir);
    const write = vi.fn(files.write);
    makeEngine({ cookieFiles: { ...files, write } });
    const launch = vi.mocked(spawn).mockClear().mockImplementationOnce(() => { throw Error('unexpected spawn'); });
    try {
      const job = makeJob({ dir, ...over });
      const loaded = parseSnapshotFile({ version: 1, jobs: [job], groups: [] });
      expect(loaded?.jobs[0]).toMatchObject(over);
      const read = vi.mocked(readdirSync).mockClear();
      engine.start(loaded!.jobs[0]!, signed);
      await engine.discard(job);
      expect(read).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
      expect(launch).not.toHaveBeenCalled();
      expect(ended()).toMatchObject({ type: 'error', retryable: false });
    } finally { launch.mockReset(); }
  });

  it('allows a genuine trailing hash in a signed-in file name', async () => {
    makeEngine({ cookieFiles: testCookieFiles(dir) });
    start('plain-ok', { ...plain, fileName: 'real#' }, signed);
    expect(await waitFor(ended)).toMatchObject({ type: 'done', fileName: 'real#' });
  });
  it.each(['media', 'plain'])('preserves a literal %s path with Arabic, template syntax and variable names', async kind => {
    const folder = join(dir, 'تنزيل $TEMP %TEMP%');
    const baseName = 'تجربة ${TEMP} $TEMP 100% %(ext)s';
    const fileName = baseName + (kind === 'media' ? '.mp4' : '.zip');
    mkdirSync(folder);
    if (kind === 'plain') {
      makeEngine({ cookieFiles: testCookieFiles(dir) });
      start('plain-ok', { ...plain, fileName, dir: folder }, signed);
    } else {
      start('ok', { baseName, dir: folder, sourceHeight: 720 });
    }
    expect(await waitFor(ended)).toMatchObject({ type: 'done', fileName });
    expect(readFileSync(join(folder, fileName), 'utf8')).toBe(kind === 'media' ? 'video' : 'fixture');
  });

  it.each(['media', 'plain-file'])('runs every signed-in %s launch in the shared work folder', async kind => {
    const work = mkdtempSync(join(dir, 'ytdlp-work-'));
    const getWorkFolder = vi.fn(() => work);
    makeEngine({ getWorkFolder, cookieFiles: testCookieFiles(dir) });
    const log = join(dir, 'cwd.log');
    process.env['FAKE_YTDLP_CWD'] = log;
    vi.stubEnv('FAKE_REQUIRE_NO_PLUGINS', '1');
    vi.stubEnv('YTDLP_NO_PLUGINS', 'parent');
    start(kind === 'media' ? 'ok' : 'plain-ok', kind === 'media' ? {} : plain, signed);
    expect(await waitFor(ended)).toMatchObject({ type: 'done' });
    const count = kind === 'media' ? 2 : 1;
    expect(readFileSync(log, 'utf8').trimEnd().split('\n')).toEqual(Array(count).fill(work));
    expect(getWorkFolder).toHaveBeenCalledTimes(count);
  });

  it.each([
    ['height', false], ['download', false], ['height', true], ['download', true], ['plain-file', true],
  ] as const)('defers a %s getter failure with signed-in=%s without writing or spawning', async (stage, auth) => {
    const releases: (() => void)[] = [];
    const files = testCookieFiles(dir);
    const write = vi.fn(files.write);
    const get = createWorkFolder(dir);
    const cwd = get();
    renameSync(cwd, cwd + '-old');
    mkdirSync(cwd);
    const getWorkFolder = vi.fn(get);
    makeEngine({ cookieFiles: { ...files, write }, getWorkFolder, deferRelease: fn => releases.push(fn) });
    const launch = vi.mocked(spawn).mockClear().mockImplementationOnce(() => { throw Error('unexpected spawn'); });
    try {
      const job = start('ok', stage === 'plain-file' ? plain : stage === 'height' ? {} : { sourceHeight: 720 }, auth ? signed : ctx);
      expect(getWorkFolder).toHaveBeenCalledTimes(1);
      expect(launch).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
      expect(events).toEqual([]);
      expect(releases).toHaveLength(1);
      releases[0]!();
      expect(events).toEqual([{ jobId: job.id, type: 'error', outcome: 'failed', reason: GENERIC_FAILURE, retryable: auth }]);
      await engine.stop(job.id);
    } finally { launch.mockReset(); }
  });

  it('uses a later macrotask by default for a failed getter', async () => {
    makeEngine({ getWorkFolder: () => { throw Error('unavailable'); } });
    const launch = vi.mocked(spawn).mockClear().mockImplementationOnce(() => { throw Error('unexpected spawn'); });
    try {
      const job = start('ok', { sourceHeight: 720 });
      await Promise.resolve();
      expect(events).toEqual([]);
      await waitFor(ended);
      expect(events).toEqual([{ jobId: job.id, type: 'error', outcome: 'failed', reason: GENERIC_FAILURE, retryable: false }]);
      expect(launch).not.toHaveBeenCalled();
    } finally { launch.mockReset(); }
  });

  it.each([false, true])('rechecks the getter before the download following a successful height probe, signed=%s', async auth => {
    const work = mkdtempSync(join(dir, 'ytdlp-work-'));
    const getWorkFolder = vi.fn<() => string>(() => { throw Error('unavailable'); }).mockImplementationOnce(() => work);
    const releases: (() => void)[] = [];
    const files = testCookieFiles(dir);
    const write = vi.fn(files.write);
    makeEngine({ getWorkFolder, deferRelease: fn => releases.push(fn), cookieFiles: { ...files, write } });
    vi.mocked(spawn).mockClear();
    const job = start('ok', {}, auth ? signed : ctx);
    await waitFor(() => releases.length > 0 || ended());
    expect(releases).toHaveLength(1);
    expect(ended()).toBeUndefined();
    expect(getWorkFolder).toHaveBeenCalledTimes(2);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(auth ? 1 : 0);
    releases[0]!();
    expect(errorEvents()).toEqual([{ jobId: job.id, type: 'error', outcome: 'failed', reason: GENERIC_FAILURE, retryable: auth }]);
  });

  it.each(['stop', 'discard'])('%s before a deferred failure suppresses its release', async action => {
    const releases: (() => void)[] = [];
    makeEngine({ getWorkFolder: () => { throw Error('unavailable'); }, deferRelease: fn => releases.push(fn) });
    const launch = vi.mocked(spawn).mockClear().mockImplementationOnce(() => { throw Error('unexpected spawn'); });
    try {
      const job = start('ok', { sourceHeight: 720 });
      expect(releases).toHaveLength(1);
      const stopped = action === 'stop' ? engine.stop(job.id) : engine.discard(job);
      await stopped;
      releases[0]!();
      expect(events).toEqual([]);
      expect(launch).not.toHaveBeenCalled();
    } finally { launch.mockReset(); }
  });

  describe.each(['media', 'plain-file'] as const)('%s output template', kind => {
    async function expectOutput(jobDir: string, expectedDir: string): Promise<void> {
      const lines = argsLog();
      // This scenario exits unsuccessfully without writing a download or triggering a finished-file lookup.
      if (kind === 'plain-file') {
        makeEngine({ cookieFiles: testCookieFiles(dir) });
        start('private', { ...plain, dir: jobDir }, signed);
      } else {
        start('private', { dir: jobDir, sourceHeight: 720 });
      }
      await waitFor(() => !!ended());
      const runs = lines();
      expect(runs).toHaveLength(1);
      const template = valueOf(lastLine(runs), '-o');
      const name = kind === 'media' ? 'Clip.%(ext)s' : '50%%.zip';
      expect(template?.startsWith('%(fetchly_nothing|)s%(fetchly_nothing|)s')).toBe(true);
      expect(template).toBe(literalTemplate(expectedDir) + '\\' + name);
    }

    it('resolves a drive-rooted folder in the main process', async () => {
      const folder = '\\Downloads';
      await expectOutput(folder, win32.resolve(folder));
    });

    it('resolves the shareless UNC folder in the main process', async () => {
      const folder = '\\\\files';
      await expectOutput(folder, win32.resolve(folder));
    });

    it('preserves a fully qualified folder', async () => {
      await expectOutput('D:\\Dl', 'D:\\Dl');
    });
  });

  it.each(['done', 'missing', 'directory', 'already present', 'unsupported', 'hidden'])('plain-file end %s', async mode => {
    const files = testCookieFiles(dir);
    const write = vi.fn(files.write);
    const remove = vi.fn(files.remove);
    makeEngine({ cookieFiles: { ...files, write, remove } });
    if (mode === 'already present') writeFileSync(join(dir, plain.fileName!), 'existing');
    if (mode === 'directory') mkdirSync(join(dir, plain.fileName!));
    const scenario = mode === 'done' ? 'plain-ok' : mode === 'unsupported' ? 'probe-unsupported' : mode === 'hidden' ? 'cookie-error' : 'nofile';
    const job = start(scenario, plain, signed);
    await waitFor(() => !!ended());
    if (mode === 'done' || mode === 'already present') expect(ended()).toStrictEqual({ jobId: job.id, type: 'done', fileName: plain.fileName, actualHeight: null });
    else expect(ended()).toMatchObject({
      type: 'error', reason: mode === 'hidden' ? SIGN_IN_HIDDEN : mode === 'unsupported' ? WEB_PAGE : 'finished without a file',
      retryable: mode === 'hidden'
    });
    if (mode === 'unsupported') expect(existsSync(join(dir, plain.fileName!))).toBe(false);
    expect(probedEvents()).toEqual([]);
    for (const marker of [cookie.name, cookie.value]) expect(JSON.stringify(events)).not.toContain(marker);
    expect(write).toHaveBeenCalledTimes(1);
    const path = write.mock.results[0]!.value as string;
    expect(remove).toHaveBeenCalledExactlyOnceWith(path);
    expect(existsSync(path)).toBe(false);
  });
  it.each(['height', 'download'])('hides the signed-in %s process stderr', async phase => {
    const files = testCookieFiles(dir);
    const remove = vi.fn(files.remove);
    makeEngine({ cookieFiles: { ...files, remove } });
    process.env['FAKE_YTDLP_HEIGHTS'] = 'cookie-error';
    start('cookie-error', phase === 'height' ? {} : { sourceHeight: 720 }, signed);
    await waitFor(() => !!ended());
    expect(ended()).toMatchObject({ type: 'error', outcome: 'failed', retryable: true, reason: SIGN_IN_HIDDEN });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(existsSync(remove.mock.calls[0]![0])).toBe(false);
    for (const marker of [cookie.name, cookie.value]) expect(JSON.stringify(events)).not.toContain(marker);
  });
  it.each(['missing service', 'write failure', 'spawn throw', 'height follow-up throw'])('releases the job on %s', async mode => {
    const files = testCookieFiles(dir);
    const remove = vi.fn(files.remove);
    const write = vi.fn(files.write);
    makeEngine(mode === 'missing service' ? {} : { cookieFiles: { ...files, write, remove } });
    vi.mocked(spawn).mockClear();
    if (mode === 'write failure') write.mockImplementationOnce(() => { throw Error(cookie.value); });
    if (mode === 'height follow-up throw') {
      const original = vi.mocked(spawn).getMockImplementation()!;
      vi.mocked(spawn).mockImplementationOnce(original);
    }
    if (mode.includes('throw')) vi.mocked(spawn).mockImplementationOnce(() => { throw Error(cookie.value); });
    const job = start('ok', {}, signed);
    await waitFor(() => !!ended());
    expect(ended()).toMatchObject({ jobId: job.id, type: 'error', reason: GENERIC_FAILURE, outcome: 'failed', retryable: true });
    if (!mode.includes('throw')) expect(spawn).not.toHaveBeenCalled();
    for (const result of write.mock.results) if (result.type === 'return') {
      expect(remove).toHaveBeenCalledWith(result.value);
      expect(existsSync(result.value)).toBe(false);
    }
    await engine.stop(job.id);
  });
  it.each(['height', 'download', 'plain'] as const)('C18 the %s file belongs to its child through error and close', kind => {
    for (const pid of [undefined, 123]) {
      const files = testCookieFiles(dir);
      const write = vi.fn(files.write);
      const remove = vi.fn(files.remove);
      makeEngine({ cookieFiles: { ...files, write, remove } });
      const child = Object.assign(new EventEmitter(), { pid, stdout: new PassThrough(), stderr: new PassThrough() });
      vi.mocked(spawn).mockReturnValueOnce(child as unknown as ChildProcess);
      start('nofile', kind === 'height' ? {} : kind === 'download' ? { sourceHeight: 720 } : plain, signed);
      const path = write.mock.results[0]!.value as string;
      try {
        expect(existsSync(path)).toBe(true);
        child.emit('error', Error('failed'));
        expect(existsSync(path)).toBe(pid !== undefined);
        expect(remove).toHaveBeenCalledTimes(pid === undefined ? 1 : 0);
      } finally {
        child.emit('close', 1);
        child.stdout.destroy();
        child.stderr.destroy();
      }
      expect(remove).toHaveBeenCalledExactlyOnceWith(path);
      expect(existsSync(path)).toBe(false);
    }
  });
  it('removes the height jar while the download still owns its own jar', async () => {
    const files = testCookieFiles(dir);
    const write = vi.fn(files.write);
    makeEngine({ cookieFiles: { ...files, write } });
    const job = start('hang', {}, signed);
    try {
      await waitFor(() => write.mock.calls.length === 2 || !!ended());
      expect(ended()).toBeUndefined();
      const [height, download] = write.mock.results.map(result => result.value as string);
      expect(existsSync(height!)).toBe(false);
      expect(existsSync(download!)).toBe(true);
    } finally { await engine.stop(job.id); }
  });
  it('an immediate stop finds the first child, removes its jar and starts no download', async () => {
    const files = testCookieFiles(dir);
    const write = vi.fn(files.write);
    makeEngine({ cookieFiles: { ...files, write } });
    vi.mocked(spawn).mockClear();
    const job = start('ok', {}, signed);
    await engine.stop(job.id);
    expect(kills).toHaveLength(1);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(existsSync(write.mock.results[0]!.value as string)).toBe(false);
  });
  it.each(['stop', 'discard'] as const)('plain-file %s ends the process and removes its rewritten jar', async action => {
    const files = testCookieFiles(dir);
    const write = vi.fn(files.write);
    const remove = vi.fn(files.remove);
    makeEngine({ cookieFiles: { ...files, write, remove } });
    const log = join(dir, 'plain-cookie-log');
    process.env['FAKE_YTDLP_COOKIE_LOG'] = log;
    const job = start('plain-hang', plain, signed);
    await waitFor(() => existsSync(log) || !!ended());
    expect(ended()).toBeUndefined();
    const path = write.mock.results[0]!.value as string;
    expect(readFileSync(path, 'utf8')).toContain('\r\n');
    if (action === 'stop') await engine.stop(job.id); else await engine.discard(job);
    expect(remove).toHaveBeenCalledExactlyOnceWith(path);
    expect(existsSync(path)).toBe(false);
    expect(ended()).toBeUndefined();
  });
  it('plain discard removes only its two partials', async () => {
    const job = makeJob({ ...plain, dir });
    const names = ['50%.zip.part', '50%.zip.ytdl', '50%.zip', '50%.zip.part.extra', 'other.part'];
    for (const name of names) writeFileSync(join(dir, name), 'data');
    await engine.discard(job);
    expect(names.map(n => existsSync(join(dir, n)))).toEqual([false, false, true, true, true]);
  });
  it('guards the filename and sign-in origin', () => {
    for (const [job, context] of [
      [{ ...plain, fileName: null }, signed], [plain, ctx],
      [plain, { ...ctx, extras: { ...signed.extras, cookies: { origin: 'other', cookies: [cookie] } } }],
    ] as const) {
      engine.start(makeJob({ ...job, dir }), context as StartContext);
      expect(events.at(-1)).toMatchObject({ type: 'error', outcome: 'failed', reason: 'not a media download', retryable: false });
    }
  });
  it('writes no jar for a start with null extras', async () => {
    const files = testCookieFiles(dir);
    const write = vi.fn(files.write);
    makeEngine({ cookieFiles: { ...files, write } });
    start('ok', {}, ctx);
    await waitFor(() => !!ended());
    expect(write).not.toHaveBeenCalled();
  });
});

it('refuses an aria2 substitution on a stored media job before spawn or filesystem access', () => {
  const job = makeJob({ dir: 'D:\\Media\\${HOME}', sourceHeight: 720 });
  const spawnSpy = vi.mocked(spawn).mockClear().mockImplementation(() => { throw Error('unexpected spawn'); });
  const exists = vi.mocked(existsSync).mockClear().mockReturnValue(false);
  const read = vi.mocked(readdirSync).mockClear().mockReturnValue([]);
  const stat = vi.mocked(statSync).mockClear().mockImplementation(() => { throw Error('unexpected stat'); });
  const rm = vi.mocked(rmSync).mockClear().mockImplementation(() => undefined);
  try {
    const { queue, mark } = engineQueue(dir, job, { media: engine });
    expect(queue.snapshot().jobs[0]).toMatchObject({ state: 'failed', reason: FOLDER_NOT_FIXED, attempts: 0 });
    for (const spy of [spawnSpy, exists, read, stat, rm, mark]) expect(spy).not.toHaveBeenCalled();
  } finally {
    for (const spy of [spawnSpy, exists, read, stat, rm]) spy.mockReset();
  }
});

describe('media finished path', () => {
  function complete(folder: string, baseName: string, printed: string | null) {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
    vi.mocked(spawn).mockReturnValueOnce(child as unknown as ChildProcess);
    const job = makeJob({ dir: folder, baseName, sourceHeight: 720 });
    const { queue, mark } = engineQueue(dir, job, { media: engine });
    if (printed !== null) child.stdout.write('FETCHLY_FILE 720 ' + printed + '\n');
    child.emit('close', 0);
    return { job: queue.snapshot().jobs[0], event: ended(), mark };
  }

  type Entry = { dev: bigint; ino: bigint; regular: boolean; content: string };
  const entry = (ino = 1n, dev = 2n, regular = true): Entry => ({ ino, dev, regular, content: String(ino) });

  /** Each spelling has its own lookup. Hard links and case aliases can share an entry. */
  function listing(names: string[], entries: Map<string, Entry | Error>) {
    const read = vi.mocked(readdirSync).mockReturnValue(names as unknown as ReturnType<typeof readdirSync>);
    const lookup = (path: unknown) => {
      const value = entries.get(win32.basename(String(path)));
      if (value instanceof Error) throw value;
      if (!value) throw Object.assign(Error('gone'), { code: 'ENOENT' });
      return value;
    };
    const info = (path: unknown, opts?: { bigint?: boolean }) => {
      const value = lookup(path);
      return { dev: opts?.bigint ? value.dev : Number(value.dev), ino: opts?.bigint ? value.ino : Number(value.ino),
        size: opts?.bigint ? 1n : 1, isFile: () => value.regular, isSymbolicLink: () => !value.regular };
    };
    const lstat = vi.mocked(lstatSync).mockClear().mockImplementation(info as typeof lstatSync);
    // Following a link would report its regular-file target and incorrectly establish ownership.
    const stat = vi.mocked(statSync).mockImplementation(((p: unknown, opts?: { bigint?: boolean }) => ({
      ...info(p, opts), isFile: () => true,
    })) as typeof statSync);
    const removed: string[] = [];
    const rm = vi.mocked(rmSync).mockImplementation(path => {
      removed.push(String(path));
      const value = lookup(path);
      value.content = 'removed';
    });
    return { removed, lstat, reset: () => { for (const spy of [read, lstat, stat, rm]) spy.mockReset(); } };
  }

  async function checkListing(partial: boolean, names: string[], entries: Map<string, Entry | Error>, expected: string | null) {
    const fs = listing(names, entries);
    try {
      if (partial) {
        await engine.discard(makeJob({ dir, baseName: 'Clip' }));
        expect(fs.removed).toEqual(expected ? [join(dir, expected)] : []);
      } else {
        const { job, mark } = complete(dir, 'Clip', null);
        expect(job).toMatchObject(expected ? { state: 'done', fileName: expected } :
          { state: 'failed', reason: 'finished without a file', fileName: null });
        expect(mark.mock.calls).toEqual(expected ? [[join(dir, expected), job?.url]] : []);
      }
      for (const value of entries.values()) {
        if (value instanceof Error) continue;
        const deleted = partial && expected !== null && entries.get(expected) === value;
        expect(value.content).toBe(deleted ? 'removed' : String(value.ino));
      }
    } finally { fs.reset(); }
  }

  it.each([
    ['clip.MP4.PART', 'Clip.mp4.part'], ['CLIP.f137.MP4', 'Clip.f137.mp4'],
    ['clip.mp4.part', 'Clip.mp4.part'], ['Clip.mp4.PART', 'Clip.mp4.part'], ['Clip.MP4.part', 'Clip.mp4.part'],
    ['Clip.mp4.part-frag1', 'Clip.mp4.part-Frag1'], ['Clip.F137.mp4', 'Clip.f137.mp4'],
    ['Clip.f137.WEBM.PART-FRAG12.PART', 'Clip.f137.webm.part-Frag12.part'],
    ['Clip.MP4.PART.YTDL', 'Clip.mp4.part.ytdl'], ['clip.mp4', 'Clip.mp4'], ['Clip.MP4', 'Clip.mp4'],
  ])('uses the expected spelling of the ordinary-folder alias %s', async (listed, expected) => {
    const file = entry();
    await checkListing(expected !== 'Clip.mp4', [listed], new Map([[listed, file], [expected, file]]), expected);
  });

  it.each([
    [true, 'Clip.mp4.part', 'clip.mp4.part', 'Clip.mp4.part'],
    [true, 'Clip.mp4.part', 'Clip.mp4.PART', 'Clip.mp4.part'],
    [true, 'Clip.mp4.ytdl', 'Clip.mp4.YTDL', 'Clip.mp4.ytdl'],
    [true, 'Clip.mp4.part', 'Clip.MP4.part', null],
    [false, 'Clip.mp4', 'clip.mp4', 'Clip.mp4'],
    [false, 'Clip.mp4', 'Clip.MP4', null],
  ] as const)('handles distinct case-sensitive entries %s %s and %s in either order', async (partial, first, second, expected) => {
    for (const names of [[first, second], [second, first]]) {
      await checkListing(partial, names, new Map([[first, entry(1n)], [second, entry(2n)]]), expected);
    }
  });

  it.each(['Clip.MP4.part', 'Clip.mp4.PART', 'clip.mp4', 'Clip.MP4'])('leaves a lone case-sensitive %s alone', async name => {
    await checkListing(name.toLowerCase().endsWith('.part'), [name], new Map([[name, entry()]]), null);
  });

  it('scans past an ambiguous extension group to the next eligible file', async () => {
    const names = ['Clip.mp4', 'Clip.MP4', 'Clip.mkv'];
    for (const order of [names, [...names].reverse()]) {
      await checkListing(false, order, new Map(names.map((name, i) => [name, entry(BigInt(i + 1))])), 'Clip.mkv');
    }
  });

  it.each([false, true])('handles a same-file group just once, partial=%s', async partial => {
    const names = partial ? ['Clip.mp4.part', 'Clip.MP4.part'] : ['Clip.mp4', 'Clip.MP4'];
    for (const order of [names, [...names].reverse()]) {
      const file = entry();
      await checkListing(partial, order, new Map(names.map(name => [name, file])), names[0]!);
    }
  });

  it.each([
    ['same ids', entry(), entry(), true], ['absent expected', undefined, entry(), false],
    ['unreadable expected', Error('EACCES'), entry(), false], ['zero inode', entry(0n), entry(0n), false],
    ['zero device', entry(1n, 0n), entry(1n, 0n), false], ['different volume', entry(), entry(1n, 3n), false],
    ['rounded inode', entry(2n ** 53n), entry(2n ** 53n + 1n), false],
    ['rounded volume', entry(1n, 2n ** 53n), entry(1n, 2n ** 53n + 1n), false],
    ['expected link', entry(1n, 2n, false), entry(), false], ['listed link', entry(), entry(1n, 2n, false), false],
    ['vanished listed entry', entry(), undefined, false],
  ] as const)('requires same regular file by bigint lstat for cleanup and scan (%s)', async (_label, canonical, variant, take) => {
    for (const partial of [true, false]) {
      const expected = partial ? 'Clip.mp4.part' : 'Clip.mp4';
      const listed = partial ? 'Clip.MP4.part' : 'Clip.MP4';
      const entries = new Map<string, Entry | Error>();
      for (const [name, value] of [[expected, canonical], [listed, variant]] as const) {
        if (value) entries.set(name, value instanceof Error ? value : { ...value });
      }
      await checkListing(partial, [listed], entries, take ? expected : null);
    }
  });

  const cwd = process.cwd();
  const mediaDir = win32.join(win32.parse(cwd).root, 'Media');
  it.each([
    ['sibling folder', mediaDir, win32.join(mediaDir + '2', 'Clip.mp4')],
    ['different directory case', 'D:\\Media', 'D:\\media\\Clip.mp4'],
    ['mixed base', 'D:\\Media', 'D:\\Media\\cLiP.avi'],
    ['lowercase base', 'D:\\Media', 'D:\\Media\\clip.mp4'],
    ['long fallback extension', 'D:\\Media', 'D:\\Media\\Clip.unknown_videos'],
    ['mixed fallback extension', 'D:\\Media', 'D:\\Media\\Clip.Unknown_Video'],
    ['different base', mediaDir, win32.join(mediaDir, 'Other.mp4')],
    ['partial file', mediaDir, win32.join(mediaDir, 'Clip.mp4.part')],
    ['format stream', mediaDir, win32.join(mediaDir, 'Clip.f137.mp4')],
    ['trailing backslash', mediaDir, win32.join(mediaDir, 'Clip.mp4') + '\\'],
    ['trailing slash', mediaDir, win32.join(mediaDir, 'Clip.mp4') + '/'],
    ['relative on current directory', cwd, 'Clip.mp4'],
    ['drive-relative on current directory', cwd, win32.parse(cwd).root.slice(0, 2) + 'Clip.mp4'],
    ['rooted on current drive', mediaDir, '\\Media\\Clip.mp4'],
    ['shareless UNC on current drive root', win32.parse(cwd).root, '\\\\Clip.mp4'],
    ['bare share whose name matches', '\\\\server\\Clip.mp4', '\\\\server\\Clip.mp4'],
    ['three leading separators', mediaDir, '///Media/Clip.mp4'],
    ['no extension', mediaDir, win32.join(mediaDir, 'Clip')],
    ['empty extension', mediaDir, win32.join(mediaDir, 'Clip.')],
    ['non-media digit extension', mediaDir, win32.join(mediaDir, 'Clip.1')],
    ['non-media ASCII extension', mediaDir, win32.join(mediaDir, 'Clip.aBcDe56789')],
    ['11 extension characters', mediaDir, win32.join(mediaDir, 'Clip.abcdefghij1')],
    ['non-ASCII extension', mediaDir, win32.join(mediaDir, 'Clip.é')],
    ['Unicode case fold to ASCII', mediaDir, win32.join(mediaDir, 'Clip.K')],
    ['extension punctuation', mediaDir, win32.join(mediaDir, 'Clip.a-b')],
  ])('refuses %s without scanning or marking', (_label, folder, printed) => {
    const read = vi.mocked(readdirSync).mockClear().mockReturnValue([]);
    try {
      const { event, job, mark } = complete(folder, 'Clip', printed);
      expect(event).toEqual({ jobId: job?.id, type: 'error', outcome: 'failed', reason: 'finished without a file', retryable: false });
      expect(job).toMatchObject({ state: 'failed', fileName: null, attempts: 0 });
      expect(mark).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
    } finally {
      read.mockReset();
    }
  });

  it.each([
    ['literal folder and base', 'D:\\$dir\\100%\\unused\\..', '$Clip%1', 'D:\\$dir\\100%\\$Clip%1.mp4'],
    ['source container and exact base', 'D:\\Media', 'Clip', 'D:\\Media\\Clip.avi'],
    ['printed uppercase extension', 'D:\\Media', 'Clip', 'D:\\Media\\Clip.MP4'],
    ['fallback extension', 'D:\\Media', 'Clip', 'D:\\Media\\Clip.unknown_video'],
  ])('marks the reported file for %s', (_label, folder, base, printed) => {
    const leaf = win32.basename(printed);
    const fixture = listing([leaf], new Map([[leaf, entry()]]));
    vi.mocked(readdirSync).mockClear();
    try {
      const { event, job, mark } = complete(folder, base, printed);
      expect(event).toEqual({ jobId: job?.id, type: 'done', fileName: win32.basename(printed), actualHeight: 720, finalBytes: 1 });
      expect(job?.state).toBe('done');
      expect(mark.mock.calls).toEqual([[win32.resolve(printed), job?.url]]);
      expect(readdirSync).toHaveBeenCalledTimes(1);
    } finally {
      fixture.reset();
    }
  });

  it.each(['empty', 'carriage return', 'followed by a valid report'])(
    'never adopts a pre-existing file after an empty report (%s)', mode => {
      writeFileSync(join(dir, 'Clip.mp4'), 'existing');
      const read = vi.mocked(readdirSync).mockClear();
      const report = mode === 'empty' ? '' : mode === 'carriage return' ? '\r' : '\nFETCHLY_FILE 720 ' + join(dir, 'Clip.mp4');
      const { job, mark } = complete(dir, 'Clip', report);
      expect(job).toMatchObject({ state: 'failed', reason: 'finished without a file', fileName: null });
      expect(read).not.toHaveBeenCalled();
      expect(mark).not.toHaveBeenCalled();
    },
  );

  it.each([['Clip.avi', 'failed'], ['Clip.mp4', 'done']])('scans for %s only when no path was printed', (leaf, state) => {
    writeFileSync(join(dir, leaf), 'finished');
    const read = vi.mocked(readdirSync).mockClear();
    const { job, mark } = complete(dir, 'Clip', null);
    expect(read).toHaveBeenCalledWith(dir);
    expect(job?.state).toBe(state);
    expect(mark.mock.calls).toEqual(state === 'done' ? [[join(dir, leaf), job?.url]] : []);
  });
});

describe.each(['media', 'one-shot file'] as const)('%s unfixed folder cleanup', route => {
  it.each(['paused', 'failed'] as const)('cancel of a %s job waits for stop and skips cleanup', async state => {
    const read = vi.mocked(readdirSync).mockClear().mockReturnValue([]);
    const exists = vi.mocked(existsSync).mockClear().mockReturnValue(true);
    const rm = vi.mocked(rmSync).mockClear().mockImplementation(() => undefined);
    try {
      const job = makeJob({
        state, dir: '\\Downloads', ...(route === 'media' ? {} : {
          kind: 'file', oneShotLogin: true, baseName: null, quality: null, fileName: 'Clip.zip',
        }),
      });
      await cancelUnfixed(dir, job, engine, { media: engine });
      for (const spy of [read, exists, rm]) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of [read, exists, rm]) spy.mockReset();
    }
  });
});
