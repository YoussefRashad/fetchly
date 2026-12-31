import { cookie } from './logins/fixtures';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { LOGIN_REQUIRED, NOT_INSTALLED, PRIVATE, PROTECTED, REGION_BLOCKED, REMOVED, STOPPED_EARLY, TIMED_OUT, serverAnswered, toolReason, UNREACHABLE, UNREADABLE, WEB_PAGE } from '../src/main/appReason';
import { BUDGET_MS, CANDIDATES_TRIED_MAX, createResolver, hostAllowed, NoVideo, rankCandidates } from '../src/main/fallback';
import { ProbeError, type ProbeHeaders } from '../src/main/probe';
import type { Candidate, Handoff } from '../src/shared/protocol';
import type { ProbeResult } from '../src/shared/types';
import { FakeClock } from './server/fakes';

describe('Y17–Y18, PA4-1 parser and host rule', () => {
  // Each authority in the measured table was used with an http scheme and a trailing slash.
  const groups: [string[], string, boolean][] = [
    [['2130706433', '0x7f000001', '0x7f.1', '0177.0.0.1', '127.1', '017700000001', '0x7f.0x0.0x0.0x1', '%30x7f.1', '%31%32%37.0.0.1', '１２７.0.0.1', '127.0.0.1.'], '127.0.0.1', false],
    [['0'], '0.0.0.0', false],
    [['[::1]'], '[::1]', false], [['[::]'], '[::]', false],
    [['[::ffff:127.0.0.1]', '[::ffff:7f00:1]'], '[::ffff:7f00:1]', false],
    [['[0:0:0:0:0:ffff:a00:1]', '[::ffff:10.0.0.1]'], '[::ffff:a00:1]', false],
    [['[::127.0.0.1]'], '[::7f00:1]', false],
    [['[64:ff9b::7f00:1]'], '[64:ff9b::7f00:1]', false], [['[64:ff9b::10.0.0.1]'], '[64:ff9b::a00:1]', false],
    [['[fec0::1]'], '[fec0::1]', false],
    [['LOCALHOST', 'local\u00adhost', 'local\thost'], 'localhost', false],
    [['localhost.', 'LOCALHOST%2E'], 'localhost.', false], [['localhost..'], 'localhost..', false],
    [['bücher.example'], 'xn--bcher-kva.example', true],
  ];
  const forms: [string, string, string, boolean][] = groups.flatMap(([names, host, allowed]) =>
    names.map((name): [string, string, string, boolean] => [`http://${name}/`, host, `http://${host}/`, allowed]),
  );
  forms.push(
    [String.raw`http:\\127.0.0.1`, '127.0.0.1', 'http://127.0.0.1/', false],
    [String.raw`http://a.example\@127.0.0.1/`, 'a.example', 'http://a.example/@127.0.0.1/', true],
    ['http://a.example@127.0.0.1/', '127.0.0.1', 'http://a.example@127.0.0.1/', false],
    ['http://a.example:80@127.0.0.1/', '127.0.0.1', 'http://a.example:80@127.0.0.1/', false],
  );
  it.each(forms)('%s parses to %s and %s (allowed %s)', (raw, hostname, href, allowed) => {
    expect(new URL(raw).hostname).toBe(hostname);
    expect(new URL(raw).href).toBe(href);
    expect(hostAllowed(raw)).toBe(allowed ? href : null);
  });
  it.each(['4294967296', '1.2.3.08', 'foo.0x7f', '[fe80::1%25eth0]', '[::1]:99999'])('rejects unparsable %s', (authority) => {
    const raw = `http://${authority}/`;
    expect(() => new URL(raw)).toThrow();
    expect(hostAllowed(raw)).toBeNull();
  });
  // Edges are the union of all denied ranges: adjacent ranges share a denied edge.
  const denied = [
    '0.0.0.0', '0.255.255.255', '10.0.0.0', '10.255.255.255', '100.64.0.0', '100.127.255.255',
    '127.0.0.0', '127.255.255.255', '169.254.0.0', '169.254.255.255', '172.16.0.0', '172.31.255.255',
    '192.0.0.0', '192.0.0.255', '192.168.0.0', '192.168.255.255', '198.18.0.0', '198.19.255.255',
    '224.0.0.0', '239.255.255.255', '240.0.0.0', '255.255.255.255',
    '[::]', '[::ffff:ffff]', '[64:ff9b::]', '[64:ff9b::ffff:ffff]', '[2002::]', '[2002:ffff:ffff:ffff:ffff:ffff:ffff:ffff]', '[2002:7f00:1::]',
    '[fe80::]', '[febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff]', '[fc00::]', '[fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff]',
    '[fec0::]', '[feff:ffff:ffff:ffff:ffff:ffff:ffff:ffff]', '[ff00::]', '[ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff]',
    '[::ffff:a00:1]', 'localhost', 'x.localhost..', 'a..example', '.a.example', '.', 'x.local', 'x.internal', 'x.home.arpa', 'printer',
    'user@a.example', ':pass@a.example', 'user:pass@a.example',
  ];
  const allowed = [
    '1.0.0.0', '9.255.255.255', '11.0.0.0', '100.63.255.255', '100.128.0.0', '126.255.255.255', '128.0.0.0',
    '169.253.255.255', '169.255.0.0', '172.15.255.255', '172.32.0.0', '191.255.255.255', '192.0.1.0',
    '192.167.255.255', '192.169.0.0', '198.17.255.255', '198.20.0.0', '223.255.255.255', '8.8.8.8', '198.17.0.1',
    '[::1:0:0]', '[64:ff9a:ffff:ffff:ffff:ffff:ffff:ffff]', '[64:ff9b::1:0:0]', '[2001:ffff:ffff:ffff:ffff:ffff:ffff:ffff]', '[2003::]',
    '[fe7f:ffff:ffff:ffff:ffff:ffff:ffff:ffff]', '[fbff:ffff:ffff:ffff:ffff:ffff:ffff:ffff]', '[fe00::]', '[::ffff:808:808]',
    'a.example', 'a.example.', 'a.example..', 'notlocal.example', 'localhost.example',
  ];
  it.each(denied)('rejects %s', (host) => expect(hostAllowed(`https://${host}/`)).toBeNull());
  it.each(allowed)('allows %s', (host) => expect(hostAllowed(`https://${host}/`)).toBe(`https://${host}/`));
  for (const [label, boundary, permitted] of [['denied', denied, false], ['allowed', allowed, true]] as const) {
    it.each(boundary.filter((s) => /^\d+\.\d+\.\d+\.\d+$/u.test(s)))(`keeps the ${label} verdict for mapped %s`, (host) => {
      const raw = `https://[::ffff:${host}]/video`;
      expect(hostAllowed(raw)).toBe(permitted ? new URL(raw).href : null);
    });
  }
  it.each(['ftp://cdn.example/v', 'blob:https://cdn.example/v', 'file:///v', '', '/v'])('rejects %j', (url) => expect(hostAllowed(url)).toBeNull());
});

