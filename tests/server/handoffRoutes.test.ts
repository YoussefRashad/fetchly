import { cookie as validCookie } from '../logins/fixtures';
// A3 Task T6 (plan 4.4, 4.6, 6, 7): POST /v1/handoff and POST /v1/handoff/result on the real A1 server (real node:http on
// 127.0.0.1:0, the real A1 routes and pairing store from tests/server/rig.ts), with the real slot (src/main/handoff.ts) behind
// them on an injected clock, injected ids and a resolver the spec settles by hand.
//
// Enumeration (4.4):
//   keys of `Handoff` (seven): source, url, pageTitle, referer, userAgent, candidates, cookies. HANDOFF_KEYS holds them, and a
//   compile-time check fails the spec when the interface gains or loses one. Each key is tested absent; an extra key is
//   tested before, between and after them, as `__proto__`, and in another case.
//   rows of the field table: Key set, url, source, referer, userAgent, pageTitle, candidates, cookies (8). Each boundary on
//   both sides: url 8192/8193 units (ASCII and two-unit characters), referer 2048/2049 units (text, not result), userAgent
//   512/513, pageTitle 1/512/513 and empty, candidates [] / non-empty (20 and 21 included), cookies null / [] / non-empty
//   (300 and 301 included), body 524 288 / 524 289 bytes on /v1/handoff and 65 536 / 65 537 on /v1/handoff/result.
//   answers: 200 { requestId }; 400 bad_request; 413 too_large; 429 busy; 503 not_ready; result 200 pending, 200 done, 404
//   unknown_request. The outcomes a result can hold in A3b: opened, app_busy, app_unresponsive, protected, login_required,
//   probe_failed.
//
// TEST CONTRACT (the plan names `a3Routes(env)` but not the shape of env; the specs fix it, the implementation matches it):
//   src/main/server/handoffRoutes.ts   a3Routes(env: { handoff: Slot }): Route[]
//     where Slot is the object createHandoff returns (only `accept` and `result` are used). It returns the two routes,
//     '/v1/handoff' (auth 'token', bodyLimit LARGE_BODY_LIMIT) and '/v1/handoff/result' (auth 'token', bodyLimit BODY_LIMIT);
//     the caller registers them. It calls handoff.accept(h, ctx.pairing.id) and handoff.result(requestId, ctx.pairing.id),
//     answers accept's { ok: false, error: 'not_ready' } as 503 not_ready and { error: 'busy' } as 429 busy, and a null result
//     as 404 unknown_request. The body checks run first, so the slot is not asked about a body that broke a rule.
//
// AMENDMENT 2 (docs/plans/2026-11-25-phase2-a3-amendment-2.md, AM2-1): the slot's X19 rule dropped a reason that holds `/`, `\`, `?`, `#`, `&`, `=` or `%`.
// Added, in the security block: a probe_failed body for a reason with a path and a query but no scheme (such as `failed for a.example/MARKER?token=MARKER`)
// is the fixed text and holds no marker. That case stays.
//
// AMENDMENT 3 (docs/plans/2026-11-25-phase2-a3-amendment-3.md, AM3-1 and AM3-5; it wins over the frozen plan's X19 and T6, and over amendment 2): the slot
// passes a probe_failed message only when it is an app reason (isAppReason; under amendment 5 the texts and isAppReason live in src/main/appReason.ts,
// re-exported by src/main/probe.ts and src/main/ytdlp/parse.ts: RULE_REASONS, GENERIC_FAILURE, the six probe texts and `server answered N`); any tool
// line becomes UNREADABLE. T6's "a probe_failed body holds only the X19 message" stays true.
//   added:      a probe_failed body for tool text (`mailto:`, `javascript:`, `data:`, `C:report.txt`, a host and a port, an address, a host name, Arabic
//               text, a clean line) holds UNREADABLE and no marker; for an app reason (TIMED_OUT, UNREACHABLE, WEB_PAGE, serverAnswered(503), GENERIC_FAILURE
//               and each RULE_REASONS text but protected and login required) it holds the reason; each app text is read from its export.
//   superseded: (1) the OUTCOMES row "probe_failed with a clean reason": `HTTP Error 404: Not Found` was the message and is now UNREADABLE;
//               (2) the case "a probe_failed body holds the tool's own words when they pass X19 ... (the documented residual)":
//               `ERROR: [youtube] dQw4w9WgXcQ: Video unavailable` is now UNREADABLE.
//
// AMENDMENT 5 (docs/plans/2026-11-29-phase2-a3-amendment-5.md, section 3): `new ProbeError(x)` takes an AppReason or a ToolReason. An app text here
// is an exported constant or appText (tests/helpers.ts); a tool or attacker text goes through toolReason. No expectation changed.
//   unchanged:  every other case; `private` and `protected` are app reasons, so the cases that use them read what they read before.
import { change, select } from '../../extension/src/lib/candidateModel';
import { buildHandoff } from '../../extension/src/lib/handoffInput';
import { controlledResolver, type ResolutionCall as Call } from '../handoffResolver';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { toolReason, type AppReason } from '../../src/main/appReason';
import { createHandoff } from '../../src/main/handoff';
import { ProbeError, serverAnswered, TIMED_OUT, UNREACHABLE, UNREADABLE, WEB_PAGE, type ProbeHeaders } from '../../src/main/probe';
import { a3Routes } from '../../src/main/server/handoffRoutes';
import { GENERIC_FAILURE, RULE_REASONS } from '../../src/main/ytdlp/parse';
import { BODY_LIMIT, LARGE_BODY_LIMIT, REQUEST_ID_RE, type Candidate, type Handoff } from '../../src/shared/protocol';
import type { ProbeResult } from '../../src/shared/types';
import { appText } from '../helpers';
import { FakeClock, ORIGIN_A, ORIGIN_B } from './fakes';
import { send, type RawReply } from './rawHttp';
import { bootServer, stopAll, type Booted } from './rig';

const HANDOFF = '/v1/handoff';
const RESULT = '/v1/handoff/result';
const HOST = 'https://a.example';
const M = 'MARKER_7';
const ACK_MS = 10_000;
const RETAIN_MS = 330_000;

/** The seven keys of `Handoff`, in the order of the interface. */
const HANDOFF_KEYS = ['source', 'url', 'pageTitle', 'referer', 'userAgent', 'candidates', 'cookies'] as const satisfies readonly (keyof Handoff)[];
// Compile-time: no key of Handoff is missing from HANDOFF_KEYS (tsc fails here when the interface gains one).
const noKeyMissing: [Exclude<keyof Handoff, (typeof HANDOFF_KEYS)[number]>] extends [never] ? true : false = true;

const MEDIA: ProbeResult = { kind: 'media', title: 'Talk', thumbnail: null, heights: [1080] };

const GOOD: Handoff = {
  source: 'menu',
  url: `${HOST}/watch?v=1`,
  pageTitle: 'A video',
  referer: `${HOST}/page?x=1#f`,
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Test/1.0',
  candidates: [],
  cookies: null,
};
/** What the slot's probe must be given for GOOD: the Referer reduced again at the route (a query is accepted and dropped). */
const GOOD_HEADERS: ProbeHeaders = { referer: `${HOST}/page`, userAgent: GOOD.userAgent };

/** Stands for "the key is not there at all". */
const MISSING = Symbol('missing');

function body(over: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = { ...GOOD };
  for (const [key, value] of Object.entries(over)) {
    if (value === MISSING) delete out[key];
    else out[key] = value;
  }
  return out;
}

/** A URL of exactly `units` UTF-16 units, plain ASCII. */
const urlOfUnits = (units: number): string => `${HOST}/${'a'.repeat(units - HOST.length - 1)}`;
const emoji = '\u{1F600}';
/** A JSON object of exactly `bytes` bytes that is not a hand-off (an extra key only). */
function padded(bytes: number): string {
  const head = '{"pad":"';
  const tail = '"}';
  return head + 'a'.repeat(bytes - head.length - tail.length) + tail;
}

