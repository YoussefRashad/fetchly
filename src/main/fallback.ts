/**
 * The media fallback (A4, docs/plans/2026-11-25-phase2-a4-media-fallback.md, section 4): the host rule (Y17), the ranking
 * of the candidates a `button` hand-off carries (Y21), and the resolver that tries the page and then the candidates under
 * one time budget (Y20, Y22 to Y26). No Electron import: the clock, the timers and the probe are injected. Nothing here
 * logs, reads a manifest or tests for DRM: a candidate is `protected` only when its probe said so (RULES, ytdlp/parse.ts).
 */
import { BlockList, isIP } from 'node:net';
import type { Candidate, Handoff, WireCookie } from '../shared/protocol';
import type { ProbeResult } from '../shared/types';
import { LOGIN_REQUIRED, NOT_INSTALLED, PRIVATE, PROTECTED, REGION_BLOCKED, REMOVED, STOPPED_EARLY, TIMED_OUT } from './appReason';
import { runPasses } from './logins/passes';
import { ProbeError, toolFailure, type ProbeHeaders, type ProbeSignIn } from './probe';

/** Y20: the longest a `button` hand-off resolves, from the call (ms, monotonic). */
export const BUDGET_MS = 100_000;
/** Y20: the longest one candidate probe runs (ms). */
export const CANDIDATE_MS = 20_000;
/** Y20: a candidate starts only with at least this much of the budget left (ms). */
export const MIN_START_MS = 5_000;
/** Y21: the most ranked candidates considered (DR11). */
export const CANDIDATES_TRIED_MAX = 3;

/** Y25: no page result and no candidate gave a usable result; the slot ends as `no_video`. */
export class NoVideo extends Error {
  constructor() {
    super('no video');
    this.name = 'NoVideo';
  }
}

/** Y17a: rejected IPv4 ranges. These rules also match the IPv4-mapped IPv6 forms (PA4-1). */
const V4_DENIED: readonly [net: string, prefix: number, internal?: true][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8, true],
  ['100.64.0.0', 10, true],
  ['127.0.0.0', 8, true],
  ['169.254.0.0', 16, true],
  ['172.16.0.0', 12, true],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16, true],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];
/**
 * Y17b: rejected IPv6 ranges, checked only with IPv6 addresses. `::ffff:0:0/96` is never added to either list: it makes
 * every IPv4 address match (PA4-1). The two lists are separate objects so an IPv4 address never meets an IPv6 subnet.
 */
const V6_DENIED: readonly [net: string, prefix: number, internal?: true][] = [
  ['::', 96],
  ['64:ff9b::', 96],
  ['2002::', 16],
  ['fe80::', 10, true],
  ['fc00::', 7, true],
  ['fec0::', 10, true],
  ['ff00::', 8],
];

const V4_LIST = new BlockList();
/** The rows marked internal: only this PC or its network can have such an address. */
const V4_INTERNAL = new BlockList();
for (const [net, prefix, internal] of V4_DENIED) {
  V4_LIST.addSubnet(net, prefix, 'ipv4');
  if (internal) V4_INTERNAL.addSubnet(net, prefix, 'ipv4');
}
const V6_LIST = new BlockList();
const V6_INTERNAL = new BlockList();
V6_INTERNAL.addAddress('::1', 'ipv6');
for (const [net, prefix, internal] of V6_DENIED) {
  V6_LIST.addSubnet(net, prefix, 'ipv6');
  if (internal) V6_INTERNAL.addSubnet(net, prefix, 'ipv6');
}

/** Y17: names that never leave this PC or the local network. */
const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa'];

/** Y17 on a parsed hostname: true when it is a rejected address or name. */
function hostDenied(hostname: string): boolean {
  if (hostname.startsWith('[')) {
    const address = hostname.endsWith(']') ? hostname.slice(1, -1) : '';
    if (isIP(address) !== 6) return true;
    return V4_LIST.check(address, 'ipv6') || V6_LIST.check(address, 'ipv6');
  }
  if (isIP(hostname) === 4) return V4_LIST.check(hostname, 'ipv4');
  const name = hostname.replace(/\.+$/u, '');
  if (name === '' || name.split('.').some((label) => label === '')) return true;
  if (name === 'localhost' || LOCAL_SUFFIXES.some((suffix) => name.endsWith(suffix))) return true;
  return !name.includes('.');
}