const candidate = (id: number, over: Partial<Candidate> = {}): Candidate => ({
  url: `https://cdn.example/${id}`, kind: 'file', referer: null, size: null, contentType: null, ...over,
});
const button = (candidates: Candidate[], over: Partial<Handoff> = {}): Handoff => ({
  source: 'button', url: 'https://page.example/watch', userAgent: 'Browser/1', referer: null, pageTitle: 'Page title', cookies: null, candidates, ...over,
});
const media: ProbeResult = { kind: 'media', heights: [720], title: 'Stream', thumbnail: null };
const file: ProbeResult = { kind: 'file', size: 128, resumable: true, fileName: 'original.mp4' };
const playlist: ProbeResult = {
  kind: 'playlist', title: 'Collection',
  entries: [{ index: 1, title: 'Part one', url: 'https://cdn.example/part-one', unavailable: false, reason: null }],
};
const ordinary = new ProbeError(WEB_PAGE);
type Step = ProbeResult | Error;
const fail = (reason: ConstructorParameters<typeof ProbeError>[0]) => new ProbeError(reason);
type Probe = Parameters<typeof createResolver>[0]['probe'];

function scripted(steps: Step[]) {
  let i = 0;
  const clock = new FakeClock(19);
  const probe = vi.fn<Probe>(async () => {
    const step = steps[i++];
    if (!step) throw new Error('unexpected probe');
    if (step instanceof Error) throw step;
    return step;
  });
  return { resolve: createResolver({ probe, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer }), probe, clock };
}
const signal = () => new AbortController().signal;
const candidates = (count: number) => Array.from({ length: count }, (_, i) => candidate(i));
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(() => { throw new Error('expected rejection'); }, (error: unknown) => error);
}
const expectReason = (error: unknown, reason: string) => {
  expect(error).toBeInstanceOf(ProbeError);
  expect(error).toHaveProperty('reason', reason);
};

