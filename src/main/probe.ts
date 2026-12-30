import { ytdlpEnvironment } from './ytdlp/environment';
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { WireCookie } from '../shared/protocol';
import type { ProbeResult } from '../shared/types';
import type { Exe } from './engines/media';
import type { HandoffHttp } from './handoffHttp';
import { killTree } from './killTree';
import type { CookieFiles } from './logins/cookieFile';
import { cookieHeader, cookiesFor } from './logins/cookiesFor';
import { safeReason } from './logins/safeReason';
import { sanitizeFileName } from './naming';
import { probeArgs, sendableHeaders } from './ytdlp/args';
import { NOT_INSTALLED, serverAnswered, STOPPED_EARLY, TIMED_OUT, toolReason, UNREACHABLE, UNREADABLE, WEB_PAGE, type AppReason, type ToolReason } from './appReason';
import { classifyError, parseProbe, ruleIndex } from './ytdlp/parse';

// The link probe's fixed reason texts, serverAnswered and isAppReason live in appReason.ts (amendment 5, AM5-2); they
// are re-exported here with the same run-time values.
export { isAppReason, NOT_INSTALLED, serverAnswered, STOPPED_EARLY, TIMED_OUT, UNREACHABLE, UNREADABLE, WEB_PAGE } from './appReason';

export class InvalidUrl extends Error {
  constructor() {
    super('not an http(s) link');
    this.name = 'InvalidUrl';
  }
}

/** The most yt-dlp output a link probe reads (bytes of stdout); a long playlist is several MB of JSON. */
const PROBE_OUTPUT_CAP = 64 * 1024 * 1024;
/** After a kill, or after `exit`, the longest wait for `close` before the probe settles without it (ms). */
const KILL_GRACE_MS = 5000;
/** The end of yt-dlp's error output that is kept for the classifier's rules (bytes, from the start of a line). */
const STDERR_CAP = 64 * 1024;
/** The most of one stderr line that is read and kept, from its start (bytes, whole characters). */
const LINE_CAP = 4096;
const ERROR_PREFIX = Buffer.from('ERROR:', 'utf8');
const LF = 0x0a;
const CR = 0x0d;

/** The two headers a probe sends; null = that header is not sent. */
export type ProbeHeaders = { referer: string | null; userAgent: string | null };

/** How the probe starts a process; Node's spawn by default. */
export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

/** The optional parts of a probe run (plan 3.5). */
export interface ProbeOptions {
  /** Desktop Add and Smart Paste only. Allow a confirmed ZIP to skip the media process. */
  preferDirectFile?: boolean;
  getWorkFolder?: () => string;
  /** Sent to yt-dlp and to the plain-file request; each value is checked again and dropped when not valid. */
  headers?: ProbeHeaders | null;
  /** Aborting it ends the run by one kill, and ends the plain-file request. */
  signal?: AbortSignal;
  /** Ends a process tree. Default: the tree kill. */
  kill?: (child: ChildProcess) => void;
  /** Wait for `close` after a kill or after `exit` (ms). Default 5000. */
  killGraceMs?: number;
  /** Bytes of stdout read; one more ends the run. Default 64 MiB. */
  outputCap?: number;
  /** A test seam. Default: Node's spawn. */
  spawn?: SpawnFn;
  /**
   * A4 Y19: asked once about the plain-file request's final URL (`res.url`, or the request url when the fetch gives
   * none); `false` rejects with UNREACHABLE, so no job is made. With `net`, its presence also means that every address
   * must be public, the link's own included. Absent: the final URL is not checked here (`net` still checks its hops).
   */
  acceptFinalUrl?: (url: string) => boolean;
  /**
   * Browser hand-offs only: sends the plain-file request one hop at a time, so each redirect is checked before it is
   * followed. Once a hop was public, every later one must be. Absent (a pasted link): `fetchImpl` sends it.
   */
  net?: HandoffHttp;
  /**
   * A5 C12: a probe given the hand-off's one-shot cookies (pass 2). `chain`: yt-dlp with a cookie file, then the file
   * probe with a per-hop `Cookie` header when yt-dlp hands over; `fileOnly`: the file probe alone, no yt-dlp process.
   * Absent: no cookies anywhere, as before A5.
   */
  signIn?: ProbeSignIn;
  /** A5 C18: where the cookie file of a yt-dlp process given cookies is written. Absent with cookies: STOPPED_EARLY. */
  cookieFiles?: CookieFiles;
}