/**
 * Y17, Y18: the parser's `href` of an http(s) URL without userinfo whose host is not rejected; else null. The returned
 * `href` is the one string probed, shown and stored, never the raw text. Never throws.
 */
export function hostAllowed(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (hostDenied(url.hostname)) return null;
  return url.href;
}

const kindRank = (c: Candidate): number => (c.kind === 'file' ? 1 : 0);

/**
 * Y21: the considered set. Candidates the host rule rejects are dropped (each kept one carries its `href` as `url`), a
 * repeated `href` keeps the first, then a stable sort puts `hls` and `dash` (equal) before `file`, and files by larger
 * `size` first with `null` last; ties keep wire order. At most CANDIDATES_TRIED_MAX are returned.
 */
export function rankCandidates(list: readonly Candidate[]): Candidate[] {
  const seen = new Set<string>();
  const kept: Candidate[] = [];
  for (const c of list) {
    const href = hostAllowed(c.url);
    if (href === null || seen.has(href)) continue;
    seen.add(href);
    kept.push({ ...c, url: href });
  }
  kept.sort((a, b) => {
    const byKind = kindRank(a) - kindRank(b);
    if (byKind !== 0 || a.kind !== 'file') return byKind;
    if (a.size === b.size) return 0;
    if (a.size === null) return 1;
    if (b.size === null) return -1;
    return b.size - a.size;
  });
  return kept.slice(0, CANDIDATES_TRIED_MAX);
}

export interface ResolverDeps {
  /**
   * Reads a link with these headers; aborting the signal ends the run. `acceptFinalUrl` is given for candidates (Y19)
   * and for a menu link of another public page: every address must then be public. `signIn` (A5) is given only for a
   * page's pass 2: candidates never get cookies.
   */
  probe(
    url: string,
    headers: ProbeHeaders,
    signal: AbortSignal,
    acceptFinalUrl?: (u: string) => boolean,
    signIn?: ProbeSignIn,
  ): Promise<ProbeResult>;
  /** Monotonic milliseconds. */
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(h: unknown): void;
}

/** What the slot stores at `ready` (Y25). A5 adds fields to it; these three keep their meaning. */
export interface Resolution {
  url: string;
  referer: string | null;
  probe: ProbeResult;
  /** A5: the page pass that gave `probe` (2: with the one-shot cookies). A candidate's and every `button` result: 1. */
  pass: 1 | 2;
}

/** How a considered candidate ended, for Y23 rows 3 to 6. */
type Ended = 'protected' | 'stopped' | 'timed_out' | 'not_reached' | 'failed';

/** Y23 row 1: a usable result for a candidate of this kind (DR16, DR17). */
const usableFor = (kind: Candidate['kind'], probe: ProbeResult): boolean => probe.kind === 'media' || (probe.kind === 'file' && kind === 'file');

/** Y23 row 4: the page reasons that are kept when no candidate is usable. */
const keptPageReason = (e: ProbeError): boolean => e.reason === PRIVATE || e.reason === REMOVED || e.reason === REGION_BLOCKED;

/** Calls the probe; a synchronous throw becomes a rejection. */
function call(deps: ResolverDeps, url: string, headers: ProbeHeaders, signal: AbortSignal, accept?: (u: string) => boolean): Promise<ProbeResult> {
  try {
    return accept === undefined ? deps.probe(url, headers, signal) : deps.probe(url, headers, signal, accept);
  } catch (e) {
    return Promise.reject(e);
  }
}

const acceptFinalUrl = (u: string): boolean => hostAllowed(u) !== null;

const INTERNAL_NAME = /^[^.]+$|\.(?:localhost|local|internal|home\.arpa|lan|home|corp|localdomain)$/u;

/** Whether only this PC or its network can reach the address: a denied one that no remote host can also have. */
export function isInternalAddress(address: string): boolean {
  if (isIP(address) === 4) return V4_INTERNAL.check(address, 'ipv4');
  return isIP(address) === 6 && (V4_INTERNAL.check(address, 'ipv6') || V6_INTERNAL.check(address, 'ipv6'));
}