describe('Y21 ranking, observed at the probe', () => {
  const c = candidate;
  it('exports the considered-set cap and ranks an empty list', () => {
    expect(CANDIDATES_TRIED_MAX).toBe(3);
    expect(rankCandidates([])).toEqual([]);
  });
  it.each<[string, Candidate[], number[]]>([
    ['equal manifest priority and stable ties', [c(0), c(1, { kind: 'dash' }), c(2, { kind: 'hls' }), c(3, { kind: 'dash' })], [1, 2, 3]],
    ['known file sizes descending and ties in wire order', [c(0), c(1, { size: 10 }), c(2, { size: 11 }), c(3, { size: 10 })], [2, 1, 3]],
    ['zero ahead of both unknowns', [c(0), c(1, { size: 0 }), c(2)], [1, 0, 2]],
    ['host and duplicates removed before sort and cap', [c(8, { url: 'http://127.0.0.1/' }), c(0), c(0, { url: 'https://CDN.example:443/0', kind: 'hls' }), c(1, { size: 2 }), c(2, { kind: 'dash' })], [2, 1, 0]],
  ])('%s', async (_name, list, expected) => {
    const r = scripted(Array<Step>(list.length + 1).fill(ordinary));
    await expect(r.resolve(button(list), signal())).rejects.toBeInstanceOf(NoVideo);
    expect(r.probe.mock.calls.slice(1).map(([url]) => url)).toEqual(expected.map((id) => c(id).url));
    expect(rankCandidates(list)).toHaveLength(expected.length);
  });
});