/** A5 C12: the cookies of a pass-2 probe and the tools that may use them. A6 adds 'ytdlpOnly' for pass 3. */
export type ProbeSignIn = { cookies: readonly WireCookie[]; tools: 'chain' | 'fileOnly' };

/**
 * Why a link cannot be added. `reason` is a plain string, shown raw in the add dialog; it is built only from an app text
 * (AppReason) or a text marked as possibly a tool's own line (ToolReason), never from a plain string (amendment 5, AM5-3).
 * `fromFile` (A5 C17) is true for every failure of the plain-file request, and false for every other.
 */
export class ProbeError extends Error {
  readonly reason: string;
  readonly fromFile: boolean;
  constructor(reason: AppReason | ToolReason, fromFile = false) {
    super(reason);
    this.reason = reason;
    this.fromFile = fromFile;
    this.name = 'ProbeError';
  }
}

/**
 * A4: the one way fallback.ts recognises a tool failure. A ProbeError whose reason is NOT_INSTALLED, TIMED_OUT or
 * STOPPED_EARLY gives its kind; anything else (another reason, a plain Error, a non-error) gives null.
 */
export function toolFailure(e: unknown): 'not_installed' | 'timed_out' | 'stopped_early' | null {
  if (!(e instanceof ProbeError)) return null;
  if (e.reason === NOT_INSTALLED) return 'not_installed';
  if (e.reason === TIMED_OUT) return 'timed_out';
  if (e.reason === STOPPED_EARLY) return 'stopped_early';
  return null;
}

export function validateUrl(raw: string): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new InvalidUrl();
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new InvalidUrl();
  return trimmed;
}

/** A run that ended by `close` with no kill and within the output cap. */
interface Ran {
  code: number | null;
  stdout: string;
  /** What the probe keeps of stderr (StderrKeeper). */
  stderr: KeptStderr;
}

/** What StderrKeeper hands over once stderr has ended. */
interface KeptStderr {
  /** At most the last STDERR_CAP bytes of stderr, from the start of a line, whole characters only. */
  tail: string;
  /** For each rule of the classifier, the first line in which it was found (its first LINE_CAP bytes), in the order seen. */
  ruleLines: string[];
  /** The last line that starts with `ERROR:` and has a message (its first LINE_CAP bytes); null when there is none. */
  errorLine: string | null;
  /** Whether any line started with `ERROR:`, an empty one included. */
  sawError: boolean;
}

const noop = (): void => undefined;

/** Whole characters only: a UTF-8 sequence cut at the end is dropped (StringDecoder keeps it back, and it is never ended). */
function decodeWhole(bytes: Buffer): string {
  return new StringDecoder('utf8').write(bytes);
}

const isLineEnd = (byte: number | undefined): boolean => byte === LF || byte === CR;

/**
 * Keeps what the classifier needs of yt-dlp's stderr, bounded in bytes whatever its length (N1, NB1, NB2):
 * - its last STDERR_CAP bytes, from the start of a line: a line cut by the start of the tail is dropped, so a word cut
 *   in two (`…xDRM`) cannot look like a rule word;
 * - for each rule of the classifier (`ruleIndex`), the first line in which it was found, so at most one line per rule;
 * - the last line that starts with `ERROR:` and has a message, and apart from it whether any `ERROR:` line was seen.
 * A line ends at LF, at CR or at CRLF, also when the CR and the LF come in two chunks; an empty line is ignored, so a
 * CRLF reads as one line end. Of each line only its first LINE_CAP bytes (whole characters) are read and kept; a final
 * line without an end counts once `result` is read.
 * So for any stderr whose lines are each at most LINE_CAP bytes, the classifier finds the rule it would find in the
 * whole stderr. The documented limit: a rule word past the first LINE_CAP bytes of one line, and outside the tail, may
 * be missed (the line the tail cuts at its start counts as outside it).
 */
class StderrKeeper {
  private parts: Buffer[] = [];
  private size = 0;
  /** The kept start of the current line, at most LINE_CAP bytes. */
  private line: Buffer[] = [];
  private lineSize = 0;
  /** Rule index -> the first line in which it was found; at most one entry per rule. */
  private ruleLines = new Map<number, string>();
  private lastError: string | null = null;
  private sawError = false;