/** Whether a URL's host itself says that it is on this PC or its network. No DNS: a page controls its answers. */
export function isInternalHost(url: URL): boolean {
  const host = url.hostname.replace(/^\[|\]$/gu, '');
  return isIP(host) === 0 ? INTERNAL_NAME.test(host.replace(/\.+$/u, '')) : isInternalAddress(host);
}

/**
 * Whether a menu link may lead to an internal address: it is on the page's own host and port (80 for http and 443 for
 * https count as the same one), or the page is internal itself. A page without a Referer counts as public.
 */
function mayBeInternal(link: string, referer: string | null): boolean {
  if (referer === null) return false;
  const page = new URL(referer);
  return new URL(link).host === page.host || isInternalHost(page);
}

/** The cookie getter of a caller that gives none (A4's two-argument calls). */
const noCookies = (): null => null;

/**
 * The slot's `resolve` dependency (DR3). `menu`: the page result is final (A3's X3), no timer, candidates never read.
 * `button`: the page, then the ranked candidates one at a time, all within BUDGET_MS; the outcome is Y23's first matching
 * row. Rejects with a ProbeError or NoVideo, or with the page step's own throw (rows 0b, 0c, 4). The outer `signal`
 * (quit) aborts the running step; the promise then rejects with STOPPED_EARLY at once and no later step starts.
 * A5: the page step, for `menu` and `button` alike, runs through runPasses with `cookies`, the slot's getter (absent:
 * none). A `button` hand-off never carries cookies, so its getter answers null and it has pass 1 only.
 */
