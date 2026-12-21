import { cookie } from './logins/fixtures';
import { testCookieFiles } from './logins/fileFixture';
import { SIGN_IN_HIDDEN, WEB_PAGE } from '../src/main/appReason';
import { createHandoff } from '../src/main/handoff';
import { createResolver } from '../src/main/fallback';
import { FakeClock } from './server/fakes';
import { rmSync } from 'node:fs';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter, getEventListeners } from 'node:events';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { PROTECTED, toolReason } from '../src/main/appReason';
import type { Exe } from '../src/main/engines/media';
import { InvalidUrl, NOT_INSTALLED, ProbeError, probeUrl, STOPPED_EARLY, TIMED_OUT, toolFailure, UNREACHABLE, UNREADABLE, validateUrl } from '../src/main/probe';
import { classifyError } from '../src/main/ytdlp/parse';
import type { ProbeResult } from '../src/shared/types';
import { waitFor } from './wait';

const FAKE: Exe = { command: process.execPath, prefixArgs: [resolve('tests/fakes/fake-ytdlp.mjs')] };
const URL = 'https://example.com/files/report.pdf';

interface Seen {
  url: string;
  range: string | null;
}

function stubFetch(status: number, headers: Record<string, string>, seen: Seen[] = []): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    seen.push({ url: String(input), range: new Headers(init?.headers).get('range') });
    return new Response(null, { status, headers });
  }) as typeof fetch;
}

const neverFetch = (() => {
  throw new Error('fetch must not be called');
}) as unknown as typeof fetch;

function probe(scenario: string, fetchImpl: typeof fetch = neverFetch, timeoutMs?: number, opts?: ProbeOpts) {
  process.env['FAKE_YTDLP'] = scenario;
  return probeUrl(URL, FAKE, fetchImpl, timeoutMs, opts);
}

async function reasonOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ProbeError) return e.reason;
    throw e;
  }
  throw new Error('expected a ProbeError');
}

afterEach(() => {
  delete process.env['FAKE_YTDLP'];
});

describe('validateUrl', () => {
  it('trims and returns an http(s) url', () => {
    expect(validateUrl('  https://a.b/c ')).toBe('https://a.b/c');
    expect(validateUrl('http://a.b/c?x=1')).toBe('http://a.b/c?x=1');
  });

  it.each(['file:///C:/x', 'hello', '', 'javascript:alert(1)', 'ftp://a.b/c', '-o https://a.b'])('rejects %j', (raw) => {
    expect(() => validateUrl(raw)).toThrow(InvalidUrl);
  });
});