  add(chunk: Buffer | string): void {
    const piece = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    if (piece.length === 0) return;
    this.parts.push(piece);
    this.size += piece.length;
    // Compacted at twice the cap, so a stream of small chunks is not copied once per chunk. One byte more than the
    // tail is kept, so `result` can tell whether the tail starts at the start of a line.
    if (this.size > 2 * STDERR_CAP) {
      const all = Buffer.concat(this.parts);
      this.parts = [Buffer.from(all.subarray(all.length - STDERR_CAP - 1))];
      this.size = STDERR_CAP + 1;
    }
    let at = 0;
    let lf = piece.indexOf(LF);
    let cr = piece.indexOf(CR);
    while (at < piece.length) {
      if (lf !== -1 && lf < at) lf = piece.indexOf(LF, at);
      if (cr !== -1 && cr < at) cr = piece.indexOf(CR, at);
      const nl = lf === -1 ? cr : cr === -1 ? lf : Math.min(lf, cr);
      const end = nl === -1 ? piece.length : nl;
      const room = LINE_CAP - this.lineSize;
      if (room > 0 && end > at) {
        // Copied, so a kept piece of a line does not hold its whole chunk.
        const kept = Buffer.from(piece.subarray(at, Math.min(end, at + room)));
        this.line.push(kept);
        this.lineSize += kept.length;
      }
      if (nl === -1) break;
      this.endLine();
      at = nl + 1;
    }
  }

  /** What is kept; a final line without an end is ended here. */
  result(): KeptStderr {
    this.endLine();
    const all = Buffer.concat(this.parts);
    let tail = all;
    if (all.length > STDERR_CAP) {
      tail = all.subarray(all.length - STDERR_CAP);
      // The tail starts inside a line (and maybe inside a character): that line is dropped, up to its end.
      if (!isLineEnd(all[all.length - STDERR_CAP - 1])) {
        let end = 0;
        while (end < tail.length && !isLineEnd(tail[end])) end += 1;
        tail = tail.subarray(Math.min(end + 1, tail.length));
      }
    }
    return {
      tail: decodeWhole(tail),
      ruleLines: [...this.ruleLines.values()],
      errorLine: this.lastError,
      sawError: this.sawError,
    };
  }

  private endLine(): void {
    if (this.lineSize > 0) {
      const bytes = Buffer.concat(this.line);
      const text = decodeWhole(bytes);
      const rule = ruleIndex(text);
      if (rule !== -1 && !this.ruleLines.has(rule)) this.ruleLines.set(rule, text);
      if (bytes.subarray(0, ERROR_PREFIX.length).equals(ERROR_PREFIX)) {
        this.sawError = true;
        // An `ERROR:` line with no message is not the classifier's message (classifyError skips it too).
        if (text.slice(ERROR_PREFIX.length).trim() !== '') this.lastError = text;
      }
    }
    this.line = [];
    this.lineSize = 0;
  }
}

/**
 * Runs yt-dlp once (plan 3.5, X18). Resolves on `close` when nothing ended the run; rejects with a ProbeError
 * otherwise. It always settles, at the first of `close`, `error` or the settle timer, so within the time limit plus
 * killGraceMs:
 * - the time limit, the output cap and an abort each call `kill` at most once in all, and never after `exit`;
 * - one settle timer of killGraceMs is armed by the first of a kill or `exit`, and only `close` clears it. When it
 *   fires, the output streams are destroyed and a later `close` is ignored; the reason is the kill's, or
 *   STOPPED_EARLY after an `exit` with no kill (the output may be cut short, so it is not read);
 * - `error` settles at once: NOT_INSTALLED for ENOENT, STOPPED_EARLY otherwise.
 * A work-folder failure rejects with STOPPED_EARLY before writing cookies or spawning.
 * With `cookies` (A5 C18), after the already-aborted check a cookie file is written for this one process (a failed
 * write, or no `opts.cookieFiles`, rejects with STOPPED_EARLY and spawns nothing) and `args` gets its path. The file is
 * removed at the process's `close`, also one after the run settled; at once on a synchronous spawn throw or an `error`
 * with no pid; never by an `error` with a pid (its `close` does). No `close` at all leaves it to the `tmp/` sweep.
 */