export function createResolver(
  deps: ResolverDeps,
): (h: Handoff, signal: AbortSignal, cookies?: () => readonly WireCookie[] | null) => Promise<Resolution> {
  return (h, signal, cookies = noCookies) => {
    // The parser's own text, so that the checks and the tools read the same host (as Y18 does for candidates).
    const link = new URL(h.url).href;
    const pageHeaders: ProbeHeaders = { referer: h.referer, userAgent: h.userAgent };
    if (h.source !== 'button') {
      const accept = mayBeInternal(link, h.referer) ? undefined : acceptFinalUrl;
      return runPasses(deps.probe, link, pageHeaders, cookies, signal, accept).then(({ probe, pass }) => ({ url: link, referer: h.referer, probe, pass }));
    }
    return new Promise<Resolution>((resolve, reject) => {
      const t0 = deps.now();
      let done = false;
      /** The overall timer fired (or its instant passed): no candidate starts any more. */
      let expired = false;
      /** The running step's abort; null between steps. */
      let running: AbortController | null = null;
      /** Times out the running step, as the overall timer does; null between steps. */
      let onDeadline: (() => void) | null = null;
      let overall: { handle: unknown } | null = null;

      const finish = (then: () => void): void => {
        if (done) return;
        done = true;
        if (overall !== null) deps.clearTimer(overall.handle);
        overall = null;
        signal.removeEventListener('abort', onQuit);
        then();
      };
      const fail = (e: unknown): void => finish(() => reject(e));
      function onQuit(): void {
        running?.abort();
        fail(new ProbeError(STOPPED_EARLY));
      }
      if (signal.aborted) {
        reject(new ProbeError(STOPPED_EARLY));
        return;
      }
      signal.addEventListener('abort', onQuit, { once: true });
      overall = {
        handle: deps.setTimer(() => {
          overall = null;
          expired = true;
          onDeadline?.();
        }, BUDGET_MS),
      };
      const pastBudget = (): boolean => expired || deps.now() - t0 >= BUDGET_MS;

      // The page step (Y20, DR15): only the overall timer bounds it here; its own limits are the probe's.
      const page = new AbortController();
      running = page;
      let pageOver = false;
      const pageTimedOut = (): void => {
        if (pageOver || done) return;
        pageOver = true;
        page.abort();
        fail(new ProbeError(TIMED_OUT));
      };
      onDeadline = pageTimedOut;
      // A5: through runPasses like a menu page; a button hand-off holds no cookies (C2), so this is pass 1 only.
      runPasses(deps.probe, link, pageHeaders, cookies, page.signal).then(
        ({ probe, pass }) => {
          if (pageOver || done) return;
          if (pastBudget()) return pageTimedOut();
          pageOver = true;
          // Row 0a: the frozen §5 definition, unchanged.
          finish(() => resolve({ url: link, referer: h.referer, probe, pass }));
        },
        (e: unknown) => {
          if (pageOver || done) return;
          if (pastBudget()) return pageTimedOut();
          pageOver = true;
          running = null;
          onDeadline = null;
          // Rows 0b and 0c: thrown unchanged, candidates not tried.
          if (!(e instanceof ProbeError) || toolFailure(e) !== null || e.reason === PROTECTED || e.reason === LOGIN_REQUIRED) return fail(e);
          tryCandidates(e);
        },
      );

      function tryCandidates(pageError: ProbeError): void {
        const considered = rankCandidates(h.candidates);
        const ended: Ended[] = [];

        const conclude = (): void => {
          // Rows 3 to 6, first match wins.
          if (considered.length > 0 && ended.every((x) => x === 'protected')) return fail(new ProbeError(PROTECTED));
          if (keptPageReason(pageError)) return fail(pageError);
          if (ended.some((x) => x === 'timed_out' || x === 'not_reached')) return fail(new ProbeError(TIMED_OUT));
          if (ended.includes('stopped')) return fail(new ProbeError(STOPPED_EARLY));
          fail(new NoVideo());
        };

        const next = (): void => {
          if (done) return;
          const index = ended.length;
          const c = considered[index];
          if (c === undefined) return conclude();
          // One clock read gives both the start check and the candidate's absolute deadline, capped at the budget's end.
          const startedAt = deps.now();
          const avail = BUDGET_MS - (startedAt - t0);
          if (expired || avail < MIN_START_MS) {
            while (ended.length < considered.length) ended.push('not_reached');
            return conclude();
          }
          const deadlineAt = Math.min(startedAt + CANDIDATE_MS, t0 + BUDGET_MS);
          const step = new AbortController();
          running = step;
          let over = false;
          // Only when the overall timer is not the limit, so two timers never share an instant.
          let own: { handle: unknown } | null = null;
          const close = (how: Ended | null): void => {
            over = true;
            if (own !== null) deps.clearTimer(own.handle);
            own = null;
            running = null;
            onDeadline = null;
            if (how !== null) ended.push(how);
          };
          const timedOut = (): void => {
            if (over || done) return;
            close('timed_out');
            // Not awaited: an aborted yt-dlp ends in the background within its kill grace.
            step.abort();
            next();
          };
          onDeadline = timedOut;
          if (avail > CANDIDATE_MS) own = { handle: deps.setTimer(timedOut, CANDIDATE_MS) };
          // Both completion paths compare against the absolute deadline, whatever the timers have delivered.
          const late = (): boolean => expired || deps.now() >= deadlineAt;
          call(deps, c.url, { referer: c.referer, userAgent: h.userAgent }, step.signal, acceptFinalUrl).then(
            (probe) => {
              if (over || done) return;
              if (late()) return timedOut();
              if (!usableFor(c.kind, probe)) {
                close('failed');
                return next();
              }
              close(null);
              // Y24, Y26: the candidate's href and Referer; a media result takes the page title. Its thumbnail is dropped:
              // the renderer would load it before Add, from a host the candidate's media chose (review-1 #2).
              const result =
                probe.kind === 'media' ? { ...probe, title: h.pageTitle !== null ? h.pageTitle : probe.title, thumbnail: null } : probe;
              finish(() => resolve({ url: c.url, referer: c.referer, probe: result, pass: 1 }));
            },
            (e: unknown) => {
              if (over || done) return;
              if (late()) return timedOut();
              const tool = toolFailure(e);
              // Row 2: a missing tool stops the loop.
              if (tool === 'not_installed' && !signal.aborted) {
                close('failed');
                return fail(new ProbeError(NOT_INSTALLED));
              }
              if (e instanceof ProbeError && e.reason === PROTECTED) close('protected');
              else if (tool === 'stopped_early') close('stopped');
              else close('failed');
              next();
            },
          );
        };

        next();
      }
    });
  };
}