describe('probeUrl', () => {
  it('passes the actual source into channel parsing even when extractor metadata is identical', async () => {
    process.env['FAKE_YTDLP'] = 'probe-channel';
    const video = await probeUrl('https://www.youtube.com/watch?v=01234567890', FAKE, neverFetch);
    expect(video).toMatchObject({ kind: 'media', channelId: 'UC' + 'Ab'.repeat(11) });
    expect(await probeUrl('https://example.com/watch?v=01234567890', FAKE, neverFetch)).not.toHaveProperty('channelId');
  });

  it('recognises a video', async () => {
    expect(await probe('probe-video')).toEqual({ kind: 'media', title: 'Talk', thumbnail: null, heights: [1080, 720] });
  });

  it('recognises a playlist', async () => {
    const result = await probe('probe-playlist');
    expect(result).toMatchObject({ kind: 'playlist', title: 'Course' });
    expect(result.kind === 'playlist' && result.entries.length).toBe(2);
  });

  it('treats a link yt-dlp does not know as a file and checks for resume support', async () => {
    const seen: Seen[] = [];
    const result = await probe('probe-unsupported', stubFetch(206, { 'content-range': 'bytes 0-0/1000' }, seen));
    expect(result).toEqual({ kind: 'file', fileName: 'report.pdf', size: 1000, resumable: true });
    expect(seen).toEqual([{ url: URL, range: 'bytes=0-0' }]);
  });

  it('treats a direct link yt-dlp merely passes through as a file', async () => {
    const result = await probe('probe-direct', stubFetch(206, { 'content-range': 'bytes 0-0/52' }));
    expect(result).toEqual({ kind: 'file', fileName: 'report.pdf', size: 52, resumable: true });
  });

  it('marks a server without range support as not resumable', async () => {
    const result = await probe('probe-unsupported', stubFetch(200, { 'content-length': '2048' }));
    expect(result).toEqual({ kind: 'file', fileName: 'report.pdf', size: 2048, resumable: false });
  });

  it('copes with an unknown size', async () => {
    expect(await probe('probe-unsupported', stubFetch(206, { 'content-range': 'bytes 0-0/*' }))).toMatchObject({ size: null });
    expect(await probe('probe-unsupported', stubFetch(200, {}))).toMatchObject({ size: null, resumable: false });
  });

  it('refuses to save a web page as a file', async () => {
    const p = probe('probe-unsupported', stubFetch(200, { 'content-type': 'text/html; charset=utf-8' }));
    expect(await reasonOf(p)).toBe('this link is a web page, not a file');
  });

  it.each([403, 404, 500])('reports a server answer of %d', async (status) => {
    expect(await reasonOf(probe('probe-unsupported', stubFetch(status, {})))).toBe(`server answered ${status}`);
  });

  it('reports a server that cannot be reached', async () => {
    const failing = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await reasonOf(probe('probe-unsupported', failing))).toBe('could not reach the server');
  });

  it('shows why a video cannot be downloaded instead of falling back to a file', async () => {
    expect(await reasonOf(probe('probe-private'))).toBe('private');
  });

  it('takes the name from Content-Disposition and makes it safe', async () => {
    const headers = { 'content-range': 'bytes 0-0/9', 'content-disposition': 'attachment; filename="re:port?.pdf"' };
    expect(await probe('probe-unsupported', stubFetch(206, headers))).toMatchObject({ fileName: 're port.pdf' });
  });

  it('reads an encoded Content-Disposition name', async () => {
    const headers = { 'content-range': 'bytes 0-0/9', 'content-disposition': "attachment; filename*=UTF-8''%D9%85%D9%84%D9%81.pdf" };
    expect(await probe('probe-unsupported', stubFetch(206, headers))).toMatchObject({ fileName: 'ملف.pdf' });
  });

  it('never lets a server-chosen name leave the download folder', async () => {
    const headers = { 'content-range': 'bytes 0-0/9', 'content-disposition': 'attachment; filename="..\\..\\evil.exe"' };
    const result = await probe('probe-unsupported', stubFetch(206, headers));
    expect(result.kind === 'file' && result.fileName).toBe('evil.exe');
  });

  it('caps a server-chosen name at 150 characters with a 16-character extension', async () => {
    const long = `${'s'.repeat(150)}.${'e'.repeat(150)}`;
    const headers = { 'content-range': 'bytes 0-0/9', 'content-disposition': `attachment; filename="${long}"` };
    const result = await probe('probe-unsupported', stubFetch(206, headers));
    const name = result.kind === 'file' ? result.fileName : '';
    expect(name.length).toBeLessThanOrEqual(150);
    expect(name.split('.').pop()).toBe('e'.repeat(16));
  });

  it('makes a device name safe', async () => {
    const headers = { 'content-range': 'bytes 0-0/9', 'content-disposition': 'attachment; filename="CON"' };
    expect(await probe('probe-unsupported', stubFetch(206, headers))).toMatchObject({ fileName: '_CON' });
  });

  it('falls back to "download" when the link has no file name', async () => {
    process.env['FAKE_YTDLP'] = 'probe-unsupported';
    const result = await probeUrl('https://example.com/', FAKE, stubFetch(206, { 'content-range': 'bytes 0-0/9' }));
    expect(result).toMatchObject({ fileName: 'download' });
  });

  it('decodes the name in the link', async () => {
    process.env['FAKE_YTDLP'] = 'probe-unsupported';
    const result = await probeUrl('https://example.com/a/My%20File.zip?token=1', FAKE, stubFetch(206, { 'content-range': 'bytes 0-0/9' }));
    expect(result).toMatchObject({ fileName: 'My File.zip' });
  });

  it('says yt-dlp stopped, not that a download failed, when it ends without an error of its own', async () => {
    expect(await reasonOf(probe('probe-killed'))).toBe('yt-dlp stopped before it could read the link. Try again.');
  });

  it('still reports the error yt-dlp gave when it gave one', async () => {
    expect(await reasonOf(probe('probe-private'))).not.toBe('yt-dlp stopped before it could read the link. Try again.');
  });

  it('reports unreadable yt-dlp output', async () => {
    expect(await reasonOf(probe('probe-garbage'))).toBe('could not read the video information');
  });

  describe('the 64 MB limit on video information', () => {
    const CAP = 64 * 1024 * 1024;
    afterEach(() => {
      delete process.env['FAKE_YTDLP_PROBE_BYTES'];
    });

    it('reads video information of exactly the limit', async () => {
      process.env['FAKE_YTDLP_PROBE_BYTES'] = String(CAP);
      expect(await probe('probe-sized')).toMatchObject({ kind: 'media', title: 'Huge', heights: [720] });
    }, 30000);

    it('reports one byte over the limit as unreadable, without "try again"', async () => {
      process.env['FAKE_YTDLP_PROBE_BYTES'] = String(CAP + 1);
      const reason = await reasonOf(probe('probe-sized'));
      expect(reason).toBe('could not read the video information');
      expect(reason).not.toMatch(/try again/iu);
    }, 30000);
  });

  it('gives up on a probe that hangs', async () => {
    expect(await reasonOf(probe('probe-hang', neverFetch, 300))).toBe('timed out reading the link');
  });

  it('says so when yt-dlp is not installed', async () => {
    const p = probeUrl(URL, { command: resolve('tests/fakes/missing.exe'), prefixArgs: [] }, neverFetch);
    expect(await reasonOf(p)).toBe('yt-dlp is not installed');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// A3 Task T4 (plan 3.5, X18): the probe run on `spawn`, its kills, its output cap and its settle timer.
// The seam is `opts.spawn`; `opts.kill` is a spy (the default is the tree kill), time is faked, and the "child" is an
// EventEmitter with two streams, so the order of `exit`, `close` and `error` is the spec's, not the machine's.
// ---------------------------------------------------------------------------------------------------------------------
type ProbeOpts = NonNullable<Parameters<typeof probeUrl>[4]>;

const STOPPED_EARLY_TEXT = 'yt-dlp stopped before it could read the link. Try again.';
const UNREADABLE_TEXT = 'could not read the video information';
const TIMED_OUT_TEXT = 'timed out reading the link';
const NOT_INSTALLED_TEXT = 'yt-dlp is not installed';
const VIDEO = { kind: 'media', title: 'Talk', thumbnail: null, heights: [1080, 720] };
const VIDEO_JSON = `${JSON.stringify({ title: 'Talk', thumbnail: null, extractor: 'youtube', formats: [{ height: 1080 }, { height: 720 }] })}\n`;
const REFERER = 'https://a.example/watch';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
/** PA3-6: every character a shell or the tools could treat as special; yt-dlp got it byte for byte. */
const PA3_6_UA = 'Mozilla/5.0 "q" \\ %PATH% ^ & | < > ` $(x) ; --output=evil -o x';
const FOUR = ['--add-headers', `Referer:${REFERER}`, '--add-headers', `User-Agent:${UA}`];

/** What a process is as probe.ts sees it: events `exit`, `close`, `error`; two streams; a pid; the exit state. */
class FakeChild extends EventEmitter {
  pid = 4242;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  /** ChildProcess#kill. The probe must end the process through opts.kill, never through this. */
  readonly directKills: (NodeJS.Signals | number | undefined)[] = [];
  kill(signal?: NodeJS.Signals | number): boolean {
    this.directKills.push(signal);
    return true;
  }
}

interface Outcome<T> {
  state: 'pending' | 'resolved' | 'rejected';
  value: T | undefined;
  error: unknown;
}
function track<T>(p: Promise<T>): Outcome<T> {
  const out: Outcome<T> = { state: 'pending', value: undefined, error: undefined };
  p.then(
    (v) => {
      out.state = 'resolved';
      out.value = v;
    },
    (e: unknown) => {
      out.state = 'rejected';
      out.error = e;
    },
  );
  return out;
}
const reasonText = (error: unknown): string => (error instanceof ProbeError ? error.reason : `not a ProbeError: ${String(error)}`);

/** Lets timers due now, microtasks, next ticks and stream events run, without moving the clock. */
const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
  await Promise.resolve();
};
const advance = async (ms: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
};

interface Run {
  child: FakeChild;
  kill: Mock<(child: ChildProcess) => void>;
  spawn: Mock;
  outcome: Outcome<ProbeResult>;
}

/** Starts probeUrl on a fake child. `over` goes into opts; the default kill is a spy that ends nothing. */
async function start(over: Partial<ProbeOpts> = {}, call: { url?: string; timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<Run> {
  const child = new FakeChild();
  const kill = vi.fn<(child: ChildProcess) => void>();
  const spawn = vi.fn(() => child as unknown as ChildProcess);
  const outcome = track(probeUrl(call.url ?? URL, FAKE, call.fetchImpl ?? neverFetch, call.timeoutMs, { spawn, kill, ...over } as ProbeOpts));
  await flush();
  return { child, kill, spawn, outcome };
}

/** The process ends the way Node reports it: `exit`, then its streams end, then `close`. */
async function finish(child: FakeChild, code: number | null, signal: NodeJS.Signals | null = null): Promise<void> {
  child.exitCode = code;
  child.signalCode = signal;
  child.emit('exit', code, signal);
  await flush();
  child.stdout.end();
  child.stderr.end();
  await flush();
  child.emit('close', code, signal);
  await flush();
}

/** `exit` alone: the case where a child still holds the pipes and `close` does not come. */
async function exitOnly(child: FakeChild, code: number | null, signal: NodeJS.Signals | null = null): Promise<void> {
  child.exitCode = code;
  child.signalCode = signal;
  child.emit('exit', code, signal);
  await flush();
}

async function write(child: FakeChild, data: string | Buffer): Promise<void> {
  child.stdout.write(data);
  await flush();
}

/** A video JSON of exactly `bytes` bytes (padding is ASCII), whose title may hold multi-byte characters. */
function videoOfBytes(bytes: number, title = 'Talk'): Buffer {
  const head = `{"title":"${title}","formats":[{"height":720}],"pad":"`;
  const tail = '"}';
  const pad = bytes - Buffer.byteLength(head) - Buffer.byteLength(tail);
  if (pad < 0) throw new Error('too small');
  return Buffer.from(head + 'x'.repeat(pad) + tail);
}

/** `args` without the contiguous `run`, or `args` itself when it holds none. */
function without(args: string[], run: string[]): string[] {
  for (let i = 0; i + run.length <= args.length; i += 1) {
    if (run.every((v, k) => args[i + k] === v)) return [...args.slice(0, i), ...args.slice(i + run.length)];
  }
  return args;
}

describe('probe exports (A3)', () => {
  it('exports UNREADABLE, the fixed text of an unreadable result', () => {
    expect(UNREADABLE).toBe(UNREADABLE_TEXT);
  });
});

describe('probeUrl on a fake process (X18)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env['FETCHLY_PROBE_MARKER'];
  });

  describe('the start', () => {
    it('spawns exe.command with its prefix and the probe arguments, shell false, hidden, in today’s environment', async () => {
      process.env['FETCHLY_PROBE_MARKER'] = 'kept';
      const r = await start({ headers: { referer: REFERER, userAgent: UA } });
      expect(r.spawn).toHaveBeenCalledTimes(1);
      const [command, args, options] = r.spawn.mock.calls[0] as unknown as [string, string[], Record<string, unknown>];
      expect(command).toBe(FAKE.command);
      expect(args.slice(0, FAKE.prefixArgs.length)).toEqual(FAKE.prefixArgs);
      const probe = args.slice(FAKE.prefixArgs.length);
      expect(without(probe, FOUR)).toEqual(['-J', '--flat-playlist', '--no-warnings', '--ignore-config', '--', URL]);
      expect(probe).toHaveLength(6 + 4);
      expect(options['shell']).toBe(false);
      expect(options['windowsHide']).toBe(true);
      expect(options['env']).toMatchObject({ FETCHLY_PROBE_MARKER: 'kept', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' });
    });

    it('sends no header when none is given: opts left out, headers left out, and two null values', async () => {
      for (const over of [{}, { headers: undefined }, { headers: { referer: null, userAgent: null } }] as Partial<ProbeOpts>[]) {
        const r = await start(over);
        const args = (r.spawn.mock.calls[0] as unknown as [string, string[]])[1];
        expect(args.slice(FAKE.prefixArgs.length)).toEqual(['-J', '--flat-playlist', '--no-warnings', '--ignore-config', '--', URL]);
      }
    });

    it('adds no argv element for a hostile or unfit header, and none holds its text', async () => {
      const r = await start({ headers: { referer: 'https://a.example/p?token=1', userAgent: 'x\r\nX-Evil: 1' } });
      const args = (r.spawn.mock.calls[0] as unknown as [string, string[]])[1].slice(FAKE.prefixArgs.length);
      expect(args).toEqual(['-J', '--flat-playlist', '--no-warnings', '--ignore-config', '--', URL]);
      for (const a of args) expect(a.includes('token=1') || a.includes('X-Evil')).toBe(false);
    });

    it("passes PA3-6's User-Agent as exactly one element, byte for byte", async () => {
      const r = await start({ headers: { referer: null, userAgent: PA3_6_UA } });
      const args = (r.spawn.mock.calls[0] as unknown as [string, string[]])[1].slice(FAKE.prefixArgs.length);
      expect(args).toHaveLength(6 + 2);
      expect(args.filter((a) => a === `User-Agent:${PA3_6_UA}`)).toHaveLength(1);
      expect(without(args, ['--add-headers', `User-Agent:${PA3_6_UA}`])).toEqual(['-J', '--flat-playlist', '--no-warnings', '--ignore-config', '--', URL]);
    });

    it('keeps a link that starts with a dash after --', async () => {
      const r = await start({ headers: { referer: REFERER, userAgent: UA } }, { url: '-o https://a.b' });
      const args = (r.spawn.mock.calls[0] as unknown as [string, string[]])[1];
      expect(args.slice(-2)).toEqual(['--', '-o https://a.b']);
    });
  });

  describe('the normal end', () => {
    it('settles with the result when the process closes, and leaves no timer behind', async () => {
      const r = await start();
      await write(r.child, VIDEO_JSON);
      await finish(r.child, 0);
      expect(r.outcome.state).toBe('resolved');
      expect(r.outcome.value).toEqual(VIDEO);
      expect(vi.getTimerCount()).toBe(0);
      expect(r.kill).not.toHaveBeenCalled();
      expect(r.child.directKills).toEqual([]);
    });

    it('reads the result when the output comes in several pieces', async () => {
      const r = await start();
      const half = Math.floor(VIDEO_JSON.length / 2);
      await write(r.child, VIDEO_JSON.slice(0, half));
      await write(r.child, VIDEO_JSON.slice(half));
      await finish(r.child, 0);
      expect(r.outcome.value).toEqual(VIDEO);
    });

    it('still reports the error yt-dlp gave, and "stopped" when it gave none', async () => {
      const a = await start();
      a.child.stderr.write('ERROR: [youtube] x: Private video\n');
      await flush();
      await finish(a.child, 1);
      expect(reasonText(a.outcome.error)).toBe('private');
      const b = await start();
      await finish(b.child, 1);
      expect(reasonText(b.outcome.error)).toBe(STOPPED_EARLY_TEXT);
    });

    it('exit, then close at 4 999 ms: the normal result, and no timer is left', async () => {
      const r = await start();
      await write(r.child, VIDEO_JSON);
      await exitOnly(r.child, 0);
      await advance(4999);
      expect(r.outcome.state).toBe('pending');
      r.child.stdout.end();
      r.child.stderr.end();
      r.child.emit('close', 0, null);
      await flush();
      expect(r.outcome.state).toBe('resolved');
      expect(r.outcome.value).toEqual(VIDEO);
      expect(vi.getTimerCount()).toBe(0);
      await advance(120000);
      expect(r.kill).not.toHaveBeenCalled();
    });

    it('close at once after exit gives the result even with the settle timer armed by exit', async () => {
      const r = await start();
      await write(r.child, VIDEO_JSON);
      await exitOnly(r.child, 0);
      r.child.emit('close', 0, null);
      await flush();
      expect(r.outcome.state).toBe('resolved');
      await advance(10000);
      expect(r.outcome.state).toBe('resolved');
      expect(r.outcome.value).toEqual(VIDEO);
    });
  });

  describe('the time limit', () => {
    it('does not kill at 29 999 ms; kills once at 30 000 ms, with the child, while it is alive', async () => {
      const aliveAtKill: boolean[] = [];
      const killSpy = vi.fn<(child: ChildProcess) => void>((c) => void aliveAtKill.push((c as unknown as FakeChild).exitCode === null));
      const r = await start({ kill: killSpy });
      await advance(29999);
      expect(killSpy).not.toHaveBeenCalled();
      await advance(1);
      expect(killSpy).toHaveBeenCalledTimes(1);
      expect(killSpy).toHaveBeenCalledWith(r.child);
      expect(aliveAtKill).toEqual([true]);
      expect(r.child.directKills).toEqual([]);
    });

    it('settles with the time-out reason when the process closes after the kill, and never kills twice', async () => {
      const r = await start();
      await advance(30000);
      expect(r.kill).toHaveBeenCalledTimes(1);
      expect(r.kill).toHaveBeenCalledWith(r.child);
      await finish(r.child, null, 'SIGTERM');
      expect(r.outcome.state).toBe('rejected');
      expect(reasonText(r.outcome.error)).toBe(TIMED_OUT_TEXT);
      await advance(120000);
      expect(r.kill).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    // Plan 3.5 says what a kill that ends nothing does; a kill that throws ends nothing too (the same guard as
    // MediaEngine.killChild). A throw out of a timer callback would be an uncaught exception in the main process.
    it('a kill that throws ends nothing as well: the throw does not escape, and the run settles killGraceMs later with the kill’s reason', async () => {
      const kill = vi.fn<(child: ChildProcess) => void>(() => {
        throw new Error('taskkill could not be started');
      });
      const r = await start({ kill });
      await advance(30000); // an escaping throw surfaces here
      expect(kill).toHaveBeenCalledTimes(1);
      await advance(4999);
      expect(r.outcome.state).toBe('pending');
      await advance(1);
      expect(r.outcome.state).toBe('rejected');
      expect(reasonText(r.outcome.error)).toBe(TIMED_OUT_TEXT);
      expect(kill).toHaveBeenCalledTimes(1);
    });

    it('uses the time limit it is given', async () => {
      const r = await start({}, { timeoutMs: 1500 });
      await advance(1499);
      expect(r.kill).not.toHaveBeenCalled();
      await advance(1);
      expect(r.kill).toHaveBeenCalledTimes(1);
    });

    it('a kill that ends nothing: settles killGraceMs after it, with the kill’s reason (4 999 ms pending, 5 000 ms settled)', async () => {
      const r = await start();
      await advance(30000);
      expect(r.kill).toHaveBeenCalledTimes(1);
      await advance(4999);
      expect(r.outcome.state).toBe('pending');
      await advance(1);
      expect(r.outcome.state).toBe('rejected');
      expect(reasonText(r.outcome.error)).toBe(TIMED_OUT_TEXT);
      expect(r.kill).toHaveBeenCalledTimes(1);
    });

    it('uses killGraceMs when it is given', async () => {
      const r = await start({ killGraceMs: 1234 });
      await advance(30000);
      await advance(1233);
      expect(r.outcome.state).toBe('pending');
      await advance(1);
      expect(r.outcome.state).toBe('rejected');
      expect(reasonText(r.outcome.error)).toBe(TIMED_OUT_TEXT);
    });

    it('a kill at 30 000 ms, exit at 30 400 ms and no close: settles at 35 000 ms (5 000 ms after the kill, not after the exit)', async () => {
      const r = await start();
      await advance(30000);
      expect(r.kill).toHaveBeenCalledTimes(1);
      await advance(400);
      await exitOnly(r.child, null, 'SIGTERM');
      await advance(4599); // 34 999 ms
      expect(r.outcome.state).toBe('pending');
      await advance(1); // 35 000 ms
      expect(r.outcome.state).toBe('rejected');
      expect(reasonText(r.outcome.error)).toBe(TIMED_OUT_TEXT);
      expect(r.kill).toHaveBeenCalledTimes(1);
    });

    it('destroys both streams and removes their listeners when the settle timer settles, and ignores a later close', async () => {
      const r = await start();
      await advance(30000);
      await advance(5000);
      expect(r.outcome.state).toBe('rejected');
      expect(r.child.stdout.destroyed).toBe(true);
      expect(r.child.stderr.destroyed).toBe(true);
      expect(r.child.stdout.listenerCount('data')).toBe(0);
      expect(r.child.stderr.listenerCount('data')).toBe(0);
      const first = r.outcome.error;
      r.child.emit('close', null, 'SIGTERM');
      r.child.emit('exit', null, 'SIGTERM');
      await advance(60000);
      expect(r.outcome.error).toBe(first);
      expect(r.kill).toHaveBeenCalledTimes(1);
    });
  });

  describe('exit with no close (R2-B1)', () => {
    it('exit 0 with complete JSON written: pending at 4 999 ms, STOPPED_EARLY at 5 000 ms, no kill, streams destroyed, a later close changes nothing', async () => {
      const r = await start();
      await write(r.child, VIDEO_JSON);
      await exitOnly(r.child, 0);
      await advance(4999);
      expect(r.outcome.state).toBe('pending');
      await advance(1);
      expect(r.outcome.state).toBe('rejected');
      expect(reasonText(r.outcome.error)).toBe(STOPPED_EARLY_TEXT);
      expect(r.kill).not.toHaveBeenCalled();
      expect(r.child.directKills).toEqual([]);
      expect(r.child.stdout.destroyed).toBe(true);
      expect(r.child.stderr.destroyed).toBe(true);
      expect(r.child.stdout.listenerCount('data')).toBe(0);
      expect(r.child.stderr.listenerCount('data')).toBe(0);
      const error = r.outcome.error;
      await advance(1000); // 6 000 ms
      r.child.emit('close', 0, null);
      await flush();
      expect(r.outcome.state).toBe('rejected');
      expect(r.outcome.error).toBe(error);
      expect(r.kill).not.toHaveBeenCalled();
    });

    it.each([
      ['exit code 0 and valid output', 0, null, VIDEO_JSON, ''],
      ['exit code 1 and an ERROR line of its own', 1, null, '', 'ERROR: [youtube] x: Private video\n'],
      ['an exit by signal', null, 'SIGKILL' as NodeJS.Signals, '', ''],
      ['exit code 2 and output that is not JSON', 2, null, 'not json\n', ''],
    ])('gives STOPPED_EARLY after %s, whatever the exit code and the output', async (_name, code, signal, out, err) => {
      const r = await start();
      if (out) await write(r.child, out);
      if (err) {
        r.child.stderr.write(err);
        await flush();
      }
      await exitOnly(r.child, code, signal);
      await advance(5000);
      expect(r.outcome.state).toBe('rejected');
      expect(reasonText(r.outcome.error)).toBe(STOPPED_EARLY_TEXT);
      expect(r.kill).not.toHaveBeenCalled();
    });

    it('settles killGraceMs after the exit when killGraceMs is given', async () => {
      const r = await start({ killGraceMs: 700 });
      await exitOnly(r.child, 0);
      await advance(699);
      expect(r.outcome.state).toBe('pending');
      await advance(1);
      expect(r.outcome.state).toBe('rejected');
    });

    it('the settle timer is armed once by exit and is not re-armed by a second exit', async () => {
      const r = await start();
      await exitOnly(r.child, 0);
      await advance(3000);
      r.child.emit('exit', 0, null);
      await advance(1999);
      expect(r.outcome.state).toBe('pending');
      await advance(1); // 5 000 ms after the first exit
      expect(r.outcome.state).toBe('rejected');
    });

    it('an exit at 29 999 ms clears the time limit: no kill at 30 000 ms, and the settle at 34 999 ms is STOPPED_EARLY', async () => {
      const r = await start();
      await advance(29999);
      await exitOnly(r.child, 0);
      await advance(1);
      expect(r.kill).not.toHaveBeenCalled();
      await advance(4998);
      expect(r.outcome.state).toBe('pending'); // 34 998 ms
      await advance(1);
      expect(r.outcome.state).toBe('rejected'); // 34 999 ms
      expect(reasonText(r.outcome.error)).toBe(STOPPED_EARLY_TEXT);
      await advance(120000);
      expect(r.kill).not.toHaveBeenCalled();
    });

    // Plan 3.5 (N6): "The timeout timer and the abort listener are cleared on exit". Nothing but the settle timer is left.
    it('exit clears the time limit and the abort listener: the settle timer is the one timer left pending', async () => {
      const controller = new AbortController();
      const r = await start({ signal: controller.signal });
      await exitOnly(r.child, 0);
      expect(vi.getTimerCount()).toBe(1);
      expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
      await advance(5000);
      expect(r.outcome.state).toBe('rejected');
      expect(vi.getTimerCount()).toBe(0);
    });

    it('an exit at 29 999 ms followed by a close gives the normal result, and no kill is ever sent', async () => {
      const r = await start();
      await write(r.child, VIDEO_JSON);
      await advance(29999);
      await exitOnly(r.child, 0);
      await advance(1);
      r.child.stdout.end();
      r.child.stderr.end();
      r.child.emit('close', 0, null);
      await flush();
      expect(r.outcome.value).toEqual(VIDEO);
      await advance(120000);
      expect(r.kill).not.toHaveBeenCalled();
    });
  });

  describe('the output cap', () => {
    it('reads a result of exactly the cap (1 024 bytes) and kills nothing', async () => {
      const r = await start({ outputCap: 1024 });
      const body = videoOfBytes(1024);
      expect(body).toHaveLength(1024);
      await write(r.child, body);
      expect(r.kill).not.toHaveBeenCalled();
      await finish(r.child, 0);
      expect(r.outcome.state).toBe('resolved');
      expect(r.outcome.value).toMatchObject({ kind: 'media', title: 'Talk', heights: [720] });
      expect(r.kill).not.toHaveBeenCalled();
    });

    it('one byte over (1 025 bytes of valid JSON): one kill, UNREADABLE, and the output is not used', async () => {
      const r = await start({ outputCap: 1024 });
      await write(r.child, videoOfBytes(1025));
      expect(r.kill).toHaveBeenCalledTimes(1);
      expect(r.kill).toHaveBeenCalledWith(r.child);
      await finish(r.child, 0); // the killed process "ends cleanly" with a complete-looking result
      expect(r.outcome.state).toBe('rejected');
      expect(reasonText(r.outcome.error)).toBe(UNREADABLE_TEXT);
      expect(r.kill).toHaveBeenCalledTimes(1);
    });

    it('calls kill once however much output comes after the cap', async () => {
      const r = await start({ outputCap: 1024 });
      await write(r.child, Buffer.alloc(1025, 120));
      for (let i = 0; i < 5; i += 1) await write(r.child, Buffer.alloc(4096, 120));
      expect(r.kill).toHaveBeenCalledTimes(1);
      await finish(r.child, null, 'SIGTERM');
      expect(reasonText(r.outcome.error)).toBe(UNREADABLE_TEXT);
      expect(r.kill).toHaveBeenCalledTimes(1);
    });

    it('counts bytes, not pieces: 1 024 one-byte pieces are fine and the 1 025th is one over', async () => {
      const r = await start({ outputCap: 1024 });
      const body = videoOfBytes(1024);
      for (const byte of body) r.child.stdout.write(Buffer.from([byte]));
      await flush();
      expect(r.kill).not.toHaveBeenCalled();
      r.child.stdout.write(Buffer.from('x'));
      await flush();
      expect(r.kill).toHaveBeenCalledTimes(1);
    });

    it('counts bytes, not characters: 513 two-byte characters are 1 026 bytes', async () => {
      const r = await start({ outputCap: 1024 });
      await write(r.child, 'é'.repeat(513));
      expect(r.kill).toHaveBeenCalledTimes(1);
      await finish(r.child, null, 'SIGTERM');
      expect(reasonText(r.outcome.error)).toBe(UNREADABLE_TEXT);
    });

    it('reads multi-byte text exactly at the cap, also when a character is split between two pieces', async () => {
      const title = 'é'.repeat(30) + '😀';
      const r = await start({ outputCap: 1024 });
      const body = videoOfBytes(1024, title);
      expect(body).toHaveLength(1024);
      const first = body.indexOf(0xc3) + 1; // between the two bytes of the first é
      const second = body.indexOf(Buffer.from('😀')) + 2; // and inside the emoji's four bytes
      await write(r.child, body.subarray(0, first));
      await write(r.child, body.subarray(first, second));
      await write(r.child, body.subarray(second));
      expect(r.kill).not.toHaveBeenCalled();
      await finish(r.child, 0);
      expect(r.outcome.value).toMatchObject({ kind: 'media', title });
    });

    it('a kill that ends nothing after the cap settles killGraceMs later with UNREADABLE', async () => {
      const r = await start({ outputCap: 1024 });
      await write(r.child, Buffer.alloc(1025, 120));
      await advance(4999);
      expect(r.outcome.state).toBe('pending');
      await advance(1);
      expect(r.outcome.state).toBe('rejected');
      expect(reasonText(r.outcome.error)).toBe(UNREADABLE_TEXT);
      expect(r.child.stdout.destroyed).toBe(true);
      expect(r.kill).toHaveBeenCalledTimes(1);
    });

    it('the cap is 64 MiB of stdout when none is given: 64 MiB are read, one byte more is one over', async () => {
      const MIB = 1024 * 1024;
      const r = await start();
      const piece = Buffer.alloc(MIB, 120);
      for (let i = 0; i < 64; i += 1) await write(r.child, piece);
      expect(r.kill).not.toHaveBeenCalled();
      await write(r.child, Buffer.from('x'));
      expect(r.kill).toHaveBeenCalledTimes(1);
      expect(r.kill).toHaveBeenCalledWith(r.child);
    });
  });

  describe('abort', () => {
    it('kills once with the child, and settles when the process closes', async () => {
      const controller = new AbortController();
      const r = await start({ signal: controller.signal });
      expect(r.kill).not.toHaveBeenCalled();
      controller.abort();
      await flush();
      expect(r.kill).toHaveBeenCalledTimes(1);
      expect(r.kill).toHaveBeenCalledWith(r.child);
      await finish(r.child, null, 'SIGTERM');
      expect(r.outcome.state).toBe('rejected');
      expect(r.outcome.error).toBeInstanceOf(Error);
      expect(r.child.directKills).toEqual([]);
    });

    it('a kill that ends nothing: settles killGraceMs later (4 999 ms pending, 5 000 ms settled), with no second kill', async () => {
      const controller = new AbortController();
      const r = await start({ signal: controller.signal });
      controller.abort();
      await flush();
      await advance(4999);
      expect(r.outcome.state).toBe('pending');
      await advance(1);
      expect(r.outcome.state).toBe('rejected');
      await advance(120000);
      expect(r.kill).toHaveBeenCalledTimes(1);
    });

    it('a signal that was aborted before the call: the run settles and kills at most the one process it started', async () => {
      const controller = new AbortController();
      controller.abort();
      const r = await start({ signal: controller.signal });
      if (r.spawn.mock.calls.length > 0) {
        expect(r.kill).toHaveBeenCalledTimes(1);
        await finish(r.child, null, 'SIGTERM');
      }
      await advance(5000);
      expect(r.outcome.state).toBe('rejected');
      expect(r.kill.mock.calls.length).toBeLessThanOrEqual(1);
    });

    it('after exit: no kill, and the result is still the normal one', async () => {
      const controller = new AbortController();
      const r = await start({ signal: controller.signal });
      await write(r.child, VIDEO_JSON);
      await advance(100);
      await exitOnly(r.child, 0);
      await advance(100);
      controller.abort();
      await flush();
      expect(r.kill).not.toHaveBeenCalled();
      r.child.stdout.end();
      r.child.stderr.end();
      r.child.emit('close', 0, null);
      await flush();
      expect(r.outcome.state).toBe('resolved');
      expect(r.outcome.value).toEqual(VIDEO);
    });

    it('after close: no kill', async () => {
      const controller = new AbortController();
      const r = await start({ signal: controller.signal });
      await write(r.child, VIDEO_JSON);
      await finish(r.child, 0);
      controller.abort();
      await flush();
      expect(r.kill).not.toHaveBeenCalled();
      expect(r.outcome.state).toBe('resolved');
    });

    it('after the settle timer settled: no kill', async () => {
      const controller = new AbortController();
      const r = await start({ signal: controller.signal });
      await exitOnly(r.child, 0);
      await advance(5000);
      expect(r.outcome.state).toBe('rejected');
      controller.abort();
      await flush();
      expect(r.kill).not.toHaveBeenCalled();
    });

    it('aborting ends the request of probeFile too: the fetch gets the signal, and it is aborted', async () => {
      const controller = new AbortController();
      let seen: AbortSignal | null | undefined;
      const hangingFetch = (async (_input: unknown, init?: RequestInit) => {
        seen = init?.signal;
        await new Promise<never>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
      }) as unknown as typeof fetch;
      const r = await start({ signal: controller.signal }, { fetchImpl: hangingFetch });
      r.child.stderr.write('ERROR: Unsupported URL: https://example.com/file.zip\n');
      await flush();
      await finish(r.child, 1);
      expect(seen).toBeTruthy();
      expect(seen?.aborted).toBe(false);
      expect(r.outcome.state).toBe('pending');
      controller.abort();
      await flush();
      expect(seen?.aborted).toBe(true);
      await flush();
      expect(r.outcome.state).toBe('rejected');
    });
  });

  describe('the error event', () => {
    const enoent = (): Error => Object.assign(new Error('spawn yt-dlp ENOENT'), { code: 'ENOENT' });

    it('ENOENT with no close: settles at once with "yt-dlp is not installed"', async () => {
      const r = await start();
      r.child.emit('error', enoent());
      await flush();
      expect(r.outcome.state).toBe('rejected');
      expect(reasonText(r.outcome.error)).toBe(NOT_INSTALLED_TEXT);
    });

    it.each([
      ['EACCES', 'EACCES'],
      ['EPERM', 'EPERM'],
      ['no code', undefined],
    ])('any other error (%s) with no close: settles at once with STOPPED_EARLY', async (_name, code) => {
      const r = await start();
      r.child.emit('error', Object.assign(new Error('spawn failed'), code === undefined ? {} : { code }));
      await flush();
      expect(r.outcome.state).toBe('rejected');
      expect(reasonText(r.outcome.error)).toBe(STOPPED_EARLY_TEXT);
    });

    it('ignores a close that comes after it', async () => {
      const r = await start();
      r.child.emit('error', enoent());
      await flush();
      const error = r.outcome.error;
      r.child.emit('close', null, null);
      await advance(60000);
      expect(r.outcome.error).toBe(error);
    });
  });
});

describe('probeFile headers (A3)', () => {
  const seen: { headers: Headers }[] = [];
  const recordingFetch = (async (_input: unknown, init?: RequestInit) => {
    seen.push({ headers: new Headers(init?.headers) });
    return new Response(null, { status: 206, headers: { 'content-range': 'bytes 0-0/10' } });
  }) as unknown as typeof fetch;

  beforeEach(() => {
    seen.length = 0;
  });

  it('sends Referer and User-Agent with the Range request when both are given', async () => {
    process.env['FAKE_YTDLP'] = 'probe-unsupported';
    await probeUrl(URL, FAKE, recordingFetch, undefined, { headers: { referer: REFERER, userAgent: UA } } as ProbeOpts);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers.get('referer')).toBe(REFERER);
    expect(seen[0]?.headers.get('user-agent')).toBe(UA);
    expect(seen[0]?.headers.get('range')).toBe('bytes=0-0');
  });

  it('sends neither when both are null, and when the headers are left out', async () => {
    process.env['FAKE_YTDLP'] = 'probe-unsupported';
    await probeUrl(URL, FAKE, recordingFetch, undefined, { headers: { referer: null, userAgent: null } } as ProbeOpts);
    await probeUrl(URL, FAKE, recordingFetch);
    await probeUrl(URL, FAKE, recordingFetch, undefined, {} as ProbeOpts);
    expect(seen).toHaveLength(3);
    for (const s of seen) {
      expect(s.headers.has('referer')).toBe(false);
      expect(s.headers.has('user-agent')).toBe(false);
      expect(s.headers.get('range')).toBe('bytes=0-0');
    }
  });

  it('sends only the one that is set', async () => {
    process.env['FAKE_YTDLP'] = 'probe-unsupported';
    await probeUrl(URL, FAKE, recordingFetch, undefined, { headers: { referer: REFERER, userAgent: null } } as ProbeOpts);
    await probeUrl(URL, FAKE, recordingFetch, undefined, { headers: { referer: null, userAgent: UA } } as ProbeOpts);
    expect(seen[0]?.headers.get('referer')).toBe(REFERER);
    expect(seen[0]?.headers.has('user-agent')).toBe(false);
    expect(seen[1]?.headers.has('referer')).toBe(false);
    expect(seen[1]?.headers.get('user-agent')).toBe(UA);
  });
});

describe('probeUrl on a real process (A3)', () => {
  let dir: string;
  const leftovers: number[] = [];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'fetchly-probe-'));
  });
  afterEach(() => {
    for (const pid of leftovers.splice(0)) {
      try {
        process.kill(pid);
      } catch {
        // already gone
      }
    }
    delete process.env['FAKE_YTDLP_PIDFILE'];
    delete process.env['FAKE_YTDLP_ARGS'];
  });

  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  /** The pids the fake wrote once its child ran. */
  async function pidsOf(file: string): Promise<{ self: number; child: number }> {
    const found = await waitFor(() => {
      if (!existsSync(file)) return null;
      try {
        return JSON.parse(readFileSync(file, 'utf8')) as { self: number; child: number };
      } catch {
        return null; // half written
      }
    }, 15000);
    leftovers.push(found.self, found.child);
    return found;
  }

  it('hands the headers to the real tool as arguments, the hostile User-Agent byte for byte, and the result is read', async () => {
    const log = join(dir, 'args.log');
    process.env['FAKE_YTDLP_ARGS'] = log;
    const result = await probe('probe-video', neverFetch, undefined, { headers: { referer: REFERER, userAgent: PA3_6_UA } } as ProbeOpts);
    expect(result).toMatchObject({ kind: 'media', title: 'Talk' });
    const lines = readFileSync(log, 'utf8').split('\n').filter((l) => l !== '');
    expect(lines).toHaveLength(1);
    const args = JSON.parse(lines[0] ?? '[]') as string[];
    expect(without(args, ['--add-headers', `Referer:${REFERER}`, '--add-headers', `User-Agent:${PA3_6_UA}`])).toEqual([
      '-J',
      '--flat-playlist',
      '--no-warnings',
      '--ignore-config',
      '--',
      URL,
    ]);
    expect(args.filter((a) => a === `User-Agent:${PA3_6_UA}`)).toHaveLength(1);
  });

  it('sends no header argument when it has no header, to the real tool too', async () => {
    const log = join(dir, 'args.log');
    process.env['FAKE_YTDLP_ARGS'] = log;
    await probe('probe-video');
    const args = JSON.parse(readFileSync(log, 'utf8').split('\n')[0] ?? '[]') as string[];
    expect(args).toEqual(['-J', '--flat-playlist', '--no-warnings', '--ignore-config', '--', URL]);
  });

  it('a timed-out probe ends the whole tree: the child that holds stdout is gone when it settles', async () => {
    const pidFile = join(dir, 'pids.json');
    process.env['FAKE_YTDLP_PIDFILE'] = pidFile;
    const reason = await reasonOf(probe('probe-tree-hang', neverFetch, 3000));
    expect(reason).toBe(TIMED_OUT_TEXT);
    const pids = await pidsOf(pidFile);
    await waitFor(() => !alive(pids.child), 2000);
    expect(alive(pids.self)).toBe(false);
    expect(alive(pids.child)).toBe(false);
  }, 30000);

  it('an abort ends the whole tree by one kill', async () => {
    const pidFile = join(dir, 'pids.json');
    process.env['FAKE_YTDLP_PIDFILE'] = pidFile;
    process.env['FAKE_YTDLP'] = 'probe-tree-hang';
    const { killTree } = await import('../src/main/killTree');
    const kill = vi.fn((child: ChildProcess) => killTree(child));
    const controller = new AbortController();
    const settled = track(probeUrl(URL, FAKE, neverFetch, 30000, { signal: controller.signal, kill } as ProbeOpts));
    const pids = await pidsOf(pidFile);
    controller.abort();
    await waitFor(() => settled.state !== 'pending', 15000);
    expect(settled.state).toBe('rejected');
    await waitFor(() => !alive(pids.child), 2000);
    expect(kill).toHaveBeenCalledTimes(1);
    expect(alive(pids.self)).toBe(false);
  }, 40000);

  it('stdout without end: one kill at the cap, UNREADABLE, and the process is gone', async () => {
    const { killTree } = await import('../src/main/killTree');
    const kill = vi.fn((child: ChildProcess) => killTree(child));
    process.env['FAKE_YTDLP'] = 'probe-flood';
    const reason = await reasonOf(probeUrl(URL, FAKE, neverFetch, 30000, { outputCap: 4096, kill } as ProbeOpts));
    expect(reason).toBe(UNREADABLE_TEXT);
    expect(kill).toHaveBeenCalledTimes(1);
  }, 30000);

  // Freeze note N3: this spec has a lower bound only. A red run on a loaded machine is re-run alone.
  it('a process that exits while its child holds stdout: settles with STOPPED_EARLY, not before killGraceMs, and kills nothing', async () => {
    const pidFile = join(dir, 'pids.json');
    process.env['FAKE_YTDLP_PIDFILE'] = pidFile;
    process.env['FAKE_YTDLP'] = 'probe-orphan';
    const kill = vi.fn();
    const t0 = performance.now();
    const reason = await reasonOf(probeUrl(URL, FAKE, neverFetch, 30000, { killGraceMs: 300, kill } as ProbeOpts));
    const elapsed = performance.now() - t0;
    const pids = await pidsOf(pidFile);
    expect(reason).toBe(STOPPED_EARLY_TEXT);
    expect(elapsed).toBeGreaterThanOrEqual(300);
    expect(kill).not.toHaveBeenCalled();
    // The probe did not end the leftover child: it is left to killStrays. The spec ends it here (afterEach).
    expect(alive(pids.child)).toBe(true);
  }, 30000);
});