function run(
  exe: Exe,
  args: (cookiePath: string | null) => string[],
  timeoutMs: number,
  opts: ProbeOptions,
  cookies: readonly WireCookie[] | null,
): Promise<Ran> {
  const signal = opts.signal;
  const kill = opts.kill ?? killTree;
  const killGraceMs = opts.killGraceMs ?? KILL_GRACE_MS;
  const outputCap = opts.outputCap ?? PROBE_OUTPUT_CAP;
  const spawn = opts.spawn ?? nodeSpawn;

  return new Promise((resolve, reject) => {
    // Already aborted: nothing is started, so nothing needs a kill.
    if (signal?.aborted) {
      reject(new ProbeError(STOPPED_EARLY));
      return;
    }
    let cwd: string | undefined;
    try {
      cwd = opts.getWorkFolder?.();
    } catch {
      reject(new ProbeError(STOPPED_EARLY));
      return;
    }
    /** This process's cookie file; null when it was given no cookies. */
    let cookiePath: string | null = null;
    const files = opts.cookieFiles;
    if (cookies !== null) {
      if (files === undefined) {
        reject(new ProbeError(STOPPED_EARLY));
        return;
      }
      try {
        cookiePath = files.write(cookies);
      } catch {
        // The write's text is never used: fail closed with a fixed reason.
        reject(new ProbeError(STOPPED_EARLY));
        return;
      }
    }
    let cookieFileRemoved = false;
    const removeCookieFile = (): void => {
      if (cookiePath === null || files === undefined || cookieFileRemoved) return;
      cookieFileRemoved = true;
      files.remove(cookiePath);
    };
    let child: ChildProcess;
    try {
      child = spawn(exe.command, [...exe.prefixArgs, ...args(cookiePath)], {
        // Header values and the cookie file's path are on this command line: no shell ever reads it (plan 3.3).
        shell: false,
        windowsHide: true,
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...ytdlpEnvironment(), PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });
    } catch (e) {
      removeCookieFile();
      reject(new ProbeError((e as NodeJS.ErrnoException | null)?.code === 'ENOENT' ? NOT_INSTALLED : STOPPED_EARLY));
      return;
    }
    // The file belongs to this process until it closes, whether or not the run has settled by then.
    child.on('close', removeCookieFile);
    child.on('error', () => {
      if (child.pid === undefined) removeCookieFile();
    });
    const { stdout, stderr } = child;

    const chunks: Buffer[] = [];
    let size = 0;
    let overCap = false;
    const errKept = new StderrKeeper();
    /** The reason of the one kill; null while no kill was sent. */
    let killReason: AppReason | null = null;
    let exited = false;
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let grace: ReturnType<typeof setTimeout> | null = null;

    /** Clears the time limit and the abort listener: after a kill or an `exit`, neither may act any more. */
    const stopWatching = (): void => {
      if (timeout !== null) clearTimeout(timeout);
      timeout = null;
      signal?.removeEventListener('abort', onAbort);
    };
    const settle = (then: () => void): void => {
      if (settled) return;
      settled = true;
      stopWatching();
      if (grace !== null) clearTimeout(grace);
      grace = null;
      then();
    };
    /** Stops reading: the listeners go and both streams are destroyed, so a child that holds them keeps nothing open here. */
    const detach = (): void => {
      stdout?.removeListener('data', onOut);
      stderr?.removeListener('data', onErr);
      stdout?.destroy();
      stderr?.destroy();
    };
    /** Armed once, by the first of a kill or `exit`; never re-armed. */
    const armGrace = (): void => {
      if (grace !== null || settled) return;
      grace = setTimeout(() => {
        settle(() => {
          detach();
          reject(new ProbeError(killReason ?? STOPPED_EARLY));
        });
      }, killGraceMs);
    };
    const killOnce = (reason: AppReason): void => {
      if (killReason !== null || exited || settled) return;
      killReason = reason;
      stopWatching();
      armGrace();
      try {
        kill(child);
      } catch {
        // Ended nothing: the settle timer decides.
      }
    };
    function onAbort(): void {
      killOnce(STOPPED_EARLY);
    }
    function onOut(chunk: Buffer | string): void {
      if (overCap) return;
      const piece = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      size += piece.length;
      if (size > outputCap) {
        overCap = true;
        chunks.length = 0;
        killOnce(UNREADABLE);
        return;
      }
      chunks.push(piece);
    }
    function onErr(chunk: Buffer | string): void {
      // Read as bytes: the caps count bytes, and a character split between chunks is joined before decoding.
      errKept.add(chunk);
    }

    stdout?.on('data', onOut);
    stdout?.on('error', noop);
    stderr?.on('data', onErr);
    stderr?.on('error', noop);

    timeout = setTimeout(() => killOnce(TIMED_OUT), timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });

    child.on('exit', () => {
      if (exited || settled) return;
      exited = true;
      stopWatching();
      armGrace();
    });
    child.on('close', (code: number | null) => {
      settle(() => {
        // A kill decides the reason; output past the cap is never used, even when it ended without a kill.
        const reason = killReason ?? (overCap ? UNREADABLE : null);
        if (reason !== null) {
          reject(new ProbeError(reason));
          return;
        }
        resolve({ code, stdout: Buffer.concat(chunks).toString('utf8'), stderr: errKept.result() });
      });
    });
    child.on('error', (e: NodeJS.ErrnoException) => {
      settle(() => {
        detach();
        reject(new ProbeError(e.code === 'ENOENT' ? NOT_INSTALLED : STOPPED_EARLY));
      });
    });
  });
}