describe('Y22–Y26 resolver precedence', () => {
  it.each([media, file, playlist])('returns the page $kind without changing it or trying a candidate', async (page) => {
    const h = button(candidates(1), { url: 'http://localhost/page' });
    const r = scripted([page]);
    expect(await r.resolve(h, signal())).toStrictEqual({ pass: 1, url: h.url, referer: h.referer, probe: page });
    expect(r.probe.mock.calls).toHaveLength(1);
    expect(r.probe.mock.calls[0]?.[3]).toBeUndefined();
  });
  it.each([PROTECTED, LOGIN_REQUIRED, NOT_INSTALLED, TIMED_OUT, STOPPED_EARLY, new Error('unexpected')])('page refusal %s is final', async (reason) => {
    const error = typeof reason === 'string' ? fail(reason) : reason;
    const r = scripted([error, media]);
    await expect(r.resolve(button(candidates(1)), signal())).rejects.toBe(error);
    expect(r.probe).toHaveBeenCalledTimes(1);
  });
  it.each([PRIVATE, REMOVED, REGION_BLOCKED])('preserves %s after failures and opens a usable candidate', async (reason) => {
    for (const tail of [[], [ordinary], [fail(LOGIN_REQUIRED)], [fail(STOPPED_EARLY)]]) {
      const r = scripted([fail(reason), ...tail]);
      expectReason(await rejection(r.resolve(button(candidates(tail.length)), signal())), reason);
    }
    const r = scripted([fail(reason), file]);
    expect(await r.resolve(button(candidates(1)), signal())).toStrictEqual({ pass: 1, url: candidate(0).url, referer: null, probe: file });
  });
  it.each([1, 2, 3, 4])('only the first three of %i candidates decide all-protected, ahead of private', async (n) => {
    const tried = Math.min(3, n);
    const r = scripted([fail(PRIVATE), ...Array<Step>(tried).fill(fail(PROTECTED)), file]);
    expectReason(await rejection(r.resolve(button(candidates(n)), signal())), PROTECTED);
    expect(r.probe).toHaveBeenCalledTimes(1 + tried);
  });
  it.each([WEB_PAGE, LOGIN_REQUIRED, PRIVATE, REMOVED, REGION_BLOCKED, UNREACHABLE, serverAnswered(404), TIMED_OUT, toolReason('failure at cdn.example')])('candidate reason %s alone and mixed with protected', async (reason) => {
    for (const errors of [[fail(reason)], [fail(PROTECTED), fail(PROTECTED), fail(reason)]]) {
      const r = scripted([ordinary, ...errors]);
      await expect(r.resolve(button(candidates(errors.length)), signal())).rejects.toBeInstanceOf(NoVideo);
      expect(r.probe).toHaveBeenCalledTimes(1 + errors.length);
    }
  });
  it.each([WEB_PAGE, UNREACHABLE, UNREADABLE])('%s on a button with no candidates ends NoVideo', async (reason) => {
    await expect(scripted([fail(reason)]).resolve(button([]), signal())).rejects.toBeInstanceOf(NoVideo);
  });
  it.each(['file', 'hls', 'dash'] as const)('checks all three probe kinds for a %s candidate', async (kind) => {
    for (const result of [media, { ...media, heights: [] }, file, playlist]) {
      const list = [candidate(0, { kind }), candidate(1, { kind })];
      const usable = result.kind === 'media' || (result.kind === 'file' && kind === 'file');
      const r = scripted([ordinary, result, media]);
      const resolved = await r.resolve(button(list, { pageTitle: null }), signal());
      expect(resolved).toStrictEqual({ pass: 1, url: candidate(usable ? 0 : 1).url, referer: null, probe: usable ? result : media });
      expect(r.probe).toHaveBeenCalledTimes(usable ? 2 : 3);
      if (!usable) {
        const alone = scripted([ordinary, result]);
        await expect(alone.resolve(button([candidate(0, { kind })]), signal())).rejects.toBeInstanceOf(NoVideo);
      }
    }
  });
  it('retains the first canonical duplicate and its Referer for the chosen job', async () => {
    const first = candidate(0, { url: 'https://CDN.example:443/0', referer: 'https://first.example/frame' });
    const second = candidate(0, { kind: 'hls', referer: 'https://second.example/frame' });
    const r = scripted([ordinary, file]);
    expect(await r.resolve(button([first, second]), signal())).toStrictEqual({ pass: 1, url: second.url, referer: first.referer, probe: file });
    expect(r.probe.mock.calls[1]?.[1].referer).toBe(first.referer);
    expect(r.probe).toHaveBeenCalledTimes(2);
  });
  it.each([null, 'https://player.example/frame'])('uses the canonical href and candidate Referer %s for probe and result', async (referer) => {
    const h = button([candidate(0, { url: 'HTTPS://CDN.Example:443/a/../video?sig=test', referer })]);
    const r = scripted([ordinary, media]);
    const resolved = await r.resolve(h, signal());
    expect(resolved).toStrictEqual({ pass: 1, url: 'https://cdn.example/video?sig=test', referer, probe: { ...media, title: h.pageTitle } });
    const [page, attempt] = r.probe.mock.calls;
    expect(page?.[1]).toStrictEqual({ referer: null, userAgent: h.userAgent });
    expect(page?.[3]).toBeUndefined();
    expect(attempt?.[0]).toBe(resolved.url);
    expect(attempt?.[1]).toStrictEqual({ referer, userAgent: h.userAgent });
    expect(attempt?.[3]?.('https://cdn.example/end')).toBe(true);
    expect(attempt?.[3]?.('http://127.0.0.1/end')).toBe(false);
  });
  it('keeps the filename even when the page has a title', async () => {
    expect((await scripted([ordinary, file]).resolve(button(candidates(1)), signal())).probe).toStrictEqual(file);
  });
  it('missing tool stops immediately, even after protected and on a private page', async () => {
    const r = scripted([fail(PRIVATE), fail(PROTECTED), fail(NOT_INSTALLED), media]);
    expectReason(await rejection(r.resolve(button(candidates(3)), signal())), NOT_INSTALLED);
    expect(r.probe).toHaveBeenCalledTimes(3);
  });
  it.each([fail(STOPPED_EARLY), fail(LOGIN_REQUIRED), new Error('ordinary')])('continues after %s to a usable candidate', async (error) => {
    const r = scripted([ordinary, error, media]);
    expect((await r.resolve(button(candidates(2)), signal())).url).toBe(candidate(1).url);
  });
  it('remembers a stopped candidate when all later attempts fail', async () => {
    expectReason(await rejection(scripted([ordinary, fail(STOPPED_EARLY), ordinary]).resolve(button(candidates(2)), signal())), STOPPED_EARLY);
  });
  it('a plain candidate throw alone gives NoVideo', async () => {
    await expect(scripted([ordinary, new Error('candidate')]).resolve(button(candidates(1)), signal())).rejects.toBeInstanceOf(NoVideo);
  });
  it.each([media, ordinary])('menu never reads candidates or arms a resolver timer, on success or failure', async (result) => {
    const h = button([], { source: 'menu', referer: 'https://page.example/' });
    Object.defineProperty(h, 'candidates', { get() { throw new Error('read candidates'); } });
    const probe = vi.fn<Probe>(async () => { if (result instanceof Error) throw result; return result; });
    const clock = new FakeClock();
    const setTimer = vi.fn(clock.setTimer);
    const p = createResolver({ probe, now: clock.now, setTimer, clearTimer: clock.clearTimer })(h, signal());
    if (result instanceof Error) await expect(p).rejects.toBe(result);
    else expect(await p).toStrictEqual({ pass: 1, url: h.url, referer: h.referer, probe: result });
    expect(probe).toHaveBeenCalledTimes(1);
    expect(probe.mock.calls[0]?.[1]).toStrictEqual({ referer: h.referer, userAgent: h.userAgent });
    // The link is on the page's own host.
    expect(probe.mock.calls[0]?.[3]).toBeUndefined();
    expect(setTimer).not.toHaveBeenCalled();
  });
});