// ---------------------------------------------------------------------------------------------------------------------
// A3a review, N1: what the probe keeps of yt-dlp's stderr. Before A3a the whole of it (up to the 64 MiB buffer) went to
// the classifier, so `ERROR: Unsupported URL: ...` was found however much diagnostic text came after it. The decision:
// the last line that starts with `ERROR:` is kept apart from the tail, at most 4096 bytes of it, and the tail is the
// last 65 536 BYTES (not UTF-16 units), cut on a character boundary. That alone is NOT the evidence of before: a rule
// line (a DRM or sign-in line, say) that came earlier than the tail was lost. The follow-up (NB1, NB2; review decision
// D4) restores it: for any stderr whose lines are each at most 4096 bytes the reason is the one `classifyError` gives
// for the whole stderr, however long it is (a rule word past the first 4096 bytes of one line and outside the tail may
// be missed: a documented limit, not a requirement), and a line ends at LF, at CR or at CRLF. What is kept stays
// bounded: the tail, each kept line, and the number of kept lines.
// The text the classifier receives is observable only through a spy on `classifyError`; the rest goes through the
// result of the probe.
// ---------------------------------------------------------------------------------------------------------------------
describe('the probe keeps the error line and a bounded tail of stderr (N1)', () => {
  const FILE = { kind: 'file', fileName: 'report.pdf', size: 1000, resumable: true };
  const TAIL_BYTES = 65_536;
  const LINE_BYTES = 4_096;
  const bytesOf = (text: string): number => Buffer.byteLength(text, 'utf8');
  const fileFetch = (seen: Seen[] = []): typeof fetch => stubFetch(206, { 'content-range': 'bytes 0-0/1000' }, seen);

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** At least `bytes` bytes of ordinary diagnostic lines: no line starts with ERROR: and no word a rule looks for. */
  function diagnostics(bytes: number, eol = '\n'): string {
    const parts: string[] = [];
    let size = 0;
    for (let n = 0; size < bytes; n += 1) {
      const line = `[debug] diagnostic line ${n}: nothing a rule looks for${eol}`;
      parts.push(line);
      size += line.length; // ASCII
    }
    return parts.join('');
  }
  /** At least `bytes` bytes of lines made of `unit` repeated 8 times. */
  function unitLines(unit: string, bytes: number): string {
    const line = `${unit.repeat(8)}\n`;
    return line.repeat(Math.ceil(bytes / bytesOf(line)));
  }
  /** The process writes `text` to stderr in pieces of `chunkBytes` bytes (a piece may end inside a character). */
  async function feed(child: FakeChild, text: string, chunkBytes = 16 * 1024): Promise<void> {
    const bytes = Buffer.from(text, 'utf8');
    for (let at = 0; at < bytes.length; at += chunkBytes) {
      child.stderr.write(bytes.subarray(at, at + chunkBytes));
      await flush();
    }
  }
  /** One probe whose process writes `stderr`, exits with code 1 and closes. */
  async function failWith(stderr: string, over: { chunkBytes?: number; fetchImpl?: typeof fetch } = {}): Promise<Outcome<ProbeResult>> {
    const r = await start({}, over.fetchImpl === undefined ? {} : { fetchImpl: over.fetchImpl });
    await feed(r.child, stderr, over.chunkBytes);
    await finish(r.child, 1);
    await flush();
    return r.outcome;
  }

  describe('an error line followed by more diagnostic text than the tail holds', () => {
    const UNSUPPORTED = `ERROR: Unsupported URL: ${URL}`;

    it.each<[string, () => string]>([
      ['nothing', () => ''],
      ['a short diagnostic (control)', () => diagnostics(1_000)],
      ['at least 65 536 bytes of diagnostic', () => diagnostics(TAIL_BYTES)],
      ['at least 65 537 bytes of diagnostic', () => diagnostics(TAIL_BYTES + 1)],
      ['70 000 bytes of diagnostic', () => diagnostics(70_000)],
      ['one megabyte of diagnostic', () => diagnostics(1_000_000)],
      ['CRLF lines', () => diagnostics(100_000, '\r\n')],
      ['one long line without an end', () => `[debug] ${'x'.repeat(100_000)}`],
      ['multibyte lines (300 000 bytes, over 65 536 UTF-16 units)', () => unitLines('日', 300_000)],
    ])('Unsupported URL followed by %s: the same result as with no tail, the plain-file probe', async (_name, tail) => {
      const seen: Seen[] = [];
      const outcome = await failWith(`${UNSUPPORTED}\n${tail()}`, { fetchImpl: fileFetch(seen) });
      expect(outcome.state, reasonText(outcome.error)).toBe('resolved');
      expect(outcome.value).toEqual(FILE);
      expect(seen).toEqual([{ url: URL, range: 'bytes=0-0' }]);
    });

    it('the error line arrives in tiny pieces, split inside words and inside a multibyte character, then a large diagnostic', async () => {
      const line = 'ERROR: [generic] 日本語のエラー: boom\n';
      const r = await start();
      await feed(r.child, line, 5);
      await feed(r.child, diagnostics(100_000));
      await finish(r.child, 1);
      await flush();
      expect(reasonText(r.outcome.error)).toBe('[generic] 日本語のエラー: boom');
    });

    it('the last ERROR line decides, not an earlier one', async () => {
      const outcome = await failWith(`ERROR: first problem\nERROR: second problem\n${diagnostics(100_000)}`);
      expect(reasonText(outcome.error)).toBe('second problem');
    });

    it('an ERROR line that ends the output without a newline is still the one reported', async () => {
      const outcome = await failWith(`${diagnostics(100_000)}ERROR: [generic] x: boom`);
      expect(reasonText(outcome.error)).toBe('[generic] x: boom');
    });

    it('stderr with no ERROR line at all is still "stopped", however long it is', async () => {
      const outcome = await failWith(diagnostics(100_000));
      expect(reasonText(outcome.error)).toBe(STOPPED_EARLY_TEXT);
    });
  });

  describe('an ERROR line longer than 4096 bytes still classifies by its prefix', () => {
    const LONG = 'x'.repeat(199);
    it.each<[string, string, string]>([
      ['4 095 bytes', `ERROR: ${'x'.repeat(LINE_BYTES - 1 - 7)}`, `${LONG}…`],
      ['4 096 bytes', `ERROR: ${'x'.repeat(LINE_BYTES - 7)}`, `${LONG}…`],
      ['4 097 bytes', `ERROR: ${'x'.repeat(LINE_BYTES + 1 - 7)}`, `${LONG}…`],
      ['100 000 bytes', `ERROR: ${'x'.repeat(100_000)}`, `${LONG}…`],
      ['210 000 bytes of multibyte text (70 000 UTF-16 units)', `ERROR: ${'日'.repeat(70_000)}`, `${'日'.repeat(199)}…`],
    ])('a line of %s, with and without a newline after it: the start of its text is the reason', async (_name, errorLine, reason) => {
      for (const end of ['', '\n']) {
        const outcome = await failWith(`${errorLine}${end}`);
        expect(reasonText(outcome.error)).toBe(reason);
        expect(reasonText(outcome.error)).not.toContain('�');
      }
    });

    it('a line of 100 000 bytes followed by a large diagnostic: the same reason', async () => {
      const outcome = await failWith(`ERROR: ${'x'.repeat(100_000)}\n${diagnostics(100_000)}`);
      expect(reasonText(outcome.error)).toBe(`${'x'.repeat(199)}…`);
    });

    it('a line of 100 000 bytes that names an unsupported link in its first words: the plain-file probe', async () => {
      const seen: Seen[] = [];
      const outcome = await failWith(`ERROR: Unsupported URL: ${URL} ${'a'.repeat(100_000)}\n`, { fetchImpl: fileFetch(seen) });
      expect(outcome.state, reasonText(outcome.error)).toBe('resolved');
      expect(outcome.value).toEqual(FILE);
      expect(seen).toHaveLength(1);
    });

    it('an earlier long ERROR line does not hide the last short one', async () => {
      const outcome = await failWith(`ERROR: ${'x'.repeat(100_000)}\nERROR: second problem`);
      expect(reasonText(outcome.error)).toBe('second problem');
    });
  });

  // A rule word is found wherever it sits (NB1, superseding the first form of N1, in which one further from the end than
  // the tail holds was not seen): the reason is the whole stderr's. Inside the tail it is found by the tail itself, and
  // further back by the kept rule line; with 3-byte characters 65 536 UTF-16 units are 196 608 bytes, so a tail counted
  // in units would also still hold the first marker, which the text-handed describe below checks. Only the marker's
  // reason matters here.
  describe('a rule line far from the end is found, in multibyte text too (control: inside the tail)', () => {
    const marker = (): string => 'WARNING: this stream uses DRM\n';

    it('a marker 100 000 bytes before the end of multibyte text is still found: the whole stderr’s reason', async () => {
      const outcome = await failWith(`${marker()}${unitLines('日', 100_000)}ERROR: boom\n`, { chunkBytes: 7_001 });
      expect(reasonText(outcome.error)).toBe('protected');
    });

    it('a marker 60 000 bytes before the end of multibyte text is inside the tail: the rule finds it (control)', async () => {
      const outcome = await failWith(`${marker()}${unitLines('日', 60_000)}ERROR: boom\n`, { chunkBytes: 7_001 });
      expect(reasonText(outcome.error)).toBe('protected');
    });

    it('a marker 60 000 bytes before the end of ASCII text is inside the tail: the rule finds it (control)', async () => {
      const outcome = await failWith(`${marker()}${diagnostics(60_000)}ERROR: boom\n`);
      expect(reasonText(outcome.error)).toBe('protected');
    });

    it('a marker 100 000 bytes before the end of ASCII text is still found: the whole stderr’s reason', async () => {
      const outcome = await failWith(`${marker()}${diagnostics(100_000)}ERROR: boom\n`);
      expect(reasonText(outcome.error)).toBe('protected');
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  // NB1 and NB2 (review decision D4, the follow-up to A3a commit 2). Everything below reads the probe's result (the
  // reason of its ProbeError, or the plain-file probe), except the bounds, which also read the last text handed to
  // `classifyError`. `classifyError` over the whole text that was fed, its CR and CRLF read as LF (a line ends at any of
  // the three; FIX2), is the oracle for "the whole stderr's reason"; computed before any spy exists. The tests fix no way
  // to build the fix: the kept lines may be found by any
  // means that leaves parse.ts as it is.
  // -------------------------------------------------------------------------------------------------------------------
  const PLAIN_FILE = '<the plain-file probe>';

  /** The process writes `chunks` to stderr one by one, exits with code 1 and closes; a plain-file request is answered. */
  async function failWithChunks(chunks: (string | Buffer)[], seen: Seen[] = []): Promise<Outcome<ProbeResult>> {
    const r = await start({}, { fetchImpl: fileFetch(seen) });
    for (const piece of chunks) {
      r.child.stderr.write(piece);
      await flush();
    }
    await finish(r.child, 1);
    await flush();
    return r.outcome;
  }
  /** What the probe ended with, as one comparable text: PLAIN_FILE for the plain-file result, else the reason. */
  function verdictOf(outcome: Outcome<ProbeResult>): string {
    if (outcome.state === 'resolved') {
      return JSON.stringify(outcome.value) === JSON.stringify(FILE) ? PLAIN_FILE : `resolved with ${JSON.stringify(outcome.value)}`;
    }
    return reasonText(outcome.error);
  }
  /** The text with CRLF and a bare CR read as LF: a line ends at LF, at CR or at CRLF (D4 item 1), all the same. */
  const lfNormalised = (text: string): string => text.replace(/\r\n|\r/gu, '\n');
  /**
   * What the whole stderr gives, as probeUrl maps `classifyError`'s reason: `unsupported site` is the plain-file probe.
   * `classifyError` splits only at LF (and CRLF), so the whole stderr is read with every line end as LF first (FIX2, Q3:
   * "the whole stderr" is the LF-normalised text); a bare CR would otherwise glue two lines into one message.
   */
  function wholeVerdict(stderr: string): string {
    const { reason } = classifyError(lfNormalised(stderr));
    return reason === 'unsupported site' ? PLAIN_FILE : reason;
  }
  /** `text` in pieces of at most `size` bytes. */
  function pieces(text: string, size: number): Buffer[] {
    const bytes = Buffer.from(text, 'utf8');
    const out: Buffer[] = [];
    for (let at = 0; at < bytes.length; at += size) out.push(bytes.subarray(at, at + size));
    return out;
  }
  /** The probe on one stderr fed in pieces: its verdict, and how many plain-file requests it made. */
  async function runVerdict(stderr: string, chunkBytes = 32 * 1024): Promise<{ verdict: string; requests: number }> {
    const seen: Seen[] = [];
    const outcome = await failWithChunks(pieces(stderr, chunkBytes), seen);
    return { verdict: verdictOf(outcome), requests: seen.length };
  }
  /** The probe gives what the whole stderr gives; `want`, when named, also pins the oracle so a wrong sample cannot pass. */
  async function expectWhole(stderr: string, want?: string, chunkBytes?: number): Promise<void> {
    const expected = wholeVerdict(stderr);
    if (want !== undefined) expect(expected, 'the oracle: the sample is what the test says it is').toBe(want);
    const { verdict, requests } = await runVerdict(stderr, chunkBytes);
    expect(verdict).toBe(expected);
    expect(requests, 'the plain-file probe is reached exactly when the whole stderr says "unsupported site"').toBe(expected === PLAIN_FILE ? 1 : 0);
  }

  // One sample line for each class of `RULES` in src/main/ytdlp/parse.ts, in that file's priority order (first match wins):
  //   DRM -> protected; sign-in hints -> login required; region -> unavailable in region; private video -> private;
  //   unavailable/removed/terminated/missing -> removed; no space -> disk full; permission/EPERM/EACCES/cannot open for
  //   writing -> cannot write to folder; Unsupported URL -> unsupported site (the plain-file probe).
  // Each sample matches its own rule and no rule above it (the precondition test below says so).
  interface RuleClass {
    reason: string;
    /** What the probe ends with for it. */
    verdict: string;
    line: string;
  }
  const CLASSES: RuleClass[] = [
    { reason: 'protected', verdict: 'protected', line: 'this stream uses DRM' },
    { reason: 'login required', verdict: 'login required', line: 'login required for this video' },
    { reason: 'unavailable in region', verdict: 'unavailable in region', line: 'The uploader has not made this video available in your country' },
    { reason: 'private', verdict: 'private', line: 'this is a private video' },
    { reason: 'removed', verdict: 'removed', line: 'this video has been removed by the uploader' },
    { reason: 'disk full', verdict: 'disk full', line: 'No space left on device' },
    { reason: 'cannot write to folder', verdict: 'cannot write to folder', line: 'unable to open for writing' },
    { reason: 'unsupported site', verdict: PLAIN_FILE, line: `Unsupported URL: ${URL}` },
  ];
  const klass = (i: number): RuleClass => {
    const c = CLASSES[i];
    if (c === undefined) throw new Error(`no class ${i}`);
    return c;
  };
  const PREFIXES = ['WARNING: ', 'ERROR: '];

  describe('a line ends at LF, at CR or at CRLF (NB2)', () => {
    const ENDS: [string, string][] = [
      ['LF', '\n'],
      ['CR', '\r'],
      ['CRLF', '\r\n'],
    ];
    const AFTER: [string, string][] = [['nothing', ''], ...ENDS];
    const grid = ENDS.flatMap(([sepName, sep]) => AFTER.map(([endName, end]): [string, string, string, string] => [sepName, endName, sep, end]));
    const PROGRESS = '[download]  10.0% of 5.00MiB at 1.00MiB/s ETA 00:04';

    it.each(grid)('a progress line, %s, "ERROR: Unsupported URL: <url>", then %s: the plain-file probe, as on its own line', async (_s, _e, sep, end) => {
      const seen: Seen[] = [];
      const outcome = await failWithChunks([`${PROGRESS}${sep}ERROR: Unsupported URL: ${URL}${end}`], seen);
      expect(verdictOf(outcome)).toBe(PLAIN_FILE);
      expect(seen).toEqual([{ url: URL, range: 'bytes=0-0' }]);
    });

    it.each(grid)('a progress line, %s, "ERROR: boom", then %s: the reason is boom', async (_s, _e, sep, end) => {
      const outcome = await failWithChunks([`${PROGRESS}${sep}ERROR: boom${end}`]);
      expect(reasonText(outcome.error)).toBe('boom');
    });

    /** `count` progress updates, each ended by CR as yt-dlp redraws one line. */
    const updates = (count: number): string =>
      Array.from({ length: count }, (_, i) => `[download]  ${i % 100}.0% of 5.00MiB at 1.00MiB/s ETA 00:04\r`).join('');

    it('300 KB of CR-ended progress updates and then "ERROR: boom": the reason is boom', async () => {
      const outcome = await failWithChunks(pieces(`${updates(6_000)}ERROR: boom\r\n`, 16 * 1024));
      expect(reasonText(outcome.error)).toBe('boom');
    });

    it('300 KB of CR-ended progress updates with a rule line among them, then "ERROR: boom": the whole stderr’s reason', async () => {
      await expectWhole(`${updates(3_000)}WARNING: this stream uses DRM\r${updates(3_000)}ERROR: boom\n`, 'protected');
    });

    it('a line ended by CR that is an "Unsupported URL" error, 300 KB before the end of CR-ended progress: the plain-file probe', async () => {
      await expectWhole(`${updates(3_000)}ERROR: Unsupported URL: ${URL}\r${updates(3_000)}ERROR: boom\r`, PLAIN_FILE);
    });

    describe('where the chunks are cut changes nothing (including a CR and its LF in two chunks)', () => {
      const SAMPLES: [string, string, string][] = [
        ['a progress line, CR, the ERROR line', '[download] 5%\rERROR: boom\n', 'boom'],
        ['a progress line, CRLF, the ERROR line without an end', '[download] 5%\r\nERROR: boom', 'boom'],
        ['the ERROR line, then blank lines of every shape', 'ERROR: boom\r\n\r\n\n\r\r\n\n', 'boom'],
        ['blank lines of every shape, then the ERROR line', '\r\n\n\r\r\n\nERROR: boom', 'boom'],
        ['two ERROR lines, CRLF between', 'ERROR: first\r\nERROR: second\r\n', 'second'],
        ['two ERROR lines, CR between and after', 'ERROR: first\rERROR: second\r', 'second'],
        ['two ERROR lines, a blank CRLF line between', 'ERROR: first\r\n\r\nERROR: second\r\n', 'second'],
        ['a CR, a line ended by LF alone, then an ERROR line (a CR seen earlier must not swallow a later LF)', 'ERROR: first\rmiddle\nERROR: second\n', 'second'],
        ['an unsupported link, ended by CR', `ERROR: Unsupported URL: ${URL}\r`, PLAIN_FILE],
        ['an unsupported link, ended by CRLF', `progress\r\nERROR: Unsupported URL: ${URL}\r\n`, PLAIN_FILE],
      ];

      it.each(SAMPLES)('%s: every cut into two chunks, and one chunk per character, give the same result', async (_name, text, want) => {
        for (let k = 0; k <= text.length; k += 1) {
          const parts = [text.slice(0, k), text.slice(k)].filter((p) => p !== '');
          const outcome = await failWithChunks(parts);
          expect(verdictOf(outcome), `cut at ${k}: ${JSON.stringify(parts)}`).toBe(want);
        }
        const outcome = await failWithChunks(Array.from(text));
        expect(verdictOf(outcome), 'one chunk per character').toBe(want);
      });

      // The rule line is more than the tail's 65 536 bytes before the end, so only a kept line can find it; the cut moves
      // through the line and across its end, so a word and a CR/LF pair are each split in turn.
      it.each<[string, string, string]>([
        ['a DRM line ended by CR', 'WARNING: this stream uses DRM\r', 'protected'],
        ['a DRM line ended by CRLF', 'WARNING: this stream uses DRM\r\n', 'protected'],
        ['a private-video line ended by LF', 'WARNING: this is a private video\n', 'private'],
        ['an "Unsupported URL" line ended by CRLF', `ERROR: Unsupported URL: ${URL}\r\n`, PLAIN_FILE],
      ])('%s, 70 000 bytes before the end: cut at every byte of it, the whole stderr’s result', async (_name, head, want) => {
        const rest = `${diagnostics(70_000)}ERROR: boom\n`;
        for (let k = 0; k <= head.length; k += 1) {
          const parts = [head.slice(0, k), `${head.slice(k)}${rest}`].filter((p) => p !== '');
          const outcome = await failWithChunks(parts);
          expect(verdictOf(outcome), `cut at ${k}: ${JSON.stringify(head.slice(0, k))} | ${JSON.stringify(head.slice(k))}…`).toBe(want);
        }
      });
    });
  });

  describe('the reason is the whole stderr’s, whatever its length (NB1)', () => {
    it.each(CLASSES.map((c): [string, string] => [c.reason, c.line]))('precondition: the sample of "%s" gives that reason by itself, with either prefix', (reason, line) => {
      for (const prefix of PREFIXES) expect(classifyError(`${prefix}${line}`).reason).toBe(reason);
    });

    // A rule line, then more diagnostic text than the tail holds (the gap), then the last ERROR line. The first two gaps
    // are inside the tail (controls); the others are not.
    const GAPS = [100, 60_000, 70_000, 100_000, 400_000];
    const placed = CLASSES.flatMap((c) =>
      PREFIXES.flatMap((prefix) => GAPS.map((gap) => ({ reason: c.reason, prefix: prefix.trim(), gap, line: c.line, verdict: c.verdict }))),
    );
    it.each(placed)('$reason as a $prefix line, then $gap bytes of diagnostic, then "ERROR: boom": the whole stderr’s reason', async ({ prefix, gap, line, verdict }) => {
      await expectWhole(`${prefix}: ${line}\n${diagnostics(gap)}ERROR: boom\n`, verdict);
    });

    // "Whatever its length": a rule line followed by megabytes, not only a few hundred KB (a kept line must not expire).
    it.each([0, 7].map((i) => ({ reason: klass(i).reason, line: klass(i).line, verdict: klass(i).verdict })))(
      '$reason, then 5 000 000 bytes of diagnostic, then "ERROR: boom": the whole stderr’s reason',
      async ({ line, verdict }) => {
        await expectWhole(`WARNING: ${line}\n${diagnostics(5_000_000)}ERROR: boom\n`, verdict, 64 * 1024);
      },
      30_000,
    );

    const EOLS: [string, string][] = [
      ['LF', '\n'],
      ['CRLF', '\r\n'],
      ['CR', '\r'],
    ];
    const lineEnds = CLASSES.flatMap((c) => EOLS.map(([eolName, eol]) => ({ reason: c.reason, eolName, eol, line: c.line, verdict: c.verdict })));
    it.each(lineEnds)('$reason with every line ended by $eolName, 100 000 bytes before the end: the whole stderr’s reason', async ({ eol, line, verdict }) => {
      await expectWhole(`WARNING: ${line}${eol}${diagnostics(100_000, eol)}ERROR: boom${eol}`, verdict);
    });

    // Both lines are further from the end than the tail holds, in both orders; the winner is the higher class of RULES,
    // not the first line and not the last. Case last-ERROR: the second one is the last ERROR line itself.
    const ordered = CLASSES.flatMap((first, i) =>
      CLASSES.flatMap((second, j) =>
        i === j ? [] : [{ first: first.reason, second: second.reason, firstLine: first.line, secondLine: second.line, want: klass(Math.min(i, j)).verdict }],
      ),
    );
    it.each(ordered)('$first, then $second, both before the tail, then "ERROR: boom": the higher class wins', async ({ firstLine, secondLine, want }) => {
      await expectWhole(`WARNING: ${firstLine}\n${diagnostics(70_000)}WARNING: ${secondLine}\n${diagnostics(70_000)}ERROR: boom\n`, want);
    });
    it.each(ordered)('$first before the tail, then $second as the last ERROR line: the higher class wins', async ({ firstLine, secondLine, want }) => {
      await expectWhole(`WARNING: ${firstLine}\n${diagnostics(70_000)}ERROR: ${secondLine}\n`, want);
    });
    it.each(ordered)('$first before the tail, then $second inside the tail, then "ERROR: boom": the higher class wins', async ({ firstLine, secondLine, want }) => {
      await expectWhole(`WARNING: ${firstLine}\n${diagnostics(100_000)}WARNING: ${secondLine}\n${diagnostics(10_000)}ERROR: boom\n`, want);
    });

    // Every class from `m` down, 70 000 bytes apart: the winner is class m, whatever the order of the lines.
    const from = CLASSES.map((c, m) => ({ reason: c.reason, m, want: c.verdict }));
    it.each(from)('the lines of $reason and of every class below it, lowest class first, each 70 000 bytes apart: $reason wins', async ({ m, want }) => {
      const lines = CLASSES.slice(m).reverse();
      await expectWhole(`${lines.map((c) => `WARNING: ${c.line}\n${diagnostics(70_000)}`).join('')}ERROR: boom\n`, want);
    });
    it.each(from)('the same, highest class first: $reason wins', async ({ m, want }) => {
      const lines = CLASSES.slice(m);
      await expectWhole(`${lines.map((c) => `WARNING: ${c.line}\n${diagnostics(70_000)}`).join('')}ERROR: boom\n`, want);
    });

    it('a rule word inside the tail is found with no rule line kept before it (control)', async () => {
      await expectWhole(`${diagnostics(100_000)}WARNING: this stream uses DRM\n${diagnostics(1_000)}ERROR: boom\n`, 'protected');
    });
    it('a plain failure with no rule word anywhere keeps the last ERROR line, however long the text before it', async () => {
      await expectWhole(`ERROR: first problem\n${diagnostics(300_000)}ERROR: second problem\n`, 'second problem');
    });
  });

  // Reads "the reason equals classifyError of the whole stderr" literally for the fallback too: classifyError takes the last
  // ERROR line that has a message (an empty one is skipped). Kept apart so it can be dropped as one block if the owner
  // reads D4 item 2 as being about the rules only.
  describe('the fallback message is the last ERROR line that has one (NB1, literal reading)', () => {
    it.each<[string, string, string]>([
      ['an empty "ERROR:" line', 'ERROR: real problem\n', 'ERROR:\n'],
      ['an "ERROR:" line of spaces', 'ERROR: real problem\n', 'ERROR:    \r\n'],
    ])('a message, then more than the tail holds, then %s: the message', async (_name, first, last) => {
      await expectWhole(`${first}${diagnostics(100_000)}${last}`, 'real problem');
    });
    it('the same with the empty line close behind the message (control)', async () => {
      await expectWhole('ERROR: real problem\nERROR:\n', 'real problem');
    });
    it('no message anywhere: "download failed", with or without a long text before', async () => {
      await expectWhole(`${diagnostics(100_000)}ERROR:\n`, 'download failed');
      await expectWhole('ERROR:\n', 'download failed');
    });
  });

  // FIX2 (the review of the NB1/NB2 fix, finding 1; decisions f-advise-fix2 Q3 and Q4). A bare CR is a line end for the
  // fallback message as well, and "the whole stderr" is the stderr with CR and CRLF read as LF: `classifyError` itself
  // splits only at LF, so the oracle (`wholeVerdict`) normalises first. The case that failed: `ERROR:<CR>diagnostic<CR>`
  // is an empty ERROR line and a diagnostic, so the reason is "download failed", not "diagnostic" (an empty ERROR line
  // has no message, and the diagnostic after a CR is a line of its own, not its message). Every short sample is cut into
  // two chunks at every byte and fed one byte per chunk (the samples are ASCII), so each CR, each LF and each word is
  // split in turn; the long ones are cut at every byte of their last lines.
  describe('a bare CR is a line end for the fallback message and for the rule words too (FIX2)', () => {
    /** Every cut of `text` into two chunks, then one chunk per byte: all give `want`, the whole stderr’s result. */
    async function expectEveryCut(text: string, want: string): Promise<void> {
      expect(bytesOf(text), 'ASCII, so a cut at every character is a cut at every byte').toBe(text.length);
      expect(wholeVerdict(text), 'the oracle: the sample is what the test says it is').toBe(want);
      for (let k = 0; k <= text.length; k += 1) {
        const parts = [text.slice(0, k), text.slice(k)].filter((p) => p !== '');
        const outcome = await failWithChunks(parts);
        expect(verdictOf(outcome), `cut at ${k}: ${JSON.stringify(parts)}`).toBe(want);
      }
      const outcome = await failWithChunks(Array.from(text));
      expect(verdictOf(outcome), 'one chunk per byte').toBe(want);
    }
    /** A long `prefix` in pieces of 7 001 bytes, then `last` cut at every byte into two chunks: all give `want`. */
    async function expectLastCuts(prefix: string, last: string, want: string): Promise<void> {
      expect(wholeVerdict(`${prefix}${last}`), 'the oracle: the sample is what the test says it is').toBe(want);
      for (let k = 0; k <= last.length; k += 1) {
        const parts = [...pieces(prefix, 7_001), last.slice(0, k), last.slice(k)].filter((p) => p.length > 0);
        const outcome = await failWithChunks(parts);
        expect(verdictOf(outcome), `the last lines cut at ${k}: ${JSON.stringify([last.slice(0, k), last.slice(k)])}`).toBe(want);
      }
    }
    /** At least `bytes` bytes of diagnostic lines ended in turn by CR, LF and CRLF. */
    function mixedDiagnostics(bytes: number): string {
      const ends = ['\r', '\n', '\r\n'];
      const parts: string[] = [];
      let size = 0;
      for (let n = 0; size < bytes; n += 1) {
        const line = `[debug] diagnostic line ${n}: nothing a rule looks for${ends[n % ends.length] ?? '\n'}`;
        parts.push(line);
        size += line.length; // ASCII
      }
      return parts.join('');
    }

    // [what the sample is, the stderr, the whole stderr's result]
    const SAMPLES: [string, string, string][] = [
      // An empty ERROR line, then diagnostics ended by CR: no message anywhere.
      ['an empty ERROR line, CR, a diagnostic, CR (the reviewed case)', 'ERROR:\rdiagnostic\r', 'download failed'],
      ['an empty ERROR line, CR, a diagnostic that ends the output', 'ERROR:\rdiagnostic', 'download failed'],
      ['an empty ERROR line, then three CR-ended diagnostics', 'ERROR:\rdiagnostic one\rdiagnostic two\rdiagnostic three\r', 'download failed'],
      ['an ERROR line of spaces, CR, a diagnostic', 'ERROR:   \rdiagnostic\r', 'download failed'],
      ['a CR-ended progress line, an empty ERROR line, a diagnostic', '[download] 5%\rERROR:\rdiagnostic\r', 'download failed'],
      // An empty ERROR line, CR, diagnostics, CR, another empty ERROR line.
      ['an empty ERROR line, CR, a diagnostic, CR, another empty ERROR line', 'ERROR:\rdiagnostic\rERROR:\r', 'download failed'],
      ['the same, the last empty ERROR line without an end', 'ERROR:\rdiagnostic\rERROR:', 'download failed'],
      ['an empty ERROR line, diagnostics, another empty ERROR line, a diagnostic', 'ERROR:\rdiagnostic one\rdiagnostic two\rERROR:\rdiagnostic three\r', 'download failed'],
      // A real ERROR line among CR-ended diagnostics: its message, whatever follows it.
      ['a real ERROR line, then CR-ended diagnostics', 'ERROR: x\rdiagnostic\r', 'x'],
      ['a real ERROR line, then CR-ended diagnostics, the last without an end', 'ERROR: x\rdiagnostic one\rdiagnostic two', 'x'],
      ['a real ERROR line with diagnostics on both sides', 'diagnostic\rERROR: x\rdiagnostic\r', 'x'],
      ['a real ERROR line, an empty one, a diagnostic', 'ERROR: x\rERROR:\rdiagnostic\r', 'x'],
      ['an empty ERROR line, a diagnostic, a real ERROR line, a diagnostic', 'ERROR:\rdiagnostic\rERROR: x\rdiagnostic\r', 'x'],
      // A word cut by a CR is two lines, as it is with an LF: the halves do not join into a rule word.
      ['"DRM" cut by a CR is not DRM', 'ERROR:\rthis stream uses DR\rM\r', 'download failed'],
      ['"private video" cut by a CR is not a private video', 'ERROR:\rthis is a private\rvideo\r', 'download failed'],
      ['"sign in" cut by a CR is not a sign-in hint', 'ERROR:\rplease sign\rin\r', 'download failed'],
      ['"Unsupported URL" cut by a CR is not an unsupported link: its first half is the message', `ERROR: Unsupported\rURL: ${URL}\r`, 'Unsupported'],
      // CR, CRLF and LF in one stderr.
      ['CR, CRLF and LF, empty ERROR lines among them', 'ERROR:\r\ndiagnostic\rmore\nERROR:\rdiagnostic\r\n', 'download failed'],
      ['the same with a real ERROR line first', 'ERROR: x\r\ndiagnostic\rmore\nERROR:\rdiagnostic\r\n', 'x'],
      ['a real ERROR line between empty ones, every end different', 'diagnostic\r\nERROR:\nERROR: y\rdiagnostic\r\nERROR:\r', 'y'],
      ['a rule word on a CRLF line between CR lines', 'ERROR:\rdiagnostic\r\nthis stream uses DRM\rmore\n', 'protected'],
      ['rule words cut by a CR and by a CRLF, in a mixed stderr', 'ERROR:\r\nthis is a private\rvideo\nplease sign\r\nin\r', 'download failed'],
    ];

    it.each(SAMPLES)('%s: every cut into two chunks, and one chunk per byte, give the whole stderr’s result', async (_name, text, want) => {
      await expectEveryCut(text, want);
    });

    // Each class of rule words on CR-ended lines, as an ERROR line and as a WARNING line, among diagnostics and empty
    // ERROR lines: the rule the whole stderr gives.
    it.each(CLASSES.map((c) => ({ reason: c.reason, line: c.line, verdict: c.verdict })))(
      '$reason on CR-ended lines, with empty ERROR lines around: every cut gives the class’s result',
      async ({ line, verdict }) => {
        await expectEveryCut(`ERROR:\rWARNING: ${line}\rdiagnostic\rERROR:\r`, verdict);
        await expectEveryCut(`diagnostic\rERROR: ${line}\rdiagnostic\r`, verdict);
      },
      30_000,
    );

    it('CR-ended progress and no ERROR line at all is still "stopped"', async () => {
      const text = '[download]  5.0% of 5.00MiB\r[download] 10.0% of 5.00MiB\r';
      for (let k = 0; k <= text.length; k += 1) {
        const outcome = await failWithChunks([text.slice(0, k), text.slice(k)].filter((p) => p !== ''));
        expect(reasonText(outcome.error), `cut at ${k}`).toBe(STOPPED_EARLY_TEXT);
      }
    });

    // Long: the empty ERROR line sits where the tail cut falls, or inside the tail, with CR-ended text all around.
    describe('after more text than the tail holds', () => {
      const LAST = 'ERROR:\rdiagnostic\r';
      const LAST_TWICE = 'ERROR:\rdiagnostic\rERROR:\r';
      const MIXED_LAST = 'ERROR:\r\ndiagnostic\rmore\nERROR:\rdiagnostic\r\n';
      // The text before `last` ends in a bare CR, and a tail of nothing but CR-ended lines is one long line to the
      // classifier, so its ERROR line is in the middle of that line and is not seen. After an LF or a CRLF it starts a
      // line, which is where the bare CR in it is read wrongly: `last` as it is, and after each of the two.
      async function expectLasts(prefix: string, last: string, want: string): Promise<void> {
        for (const lead of ['', '\n', '\r\n']) await expectLastCuts(prefix, `${lead}${last}`, want);
      }

      it('an empty ERROR line far back, CR-ended diagnostics, an empty ERROR line and a diagnostic at the end: no message', async () => {
        await expectLasts(`ERROR:\r${diagnostics(100_000, '\r')}`, LAST, 'download failed');
      });
      it('a real ERROR line far back, then the same: the real message, kept apart from the tail', async () => {
        await expectLasts(`ERROR: real problem\r${diagnostics(100_000, '\r')}`, LAST, 'real problem');
      });
      it('a real ERROR line far back, then CR-ended diagnostics, then two empty ERROR lines around a diagnostic: the real message', async () => {
        await expectLasts(`ERROR: real problem\r${diagnostics(100_000, '\r')}`, LAST_TWICE, 'real problem');
      });
      it('no ERROR line before the tail, an empty one and a diagnostic in it: no message', async () => {
        await expectLasts(diagnostics(100_000, '\r'), LAST, 'download failed');
      });
      it('a rule word inside the tail on a CR-ended line, an empty ERROR line and a diagnostic after it: the rule', async () => {
        await expectLasts(`${diagnostics(100_000, '\r')}WARNING: this stream uses DRM\r${diagnostics(1_000, '\r')}`, LAST, 'protected');
      });
      // Past byte 4096 of its line a rule word is not in the kept line (that stops at 4096 bytes); inside the tail it is
      // still in the text, whatever ends its line (the documented limit is for a word outside the tail).
      it.each<[string, string]>([
        ['CR', '\r'],
        ['CRLF', '\r\n'],
        ['LF', '\n'],
      ])('a rule word past byte 4096 of a long line ended by %s, inside the tail: found, as in the whole stderr', async (_name, eol) => {
        const long = `WARNING: ${'x'.repeat(5_000)} this stream uses DRM`;
        await expectWhole(`${diagnostics(100_000, eol)}${long}${eol}diagnostic${eol}ERROR:${eol}`, 'protected', 7_001);
        await expectWhole(`${diagnostics(100_000, eol)}${long}${eol}diagnostic${eol}ERROR:${eol}`, 'protected', 1_000);
      });
      it('CR, CRLF and LF in turn all through: an empty ERROR line far back, a mixed end: no message', async () => {
        await expectLastCuts(`ERROR:\r\n${mixedDiagnostics(100_000)}`, MIXED_LAST, 'download failed');
      });
      it('CR, CRLF and LF in turn all through: a real ERROR line far back, the same mixed end: the real message', async () => {
        await expectLastCuts(`ERROR: real problem\n${mixedDiagnostics(100_000)}`, MIXED_LAST, 'real problem');
      });
    });
  });

  // What is kept stays bounded. The plan fixes no number of kept lines; the 8 classes of RULES need 8, and this is the
  // tests' generous ceiling. The handed text is the last call to `classifyError`: the whole of what was classified.
  describe('what is kept stays bounded (N1, NB1)', () => {
    const MAX_KEPT_LINES = 64;
    /** Tail + the last ERROR line + the kept rule lines, each at most 4096 bytes, + separators. */
    const CEILING = TAIL_BYTES + (MAX_KEPT_LINES + 1) * LINE_BYTES + 1_024;
    const longestLine = (text: string): number => text.split(/\r\n|\r|\n/u).reduce((most, l) => Math.max(most, bytesOf(l)), 0);

    async function handedTo(stderr: string): Promise<{ text: string; verdict: string }> {
      const parse = await import('../src/main/ytdlp/parse');
      const spy = vi.spyOn(parse, 'classifyError');
      const outcome = await failWithChunks(pieces(stderr, 64 * 1024));
      const calls = spy.mock.calls;
      const text = calls[calls.length - 1]?.[0];
      spy.mockRestore();
      expect(text, 'the probe classified').toBeDefined();
      return { text: text ?? '', verdict: verdictOf(outcome) };
    }
    /** `count` lines of class `c`, each about 170 bytes and different. */
    const flood = (c: number, count: number, from = 0): string =>
      Array.from({ length: count }, (_, n) => `WARNING: ${klass(c).line} (copy ${from + n}) ${'.'.repeat(120)}\n`).join('');

    it('a flood of rule lines of one class: 2 000 lines and 40 000 lines hand the classifier no more than a fixed amount, the same amount', async () => {
      const small = await handedTo(`${flood(0, 2_000)}ERROR: boom\n`);
      const large = await handedTo(`${flood(0, 40_000)}ERROR: boom\n`);
      expect(small.verdict).toBe('protected');
      expect(large.verdict).toBe('protected');
      expect(bytesOf(large.text)).toBeLessThanOrEqual(CEILING);
      expect(bytesOf(large.text), 'no growth with the flood').toBeLessThanOrEqual(bytesOf(small.text) + 512);
    });

    it('a flood of lines of every class in turn: the whole stderr’s reason, and a fixed amount', async () => {
      const lines = Array.from({ length: 40_000 }, (_, n) => flood(n % CLASSES.length, 1, n)).join('');
      const stderr = `${lines}ERROR: boom\n`;
      const expected = wholeVerdict(stderr);
      const { text, verdict } = await handedTo(stderr);
      expect(expected).toBe('protected');
      expect(verdict).toBe(expected);
      expect(bytesOf(text)).toBeLessThanOrEqual(CEILING);
    });

    it('the highest class once, first, then a flood of a lower class: the highest class still wins', async () => {
      const stderr = `${flood(0, 1)}${flood(3, 40_000)}ERROR: boom\n`;
      const { text, verdict } = await handedTo(stderr);
      expect(verdict).toBe('protected');
      expect(bytesOf(text)).toBeLessThanOrEqual(CEILING);
    });

    it('one line of a higher class in the middle of a flood of a lower class: it still wins', async () => {
      const stderr = `${flood(4, 20_000)}${flood(3, 1)}${flood(4, 20_000, 20_000)}ERROR: boom\n`;
      const { text, verdict } = await handedTo(stderr);
      expect(verdict).toBe('private');
      expect(bytesOf(text)).toBeLessThanOrEqual(CEILING);
    });

    it('a single login line in the middle of a flood of six lower classes: it wins', async () => {
      const lower = (count: number, from: number): string =>
        Array.from({ length: count }, (_, n) => flood(2 + (n % 6), 1, from + n)).join('');
      const stderr = `${lower(20_000, 0)}${flood(1, 1)}${lower(20_000, 20_000)}ERROR: boom\n`;
      const { text, verdict } = await handedTo(stderr);
      expect(verdict).toBe('login required');
      expect(bytesOf(text)).toBeLessThanOrEqual(CEILING);
    });

    // 200 rule lines of 20 000 bytes each, the rule word at their start: a kept line is cut at 4096 bytes, and only a
    // fixed number of them is kept (200 lines of 4096 bytes would be 819 200 bytes).
    it.each(CLASSES.map((c, m) => ({ reason: c.reason, m, want: c.verdict })))('200 lines of 20 000 bytes, of $reason and the classes below it in turn: each kept line is at most 4096 bytes, a fixed number are kept', async ({ m, want }) => {
      const lines = Array.from({ length: 200 }, (_, n) => `WARNING: ${klass(m + (n % (CLASSES.length - m))).line} ${'x'.repeat(20_000)}\n`).join('');
      const stderr = `${lines}${diagnostics(100_000)}ERROR: boom\n`;
      expect(wholeVerdict(stderr), 'the oracle').toBe(want);
      const { text, verdict } = await handedTo(stderr);
      expect(verdict).toBe(want);
      expect(longestLine(text), 'no kept line is longer than 4096 bytes').toBeLessThanOrEqual(LINE_BYTES);
      expect(bytesOf(text)).toBeLessThanOrEqual(CEILING);
    });

    // The rule word ends at byte 4096 of a line of 100 000 bytes that is far from the end: the line's first 4096 bytes are
    // the ones that are kept, so it is found; one byte less kept would cut it.
    it.each(CLASSES.map((c) => ({ reason: c.reason, line: c.line, want: c.verdict })))('$reason: a rule word that ends at byte 4096 of a 100 000-byte line, far before the end, is found', async ({ line, want }) => {
      const long = `${'x'.repeat(LINE_BYTES - bytesOf(line))}${line} ${'x'.repeat(100_000)}`;
      expect(long.indexOf(line) + bytesOf(line), 'the word ends at byte 4096').toBe(LINE_BYTES);
      await expectWhole(`${long}\n${diagnostics(100_000)}ERROR: boom\n`, want);
    });

    it('a multibyte rule line cut inside a character at byte 4096 is cut whole: no broken character, from its start', async () => {
      // 30 bytes of prefix, then 3-byte characters: byte 4096 falls one byte into a character.
      const stderr = `WARNING: this stream uses DRM ${'日'.repeat(50_000)}\n${diagnostics(100_000)}ERROR: boom\n`;
      const { text, verdict } = await handedTo(stderr);
      expect(verdict).toBe('protected');
      expect(text).not.toContain('�');
      expect(/\p{Surrogate}/u.test(text)).toBe(false);
      expect(longestLine(text)).toBeLessThanOrEqual(LINE_BYTES);
    });
  });

  // What the classifier is handed when no rule line was kept (the diagnostic below holds no rule word): at most 65 536
  // bytes of tail plus the last ERROR line (4096 bytes), whole characters only. With kept rule lines the bound is the
  // one of the describe above.
  describe('the text handed to the classifier', () => {
    /** The bytes of the diagnostic lines in `text` (every line but the ERROR line), each with its newline. */
    const fillerBytes = (text: string): number =>
      text
        .split('\n')
        .filter((l) => l !== '' && !l.startsWith('ERROR:'))
        .reduce((sum, l) => sum + bytesOf(l) + 1, 0);

    it.each<[string, string]>([
      ['3-byte characters (the cut falls inside one)', '日'],
      ['2-byte characters', 'é'],
      ['4-byte characters, two UTF-16 units each', '😀'],
      ['an ASCII letter and a 4-byte character (5 bytes, the cut falls inside one)', 'a😀'],
    ])('%s: at most 65 536 bytes of them, almost all 65 536, no broken character', async (_name, unit) => {
      const parse = await import('../src/main/ytdlp/parse');
      const spy = vi.spyOn(parse, 'classifyError');
      await failWith(`${unitLines(unit, 3 * TAIL_BYTES)}ERROR: boom\n`, { chunkBytes: 7_001 });
      expect(spy).toHaveBeenCalledTimes(1);
      const text = spy.mock.calls[0]?.[0] ?? '';
      expect(text).not.toContain('�');
      expect(/\p{Surrogate}/u.test(text), 'no half of a surrogate pair').toBe(false);
      const kept = fillerBytes(text);
      expect(kept).toBeLessThanOrEqual(TAIL_BYTES);
      // Only whole characters are dropped at the cut (and, at most, the first partial line): not a smaller tail.
      expect(kept).toBeGreaterThanOrEqual(TAIL_BYTES - 128);
      expect(text).toContain('ERROR: boom');
    });

    it('a one-megabyte ERROR line: the classifier gets the line from its prefix, in at most 65 536 + 4 096 bytes (plus a separator)', async () => {
      const parse = await import('../src/main/ytdlp/parse');
      const spy = vi.spyOn(parse, 'classifyError');
      const outcome = await failWith(`ERROR: Unsupported URL: ${'x'.repeat(1_000_000)}\n`, { fetchImpl: fileFetch() });
      expect(outcome.value).toEqual(FILE);
      expect(spy).toHaveBeenCalledTimes(1);
      const text = spy.mock.calls[0]?.[0] ?? '';
      expect(/^ERROR:/mu.test(text)).toBe(true);
      expect(bytesOf(text)).toBeLessThanOrEqual(TAIL_BYTES + LINE_BYTES + 16);
    });

    it('a multibyte ERROR line longer than 4096 bytes is cut on a character boundary, from its start', async () => {
      const parse = await import('../src/main/ytdlp/parse');
      const spy = vi.spyOn(parse, 'classifyError');
      // 8 bytes before the first 3-byte character: 4096 bytes end two bytes into a character.
      await failWith(`ERROR: x${'日'.repeat(50_000)}\n${diagnostics(100_000)}`, { chunkBytes: 7_001 });
      expect(spy).toHaveBeenCalledTimes(1);
      const text = spy.mock.calls[0]?.[0] ?? '';
      expect(text).not.toContain('�');
      expect(/\p{Surrogate}/u.test(text)).toBe(false);
      expect(/^ERROR: x日/mu.test(text)).toBe(true);
    });
  });
});

describe('Y19 final URL on both paths to the file probe', () => {
  it.each(['probe-unsupported', 'probe-direct'])('%s checks the response URL or its request fallback', async (scenario) => {
    const target = 'https://finish.example/report.pdf';
    for (const finalUrl of [target, '']) {
      const fetchFile = async () => Object.defineProperty(new Response(null, { status: 200 }), 'url', { value: finalUrl });
      const refused = vi.fn(() => false);
      expect(await reasonOf(probe(scenario, fetchFile, undefined, { acceptFinalUrl: refused }))).toBe(UNREACHABLE);
      expect(refused.mock.calls).toStrictEqual([[finalUrl || URL]]);
      const allowed = vi.fn(() => true);
      const withoutCheck = await probe(scenario, fetchFile);
      expect(withoutCheck).toMatchObject({ kind: 'file', fileName: 'report.pdf' });
      expect(await probe(scenario, fetchFile, undefined, { acceptFinalUrl: allowed })).toStrictEqual(withoutCheck);
      expect(allowed.mock.calls).toStrictEqual([[finalUrl || URL]]);
    }
  });
});

describe('toolFailure', () => {
  it.each([
    [NOT_INSTALLED, 'yt-dlp is not installed', 'not_installed'],
    [TIMED_OUT, 'timed out reading the link', 'timed_out'],
    [STOPPED_EARLY, 'yt-dlp stopped before it could read the link. Try again.', 'stopped_early'],
  ] as const)('%s keeps its text and classification', (reason, text, kind) => {
    expect(reason).toBe(text);
    expect(toolFailure(new ProbeError(reason))).toBe(kind);
    expect(toolFailure(new Error(text))).toBeNull();
    expect(toolFailure({ reason })).toBeNull();
    expect(toolFailure(text)).toBeNull();
  });
  it.each([new ProbeError(PROTECTED), new ProbeError(UNREADABLE), new ProbeError(toolReason('other')), undefined, null, false])('ignores %s', (v) => {
    expect(toolFailure(v)).toBeNull();
  });
});

it.each([200, 206])('review-1 #7: a %i file response keeps only safe integer sizes', async (status) => {
  for (const [total, expected] of [
    ['9007199254740991', Number.MAX_SAFE_INTEGER],
    ['9007199254740992', null],
    ['9'.repeat(309), null],
  ] as const) {
    const headers: Record<string, string> = status === 206 ? { 'content-range': 'bytes 0-0/' + total } : { 'content-length': total };
    const result = await probe('probe-unsupported', stubFetch(status, headers));
    expect.soft(result, total).toMatchObject({ kind: 'file', size: expected, resumable: status === 206 });
  }
});

const supplied = { ...cookie, domain: 'example.com', httpOnly: true };
const signIn = { tools: 'chain' as const, cookies: [supplied] };
const filesSpy = () => ({ write: vi.fn(() => 'fixture jar'), remove: vi.fn(), sweep: vi.fn() });

describe('desktop ZIP probes', () => {
  const url = 'https://example.com/files/My%20Archive.ZIP';
  const desktop = { preferDirectFile: true };
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('uses one Range request and no process for a confirmed ZIP, keeping a safe Arabic leaf', async () => {
    const response = new Response('x', { status: 206, headers: {
      'Content-Type': 'Application/Zip; charset=binary',
      'Content-Range': 'bytes 0-0/714',
      'Content-Disposition': "attachment; filename*=UTF-8''..%2F%D9%85%D9%84%D9%81.zip",
    } });
    const cancel = vi.spyOn(response.body!, 'cancel');
    const fetchImpl = vi.fn(async () => response);
    const r = await start(desktop, { url, fetchImpl });
    expect(r.spawn).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({ headers: { Range: 'bytes=0-0' } }));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(r.outcome.value).toEqual({ kind: 'file', fileName: 'ملف.zip', size: 714, resumable: true });
  });

  it('keeps the URL name and range semantics for binary servers ignoring Range', async () => {
    const fetchImpl = stubFetch(200, { 'content-type': 'application/octet-stream', 'content-length': '9007199254740992' });
    const r = await start(desktop, { url, fetchImpl });
    expect(r.spawn).not.toHaveBeenCalled();
    expect(r.outcome.value).toEqual({ kind: 'file', fileName: 'My Archive.ZIP', size: null, resumable: false });
  });

  it.each(['text/html', 'video/mp4', 'application/zip-extra', ''])('still detects media for ambiguous MIME %j', async type => {
    const fetchImpl = vi.fn(stubFetch(200, { 'content-type': type }));
    const r = await start(desktop, { url, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(r.spawn).toHaveBeenCalledTimes(1);
    await write(r.child, VIDEO_JSON);
    await finish(r.child, 0);
    expect(r.outcome.value).toEqual(VIDEO);
  });

  it.each(['redirect', 'different name'])('requires yt-dlp after a %s and reuses the Range result on generic direct', async mode => {
    const response = new Response(null, { headers: {
      'content-type': 'application/zip',
      ...(mode === 'different name' ? { 'content-disposition': 'attachment; filename="clip.mp4"' } : {}),
    } });
    if (mode === 'redirect') Object.defineProperties(response, {
      redirected: { value: true }, url: { value: 'https://cdn.example.com/moved.zip' },
    });
    const fetchImpl = vi.fn(async () => response);
    const r = await start(desktop, { url, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(r.spawn).toHaveBeenCalledTimes(1);
    await write(r.child, '{"extractor":"generic","direct":true}');
    await finish(r.child, 0);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(r.outcome.value).toMatchObject({ kind: 'file', fileName: mode === 'redirect' ? 'moved.zip' : 'clip.mp4' });
  });

  it('keeps the web page error on unsupported HTML without repeating the request', async () => {
    const fetchImpl = vi.fn(stubFetch(200, { 'content-type': 'text/html' }));
    const r = await start(desktop, { url, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    r.child.stderr.write('ERROR: Unsupported URL: ' + url);
    await finish(r.child, 1);
    expect(r.outcome.error).toMatchObject({ reason: WEB_PAGE, fromFile: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not retry a failed request or launch the media tool', async () => {
    const fetchImpl = vi.fn(stubFetch(404, { 'content-type': 'application/zip' }));
    const r = await start(desktop, { url, fetchImpl });
    expect(r.outcome.error).toMatchObject({ reason: 'server answered 404', fromFile: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(r.spawn).not.toHaveBeenCalled();
  });

  it('keeps the file timeout without retrying a stalled server', async () => {
    const fetchImpl = vi.fn<typeof fetch>((_, init) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }));
    const r = await start(desktop, { url, fetchImpl });
    await advance(20000);
    expect(r.outcome.error).toMatchObject({ reason: UNREACHABLE, fromFile: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(r.spawn).not.toHaveBeenCalled();
  });

  it('checks cancellation before the request and ignores a late successful response', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn(async () => {
      controller.abort();
      return new Response(null, { headers: { 'content-type': 'application/zip' } });
    });
    for (let i = 0; i < 2; i++) {
      const r = await start({ ...desktop, signal: controller.signal }, { url, fetchImpl });
      expect(r.outcome.state).toBe('rejected');
      expect(r.spawn).not.toHaveBeenCalled();
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it('leaves guarded, signed-in and non-desktop probes on the original path', async () => {
    for (const opts of [
      {}, { ...desktop, acceptFinalUrl: () => false }, { ...desktop, headers: { referer: REFERER, userAgent: UA } },
      { ...desktop, signIn, cookieFiles: filesSpy() },
    ]) {
      const fetchImpl = vi.fn(stubFetch(200, { 'content-type': 'application/zip' }));
      const r = await start(opts, { url, fetchImpl });
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(r.spawn).toHaveBeenCalledTimes(1);
      await write(r.child, VIDEO_JSON);
      await finish(r.child, 0);
      expect(r.outcome.value).toEqual(VIDEO);
    }
  });

  it.each(['watch?v=movie.zip', 'item.zip/watch', 'clip.mp4', 'movie.zip?download=1', 'movie.zip#watch'])('ignores ambiguous URL %s', async path => {
    const fetchImpl = vi.fn(stubFetch(200, { 'content-type': 'application/zip' }));
    const r = await start(desktop, { url: 'https://example.com/' + path, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    await write(r.child, VIDEO_JSON);
    await finish(r.child, 0);
    expect(r.outcome.value).toEqual(VIDEO);
  });
});

describe('C18 probe process lifetime', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => vi.useRealTimers());
  it.each(['ENOENT', 'EACCES', undefined])('maps work folder failure %s to STOPPED_EARLY before cookies or spawn', async code => {
    for (const auth of [undefined, signIn]) {
      const files = filesSpy();
      const getWorkFolder = vi.fn(() => { throw Object.assign(Error('work folder'), { code }); });
      const r = await start({ signIn: auth, cookieFiles: files, getWorkFolder });
      try {
        expect(getWorkFolder).toHaveBeenCalledTimes(1);
        expect(reasonText(r.outcome.error)).toBe(STOPPED_EARLY);
        expect(r.spawn).not.toHaveBeenCalled();
        expect(files.write).not.toHaveBeenCalled();
      } finally { r.child.emit('close', 0); }
    }
  });
  it('writes before spawn and removes only on close, even after a grace settle', async () => {
    const files = filesSpy();
    const r = await start({ signIn, cookieFiles: files });
    expect(files.write).toHaveBeenCalledExactlyOnceWith([supplied]);
    expect(r.spawn.mock.calls[0]?.[1]).toEqual(expect.arrayContaining(['--cookies', 'fixture jar']));
    expect(files.write.mock.invocationCallOrder[0]).toBeLessThan(r.spawn.mock.invocationCallOrder[0]!);
    await exitOnly(r.child, 0);
    await advance(5001);
    expect(r.outcome.state).toBe('rejected');
    expect(files.remove).not.toHaveBeenCalled();
    r.child.emit('close', 0);
    expect(files.remove).toHaveBeenCalledExactlyOnceWith('fixture jar');
  });
  it.each([true, false])('error with pid=%s cleans up at the right event', async hasPid => {
    const files = filesSpy();
    const r = await start({ signIn, cookieFiles: files });
    if (!hasPid) Object.defineProperty(r.child, 'pid', { value: undefined });
    r.child.emit('error', new Error('spawn failed'));
    await flush();
    expect(files.remove).toHaveBeenCalledTimes(hasPid ? 0 : 1);
    r.child.emit('close', 1);
    expect(files.remove).toHaveBeenCalledExactlyOnceWith('fixture jar');
  });
  it('removes immediately on synchronous spawn throw', async () => {
    const files = filesSpy();
    const spawn = vi.fn(() => { throw Error('launch'); });
    const r = await start({ signIn, cookieFiles: files, spawn });
    expect(r.outcome.state).toBe('rejected');
    expect(files.remove).toHaveBeenCalledExactlyOnceWith('fixture jar');
  });
  it.each(['aborted', 'write error', 'missing service'])('fails closed before spawn on %s', async mode => {
    const files = filesSpy();
    files.write.mockImplementation(() => { throw Error(cookie.value); });
    const ctrl = new AbortController();
    if (mode === 'aborted') ctrl.abort();
    const r = await start({ signIn, signal: ctrl.signal, ...(mode === 'missing service' ? {} : { cookieFiles: files }) });
    expect(r.spawn).not.toHaveBeenCalled();
    expect(files.write).toHaveBeenCalledTimes(Number(mode === 'write error'));
    expect(r.outcome.error).toMatchObject({ reason: STOPPED_EARLY, fromFile: false });
  });
});
describe('C16 authenticated file probe', () => {
  const fileOnly = { ...signIn, tools: 'fileOnly' as const, cookies: [supplied, { ...cookie, domain: 'other.example', value: 'second' }] };
  it.each([301, 302, 303, 307, 308])('rechecks scope at every %i hop, cancels bodies and names the final file', async status => {
    const urls = [URL, 'https://example.com/next', 'https://other.example/f.zip', 'https://third.example/end.zip'];
    const locations = ['/next', urls[2]!, urls[3]!];
    const cookies = ['a5-fixture-name=fixture-marker', 'a5-fixture-name=fixture-marker', 'a5-fixture-name=second', null];
    let i = 0;
    const cancels = urls.map(() => vi.fn());
    const fetchImpl: typeof fetch = async (input, init) => {
      const hop = i++;
      expect(String(input)).toBe(urls[hop]);
      expect(init?.redirect).toBe('manual');
      const sent = new Headers(init?.headers);
      expect([sent.get('Cookie'), sent.get('Range'), sent.get('Referer'), sent.get('User-Agent')]).toEqual([cookies[hop], 'bytes=0-0', REFERER, UA]);
      return new Response(new ReadableStream({ cancel: cancels[hop]! }), locations[hop] ? { status, headers: { Location: locations[hop]! } } : { status: 200 });
    };
    const acceptFinalUrl = vi.fn(() => true);
    const files = filesSpy();
    const spawn = vi.fn(() => { throw Error('unexpected process'); });
    const result = await probeUrl(URL, FAKE, fetchImpl, 30000, { headers: { referer: REFERER, userAgent: UA }, signIn: fileOnly, cookieFiles: files, spawn, acceptFinalUrl });
    expect(result).toMatchObject({ kind: 'file', fileName: 'end.zip' });
    expect(acceptFinalUrl).toHaveBeenCalledExactlyOnceWith(urls[3]);
    expect(files.write).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
    for (const cancel of cancels) expect(cancel).toHaveBeenCalledTimes(1);
  });
  it('shares one 20 s deadline across hops', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn<typeof fetch>()
        .mockImplementationOnce(async () => {
          await new Promise(resolve => setTimeout(resolve, 15000));
          return new Response(null, { status: 307, headers: { Location: '/second' } });
        })
        .mockImplementationOnce((_input, init) => new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(Error('aborted')), { once: true });
        }));
      const outcome = track(probeUrl(URL, FAKE, fetchImpl, 30000, { signIn: fileOnly }));
      await advance(19999);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(outcome.state).toBe('pending');
      await advance(1);
      expect(outcome.error).toMatchObject({ reason: UNREACHABLE, fromFile: true });
    } finally { vi.useRealTimers(); }
  });
  it.each([10, 11])('enforces the inclusive redirect limit (%i)', async count => {
    let visited = 0;
    const run = probeUrl(URL, FAKE, async () => visited++ < count ? new Response(null, { status: 302, headers: { location: '/again' } }) : new Response(null), 30000, { signIn: fileOnly });
    if (count === 10) await expect(run).resolves.toMatchObject({ kind: 'file' });
    else await expect(run).rejects.toMatchObject({ reason: UNREACHABLE, fromFile: true });
    expect(visited).toBe(11);
  });
  it.each(['file:///tmp/file', 'https://user@example.com/path', 'https://:pw@example.com', 'http://[invalid'])('rejects redirect %s before following', async location => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302, headers: { location } }));
    await expect(probeUrl(URL, FAKE, fetchImpl, 30000, { signIn: fileOnly })).rejects.toMatchObject({ reason: UNREACHABLE, fromFile: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it.each([
    [async () => { throw Error('offline'); }, UNREACHABLE],
    [async () => new Response(null, { status: 403 }), 'server answered 403'],
    [async () => new Response(null, { status: 302 }), 'server answered 302'],
    [async () => new Response(null, { headers: { 'content-type': 'text/html' } }), WEB_PAGE],
    [async () => new Response(null), UNREACHABLE],
  ] as const)('marks all final refusals as file errors %#', async (fetchImpl, reason) => {
    const opts = { signIn: fileOnly, ...(reason === UNREACHABLE ? { acceptFinalUrl: () => false } : {}) };
    await expect(probeUrl(URL, FAKE, fetchImpl, 30000, opts)).rejects.toMatchObject({ reason, fromFile: true });
  });
});

describe('C4/C16/C17 real fake-process handovers and redaction', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'fetchly-cookie-test-')); });
  afterEach(() => {
    delete process.env['FAKE_YTDLP_COOKIE_LOG'];
    rmSync(dir, { recursive: true, force: true });
  });
  it.each(['probe-unsupported', 'probe-direct'])('passes cookies for the %s file handover and follows normally without sign-in', async scenario => {
    const seen: [RequestInit['redirect'], string | null][] = [];
    const get: typeof fetch = async (_url, init) => {
      seen.push([init?.redirect, new Headers(init?.headers).get('Cookie')]);
      return new Response(null);
    };
    await probe(scenario, get, undefined, { signIn, cookieFiles: testCookieFiles(dir) });
    await probe(scenario, get);
    expect(seen).toEqual([['manual', 'a5-fixture-name=fixture-marker'], ['follow', null]]);
  });
  it.each(['cookie-info', 'cookie-error'])('removes the rewritten jar and strips fake output at every boundary (%s)', async scenario => {
    const clock = new FakeClock(0);
    process.env['FAKE_YTDLP_COOKIE_LOG'] = join(dir, 'observed');
    const opts = { signIn, cookieFiles: testCookieFiles(dir) };
    const result = await probe(scenario, neverFetch, undefined, opts).catch((e: unknown) => e);
    if (scenario === 'cookie-info') expect(result).toStrictEqual({ kind: 'media', title: 'Fixture', heights: [720], thumbnail: null });
    else {
      expect(result).toBeInstanceOf(ProbeError);
      expect(result).toMatchObject({ reason: SIGN_IN_HIDDEN, fromFile: false });
      for (const marker of [cookie.name, cookie.value]) expect(String(result)).not.toContain(marker);
    }
    const row = JSON.parse(readFileSync(join(dir, 'observed'), 'utf8').trim()) as { original: string; path: string };
    expect(row.original).toContain('#HttpOnly_');
    expect(row.original).toContain(cookie.value);
    expect(existsSync(row.path)).toBe(false);
    let n = 0;
    const slot = createHandoff({
      resolve: createResolver({
        now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
        probe: async (_url, _headers, _signal, _accept, auth) => {
          if (!auth) throw new ProbeError(toolReason('HTTP Error 403'));
          if (result instanceof Error) throw result;
          return result as ProbeResult;
        }
      }), now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, hasQueue: () => true,
      notify: () => undefined, showWindow: () => undefined, randomId: () => String(++n).padStart(22, '0')
    });
    const res = slot.accept({ url: URL, source: 'menu', cookies: [supplied], userAgent: null, referer: null, candidates: [], pageTitle: null }, 'pair');
    expect(res.ok).toBe(true);
    if (!res.ok) throw Error('refused');
    await new Promise(resolve => setImmediate(resolve));
    const offer = slot.take();
    if (scenario === 'cookie-info') {
      expect(offer?.probe).toEqual(result);
      for (const marker of [cookie.name, cookie.value]) expect(JSON.stringify(offer)).not.toContain(marker);
      slot.shown(offer!.handoffId);
      expect(slot.peek(offer!.handoffId)?.probe).toStrictEqual(result);
    } else expect(slot.result(res.requestId, 'pair')).toMatchObject({ state: 'done', message: SIGN_IN_HIDDEN });
    for (const marker of [cookie.name, cookie.value]) expect(JSON.stringify(slot.result(res.requestId, 'pair'))).not.toContain(marker);
  });
});