function fileNameFrom(disposition: string | null, url: string): string {
  let name: string | null = null;
  if (disposition) {
    const star = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/iu.exec(disposition);
    const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/iu.exec(disposition);
    if (star?.[1]) {
      try {
        name = decodeURIComponent(star[1].trim());
      } catch {
        name = null;
      }
    }
    name ??= plain?.[1] ?? plain?.[2]?.trim() ?? null;
  }
  if (!name) {
    try {
      const last = new URL(url).pathname.split('/').filter(Boolean).pop();
      name = last ? decodeURIComponent(last) : null;
    } catch {
      name = null;
    }
  }
  // A server-chosen name must never carry a path; sanitizeFileName keeps the leaf only.
  return sanitizeFileName(name ?? '');
}

/** A5 C16: the redirect answers the manual loop follows (each only with a `Location`). */
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
/** A5 C16: the most redirects the manual loop follows; one more is UNREACHABLE. */
const MAX_REDIRECTS = 10;
/** The longest the plain-file request takes, every hop included (ms). */
const FILE_MS = 20_000;

/** An unescaped address arrives as latin1 characters. Bytes that are UTF-8 are read so; any others stay as they came. */
function headerText(value: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(value, 'latin1'));
  } catch {
    return value;
  }
}

/** A5 C16: the next hop of a redirect: `location` resolved against the hop URL, http(s) with no userinfo; else null. */
function nextHop(location: string, from: string): string | null {
  let next: URL;
  try {
    next = new URL(headerText(location), from);
  } catch {
    return null;
  }
  if (next.protocol !== 'http:' && next.protocol !== 'https:') return null;
  if (next.username !== '' || next.password !== '') return null;
  return next.href;
}

/** What the plain-file probe reads of an answer. */
type FileAnswer = Pick<Response, 'status' | 'headers'> & Partial<Pick<Response, 'url' | 'redirected' | 'body'>>;

interface FileResponse {
  res: FileAnswer;
  finalUrl: string;
}

/**
 * Reads a plain file's headers. `headers` are already sendable; `signal` aborts the request too;
 * `acceptFinalUrl`, when given, decides whether the final URL may become a job (Y19). Every failure is a ProbeError
 * with `fromFile: true` (A5 C17).
 * With `cookies` (A5 C16) redirects are followed by hand, at most MAX_REDIRECTS: each hop sends only the cookies a
 * browser would send to that hop's URL (`Cookie` omitted when none), with the same Range, Referer and User-Agent; each
 * hop's body is cancelled; a `Location` that is not http(s) or holds userinfo is UNREACHABLE. The 20 s limit covers
 * every hop; the final hop's URL is the one checked and named. With `net` the same loop runs, with or without cookies,
 * and `net` sends each hop. With neither, the fetch follows redirects itself.
 */