const settle = (): Promise<void> => new Promise((r) => setImmediate(r));

// ---------------------------------------------------------------------------------------------------------------------------
// The rig: the real server, the real slot, two pairings.


interface Ep {
  b: Booted;
  port: number;
  a: { pairingId: string; token: string };
  other: { pairingId: string; token: string };
  slot: ReturnType<typeof createHandoff>;
  /** The slot's own clock (the ack and the retention run on it). */
  slotClock: FakeClock;
  calls: Call[];
  shows: { n: number };
  flags: { hasQueue: boolean };
}

async function setup(over: { hasQueue?: boolean } = {}): Promise<Ep> {
  const slotClock = new FakeClock(5_000_000);
  const calls: Call[] = [];
  const shows = { n: 0 };
  const flags = { hasQueue: over.hasQueue ?? true };
  let n = 0;
  const slot = createHandoff({
    resolve: controlledResolver(calls),
    hasQueue: () => flags.hasQueue,
    showWindow: () => void (shows.n += 1),
    notify: () => undefined,
    randomId: () => `R${String((n += 1)).padStart(21, '0')}`,
    now: slotClock.now,
    setTimer: slotClock.setTimer,
    clearTimer: slotClock.clearTimer,
  });
  const b = await bootServer({ routes: a3Routes({ handoff: slot }) });
  const a = b.pair({ origin: ORIGIN_A, label: 'Chrome' });
  const other = b.pair({ origin: ORIGIN_B, label: 'Edge' });
  return { b, port: b.port(), a, other, slot, slotClock, calls, shows, flags };
}

interface Who {
  origin: string;
  token: string | null;
}
const asA = (e: Ep): Who => ({ origin: ORIGIN_A, token: e.a.token });
const asOther = (e: Ep): Who => ({ origin: ORIGIN_B, token: e.other.token });

/** POST a JSON value (or raw text). `contentLength` overrides the real length (a 413 is answered before the body is read). */
function post(e: Ep, path: string, value: unknown, who: Who = asA(e), over: { contentLength?: number } = {}): Promise<RawReply> {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return send(
    e.port,
    {
      method: 'POST',
      target: path,
      headers: [
        ['Host', `127.0.0.1:${e.port}`],
        ['Origin', who.origin],
        ...(who.token === null ? [] : ([['Authorization', `Bearer ${who.token}`]] as [string, string][])),
        ['Content-Type', 'application/json'],
        ['Content-Length', String(over.contentLength ?? Buffer.byteLength(text))],
        ['Connection', 'keep-alive'],
      ],
      body: text,
    },
    { waitMs: 8000 },
  );
}

const json = (reply: RawReply): Record<string, unknown> => JSON.parse(reply.body) as Record<string, unknown>;
const expectError = (reply: RawReply, status: number, token: string): void => {
  expect(reply.status, reply.text.slice(0, 200)).toBe(status);
  expect(json(reply)).toEqual({ error: token });
  expect(Object.keys(json(reply))).toEqual(['error']);
};

/** Posts a hand-off that is accepted and returns its requestId. */
async function handoff(e: Ep, over: Record<string, unknown> = {}, who: Who = asA(e)): Promise<string> {
  const reply = await post(e, HANDOFF, body(over), who);
  expect(reply.status, reply.text.slice(0, 200)).toBe(200);
  return String(json(reply)['requestId']);
}

const poll = (e: Ep, requestId: unknown, who: Who = asA(e)): Promise<RawReply> => post(e, RESULT, { requestId }, who);

/** Lets the probe of the latest accepted hand-off give `probe`, then has the window ack it. Returns the handoffId. */
async function shownBy(e: Ep, probe: ProbeResult = MEDIA): Promise<string> {
  e.calls.at(-1)?.resolve(probe);
  await settle();
  const offer = e.slot.take();
  if (offer === null) throw new Error('the slot is not ready');
  expect(e.slot.shown(offer.handoffId)).toBe(true);
  return offer.handoffId;
}

// ---------------------------------------------------------------------------------------------------------------------------

describe('the two routes (registration)', () => {
  it('are /v1/handoff on the large limit and /v1/handoff/result on the small one, both with a token', () => {
    const slot = { accept: () => ({ ok: false, error: 'busy' }), result: () => null };
    const routes = a3Routes({ handoff: slot as unknown as ReturnType<typeof createHandoff> });
    expect(routes.map((r) => r.path).sort()).toEqual([HANDOFF, RESULT].sort());
    const byPath = new Map(routes.map((r) => [r.path, r]));
    expect(byPath.get(HANDOFF)?.auth).toBe('token');
    expect(byPath.get(RESULT)?.auth).toBe('token');
    expect(byPath.get(HANDOFF)?.bodyLimit).toBe(LARGE_BODY_LIMIT);
    expect(byPath.get(HANDOFF)?.bodyLimit).toBe(524_288);
    expect(byPath.get(RESULT)?.bodyLimit).toBe(BODY_LIMIT);
    expect(byPath.get(RESULT)?.bodyLimit).toBe(65_536);
  });

  it('HANDOFF_KEYS lists every key of Handoff (a check of this spec; the compile-time part is noKeyMissing)', () => {
    expect(noKeyMissing).toBe(true);
    expect(HANDOFF_KEYS).toHaveLength(7);
    expect(Object.keys(GOOD).sort()).toEqual([...HANDOFF_KEYS].sort());
  });
});