interface PendingStep {
  url: string;
  signal: AbortSignal;
  at: number;
  resolve(value: ProbeResult): void;
  reject(error: unknown): void;
}
// Flush promise continuations, without advancing either virtual clock.
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function timed(count: number) {
  const clock = new FakeClock(0);
  // Tool cleanup has its own timer queue. Only resolver timers count toward Y20's single deadline.
  const cleanup = new FakeClock(0);
  const calls: PendingStep[] = [];
  const probe = (url: string, _headers: ProbeHeaders, signal: AbortSignal): Promise<ProbeResult> =>
    new Promise((resolve, reject) => {
      calls.push({ url, signal, at: clock.now(), resolve, reject });
      signal.addEventListener('abort', () => cleanup.setTimer(() => reject(fail(STOPPED_EARLY)), 5000), { once: true });
    });
  const controller = new AbortController();
  const resolve = createResolver({ probe, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  const outcomes: unknown[] = [];
  void resolve(button(candidates(count)), controller.signal).then((r) => outcomes.push(r), (e: unknown) => outcomes.push(e));
  const step = (i: number) => {
    const s = calls[i];
    if (!s) throw new Error(`step ${i} did not start`);
    return s;
  };
  const advance = async (ms: number) => {
    cleanup.advance(ms);
    clock.advance(ms);
    await flush();
  };
  return { clock, calls, outcomes, controller, step, advance };
}

describe('Y20 monotonic budget and abort', () => {
  it('ends a still-pending page at 100000, ignoring a late result', async () => {
    expect(BUDGET_MS).toBe(100000);
    const r = timed(2);
    await r.advance(99999);
    expect(r.step(0).signal.aborted).toBe(false);
    expect(r.outcomes).toEqual([]);
    await r.advance(1);
    expect(r.step(0).signal.aborted).toBe(true);
    expectReason(r.outcomes[0], TIMED_OUT);
    r.step(0).resolve(media);
    await r.advance(5000);
    expect(r.calls).toHaveLength(1);
    expect(r.outcomes).toHaveLength(1);
  });
  it.each([WEB_PAGE, PRIVATE])('after a 55000 ms page (%s), gives each candidate 20000, 20000 and 5000', async (reason) => {
    const r = timed(3);
    await r.advance(55000);
    r.step(0).reject(fail(reason));
    await flush();
    for (const [index, at] of [[1, 55000], [2, 75000]] as const) {
      expect(r.step(index).at).toBe(at);
      await r.advance(19999);
      expect(r.calls).toHaveLength(index + 1);
      expect(r.step(index).signal.aborted).toBe(false);
      await r.advance(1);
      expect(r.step(index).signal.aborted).toBe(true);
    }
    expect(r.step(3).at).toBe(95000);
    expect(r.clock.pending()).toEqual([5000]);
    await r.advance(4999);
    expect(r.step(3).signal.aborted).toBe(false);
    expect(r.outcomes).toEqual([]);
    await r.advance(1);
    expect(r.step(3).signal.aborted).toBe(true);
    expectReason(r.outcomes[0], reason === PRIVATE ? PRIVATE : TIMED_OUT);
    expect(r.clock.pending()).toEqual([]);
  });
  it('accepts a page settled one millisecond before the overall deadline', async () => {
    const r = timed(1);
    await r.advance(99999);
    r.step(0).resolve(playlist);
    await flush();
    expect(r.outcomes).toStrictEqual([{ pass: 1, url: button([]).url, referer: null, probe: playlist }]);
    expect(r.clock.pending()).toEqual([]);
  });
  it('uses a candidate that settles at 19999 ms without starting the next', async () => {
    const r = timed(2);
    await r.advance(0);
    r.step(0).reject(ordinary);
    await flush();
    await r.advance(19999);
    r.step(1).resolve(file);
    await flush();
    await r.advance(1);
    expect(r.calls).toHaveLength(2);
    expect(r.outcomes).toStrictEqual([{ pass: 1, url: candidate(0).url, referer: null, probe: file }]);
  });
  it.each([4999, 5000, 19999, 20000, 20001])('with %i ms available arms exactly the applicable limits', async (available) => {
    const r = timed(2);
    await r.advance(100000 - available);
    r.step(0).reject(ordinary);
    await flush();
    if (available < 5000) {
      expect(r.calls).toHaveLength(1);
      expectReason(r.outcomes[0], TIMED_OUT);
    } else {
      expect(r.clock.pending()).toEqual(available > 20000 ? [20000, available] : [available]);
      expect(r.outcomes).toEqual([]);
      await r.advance(Math.min(available, 20000));
      expect(r.step(1).signal.aborted).toBe(true);
      expect(r.calls).toHaveLength(2);
      expectReason(r.outcomes[0], TIMED_OUT);
    }
    expect(r.clock.pending()).toEqual([]);
  });
  it('ignores a candidate result delivered past its limit before the timer callback runs', async () => {
    const r = timed(2);
    await r.advance(0);
    r.step(0).reject(ordinary);
    await flush();
    r.clock.t += 20001;
    r.step(1).resolve(media);
    await flush();
    r.clock.advance(0);
    await flush();
    expect(r.outcomes).toEqual([]);
    r.step(2).resolve(file);
    await flush();
    expect(r.outcomes).toStrictEqual([{ pass: 1, url: candidate(1).url, referer: null, probe: file }]);
  });
  it.each([media, fail(NOT_INSTALLED), fail(PROTECTED), fail(STOPPED_EARLY)])('ignores late candidate outcome %s', async (late) => {
    const r = timed(2);
    await r.advance(0);
    r.step(0).reject(ordinary);
    await flush();
    await r.advance(20000);
    expect(r.step(2).at).toBe(20000);
    if (late instanceof Error) r.step(1).reject(late);
    else r.step(1).resolve(late);
    await flush();
    expect(r.outcomes).toEqual([]);
    r.step(2).reject(fail(STOPPED_EARLY));
    await flush();
    expectReason(r.outcomes[0], TIMED_OUT);
  });
  it('can resolve the next candidate before the timed-out child finishes its kill grace', async () => {
    const r = timed(2);
    await r.advance(0);
    r.step(0).reject(ordinary);
    await flush();
    await r.advance(20000);
    r.step(2).resolve(file);
    await flush();
    expect(r.outcomes).toStrictEqual([{ pass: 1, url: candidate(1).url, referer: null, probe: file }]);
    await r.advance(5000);
    expect(r.clock.pending()).toEqual([]);
    expect(r.outcomes).toHaveLength(1);
  });
  it.each([0, 1])('quit aborts the running step %i and starts no later probe', async (index) => {
    const r = timed(3);
    await r.advance(0);
    if (index === 1) {
      r.step(0).reject(ordinary);
      await flush();
    }
    r.controller.abort();
    expect(r.step(index).signal.aborted).toBe(true);
    await r.advance(5000);
    expect(r.calls).toHaveLength(index + 1);
  });
});

it('keeps DRM parsing, tool text construction and logging out of fallback', () => {
  const source = readFileSync(new URL('../src/main/fallback.ts', import.meta.url), 'utf8');
  expect(source).not.toMatch(/EXT-X-KEY|KEYFORMAT|SAMPLE-AES|ContentProtection|widevine|playready|fairplay/iu);
  expect(source).not.toMatch(/\btoolReason\s*\(|\bconsole\s*\./u);
  for (const text of [NOT_INSTALLED, TIMED_OUT, STOPPED_EARLY]) {
    for (const quote of ['"', "'", '`']) expect(source).not.toContain(quote + text + quote);
  }
});

describe('review-1 #2: media thumbnails in browser offers', () => {
  const thumbnail = 'https://images.example/preview.jpg';
  it.each(['hls', 'dash', 'file'] as const)('strips the thumbnail from a %s candidate', async (kind) => {
    for (const pageTitle of [null, 'Page title']) {
      const h = button([candidate(0, { kind })], { pageTitle });
      const r = scripted([ordinary, { ...media, thumbnail }]);
      expect((await r.resolve(h, signal())).probe).toStrictEqual({ ...media, title: pageTitle ?? media.title, thumbnail: null });
    }
  });

  it('preserves the thumbnail from the page probe', async () => {
    const page = { ...media, thumbnail };
    const r = scripted([page]);
    expect((await r.resolve(button(candidates(1)), signal())).probe).toStrictEqual(page);
  });
});

describe.each([[94_000, 100_000], [10_000, 30_000]] as const)('review-1 #5: candidate starting at %i with absolute deadline %i', (start, deadline) => {
  it.each(['result', 'error'] as const)('times out a late %s before timer delivery', async (completion) => {
    const timers = new FakeClock(0);
    let time = 0;
    const now = () => {
      const sampled = time;
      time += 2;
      return sampled;
    };
    const h = button(candidates(1));
    const probe = vi.fn<Probe>(async (url) => {
      if (url === h.url) {
        time = start - 2; // Page completion check, then candidate budget check at start.
        throw ordinary;
      }
      time = deadline + 1; // The timer queue has not dispatched its due callbacks.
      if (completion === 'error') throw fail(NOT_INSTALLED);
      return media;
    });
    const resolve = createResolver({ probe, now, setTimer: timers.setTimer, clearTimer: timers.clearTimer });
    await expect(resolve(h, signal())).rejects.toMatchObject({ reason: TIMED_OUT });
    expect(probe.mock.calls.map(([url]) => url)).toEqual([h.url, candidate(0).url]);
    expect(timers.pending()).toEqual([]);
  });
});

describe('which menu links may lead to an internal address', () => {
  const link = 'http://nas.example:8080/file.zip';
  it.each([
    [link, 'https://page.example/', true], [link, null, true],
    [link, 'http://nas.example:8080/list', false], [link, 'http://nas.example/list', true],
    ['http://nas.example/f', 'https://nas.example/', false], ['https://nas.example:8443/f', 'https://nas.example/', true],
    ...['127.0.0.1', '10.1.2.3', '100.64.0.1', '169.254.1.1', '172.16.0.1', '192.168.1.5', '[::1]', '[fd00::1]', '[fe80::1]', '[::ffff:10.0.0.1]',
      'localhost', 'printer', 'nas.local', 'nas.lan', 'x.corp', 'x.home', 'x.home.arpa', 'x.internal', 'nas.local.']
      .map((host): [string, string, boolean] => [link, `http://${host}/`, false]),
    // Refused as targets, but a stranger's page can sit there, so its links get no exception.
    ...['8.8.8.8', '[64:ff9b::808:808]', '[2002:808:808::1]', '198.18.0.1', '0.0.0.0', 'local.example', 'corp.example', 'localhost.example']
      .map((host): [string, string, boolean] => [link, `http://${host}/`, true]),
  ])('%s from %s must stay public: %s', async (url, referer, checked) => {
    for (const steps of [[media], [fail(LOGIN_REQUIRED), media]]) {
      const r = scripted(steps);
      await r.resolve(button([], { source: 'menu', url, referer }), signal(), () => [cookie]);
      expect(r.probe.mock.calls.map((args) => args[3] !== undefined)).toEqual(steps.map(() => checked));
    }
  });
  it.each(['menu', 'button'] as const)('probes and returns the same canonical link (%s)', async (source) => {
    const r = scripted([media]);
    const result = await r.resolve(button([], { source, url: String.raw`http://a.example\@127.0.0.1/` }), signal());
    expect(r.probe.mock.calls[0]?.[0]).toBe('http://a.example/@127.0.0.1/');
    expect(result.url).toBe('http://a.example/@127.0.0.1/');
  });
  it('leaves the button page itself free to be internal', async () => {
    const r = scripted([media]);
    await r.resolve(button([], { url: 'http://192.168.1.5/' }), signal());
    expect(r.probe.mock.calls[0]?.[3]).toBeUndefined();
  });
});

describe('C11-C14 resolver', () => {
  it('retries a menu page with cookies and reports pass 2', async () => {
    const r = scripted([fail(LOGIN_REQUIRED), media]);
    const h = button([], { source: 'menu' });
    expect(await r.resolve(h, signal(), () => [cookie])).toStrictEqual({ url: h.url, referer: null, probe: media, pass: 2 });
    expect(r.probe.mock.calls[1]?.[4]).toStrictEqual({ tools: 'chain', cookies: [cookie] });
  });
  it('keeps button login failure final and probes candidates without signIn', async () => {
    const login = fail(LOGIN_REQUIRED);
    const blocked = scripted([login, file]);
    await expect(blocked.resolve(button(candidates(1)), signal(), () => null)).rejects.toBe(login);
    expect(blocked.probe).toHaveBeenCalledTimes(1);
    const r = scripted([ordinary, file]);
    const result = await r.resolve(button(candidates(1)), signal());
    expect(result.pass).toBe(1);
    expect(r.probe.mock.calls.map(args => args.length)).toEqual([3, 4]);
  });
});