async function requestFile(
  url: string,
  fetchImpl: typeof fetch,
  headers: ProbeHeaders,
  signal: AbortSignal | undefined,
  acceptFinalUrl: ((url: string) => boolean) | undefined,
  cookies: readonly WireCookie[] | null,
  net: HandoffHttp | undefined,
): Promise<FileResponse> {
  let res: FileAnswer;
  /** The URL of the manual loop's last request. */
  let hopUrl = url;
  const abort = new AbortController();
  /** The manual loop's limit also holds by the clock, when a busy process delivers the timer late. */
  const deadlineAt = performance.now() + FILE_MS;
  const timer = setTimeout(() => abort.abort(), FILE_MS);
  const onAbort = (): void => abort.abort();
  if (signal?.aborted) abort.abort();
  else signal?.addEventListener('abort', onAbort, { once: true });
  const sent: Record<string, string> = { Range: 'bytes=0-0' };
  if (headers.referer !== null) sent['Referer'] = headers.referer;
  if (headers.userAgent !== null) sent['User-Agent'] = headers.userAgent;
  try {
    if (cookies === null && net === undefined) {
      res = await fetchImpl(url, { headers: sent, redirect: 'follow', signal: abort.signal });
    } else {
      let redirects = 0;
      let publicOnly = acceptFinalUrl !== undefined;
      for (;;) {
        const hop: Record<string, string> = { ...sent };
        const cookie = cookies === null ? null : cookieHeader(cookiesFor(hopUrl, cookies));
        if (cookie !== null) hop['Cookie'] = cookie;
        if (net === undefined) res = await fetchImpl(hopUrl, { headers: hop, redirect: 'manual', signal: abort.signal });
        else {
          const answer = await net.request(hopUrl, { headers: hop, signal: abort.signal, deadlineAt, publicOnly });
          if (!answer.internal) publicOnly = true;
          res = answer;
        }
        if (performance.now() >= deadlineAt) throw new ProbeError(UNREACHABLE, true);
        const location = REDIRECTS.has(res.status) ? res.headers.get('location') : null;
        if (location === null) break;
        void res.body?.cancel().catch(() => undefined);
        if (redirects >= MAX_REDIRECTS) throw new ProbeError(UNREACHABLE, true);
        redirects += 1;
        const next = nextHop(location, hopUrl);
        if (next === null) throw new ProbeError(UNREACHABLE, true);
        hopUrl = next;
      }
    }
  } catch {
    throw new ProbeError(UNREACHABLE, true);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  // Only the headers are needed; do not pull a whole file from a server that ignored the range.
  void res.body?.cancel().catch(() => undefined);

  // Y19: the same expression as the file name below; an injected fetch gives ''. After the manual loop: the final hop's URL.
  const finalUrl = cookies === null && net === undefined ? res.url || url : hopUrl;
  if (acceptFinalUrl !== undefined && !acceptFinalUrl(finalUrl)) throw new ProbeError(UNREACHABLE, true);

  if (res.status !== 200 && res.status !== 206) throw new ProbeError(serverAnswered(res.status), true);
  return { res, finalUrl };
}

function fileResult({ res, finalUrl }: FileResponse): Extract<ProbeResult, { kind: 'file' }> {
  if ((res.headers.get('content-type') ?? '').toLowerCase().startsWith('text/html')) {
    throw new ProbeError(WEB_PAGE, true);
  }

  let digits: string | null;
  if (res.status === 206) {
    digits = /\/(\d+)\s*$/u.exec(res.headers.get('content-range') ?? '')?.[1] ?? null;
  } else {
    const length = res.headers.get('content-length');
    digits = length !== null && /^\d+$/u.test(length) ? length : null;
  }
  // A size that is not a safe integer is unknown, on both paths: Add refuses an infinite one, and a larger finite one
  // may be inexact: distinct header values can round to the same number (review-1 #7).
  const parsed = digits === null ? null : Number(digits);
  const size = parsed !== null && Number.isSafeInteger(parsed) ? parsed : null;
  return {
    kind: 'file',
    fileName: fileNameFrom(res.headers.get('content-disposition'), finalUrl),
    size,
    resumable: res.status === 206,
  };
}

/** Keep extension hand-offs and links with authentication or ambiguous routing on the media-first path. */
function plainZipUrl(url: string, opts: ProbeOptions): boolean {
  if (!opts.preferDirectFile || opts.signIn || opts.headers || opts.acceptFinalUrl || opts.cookieFiles) return false;
  const parsed = new URL(url);
  return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password &&
    !parsed.search && !parsed.hash && /\/[^/]+\.zip$/iu.test(parsed.pathname);
}

const ZIP_TYPES = new Set(['application/zip', 'application/x-zip-compressed', 'application/octet-stream']);

/**
 * Works out what a link is: a video, a playlist, or a plain file. Rejects with a ProbeError whose reason is shown to
 * the user. The yt-dlp run always settles within `timeoutMs` plus `opts.killGraceMs` (run). The plain-file request
 * has its own 20 s limit, whether made before or after yt-dlp.
 * Given cookies (`opts.signIn`, A5): `fileOnly` runs the plain-file request alone; `chain` gives yt-dlp a cookie file
 * and both hand-overs to the plain-file request the cookies; a yt-dlp failure's reason is then safeReason's (an app
 * text, never the tool's own line).
 */
export async function probeUrl(
  url: string,
  ytdlp: Exe,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 30000,
  opts: ProbeOptions = {},
): Promise<ProbeResult> {
  const headers = sendableHeaders(opts.headers ?? null);
  const cookies = opts.signIn?.cookies ?? null;
  const request = () => requestFile(url, fetchImpl, headers, opts.signal, opts.acceptFinalUrl, cookies, opts.net);
  // A page chose this link: nothing is started on an address only this PC or its network can reach.
  if (opts.net !== undefined && opts.acceptFinalUrl !== undefined && !(await opts.net.mayStart(url, opts.signal))) {
    throw new ProbeError(UNREACHABLE);
  }
  // C16: the file probe was the tool that failed on pass 1, so pass 2 tries it alone, with no yt-dlp process.
  if (opts.signIn?.tools === 'fileOnly') return fileResult(await request());

  // Ask the server once. A redirect, a different file type or an HTML page can still lead to a playable video.
  // Keep these headers for either hand-over below, including the WEB_PAGE refusal if the tool finds no media.
  let early: FileResponse | undefined;
  if (plainZipUrl(url, opts)) {
    if (opts.signal?.aborted) throw new ProbeError(STOPPED_EARLY);
    early = await request();
    if (opts.signal?.aborted) throw new ProbeError(STOPPED_EARLY);
    const type = early.res.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    if (!early.res.redirected && type && ZIP_TYPES.has(type)) {
      const result = fileResult(early);
      if (/\.zip$/iu.test(result.fileName)) return result;
    }
  }
  // A timeout, an output past the cap (the same every time, so not a "try again"), a missing yt-dlp, an abort and
  // a run that settled without `close` all reject here.
  const ran = await run(ytdlp, (cookiePath) => probeArgs(url, headers, cookiePath), timeoutMs, opts, cookies);

  if (ran.code !== 0) {
    // Ended without an error of its own: stopped from outside (a leftover-process cleanup, the
    // user in Task Manager) or crashed. Nothing about the link is known, so say that, not "download failed".
    const { tail, ruleLines, errorLine, sawError } = ran.stderr;
    if (!sawError) throw new ProbeError(STOPPED_EARLY);
    // The tail, then the kept rule lines (one the same as the last ERROR line adds nothing), then the last ERROR line
    // with a message, last of all so it is the one the classifier reports however far back it was. A lone empty
    // `ERROR:` line leaves no message: the classifier says "download failed". The tail is LF-normalised first: the
    // classifier splits on LF and CRLF only, and a bare CR ends a line here as it does in the keeper.
    const evidence = [tail.replace(/\r\n|\r/gu, '\n'), ...ruleLines.filter((line) => line !== errorLine)];
    if (errorLine !== null) evidence.push(errorLine);
    const text = evidence.join('\n');
    const { reason } = classifyError(text);
    if (reason === 'unsupported site') return fileResult(early ?? await request());
    // C17: a run given cookies may echo them in its own lines: only a matched rule's app text is kept, else SIGN_IN_HIDDEN.
    if (cookies !== null) throw new ProbeError(safeReason(text));
    // This text may be a tool's own line (classifyError's last `ERROR:` message). It reaches the add dialog raw; at the
    // hand-off, safeMessage lets it through only when it is an app text (isAppReason), so a tool line never reaches the
    // page.
    throw new ProbeError(toolReason(reason));
  }

  let info: unknown;
  try {
    info = JSON.parse(ran.stdout);
  } catch {
    throw new ProbeError(UNREADABLE);
  }
  if (typeof info === 'object' && info !== null) {
    const o = info as Record<string, unknown>;
    // yt-dlp's generic extractor passes a plain file through; aria2 downloads those better.
    if (o['extractor'] === 'generic' && o['direct'] === true) {
      return fileResult(early ?? await request());
    }
  }
  try {
    return parseProbe(ran.stdout, url);
  } catch {
    throw new ProbeError(UNREADABLE);
  }
}