describe('both routes need a token (A1 steps 3 and 5)', () => {
  afterEach(async () => {
    await stopAll();
  });

  it.each([HANDOFF, RESULT])('%s: no Authorization is 401 bad_token, a wrong token is 401 bad_token, and the slot is not asked', async (path) => {
    const e = await setup();
    const value = path === HANDOFF ? GOOD : { requestId: 'R'.repeat(22) };
    expectError(await post(e, path, value, { origin: ORIGIN_A, token: null }), 401, 'bad_token');
    expectError(await post(e, path, value, { origin: ORIGIN_A, token: 'x'.repeat(43) }), 401, 'bad_token');
    expectError(await post(e, path, value, { origin: ORIGIN_A, token: e.other.token }), 401, 'bad_token'); // another pairing's token
    expect(e.calls).toHaveLength(0);
    expect(e.shows.n).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// POST /v1/handoff: the field table, row by row. A rejected row never reaches the slot, so one server serves them all; the
// clock of the server is moved on after each case so that A1's 300-a-minute limit never answers instead of the route.

describe('POST /v1/handoff: every row that is 400 bad_request, and the slot is never asked', () => {
  let e: Ep;
  beforeAll(async () => {
    e = await setup();
  });
  afterAll(async () => {
    await stopAll();
  });
  afterEach(() => {
    e.b.clock.advance(61_000);
  });

  const withCtl = (prefix: string, c: string, suffix: string): string => `${prefix}${c}${suffix}`;
  const CONTROLS: [string, string][] = [
    ['NUL', '\u0000'],
    ['U+0001', '\u0001'],
    ['TAB', '\t'],
    ['LF', '\n'],
    ['CR', '\r'],
    ['U+001F', '\u001f'],
    ['DEL', '\u007f'],
  ];
  const refererOver = urlOfUnits(2049);
  const refererQueryOver = `${HOST}/p?${'q'.repeat(2049 - `${HOST}/p?`.length)}`;
  const candidate = { url: `${HOST}/v.mp4`, kind: 'file', referer: null, contentType: null, size: null };
  const cookie = { name: 'a', value: 'b', domain: 'a.example', hostOnly: true, path: '/', secure: true, httpOnly: false, expires: null };

  const ROWS: [string, unknown][] = [
    // --- Key set: exactly the keys of Handoff.
    ...HANDOFF_KEYS.map((k): [string, unknown] => [`key set: ${k} is absent`, body({ [k]: MISSING })]),
    ['key set: an extra key', body({ extra: 1 })],
    ['key set: an extra key that sorts before the real ones', body({ aaa: 1 })],
    ['key set: an extra key that sorts between the real ones', body({ pageUrl: 1 })],
    ['key set: an extra key that sorts after the real ones', body({ zzz: 1 })],
    ['key set: a key that is another case of a real one, with the real one absent', body({ url: MISSING, Url: GOOD.url })],
    ['key set: a key that is another case of a real one, beside it', body({ Source: 'menu' })],
    ['key set: an extra key holding the marker', body({ [`key_${M}`]: `value_${M}` })],
    ['key set: __proto__ as an own key', `${JSON.stringify(GOOD).slice(0, -1)},"__proto__":{"x":1}}`],
    ['key set: the empty object', {}],
    ['key set: only requestId (the other route\'s body)', { requestId: 'R'.repeat(22) }],
    ['key set: a body that is a JSON array', []],
    ['key set: a body that is a JSON array holding a hand-off', [GOOD]],
    ['key set: a body that is null', 'null'],
    ['key set: a body that is a string', '"menu"'],
    ['key set: a body that is a number', '5'],
    // --- url: 1 to 8192 units, validateUrl, no userinfo, no CONTROL.
    ['url: 8193 units of ASCII', body({ url: urlOfUnits(8193) })],
    ['url: 8193 units with two-unit characters', body({ url: `${HOST}/${emoji.repeat(4087)}a` })],
    ['url: 8194 units with two-unit characters', body({ url: `${HOST}/${emoji.repeat(4088)}` })],
    ['url: the empty string', body({ url: '' })],
    ['url: text that is not a link', body({ url: 'not a url' })],
    ['url: a host with no scheme', body({ url: 'a.example/x' })],
    ['url: a protocol-relative link', body({ url: '//a.example/x' })],
    ['url: ftp', body({ url: 'ftp://a.example/x' })],
    ['url: file', body({ url: 'file:///C:/x' })],
    ['url: javascript', body({ url: 'javascript:alert(1)' })],
    ['url: data', body({ url: 'data:text/html,hi' })],
    ['url: blob', body({ url: 'blob:https://a.example/0b0b0b0b' })],
    ['url: chrome-extension', body({ url: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html' })],
    ['url: ws', body({ url: 'ws://a.example/x' })],
    ['url: userinfo, a user name', body({ url: 'https://user@a.example/x' })],
    ['url: userinfo, a user name and a password', body({ url: 'https://user:secret@a.example/x' })],
    ['url: userinfo, a password only', body({ url: 'http://:secret@a.example/x' })],
    ...CONTROLS.map(([name, c]): [string, unknown] => [`url: ${name} in the path`, body({ url: withCtl(`${HOST}/p`, c, 'q') })]),
    ...CONTROLS.map(([name, c]): [string, unknown] => [`url: ${name} at the end`, body({ url: withCtl(`${HOST}/p`, c, '') })]),
    ['url: LF at the start', body({ url: `\n${HOST}/p` })],
    ['url: a number', body({ url: 5 })],
    ['url: null', body({ url: null })],
    ['url: true', body({ url: true })],
    ['url: an array holding a link', body({ url: [`${HOST}/x`] })],
    ['url: an object', body({ url: { href: `${HOST}/x` } })],
    // --- source: 'button' or 'menu'.
    ['source: another case, Button', body({ source: 'Button', referer: null })],
    ['source: upper case, MENU', body({ source: 'MENU' })],
    ['source: another word', body({ source: 'click' })],
    ['source: the empty string', body({ source: '' })],
    ['source: a trailing space', body({ source: 'menu ' })],
    ['source: null', body({ source: null })],
    ['source: a number', body({ source: 1 })],
    ['source: an array holding it', body({ source: ['menu'] })],
    ['source: an object', body({ source: {} })],
    ['source: the marker', body({ source: M })],
    // --- referer: null; with menu a string of at most 2048 units whose reduction is not null; never with button.
    ['referer: button with a valid referer', body({ source: 'button', referer: `${HOST}/page` })],
    ['referer: button with a referer that has a query', body({ source: 'button', referer: `${HOST}/page?x=1` })],
    ['referer: button with the empty string', body({ source: 'button', referer: '' })],
    ['referer: button with a number', body({ source: 'button', referer: 5 })],
    ['referer: button with an object', body({ source: 'button', referer: {} })],
    ['referer: button with a non-url text', body({ source: 'button', referer: 'x' })],
    ['referer: menu, 2049 units (a plain path)', body({ referer: refererOver })],
    ['referer: menu, 2049 units of text that would reduce to a short result', body({ referer: refererQueryOver })],
    ['referer: menu, the empty string', body({ referer: '' })],
    ['referer: menu, text that is not a link', body({ referer: 'not a url' })],
    ['referer: menu, ftp', body({ referer: 'ftp://a.example/x' })],
    ['referer: menu, javascript', body({ referer: 'javascript:alert(1)' })],
    ['referer: menu, a blob link', body({ referer: 'blob:https://a.example/0b0b' })],
    ['referer: menu, userinfo', body({ referer: 'https://user:secret@a.example/x' })],
    ['referer: menu, userinfo with a user name only', body({ referer: 'https://user@a.example/x' })],
    ['referer: menu, a double quote the address parser leaves in the host', body({ referer: 'https://a".example/p' })],
    ...CONTROLS.map(([name, c]): [string, unknown] => [`referer: menu, ${name} in the path`, body({ referer: withCtl(`${HOST}/p`, c, 'q') })]),
    ['referer: menu, a number', body({ referer: 5 })],
    ['referer: menu, true', body({ referer: true })],
    ['referer: menu, an array holding a link', body({ referer: [`${HOST}/page`] })],
    ['referer: menu, an object', body({ referer: { href: `${HOST}/page` } })],
    // --- userAgent: null, or isUserAgent (1 to 512 printable ASCII characters).
    ['userAgent: 513 characters', body({ userAgent: 'a'.repeat(513) })],
    ['userAgent: 5000 characters', body({ userAgent: 'a'.repeat(5000) })],
    ['userAgent: the empty string', body({ userAgent: '' })],
    ...CONTROLS.map(([name, c]): [string, unknown] => [`userAgent: ${name} inside`, body({ userAgent: withCtl('Mozilla/5.0', c, 'x') })]),
    ['userAgent: CR LF and a header', body({ userAgent: `Mozilla/5.0\r\nX-Injected: ${M}` })],
    ['userAgent: a non-ASCII letter', body({ userAgent: 'Mozilla/5.0 é' })],
    ['userAgent: an Arabic letter', body({ userAgent: 'متصفح' })],
    ['userAgent: an emoji', body({ userAgent: `Mozilla ${emoji}` })],
    ['userAgent: a number', body({ userAgent: 5 })],
    ['userAgent: true', body({ userAgent: true })],
    ['userAgent: an array holding one', body({ userAgent: ['Mozilla/5.0'] })],
    ['userAgent: an object', body({ userAgent: {} })],
    // --- pageTitle: null, or 1 to 512 units with no CONTROL.
    ['pageTitle: 513 units', body({ pageTitle: 'a'.repeat(513) })],
    ['pageTitle: 513 units with two-unit characters', body({ pageTitle: `${emoji.repeat(256)}a` })],
    ['pageTitle: 514 units with two-unit characters', body({ pageTitle: emoji.repeat(257) })],
    ['pageTitle: the empty string', body({ pageTitle: '' })],
    ...CONTROLS.map(([name, c]): [string, unknown] => [`pageTitle: ${name} inside`, body({ pageTitle: withCtl('A', c, 'B') })]),
    ['pageTitle: a number', body({ pageTitle: 5 })],
    ['pageTitle: true', body({ pageTitle: true })],
    ['pageTitle: an array', body({ pageTitle: ['A video'] })],
    ['pageTitle: an object', body({ pageTitle: {} })],
    // GOOD is a menu request and still requires an empty list (Y27).
    ['candidates: one candidate', body({ candidates: [candidate] })],
    ['candidates: 20 candidates (button cap, refused for menu)', body({ candidates: Array.from({ length: 20 }, () => candidate) })],
    ['candidates: 21 candidates', body({ candidates: Array.from({ length: 21 }, () => candidate) })],
    ['candidates: null', body({ candidates: [null] })],
    ['candidates: one number', body({ candidates: [1] })],
    ['candidates: one empty array', body({ candidates: [[]] })],
    ['candidates: one empty object', body({ candidates: [{}] })],
    ['candidates: a candidate holding the marker', body({ candidates: [{ ...candidate, url: `${HOST}/${M}` }] })],
    ['candidates: null instead of an array', body({ candidates: null })],
    ['candidates: an object', body({ candidates: {} })],
    ['candidates: an object with a length', body({ candidates: { length: 0 } })],
    ['candidates: a string', body({ candidates: '' })],
    ['candidates: zero', body({ candidates: 0 })],
    ['candidates: false', body({ candidates: false })],
    // C2 refuses cookie arrays on a button and malformed menu arrays.
    ['button cookies: the empty array', body({ source: 'button', referer: null, cookies: [] })],
    ['button cookies: one cookie', body({ source: 'button', referer: null, cookies: [cookie] })],
    ['cookies: 301 cookies', body({ cookies: Array.from({ length: 301 }, () => cookie) })],
    ['cookies: one null', body({ cookies: [null] })],
    ['cookies: an object', body({ cookies: {} })],
    ['cookies: a cookie holding the marker', body({ cookies: [cookie, { ...cookie, name: M, value: M + ';' }] })],
    ['cookies: a string', body({ cookies: 'x' })],
    ['cookies: zero', body({ cookies: 0 })],
    ['cookies: false', body({ cookies: false })],
    ['cookies: true', body({ cookies: true })],
  ];

  it('has at least 130 rows, each with its own name', () => {
    expect(ROWS.length).toBeGreaterThanOrEqual(130);
    expect(new Set(ROWS.map(([name]) => name)).size).toBe(ROWS.length);
  });

  it.each(ROWS)('%s', async (_name, value) => {
    const reply = await post(e, HANDOFF, value);
    expectError(reply, 400, 'bad_request');
    expect(reply.text).not.toContain(M); // no field value in the answer
  });

  it('none of those rows reached the slot: no probe, no window, no timer', () => {
    expect(e.calls).toHaveLength(0);
    expect(e.shows.n).toBe(0);
    expect(e.slotClock.pending()).toEqual([]);
  });

  it('the slot is free after all of them: a valid hand-off is accepted', async () => {
    const reply = await post(e, HANDOFF, GOOD);
    expect(reply.status).toBe(200);
    expect(e.calls).toHaveLength(1);
  });
});

describe('POST /v1/handoff: what is accepted, and what the slot is given', () => {
  afterEach(async () => {
    await stopAll();
  });

  it('answers 200 with exactly { requestId } (22 base64url characters), starts one probe and shows no window yet', async () => {
    const e = await setup();
    const reply = await post(e, HANDOFF, GOOD);
    expect(reply.status).toBe(200);
    const res = json(reply);
    expect(Object.keys(res)).toEqual(['requestId']);
    expect(String(res['requestId'])).toMatch(REQUEST_ID_RE);
    expect(e.calls).toHaveLength(1);
    expect(e.shows.n).toBe(0);
    expect(e.calls[0]?.url).toBe(GOOD.url);
  });

  it('C4 accepted and malformed cookie requests expose neither field in output or logs', async () => {
    const e = await setup();
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map(method => vi.spyOn(console, method).mockImplementation(() => undefined));
    try {
      const malformed = await post(e, HANDOFF, body({ cookies: [{ ...validCookie, value: validCookie.value + ';' }] }));
      expectError(malformed, 400, 'bad_request');
      const accepted = await post(e, HANDOFF, body({ cookies: [validCookie] }));
      expect(accepted.status).toBe(200);
      const observed = [malformed.body, accepted.body, ...logs.flatMap(log => log.mock.calls)];
      for (const marker of [validCookie.name, validCookie.value]) expect(JSON.stringify(observed)).not.toContain(marker);
    } finally {
      for (const log of logs) log.mockRestore();
    }
  });
  it('C2 refuses an oversized cookie body before validating its rows', async () => {
    const e = await setup();
    const rows = [{ ...validCookie, value: 'x'.repeat(LARGE_BODY_LIMIT) }];
    const reply = await post(e,HANDOFF,body({ cookies:rows }));
    expectError(reply,413,'too_large');
    expect(e.calls).toEqual([]);
  });
  it.each([0, 1, 300])('accepts %i valid menu cookies', async count => {
    const e = await setup();
    const cookies = Array.from({ length: count }, () => validCookie);
    const reply = await post(e, HANDOFF, body({ cookies }));
    expect(reply.status).toBe(200);
    expect(reply.body).not.toContain(validCookie.value);
    expect(e.calls[0]?.getCookies()).toEqual(cookies);
  });
  it.each([true, false])('filters at the original link, including an empty result (keep=%s)', async keep => {
    const e = await setup();
    const cookies = [{ ...validCookie, domain: 'other.example' }, { ...validCookie, path: '/miss' }, ...(keep ? [validCookie] : [])];
    await handoff(e, { cookies });
    expect(e.calls[0]?.getCookies()).toEqual(keep ? [validCookie] : []);
  });

  /** [name, overrides, the headers the probe must get]. The title is not used in A3b, so a title row only has to be accepted. */
  const ACCEPTED: [string, Record<string, unknown>, ProbeHeaders][] = [
    ['menu with a referer that has a query and a hash: stored reduced', {}, GOOD_HEADERS],
    ['menu with a referer that has a query only', { referer: `${HOST}/p/q?token=1` }, { referer: `${HOST}/p/q`, userAgent: GOOD.userAgent }],
    ['menu with a referer of no path', { referer: HOST }, { referer: `${HOST}/`, userAgent: GOOD.userAgent }],
    ['menu with a null referer (accepted)', { referer: null }, { referer: null, userAgent: GOOD.userAgent }],
    ['menu with a referer of exactly 2048 units', { referer: urlOfUnits(2048) }, { referer: urlOfUnits(2048), userAgent: GOOD.userAgent }],
    ['menu with a referer of 2047 units', { referer: urlOfUnits(2047) }, { referer: urlOfUnits(2047), userAgent: GOOD.userAgent }],
    [
      'menu with 2048 units of text that has a query: reduced',
      { referer: `${HOST}/p?${'q'.repeat(2048 - `${HOST}/p?`.length)}` },
      { referer: `${HOST}/p`, userAgent: GOOD.userAgent },
    ],
    ['button with a null referer', { source: 'button', referer: null }, { referer: null, userAgent: GOOD.userAgent }],
    ['a null userAgent', { userAgent: null }, { referer: GOOD_HEADERS.referer, userAgent: null }],
    ['a userAgent of exactly 512 characters', { userAgent: 'a'.repeat(512) }, { referer: GOOD_HEADERS.referer, userAgent: 'a'.repeat(512) }],
    ['a userAgent of 1 character', { userAgent: 'a' }, { referer: GOOD_HEADERS.referer, userAgent: 'a' }],
    [
      'the userAgent of PA3-6 (every special character), byte for byte',
      { userAgent: 'Mozilla/5.0 "q" \\ %PATH% ^ & | < > ` $(x) ; --output=evil -o x' },
      { referer: GOOD_HEADERS.referer, userAgent: 'Mozilla/5.0 "q" \\ %PATH% ^ & | < > ` $(x) ; --output=evil -o x' },
    ],
    ['a url of exactly 8192 units', { url: urlOfUnits(8192) }, GOOD_HEADERS],
    ['a url of 8192 units with two-unit characters', { url: `${HOST}/${emoji.repeat(4087)}` }, GOOD_HEADERS],
    ['a url of 8191 units', { url: urlOfUnits(8191) }, GOOD_HEADERS],
    ['an http url with a port', { url: 'http://a.example:8080/x' }, GOOD_HEADERS],
    ['a null pageTitle', { pageTitle: null }, GOOD_HEADERS],
    ['a pageTitle of 1 unit', { pageTitle: 'a' }, GOOD_HEADERS],
    ['a pageTitle of exactly 512 units', { pageTitle: 'a'.repeat(512) }, GOOD_HEADERS],
    ['a pageTitle of exactly 512 units made of two-unit characters', { pageTitle: emoji.repeat(256) }, GOOD_HEADERS],
    ['an Arabic pageTitle', { pageTitle: 'عنوان الصفحة' }, GOOD_HEADERS],
    ['candidates [] and cookies null (the only values of A3)', { candidates: [], cookies: null }, GOOD_HEADERS],
  ];

  it.each(ACCEPTED)('%s', async (_name, over, headers) => {
    const e = await setup();
    const reply = await post(e, HANDOFF, body(over));
    expect(reply.status, reply.text.slice(0, 200)).toBe(200);
    expect(e.calls).toHaveLength(1);
    expect(e.calls[0]?.url).toBe(body(over)['url']);
    expect(e.calls[0]?.headers).toStrictEqual(headers);
  });

  it('a referer with a double quote in its path is stored with %22 or refused, never with a raw quote', async () => {
    const e = await setup();
    const reply = await post(e, HANDOFF, body({ referer: `${HOST}/p"q` }));
    expect([200, 400]).toContain(reply.status);
    if (reply.status === 200) {
      expect(e.calls[0]?.headers.referer).not.toContain('"');
      expect(e.calls[0]?.headers.referer).toContain('%22');
    } else {
      expectError(reply, 400, 'bad_request');
    }
  });

  it('a referer with a query that holds a double quote is accepted and stored without it (the query is dropped)', async () => {
    const e = await setup();
    expect((await post(e, HANDOFF, body({ referer: `${HOST}/p?x="1"` }))).status).toBe(200);
    expect(e.calls[0]?.headers.referer).toBe(`${HOST}/p`);
  });

  it('the stored referer is always its own reduction: no query, no hash, no raw double quote, printable ASCII', async () => {
    for (const referer of [`${HOST}/a?b=c#d`, `${HOST}/a b`, `${HOST}/é`, `${HOST}/a|b[c]'d^e/f%41g`]) {
      const e = await setup();
      const reply = await post(e, HANDOFF, body({ referer }));
      expect(reply.status, referer).toBe(200);
      const sent = e.calls[0]?.headers.referer ?? '';
      expect(sent).toMatch(/^[\x21-\x7E]+$/u);
      expect(sent).not.toMatch(/[?#"]/u);
      await stopAll();
    }
  });

  it('a hand-off of 524 288 bytes passes the size check: it is a bad body (400), not too large (413)', async () => {
    const e = await setup();
    expect(Buffer.byteLength(padded(524_288))).toBe(524_288);
    expectError(await post(e, HANDOFF, padded(524_288)), 400, 'bad_request');
    expect(e.calls).toHaveLength(0);
  });

  it('524 289 bytes are 413 too_large (and the slot is not asked)', async () => {
    const e = await setup();
    expectError(await post(e, HANDOFF, '', asA(e), { contentLength: 524_289 }), 413, 'too_large');
    expect(e.calls).toHaveLength(0);
  });
});

describe('POST /v1/handoff: not_ready and busy (4.4, 4.6)', () => {
  afterEach(async () => {
    await stopAll();
  });

  it('no queue: 503 not_ready, the slot untouched (no probe, no window), and the same hand-off is accepted once there is a queue', async () => {
    const e = await setup({ hasQueue: false });
    expectError(await post(e, HANDOFF, GOOD), 503, 'not_ready');
    expectError(await post(e, HANDOFF, GOOD), 503, 'not_ready');
    expect(e.calls).toHaveLength(0);
    expect(e.shows.n).toBe(0);
    expect(e.slot.take()).toBeNull();
    e.flags.hasQueue = true;
    expect((await post(e, HANDOFF, GOOD)).status).toBe(200);
    expect(e.calls).toHaveLength(1);
  });

  it('slot in use: 429 busy, showWindow called once, no second probe, and the first hand-off goes on', async () => {
    const e = await setup();
    const first = await handoff(e);
    expectError(await post(e, HANDOFF, body({ url: `${HOST}/second` })), 429, 'busy');
    expect(e.shows.n).toBe(1);
    expect(e.calls).toHaveLength(1);
    const pending = json(await poll(e, first));
    expect(pending).toEqual({ state: 'pending' });
    await shownBy(e);
    expect(json(await poll(e, first))).toEqual({ state: 'done', outcome: 'opened', message: '' });
  });

  it('busy answers every pairing alike: another browser gets 429 busy too, and each answer shows the window once', async () => {
    const e = await setup();
    await handoff(e);
    expectError(await post(e, HANDOFF, GOOD, asOther(e)), 429, 'busy');
    expect(e.shows.n).toBe(1);
    expectError(await post(e, HANDOFF, GOOD, asA(e)), 429, 'busy');
    expect(e.shows.n).toBe(2);
  });

  it('busy is 429 busy, not rate_limited: the token is the one A1 gives for the slot', async () => {
    const e = await setup();
    await handoff(e);
    const reply = await post(e, HANDOFF, GOOD);
    expect(json(reply)['error']).toBe('busy');
  });

  it('the body is checked before the slot is asked: a bad body is 400 with no queue, and 400 with the slot in use (no window shown)', async () => {
    const e = await setup({ hasQueue: false });
    expectError(await post(e, HANDOFF, body({ extra: 1 })), 400, 'bad_request');
    e.flags.hasQueue = true;
    await handoff(e);
    const shownBefore = e.shows.n;
    expectError(await post(e, HANDOFF, body({ url: 'ftp://a.example/x' })), 400, 'bad_request');
    expect(e.shows.n).toBe(shownBefore);
    expect(e.calls).toHaveLength(1);
  });

  it('with no queue and a slot in use, a valid hand-off is 503 not_ready and the window is not shown', async () => {
    const e = await setup();
    await handoff(e);
    e.flags.hasQueue = false;
    expectError(await post(e, HANDOFF, GOOD), 503, 'not_ready');
    expect(e.shows.n).toBe(0);
  });

  it('after the slot ended, the same URL is a new hand-off (12: sent twice)', async () => {
    const e = await setup();
    await handoff(e);
    e.calls[0]?.reject(new ProbeError(appText('private')));
    await settle();
    const second = await handoff(e);
    expect(e.calls).toHaveLength(2);
    expect(json(await poll(e, second))).toEqual({ state: 'pending' });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// POST /v1/handoff/result

describe('POST /v1/handoff/result: the body, row by row, and the slot is never asked', () => {
  let e: Ep;
  beforeAll(async () => {
    e = await setup();
  });
  afterAll(async () => {
    await stopAll();
  });
  afterEach(() => {
    e.b.clock.advance(61_000);
  });

  const id22 = 'Ab3_-'.repeat(5).slice(0, 22);
  const idOfLength = (n: number): string => 'Ab3_-'.repeat(20).slice(0, n);

  const ROWS: [string, unknown][] = [
    ['requestId of 21 characters', { requestId: idOfLength(21) }],
    ['requestId of 23 characters', { requestId: idOfLength(23) }],
    ['requestId of 0 characters', { requestId: '' }],
    ['requestId of 43 characters (a token-sized value)', { requestId: idOfLength(43) }],
    ['requestId with a plus sign', { requestId: `${idOfLength(21)}+` }],
    ['requestId with a slash', { requestId: `${idOfLength(21)}/` }],
    ['requestId with padding', { requestId: `${idOfLength(21)}=` }],
    ['requestId with a space', { requestId: `${idOfLength(21)} ` }],
    ['requestId with a dot', { requestId: `${idOfLength(21)}.` }],
    ['requestId with a trailing newline', { requestId: `${idOfLength(22)}\n` }],
    ['requestId with a non-ASCII letter', { requestId: `${idOfLength(21)}é` }],
    ['requestId that is the marker', { requestId: M }],
    ['requestId that is a number', { requestId: 5 }],
    ['requestId that is null', { requestId: null }],
    ['requestId that is true', { requestId: true }],
    ['requestId that is an array holding a valid id', { requestId: [id22] }],
    ['requestId that is an object', { requestId: { requestId: id22 } }],
    ['no requestId key', {}],
    ['an extra key beside a valid requestId', { requestId: id22, extra: 1 }],
    ['an extra key that sorts before it', { aaa: 1, requestId: id22 }],
    ['the key in another case', { RequestId: id22 }],
    ['the handoff keys instead', body()],
    ['a body that is a JSON array', []],
    ['a body that is a JSON array holding the object', [{ requestId: id22 }]],
    ['a body that is null', 'null'],
    ['a body that is a string', `"${id22}"`],
  ];

  it.each(ROWS)('%s is 400 bad_request', async (_name, value) => {
    const reply = await post(e, RESULT, value);
    expectError(reply, 400, 'bad_request');
    expect(reply.text).not.toContain(M);
  });

  it('a body of exactly 65 536 bytes passes the size check (400, a bad body) and 65 537 bytes are 413 too_large', async () => {
    expectError(await post(e, RESULT, padded(65_536)), 400, 'bad_request');
    expectError(await post(e, RESULT, '', asA(e), { contentLength: 65_537 }), 413, 'too_large');
  });

  it('a valid requestId that was never issued is 404 unknown_request, whatever its 22 characters', async () => {
    for (const requestId of [id22, 'A'.repeat(22), '_'.repeat(22), '-'.repeat(22), '0'.repeat(22)]) {
      expectError(await poll(e, requestId), 404, 'unknown_request');
    }
  });

  it('none of those rows reached the slot', () => {
    expect(e.calls).toHaveLength(0);
    expect(e.shows.n).toBe(0);
  });
});

describe('POST /v1/handoff/result: pending, done, and the 404 cases', () => {
  afterEach(async () => {
    await stopAll();
  });

  it('is { state: "pending" } while the slot has the hand-off, exactly that key', async () => {
    const e = await setup();
    const requestId = await handoff(e);
    const reply = await poll(e, requestId);
    expect(reply.status).toBe(200);
    expect(json(reply)).toEqual({ state: 'pending' });
    expect(Object.keys(json(reply))).toEqual(['state']);
    await shownBy(e); // ready and shown
  });

  it('is still pending while the window has not acknowledged (ready) and at 9 999 ms', async () => {
    const e = await setup();
    const requestId = await handoff(e);
    e.calls[0]?.resolve(MEDIA);
    await settle();
    e.slotClock.advance(ACK_MS - 1);
    expect(json(await poll(e, requestId))).toEqual({ state: 'pending' });
  });

  /** Each outcome the slot gives in A3b, and the exact answer of the route. */
  const OUTCOMES: [string, (e: Ep) => Promise<void>, Record<string, unknown>][] = [
    ['opened', async (e) => void (await shownBy(e)), { state: 'done', outcome: 'opened', message: '' }],
    [
      'app_busy',
      async (e) => {
        e.calls[0]?.resolve(MEDIA);
        await settle();
        e.slot.declined(e.slot.take()?.handoffId ?? '');
      },
      { state: 'done', outcome: 'app_busy', message: '' },
    ],
    [
      'app_unresponsive',
      async (e) => {
        e.calls[0]?.resolve(MEDIA);
        await settle();
        e.slotClock.advance(ACK_MS);
      },
      { state: 'done', outcome: 'app_unresponsive', message: '' },
    ],
    [
      'protected',
      async (e) => {
        e.calls[0]?.reject(new ProbeError(appText('protected')));
        await settle();
      },
      { state: 'done', outcome: 'protected', message: '' },
    ],
    [
      'login_required',
      async (e) => {
        e.calls[0]?.reject(new ProbeError(appText('login required')));
        await settle();
      },
      { state: 'done', outcome: 'login_required', message: 'sign in needed' },
    ],
    [
      'probe_failed with a tool line (a clean reason): the fixed text (AM3-5, supersedes "a clean reason")',
      async (e) => {
        e.calls[0]?.reject(new ProbeError(toolReason('HTTP Error 404: Not Found')));
        await settle();
      },
      { state: 'done', outcome: 'probe_failed', message: UNREADABLE },
    ],
    [
      'probe_failed with an app reason: the reason (AM3-1)',
      async (e) => {
        e.calls[0]?.reject(new ProbeError(TIMED_OUT));
        await settle();
      },
      { state: 'done', outcome: 'probe_failed', message: TIMED_OUT },
    ],
    [
      'probe_failed with a reason that holds a link: the fixed text',
      async (e) => {
        e.calls[0]?.reject(new ProbeError(toolReason(`failed for ${GOOD.url}?token=1`)));
        await settle();
      },
      { state: 'done', outcome: 'probe_failed', message: UNREADABLE },
    ],
    [
      'probe_failed with a plain throw: the fixed text',
      async (e) => {
        e.calls[0]?.reject(new Error(`spawn failed for ${GOOD.url}`));
        await settle();
      },
      { state: 'done', outcome: 'probe_failed', message: UNREADABLE },
    ],
  ];

  it.each(OUTCOMES)('done: %s', async (_name, finish, expected) => {
    const e = await setup();
    const requestId = await handoff(e);
    await finish(e);
    const reply = await poll(e, requestId);
    expect(reply.status).toBe(200);
    expect(json(reply)).toEqual(expected);
    expect(Object.keys(json(reply)).sort()).toEqual(['message', 'outcome', 'state']);
    // Polling again gives the same answer (a done result is not consumed).
    expect(json(await poll(e, requestId))).toEqual(expected);
  });

  it('opened means the dialog was shown, not that a job was added: add or close the dialog and it stays opened (A3b↔A3c)', async () => {
    const e = await setup();
    const requestId = await handoff(e);
    const handoffId = await shownBy(e);
    expect(e.slot.close(handoffId)).toBe(true);
    expect(json(await poll(e, requestId))).toEqual({ state: 'done', outcome: 'opened', message: '' });
  });

  it('a done result is 200 at 329 999 ms after done and 404 unknown_request at 330 000 ms', async () => {
    const e = await setup();
    const requestId = await handoff(e);
    e.calls[0]?.reject(new ProbeError(appText('private')));
    await settle();
    e.slotClock.advance(RETAIN_MS - 1);
    expect(json(await poll(e, requestId))).toEqual({ state: 'done', outcome: 'probe_failed', message: 'private' });
    e.slotClock.advance(1);
    expectError(await poll(e, requestId), 404, 'unknown_request');
  });

  it('another pairing reads 404 unknown_request, pending or done, and the owner still reads its result', async () => {
    const e = await setup();
    const requestId = await handoff(e);
    expectError(await poll(e, requestId, asOther(e)), 404, 'unknown_request');
    expect(json(await poll(e, requestId))).toEqual({ state: 'pending' });
    e.calls[0]?.reject(new ProbeError(appText('protected')));
    await settle();
    expectError(await poll(e, requestId, asOther(e)), 404, 'unknown_request');
    expect(json(await poll(e, requestId))).toEqual({ state: 'done', outcome: 'protected', message: '' });
  });

  it('404 covers a requestId that never existed: the same answer as an expired one and another pairing\'s', async () => {
    const e = await setup();
    const requestId = await handoff(e);
    const never = await poll(e, 'N'.repeat(22));
    const other = await poll(e, requestId, asOther(e));
    expect(never.status).toBe(404);
    expect(other.status).toBe(404);
    expect(never.body).toBe(other.body);
  });

  it('the handoffId is not a requestId: polling with it is 404 unknown_request', async () => {
    const e = await setup();
    await handoff(e);
    e.calls[0]?.resolve(MEDIA);
    await settle();
    const offer = e.slot.take();
    expectError(await poll(e, offer?.handoffId), 404, 'unknown_request');
  });

  it('after quit, a result stays readable: app_unresponsive', async () => {
    const e = await setup();
    const requestId = await handoff(e);
    e.slot.quit();
    expect(json(await poll(e, requestId))).toEqual({ state: 'done', outcome: 'app_unresponsive', message: '' });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// Security (4.4, last bullet; 6): no request value in an error body, none in a result body except the X19 message of probe_failed.

describe('what the routes answer never holds a request value (6)', () => {
  afterEach(async () => {
    await stopAll();
  });

  const hostile = (over: Record<string, unknown> = {}): Record<string, unknown> =>
    body({
      url: `${HOST}/${M}?token=${M}`,
      referer: `${HOST}/${M}?token=${M}`,
      userAgent: `UA ${M}`,
      pageTitle: `Title ${M}`,
      ...over,
    });

  it('a 400 holds only the token, for a body that holds the marker in every field', async () => {
    const e = await setup();
    for (const over of [
      { extra: M },
      { url: `ftp://${M}/x` },
      { source: M },
      { source: 'button' },
      { referer: `ftp://${M}/x` },
      { userAgent: `${M}\r\nX: 1` },
      { pageTitle: `${M}${'t'.repeat(600)}` },
      { candidates: [{ url: `${HOST}/${M}` }] },
      { cookies: [{ name: M, value: M }] },
    ]) {
      const reply = await post(e, HANDOFF, hostile(over));
      expectError(reply, 400, 'bad_request');
      expect(reply.text, JSON.stringify(Object.keys(over))).not.toContain(M);
      e.b.clock.advance(61_000);
    }
  });

  it('a 503 and a 429 hold only the token', async () => {
    const e = await setup({ hasQueue: false });
    const notReady = await post(e, HANDOFF, hostile());
    expectError(notReady, 503, 'not_ready');
    expect(notReady.text).not.toContain(M);
    e.flags.hasQueue = true;
    expect((await post(e, HANDOFF, hostile())).status).toBe(200);
    const busy = await post(e, HANDOFF, hostile());
    expectError(busy, 429, 'busy');
    expect(busy.text).not.toContain(M);
  });

  it('a 404 and a 400 of the result route do not echo the requestId or any value', async () => {
    const e = await setup();
    const requestId = await handoff(e);
    const lost = await poll(e, 'L'.repeat(22));
    expectError(lost, 404, 'unknown_request');
    expect(lost.text).not.toContain('L'.repeat(22));
    const foreign = await poll(e, requestId, asOther(e));
    expectError(foreign, 404, 'unknown_request');
    expect(foreign.text).not.toContain(requestId);
    const bad = await post(e, RESULT, { requestId: M });
    expectError(bad, 400, 'bad_request');
    expect(bad.text).not.toContain(M);
  });

  it('the 200 of an accepted hand-off holds the requestId only, and no result body but probe_failed holds a request value', async () => {
    const e = await setup();
    const accepted = await post(e, HANDOFF, hostile());
    expect(accepted.status).toBe(200);
    expect(accepted.text).not.toContain(M);
    const requestId = String(json(accepted)['requestId']);
    const handoffId = await shownBy(e);
    const opened = await poll(e, requestId);
    expect(opened.text).not.toContain(M);
    expect(opened.text).not.toContain(handoffId); // neither id leaks to the other side
    expect(accepted.text).not.toContain(handoffId);
    expect(e.slot.take()).not.toBeNull();
    expect(JSON.stringify(e.slot.take())).not.toContain(requestId);
    e.slot.close(handoffId);
  });

  it.each<[string, unknown]>([
    ['protected', new ProbeError(appText('protected'))],
    ['login required', new ProbeError(appText('login required'))],
  ])('the result of a %s probe holds only its fixed message', async (_name, error) => {
    const e = await setup();
    const requestId = await handoff(e, hostile());
    e.calls[0]?.reject(error);
    await settle();
    const reply = await poll(e, requestId);
    expect(reply.text).not.toContain(M);
  });

  it('a probe_failed body holds only the X19 message: a reason with a link and the marker gives the fixed text', async () => {
    const e = await setup();
    const requestId = await handoff(e, hostile());
    e.calls[0]?.reject(new ProbeError(toolReason(`failed for ${hostile()['url'] as string}`)));
    await settle();
    const reply = await poll(e, requestId);
    expect(json(reply)).toEqual({ state: 'done', outcome: 'probe_failed', message: UNREADABLE });
    expect(reply.text).not.toContain(M);
  });

  it('a probe_failed body holds no path and no query either (AM2-1): a reason with a path, a query and the marker but no scheme gives the fixed text', async () => {
    const e = await setup();
    const requestId = await handoff(e, hostile());
    e.calls[0]?.reject(new ProbeError(toolReason(`failed for a.example/${M}?token=${M}`)));
    await settle();
    const reply = await poll(e, requestId);
    expect(json(reply)).toEqual({ state: 'done', outcome: 'probe_failed', message: UNREADABLE });
    expect(reply.text).not.toContain(M);
  });

  it('AM3-5 (supersedes the documented residual): a probe_failed body holds the fixed text for the tool\'s own words with a video id, and nothing of the request', async () => {
    const e = await setup();
    const requestId = await handoff(e, hostile());
    e.calls[0]?.reject(new ProbeError(toolReason('ERROR: [youtube] dQw4w9WgXcQ: Video unavailable')));
    await settle();
    const reply = await poll(e, requestId);
    expect(json(reply)).toEqual({ state: 'done', outcome: 'probe_failed', message: UNREADABLE });
    expect(reply.text).not.toContain(M);
  });

  it.each([
    ['a mailto link', 'mailto:reader@example.invalid'],
    ['a javascript link', 'javascript:void(0)'],
    ['a data link', 'data:,hello'],
    ['a drive-relative Windows path', 'C:report.txt'],
    ['a host and a port', 'a.example:8080'],
    ['an address', 'user@a.example'],
    ['a host name', 'a.example'],
    ['a clean tool line', 'HTTP Error 404: Not Found'],
    ['Arabic text', 'متصفح'],
  ])('AM3-1: a probe_failed body for the tool text (%s) holds the fixed text and nothing of the request', async (_name, text) => {
    const e = await setup();
    const requestId = await handoff(e, hostile());
    e.calls[0]?.reject(new ProbeError(toolReason(text)));
    await settle();
    const reply = await poll(e, requestId);
    expect(json(reply)).toEqual({ state: 'done', outcome: 'probe_failed', message: UNREADABLE });
    expect(reply.text).not.toContain(M);
  });

  // Each text is read from its export; a thunk, so a missing export fails its own case and not the whole file.
  it.each<[string, () => AppReason]>([
    ['UNREACHABLE', () => UNREACHABLE],
    ['WEB_PAGE', () => WEB_PAGE],
    ['GENERIC_FAILURE', () => GENERIC_FAILURE],
    ['serverAnswered(404)', () => serverAnswered(404)],
    ['RULE_REASONS[2] (past protected and login required)', () => appText([...RULE_REASONS][2] as string)],
    ['RULE_REASONS[6]', () => appText([...RULE_REASONS][6] as string)],
  ])('AM3-1: a probe_failed body for the app reason %s holds the reason, and nothing of the request', async (_name, text) => {
    const e = await setup();
    const requestId = await handoff(e, hostile());
    e.calls[0]?.reject(new ProbeError(text()));
    await settle();
    const reply = await poll(e, requestId);
    expect(json(reply)).toEqual({ state: 'done', outcome: 'probe_failed', message: text() });
    expect(text()).not.toBe(UNREADABLE);
    expect(reply.text).not.toContain(M);
  });

  it('the slot got the values it needs (the check above is not satisfied by a route that drops them)', async () => {
    const e = await setup();
    await handoff(e, hostile());
    expect(e.calls[0]?.url).toBe(`${HOST}/${M}?token=${M}`);
    expect(e.calls[0]?.headers).toStrictEqual({ referer: `${HOST}/${M}`, userAgent: `UA ${M}` });
  });
});

describe('Y27 button candidates on the wire', () => {
  let e: Ep;
  beforeAll(async () => { e = await setup(); });
  afterAll(stopAll);
  afterEach(() => { e.b.clock.advance(61000); });
  const entry: Candidate = { url: `${HOST}/${M}`, kind: 'file', referer: null, contentType: null, size: null };
  const keys = ['url', 'kind', 'referer', 'contentType', 'size'] as const satisfies readonly (keyof Candidate)[];
  const allFields: Exclude<keyof Candidate, typeof keys[number]> extends never ? true : false = true;
  const sendCandidates = (list: unknown, over: Record<string, unknown> = {}) =>
    post(e, HANDOFF, body({ source: 'button', referer: null, candidates: list, ...over }));
  // Non-ASCII in the path expands during reduction. The raw input stays under the cap.
  const wideRef = 'https://a.example/' + 'é'.repeat(300);
  const refAtLimit = wideRef + 'x'.repeat(2048 - new URL(wideRef).href.length);
  const wideUrl = HOST + '/' + emoji.repeat(4000);
  const urlAtLimit = wideUrl.padEnd(8192, 'a');
  const fields: [keyof Candidate, unknown[]][] = [
    ['url', ['', ' ', 'broken', urlOfUnits(8193), urlAtLimit + 'a', 'ftp://a.example/', 'blob:https://a.example/v', 'https://user@a.example/', 'https://:pw@a.example/', null, false, 1, {}]],
    ['kind', [null, false, 3, {}, '', 'HLS', 'video']],
    ['referer', ['', '/relative', 'file:///movie', 'https://u@a.example/', 'https://:pw@a.example/', urlOfUnits(2049), refAtLimit + 'x', `${HOST}/${'é'.repeat(500)}`, 1, false, {}]],
    ['contentType', ['', 'a'.repeat(256), 'a\x1fb', 'a\x7fb', 'ó', 1, false, {}]],
    ['size', [-1, 1.5, 2 ** 53, '0', false, {}]],
  ];
  const invalid: [string, unknown][] = [
    ...[null, false, 0, '', { length: 1 }].map((v): [string, unknown] => ['non-array ' + JSON.stringify(v), v]),
    ...[null, [], '', 7].map((v): [string, unknown] => ['non-object entry ' + JSON.stringify(v), [entry, v]]),
    ...keys.map((key): [string, unknown] => [`missing ${key}`, [Object.fromEntries(Object.entries(entry).filter(([k]) => k !== key))]]),
    ['extra key', [{ ...entry, unexpected: M }]], ['21 valid entries', Array<Candidate>(21).fill(entry)],
    ...fields.flatMap(([key, values]) => values.map((v, i): [string, unknown] => [`invalid ${key} ${i}`, [entry, { ...entry, [key]: v }]])),
    ...['url', 'referer', 'contentType'].flatMap((key) => ['\0', '\t', '\n', '\r', '\x1f', '\x7f'].map((ch): [string, unknown] =>
      [`${key} with control ${ch.charCodeAt(0)} at end`, [{ ...entry, [key]: `${HOST}/${M}${ch}` }]])),
  ];
  it.each(invalid)('refuses %s without calling the slot or echoing input', async (_name, value) => {
    const previous = e.calls.length;
    expectError(await sendCandidates(value), 400, 'bad_request');
    expect(e.calls).toHaveLength(previous);
  });
  it.each<[string, Record<string, unknown>]>([
    ['menu with one', { source: 'menu' }], ['button with top-level Referer', { referer: HOST }], ['cookies present', { cookies: [] }],
  ])('keeps the %s refusal with an otherwise legal candidate', async (_name, over) => {
    const previous = e.calls.length;
    expectError(await sendCandidates([entry], over), 400, 'bad_request');
    expect(e.calls).toHaveLength(previous);
  });
  it('review-1 #19: a real selected stream reaches the slot over HTTP with five fields and a reduced Referer', async () => {
    const tabUrl = HOST + '/watch?q=private#section';
    const observed = {
      url: HOST + '/video.mpd?version=2', kind: 'dash' as const, contentType: 'application/dash+xml', size: 1024,
      refererSeen: false, referer: null, frameId: 0, documentId: 'top',
    };
    const stored = change(null, { type: 'add', entry: observed }, 10);
    const list = select(stored, { frameId: 0, documentId: 'top', tabUrl }, 11);
    const built = buildHandoff({ source: 'button', tabUrl, tabTitle: 'Video' }, GOOD.userAgent, list);
    if (!built.ok) throw new Error('expected a button hand-off');
    const before = e.calls.length;
    try {
      const reply = await post(e, HANDOFF, built.handoff);
      expect(reply.status).toBe(200);
      expect(e.calls).toHaveLength(before + 1);
      expect(e.calls[before]?.h.candidates).toStrictEqual([{
        url: observed.url, kind: 'dash', referer: HOST + '/watch', contentType: 'application/dash+xml', size: 1024,
      }]);
    } finally {
      e.slot.quit();
    }
  });

  const largest: Candidate = { url: urlOfUnits(8192), kind: 'dash', referer: urlOfUnits(2048), contentType: 'a'.repeat(255), size: Number.MAX_SAFE_INTEGER };
  const inputs: [string, Candidate[]][] = [
    ['empty', []], ['one', [entry]], ['twenty, including duplicates', Array<Candidate>(20).fill(entry)],
    ['reduced Referer at 2048', [{ ...entry, referer: refAtLimit }]],
    ['8192 UTF-16 URL units including surrogate pairs', [{ ...entry, url: urlAtLimit }]],
    ['maxima', [largest]], ['minima', [{ ...entry, url: 'http://a', referer: HOST, contentType: ' ', size: 0 }]],
    ['private host', [{ ...entry, url: 'http://192.168.0.1/media' }]],
    ['all kinds, per-entry Referer reduction, wire order', [
      { ...entry, kind: 'dash', referer: `${HOST}/one?q=first`, contentType: '~' },
      { ...entry, kind: 'file', referer: null }, { ...entry, kind: 'hls', referer: `${HOST}/two?q=second#fragment` },
    ]],
  ];
  it.each(inputs)('passes %s to the slot', async (_name, list) => {
    expect(allFields).toBe(true);
    const before = e.calls.length;
    const reply = await sendCandidates(list);
    expect(reply.status).toBe(200);
    expect(json(reply)).toStrictEqual({ requestId: expect.stringMatching(REQUEST_ID_RE) });
    expect(e.calls).toHaveLength(before + 1);
    const expected = list.map((c) => {
      const ref = c.referer === null ? null : new URL(c.referer);
      return { ...c, referer: ref && ref.origin + ref.pathname };
    });
    expect(e.calls.at(-1)?.h.candidates).toStrictEqual(expected);
    e.slot.quit();
  });
});
