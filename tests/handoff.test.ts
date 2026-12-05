import { cookie } from './logins/fixtures';
import { PLAYLIST_SIGN_IN } from '../src/main/appReason';
// A3 Task T5 (plan 4.2, 4.6, 6, 11, 12): the hand-off slot of src/main/handoff.ts, driven by an injected clock, timers, ids and
// resolver. No Electron import: the spec runs in plain Node, with no real wait (the clock is tests/server/fakes.ts FakeClock).
//
// Enumeration (N1, 4.2):
//   members of the slot (ten): accept, result, take, shown, declined, close, peek, added, windowGone, quit. There is no hide
//   method (4.6: "Hide keeps the slot": hiding the window is no event).
//   states: probing, ready, shown. The columns of the state table are these three plus "no slot, or another id"; "another id" is
//   a never-issued id, the other kind of id (the wire requestId), the empty string, a near miss, and the id of an ended slot.
//   events (rows): probe usable, probe fails, shown(id), declined(id), ack deadline, peek(id), added(id), close(id), windowGone(),
//   quit(). CELLS below holds every cell; each "n/a" cell of the plan is pinned as "nothing happens" where it can be observed.
//   ways out of a slot, each leaving a `done` result: probe fails, declined, ack deadline, windowGone, quit, added, close.
//   outcomes A3b produces: opened, app_busy, app_unresponsive, protected, login_required, probe_failed (no_video, login_expired
//   belong to A4 and A6).
//   unit caps: MESSAGE_MAX 300 UTF-16 units (X19); 64 result entries (X7); ack 10 000 ms (X4); retention 330 000 ms (X7).
//
// TEST CONTRACT. The plan names the signatures (4.2) but not every shape; the specs fix these, the implementation matches them:
//   src/main/handoff.ts  createHandoff(deps) exactly as 4.2 writes it. `accept(h, pairingId)` takes a `Handoff` (src/shared/
//                        protocol.ts) whose Referers are already reduced by the route. A4 calls resolve(h, signal)
//                        synchronously inside accept, with one signal per hand-off. `randomId()` is called for the two ids
//                        (requestId, handoffId) in an order the specs do not fix. take() gives { handoffId, url, probe }.
//
// AMENDMENT 2 (docs/plans/2026-11-25-phase2-a3-amendment-2.md, AM2-1 to AM2-3). Its rule, that a reason holding `://`, `/`, `\`, `?`, `#`, `&`, `=` or `%`
// gives UNREADABLE, is still true, but amendment 3 below supersedes it: only an app reason passes. What it added stays and still gives UNREADABLE: each
// of the seven characters at the start, the middle and the end of a reason; at 299, 300 and 301 units a reason with one of them; the four AM2-3 cases
// (`a:/b`, `a.example/x?token=1`, `a//b`, `http:/x`); and the answer for a reason does not depend on the calls before it, which now asks the question of an
// app reason (UNREACHABLE) and not of a host name.
//
// AMENDMENT 3 (docs/plans/2026-11-25-phase2-a3-amendment-3.md, AM3-1 to AM3-5; it wins over the frozen plan's X19, 6 and T5, and over amendment 2).
// The X19 block holds the rule: the probe_failed message is the reason only when isAppReason(reason) is true (src/main/appReason.ts, re-exported by
// src/main/probe.ts; tested directly in tests/appReason.test.ts); otherwise it is UNREADABLE. An app reason is one of the AM3-2 texts:
// RULE_REASONS, GENERIC_FAILURE, STOPPED_EARLY, UNREADABLE, TIMED_OUT, NOT_INSTALLED, UNREACHABLE, WEB_PAGE, and `server answered N` for N from 100 to
// 999 (serverAnswered); PROTECTED and LOGIN_REQUIRED are RULE_REASONS rows that X3 maps to their own outcomes before X19. Every app text is read here
// from its export, never from a copy or from the source text. The checks in front of the allowlist (length, control, bidi, `://`, the seven characters)
// are not observable by behaviour: their cases stay and give UNREADABLE.
//   added:      the nested block "every app reason passes unchanged": each app text passes through the slot unchanged; protected and login
//               required keep their own outcome (X3 regression, read from PROTECTED and LOGIN_REQUIRED); an app text with one character added, before or
//               after, two app texts joined, and a malformed or out-of-range status give UNREADABLE; a tool `ERROR:` line whose text equals an app
//               reason (`ERROR: download failed`, through the real classifyError) passes, the accepted exception; classifyError's other result
//               (the last `ERROR:` line, a link, a 200-unit line with the ellipsis) gives UNREADABLE; a non-ProbeError that carries a `reason` gives UNREADABLE.
//   superseded: each of these gave the reason back under amendment 2 and now gives UNREADABLE (it is not an app reason), AM3-5:
//               1. "passes a clean reason as it is" (`HTTP Error 404: Not Found`, `ERROR: [youtube] abc: Video unavailable`);
//               2. "MESSAGE_MAX is 300 units here": a 299- or 300-unit string no longer passes (the length is not how a reason passes);
//               3. "counts UTF-16 units": 150 emoji (300 units) no longer pass;
//               4. "passes characters next to the bidi and control ranges, and Arabic letters";
//               5. "AM2 acceptance: a clean reason, a colon alone, a host name, a video id with - and _, and Arabic text pass unchanged";
//               6. "AM2-1: every printable ASCII character that is not one of the seven passes" (the 88 characters);
//               7. "keeps what is not a link: a host name and a video id" (the A3-Q17 residual is withdrawn);
//               8. the nested block "every fixed reason text of the app passes X19 unchanged": rewritten on the exports; the scan of src/main/probe.ts and
//                  parse.ts is gone, and the trigger lines for RULES moved to tests/appReason.test.ts;
//               9. the ProbeError table row with the reason '' (the message was ''; it is UNREADABLE: '' is not an app reason);
//               10. "only the exact reason counts as protected or login required" (seven rows: `Protected`, `protected `, `not protected`, ...): each is still a
//                  probe_failed, with UNREADABLE instead of its own text;
//               11. the cap case with the reasons `reason 0` to `reason 64`: the last message is UNREADABLE;
//               12. "AM2-1 at the boundary", its last assertions: 299 and 300 clean units, and 149 emoji and `ab` (300 units), passed; each gives UNREADABLE;
//               13. "AM2-1: the answer for a reason does not depend on the calls before it": its `a.example` assertion passed; it asks UNREACHABLE instead.
//   unchanged:  the `://` cases, the control, bidi and seven-character cases, the AM2-3 cases, the non-string and request-value cases, X3's two own
//               outcomes, a throw that is not a ProbeError, and every case outside the X19 block.
//
// AMENDMENT 5 (docs/plans/2026-11-29-phase2-a3-amendment-5.md, section 3). The texts live in src/main/appReason.ts as the branded type AppReason;
// `new ProbeError(x)` takes an AppReason or a ToolReason, so `tsc` checks every construction (AM5-7), and tests/guards/appReasonBrand.test.ts
// replaces the old hand-written guard. This spec builds each ProbeError from an exported constant or appText (tests/helpers.ts) for an app text,
// and through toolReason for a tool, attacker or non-string value (`toolReason(reason as string)`). messageFor injects any value as a tool text;
// appMessageFor takes an AppReason. A table that mixes both kinds carries the kind in its value. No expectation changed.
import { createResolver } from '../src/main/fallback';
import { controlledResolver, type ResolutionCall as Call } from './handoffResolver';
import { describe, expect, it } from 'vitest';
import { toolReason, type AppReason, type ToolReason } from '../src/main/appReason';
import { createHandoff } from '../src/main/handoff';
import { InvalidUrl, NOT_INSTALLED, ProbeError, serverAnswered, STOPPED_EARLY, TIMED_OUT, UNREACHABLE, UNREADABLE, WEB_PAGE } from '../src/main/probe';
import { classifyError, GENERIC_FAILURE, LOGIN_REQUIRED, PROTECTED, RULE_REASONS } from '../src/main/ytdlp/parse';
import { BIDI, MESSAGE_MAX, type Handoff, type HandoffResult, type Outcome } from '../src/shared/protocol';
import type { HandoffOffer, ProbeResult } from '../src/shared/types';
import { appText } from './helpers';
import { FakeClock } from './server/fakes';

type Slot = ReturnType<typeof createHandoff>;

const PAIRING = 'P'.repeat(22);
const OTHER_PAIRING = 'Q'.repeat(22);
/** An id the slot never issued. */
const STRANGER = 'S'.repeat(22);
const ACK_MS = 10_000;
const RETAIN_MS = 330_000;
const MAX_ENTRIES = 64;
const START = 1_000_000;

const MEDIA: ProbeResult = { kind: 'media', title: 'Talk', thumbnail: null, heights: [1080, 720] };
const FILE: ProbeResult = { kind: 'file', fileName: 'report.pdf', size: 10, resumable: true };
const LIST: ProbeResult = {
  kind: 'playlist',
  title: 'Course',
  entries: [
    { index: 1, url: 'https://a.example/v/1', title: 'One', unavailable: false, reason: null },
    { index: 2, url: 'https://a.example/v/2', title: 'Two', unavailable: false, reason: null },
  ],
};

const hand = (over: Partial<Handoff> = {}): Handoff => ({
  source: 'menu',
  url: 'https://a.example/watch?v=1',
  pageTitle: 'A video',
  referer: 'https://a.example/page',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Test/1.0',
  candidates: [],
  cookies: null,
  ...over,
});
const H = hand();

const pendingResult: HandoffResult = { state: 'pending' };
const doneResult = (outcome: Outcome, message = ''): HandoffResult => ({ state: 'done', outcome, message });

/** 22 base64url characters, like the real random id. */
const idOf = (n: number): string => `I${String(n).padStart(21, '0')}`;


interface Rig {
  slot: Slot;
  clock: FakeClock;
  /** Every probe the slot started, in order; the spec settles it by hand. */
  calls: Call[];
  last(): Call;
  /** showWindow and notify, in the order they ran. */
  events: string[];
  count(name: 'showWindow' | 'notify'): number;
  /** Every id deps.randomId gave out, in order. */
  issued: string[];
  /** What slot.take() gave at the moment notify ran. */
  seenAtNotify: (HandoffOffer | null)[];
  flags: { hasQueue: boolean };
}

function makeRig(over: { hasQueue?: boolean; notify?: () => void; probe?: Parameters<typeof createResolver>[0]['probe'] } = {}): Rig {
  const clock = new FakeClock(START);
  const calls: Call[] = [];
  const events: string[] = [];
  const issued: string[] = [];
  const seenAtNotify: (HandoffOffer | null)[] = [];
  const flags = { hasQueue: over.hasQueue ?? true };
  let n = 0;
  /** notify reads the slot that is built from the same deps. */
  const built: { slot: Slot | null } = { slot: null };
  const slot = createHandoff({
    resolve: over.probe ? createResolver({ probe: over.probe, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer }) : controlledResolver(calls),
    hasQueue: () => flags.hasQueue,
    showWindow: () => void events.push('showWindow'),
    notify: () => {
      events.push('notify');
      seenAtNotify.push(built.slot?.take() ?? null);
      over.notify?.();
    },
    randomId: () => {
      n += 1;
      const id = idOf(n);
      issued.push(id);
      return id;
    },
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  built.slot = slot;
  return {
    slot,
    clock,
    calls,
    last: () => {
      const c = calls.at(-1);
      if (!c) throw new Error('the slot has started no probe');
      return c;
    },
    events,
    count: (name) => events.filter((e) => e === name).length,
    issued,
    seenAtNotify,
    flags,
  };
}

/** Lets the slot's promise handlers run. */
const settle = (): Promise<void> => new Promise((r) => setImmediate(r));

function accept(r: Rig, h: Handoff = hand(), pairing = PAIRING): string {
  const res = r.slot.accept(h, pairing);
  if (!res.ok) throw new Error(`accept was refused: ${res.error}`);
  return res.requestId;
}

/** Accepts, lets the probe give `probe`, and returns both ids; the slot is `ready`. */
async function toReady(r: Rig, h: Handoff = hand(), probe: ProbeResult = MEDIA): Promise<{ requestId: string; handoffId: string }> {
  const requestId = accept(r, h);
  r.last().resolve(probe);
  await settle();
  const offer = r.slot.take();
  if (offer === null) throw new Error('the slot is not ready');
  return { requestId, handoffId: offer.handoffId };
}

async function toShown(r: Rig, h: Handoff = hand(), probe: ProbeResult = MEDIA): Promise<{ requestId: string; handoffId: string }> {
  const ids = await toReady(r, h, probe);
  expect(r.slot.shown(ids.handoffId)).toBe(true);
  return ids;
}

/** Accepts, and lets the probe fail with `e`; the slot is cleared. */
async function failWith(r: Rig, e: unknown, h: Handoff = hand()): Promise<string> {
  const requestId = accept(r, h);
  r.last().reject(e);
  await settle();
  return requestId;
}

const resultOf = (r: Rig, requestId: string, pairing = PAIRING): HandoffResult | null => r.slot.result(requestId, pairing);

// ---------------------------------------------------------------------------------------------------------------------------

describe('the slot object', () => {
  it('has exactly the ten members of 4.2, and no hide method (4.6: hiding the window is no event)', () => {
    const { slot } = makeRig();
    expect(Object.keys(slot).sort()).toEqual(['accept', 'added', 'close', 'declined', 'peek', 'quit', 'result', 'shown', 'take', 'windowGone'].sort());
    for (const name of Object.keys(slot)) expect(typeof (slot as unknown as Record<string, unknown>)[name], name).toBe('function');
  });

  it('accept never awaits: it answers a plain object, and the probe has started when it returns (X1)', () => {
    const r = makeRig();
    const res = r.slot.accept(H, PAIRING);
    expect(typeof (res as { then?: unknown }).then).toBe('undefined');
    expect(res.ok).toBe(true);
    expect(r.calls).toHaveLength(1);
  });

  it('windowGone and quit answer nothing, not a promise', () => {
    const r = makeRig();
    expect(r.slot.windowGone()).toBeUndefined();
    expect(r.slot.quit()).toBeUndefined();
  });

  it('answers ok with exactly { ok, requestId }', () => {
    const res = makeRig().slot.accept(H, PAIRING);
    expect(res).toEqual({ ok: true, requestId: expect.any(String) as string });
    expect(Object.keys(res).sort()).toEqual(['ok', 'requestId']);
  });
});

describe('accept (X1)', () => {
  it('starts the resolver with the complete hand-off and a live signal', () => {
    const r = makeRig();
    const h = hand({ url: 'https://a.example/x', referer: 'https://a.example/p', userAgent: 'UA/1' });
    accept(r, h);
    expect(r.last().h).toStrictEqual(h);
    expect(r.calls).toHaveLength(1);
    expect(r.last().url).toBe('https://a.example/x');
    expect(r.last().headers).toStrictEqual({ referer: 'https://a.example/p', userAgent: 'UA/1' });
    expect(r.last().signal.aborted).toBe(false);
    expect(r.events).toEqual([]);
  });

  it('passes the button hand-off with null Referer and User-Agent', () => {
    const r = makeRig();
    accept(r, hand({ source: 'button', referer: null, userAgent: null }));
    expect(r.last().h).toMatchObject({ source: 'button', referer: null, userAgent: null });
  });

  it('gives a pending result for the requestId at once, and nothing for the pairing of another', () => {
    const r = makeRig();
    const rid = accept(r);
    expect(resultOf(r, rid)).toStrictEqual(pendingResult);
    expect(resultOf(r, rid, OTHER_PAIRING)).toBeNull();
  });

  it('is not_ready when hasQueue() is false: no probe, no showWindow, no timer, and the slot stays free', () => {
    const r = makeRig({ hasQueue: false });
    expect(r.slot.accept(H, PAIRING)).toEqual({ ok: false, error: 'not_ready' });
    expect(r.calls).toHaveLength(0);
    expect(r.count('showWindow')).toBe(0);
    expect(r.clock.pending()).toEqual([]);
    expect(r.slot.take()).toBeNull();
    r.flags.hasQueue = true;
    expect(r.slot.accept(H, PAIRING).ok).toBe(true);
  });

  it('checks the queue first: with a slot in use and no queue the answer is not_ready and the window is not shown', () => {
    const r = makeRig();
    accept(r);
    r.flags.hasQueue = false;
    expect(r.slot.accept(H, PAIRING)).toEqual({ ok: false, error: 'not_ready' });
    expect(r.count('showWindow')).toBe(0);
    expect(r.calls).toHaveLength(1);
  });

  it('makes no result entry for a not_ready or a busy answer (70 of each leave the older done entries readable)', async () => {
    const r = makeRig();
    const ids = [await failWith(r, new ProbeError(appText('private')))];
    r.flags.hasQueue = false;
    for (let i = 0; i < 70; i += 1) expect(r.slot.accept(H, PAIRING)).toEqual({ ok: false, error: 'not_ready' });
    r.flags.hasQueue = true;
    for (let i = 0; i < MAX_ENTRIES - 1; i += 1) ids.push(await failWith(r, new ProbeError(appText('private'))));
    // 64 done entries now. A not_ready answer that made an entry would already have dropped the first.
    expect(ids).toHaveLength(MAX_ENTRIES);
    for (const id of ids) expect(resultOf(r, id)?.state, id).toBe('done');
    const open = accept(r);
    expect(resultOf(r, ids[0] as string)).toBeNull(); // the 65th entry is the pending one just made
    for (let i = 0; i < 70; i += 1) expect(r.slot.accept(H, PAIRING)).toEqual({ ok: false, error: 'busy' });
    // A busy answer that made an entry would have dropped more of the oldest ones.
    for (const id of ids.slice(1)) expect(resultOf(r, id)?.state, id).toBe('done');
    expect(resultOf(r, open)).toStrictEqual(pendingResult);
  });

  it.each([
    ['probing', async (r: Rig) => void accept(r)],
    ['ready', async (r: Rig) => void (await toReady(r))],
    ['shown', async (r: Rig) => void (await toShown(r))],
  ])('is busy with a slot %s, and shows the window once (and starts no second probe)', async (_name, setup) => {
    const r = makeRig();
    await setup(r);
    const shownBefore = r.count('showWindow');
    const probesBefore = r.calls.length;
    expect(r.slot.accept(hand({ url: 'https://other.example/y' }), PAIRING)).toEqual({ ok: false, error: 'busy' });
    expect(r.count('showWindow')).toBe(shownBefore + 1);
    expect(r.calls).toHaveLength(probesBefore);
    expect(r.slot.accept(hand(), OTHER_PAIRING)).toEqual({ ok: false, error: 'busy' }); // the slot is single across pairings
    expect(r.count('showWindow')).toBe(shownBefore + 2);
  });

  it('leaves the first hand-off as it was after a busy answer', async () => {
    const r = makeRig();
    const { requestId, handoffId } = await toReady(r);
    const offer = r.slot.take();
    r.slot.accept(hand({ url: 'https://other.example/y' }), PAIRING);
    expect(r.slot.take()).toBe(offer);
    expect(resultOf(r, requestId)).toStrictEqual(pendingResult);
    expect(r.slot.shown(handoffId)).toBe(true);
  });

  it('reads hasQueue only at accept: a queue that goes while the probe runs does not stop the slot (4.3)', async () => {
    const r = makeRig();
    accept(r);
    r.flags.hasQueue = false;
    r.last().resolve(MEDIA);
    await settle();
    expect(r.slot.take()).not.toBeNull();
    expect(r.count('showWindow')).toBe(1);
  });
});

describe('the two ids (X2)', () => {
  it('takes the requestId and the handoffId from randomId: two different values, never the same one twice', async () => {
    const r = makeRig();
    const { requestId, handoffId } = await toReady(r);
    expect(requestId).not.toBe(handoffId);
    expect(r.issued).toContain(requestId);
    expect(r.issued).toContain(handoffId);
    expect(requestId).toMatch(/^[A-Za-z0-9_-]{22}$/u);
    expect(handoffId).toMatch(/^[A-Za-z0-9_-]{22}$/u);
  });

  it('shows neither id to the other side: no wire answer holds the handoffId, no offer holds the requestId', async () => {
    const r = makeRig();
    const res = r.slot.accept(H, PAIRING);
    r.last().resolve(MEDIA);
    await settle();
    const offer = r.slot.take();
    if (!res.ok || offer === null) throw new Error('not ready');
    expect(JSON.stringify(res)).not.toContain(offer.handoffId);
    expect(JSON.stringify(offer)).not.toContain(res.requestId);
    expect(JSON.stringify(resultOf(r, res.requestId))).not.toContain(offer.handoffId);
    r.slot.shown(offer.handoffId);
    expect(JSON.stringify(resultOf(r, res.requestId))).not.toContain(offer.handoffId);
    expect(JSON.stringify(r.slot.peek(offer.handoffId))).not.toContain(res.requestId);
  });

  it('does not treat one id as the other: the requestId opens nothing on the window side, the handoffId reads nothing on the wire side', async () => {
    const r = makeRig();
    const { requestId, handoffId } = await toReady(r);
    for (const act of [r.slot.shown, r.slot.declined, r.slot.close, r.slot.added]) expect(act(requestId)).toBe(false);
    expect(r.slot.peek(requestId)).toBeNull();
    expect(resultOf(r, handoffId)).toBeNull();
    // Nothing changed by those calls.
    expect(resultOf(r, requestId)).toStrictEqual(pendingResult);
    expect(r.slot.shown(handoffId)).toBe(true);
  });

  it('gives each hand-off its own ids: a new hand-off after an ended one has new ids, and the old handoffId does nothing to it', async () => {
    const r = makeRig();
    const a = await toReady(r);
    expect(r.slot.declined(a.handoffId)).toBe(true);
    const b = await toReady(r);
    expect(b.handoffId).not.toBe(a.handoffId);
    expect(b.requestId).not.toBe(a.requestId);
    expect(r.slot.shown(a.handoffId)).toBe(false);
    expect(r.slot.declined(a.handoffId)).toBe(false);
    expect(r.slot.peek(a.handoffId)).toBeNull();
    expect(resultOf(r, b.requestId)).toStrictEqual(pendingResult);
    expect(r.slot.shown(b.handoffId)).toBe(true);
  });
});

describe('the end of the probe (X3)', () => {
  it.each<[string, ProbeResult]>([
    ['a media probe', MEDIA],
    ['a playlist probe', LIST],
    ['a file probe', FILE],
  ])('%s makes the slot ready: showWindow, notify, the offer, and one ack timer of 10 000 ms', async (_name, probe) => {
    const r = makeRig();
    const requestId = accept(r);
    expect(r.clock.pending()).toEqual([]); // no timer while probing
    r.last().resolve(probe);
    await settle();
    expect(r.events).toEqual(['showWindow', 'notify']);
    expect(r.clock.pending()).toEqual([ACK_MS]);
    expect(r.slot.take()).toEqual({ handoffId: expect.any(String) as string, url: H.url, probe });
    expect(resultOf(r, requestId)).toStrictEqual(pendingResult);
  });

  it('is already ready when notify runs, so a renderer that takes on the event finds the offer', async () => {
    const r = makeRig();
    await toReady(r);
    expect(r.seenAtNotify).toHaveLength(1);
    expect(r.seenAtNotify[0]).not.toBeNull();
    expect(r.seenAtNotify[0]).toBe(r.slot.take());
  });

  it('starts the ack timer at ready, not at accept: a probe that takes 20 000 ms still leaves 10 000 ms to acknowledge', async () => {
    const r = makeRig();
    const requestId = accept(r);
    r.clock.advance(20_000);
    expect(resultOf(r, requestId)).toStrictEqual(pendingResult);
    r.last().resolve(MEDIA);
    await settle();
    r.clock.advance(ACK_MS - 1);
    expect(resultOf(r, requestId)).toStrictEqual(pendingResult);
    const offer = r.slot.take();
    expect(offer).not.toBeNull();
    expect(r.slot.shown((offer as HandoffOffer).handoffId)).toBe(true);
  });

  // Amendment 5: each reason carries its kind, an app text (appText, a constant) or a tool text (toolReason).
  it.each<{ reason: AppReason | ToolReason; outcome: Outcome; message: string }>([
    { reason: appText('protected'), outcome: 'protected', message: '' },
    { reason: appText('login required'), outcome: 'login_required', message: 'sign in needed' },
    { reason: appText('private'), outcome: 'probe_failed', message: 'private' },
    { reason: appText('removed'), outcome: 'probe_failed', message: 'removed' },
    { reason: appText('unavailable in region'), outcome: 'probe_failed', message: 'unavailable in region' },
    { reason: appText('timed out reading the link'), outcome: 'probe_failed', message: 'timed out reading the link' },
    { reason: appText('yt-dlp is not installed'), outcome: 'probe_failed', message: 'yt-dlp is not installed' },
    { reason: appText('yt-dlp stopped before it could read the link. Try again.'), outcome: 'probe_failed', message: 'yt-dlp stopped before it could read the link. Try again.' },
    { reason: appText('this link is a web page, not a file'), outcome: 'probe_failed', message: 'this link is a web page, not a file' },
    { reason: UNREADABLE, outcome: 'probe_failed', message: UNREADABLE },
    { reason: appText('download failed'), outcome: 'probe_failed', message: 'download failed' },
    { reason: toolReason(''), outcome: 'probe_failed', message: UNREADABLE }, // AM3-5 (supersedes "passed on as it is", X19, 4.6): an empty reason is not "protected" and is not an app reason
  ])('a ProbeError with the reason "$reason" gives $outcome: the slot is cleared, the window is not shown, no ack timer', async ({ reason, outcome, message }) => {
    const r = makeRig();
    const requestId = await failWith(r, new ProbeError(reason));
    expect(resultOf(r, requestId)).toStrictEqual(doneResult(outcome, message));
    expect(r.events).toEqual([]);
    expect(r.clock.pending()).toEqual([]);
    expect(r.slot.take()).toBeNull();
    expect(r.slot.accept(H, PAIRING).ok).toBe(true); // cleared
  });

  it.each([
    ['a capital letter', 'Protected'],
    ['a trailing space', 'protected '],
    ['a longer text', 'not protected'],
    ['a text that names it', 'this video is DRM protected'],
    ['a login text with a trailing space', 'login required '],
    ['a login text with a capital', 'Login required'],
    ['a login text with a full stop', 'login required.'],
  ])('only the exact reason counts as protected or login required: %s is a probe_failed with the fixed text (AM3-5: it is not an app reason either)', async (_name, reason) => {
    const r = makeRig();
    const requestId = await failWith(r, new ProbeError(toolReason(reason)));
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('probe_failed', UNREADABLE));
  });

  it.each<[string, unknown]>([
    ['a plain Error whose text is clean', new Error('boom')],
    ['a TypeError', new TypeError('x is not a function')],
    ['an InvalidUrl', new InvalidUrl()],
    ['an Error with the link in its text', new Error('failed for https://a.example/x?token=1')],
    ['a string', 'plain text'],
    ['undefined', undefined],
    ['null', null],
    ['an object', { reason: 'protected' }],
  ])('any other throw (%s) gives probe_failed with the fixed text, and nothing of the error', async (_name, error) => {
    const r = makeRig();
    const requestId = await failWith(r, error);
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('probe_failed', UNREADABLE));
    expect(r.slot.accept(H, PAIRING).ok).toBe(true);
  });

  it('a probe that throws before it returns a promise is the same: accept does not throw, the result is probe_failed, the slot is free', async () => {
    const clock = new FakeClock(START);
    const slot = createHandoff({
      resolve: () => {
        throw new Error('spawn failed');
      },
      hasQueue: () => true,
      showWindow: () => undefined,
      notify: () => undefined,
      randomId: (() => {
        let n = 0;
        return () => idOf((n += 1));
      })(),
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    const res = slot.accept(H, PAIRING);
    if (!res.ok) throw new Error('refused');
    await settle(); // the plan does not say whether the slot ends it at once or when its promise handlers run; both are allowed
    expect(slot.result(res.requestId, PAIRING)).toStrictEqual(doneResult('probe_failed', UNREADABLE));
    expect(slot.accept(H, PAIRING).ok).toBe(true);
  });

  it('keeps no request value in a result that is not probe_failed', async () => {
    const r = makeRig();
    const url = 'https://a.example/MARKER_URL?token=MARKER_TOKEN';
    const ua = 'MARKER_UA';
    for (const e of [new ProbeError(appText('protected')), new ProbeError(appText('login required'))]) {
      const requestId = await failWith(r, e, hand({ url, userAgent: ua, referer: 'https://a.example/MARKER_REF' }));
      expect(JSON.stringify(resultOf(r, requestId))).not.toContain('MARKER');
    }
  });
});

describe('the probe_failed message (X19, B2, DV8)', () => {
  /** The message for a ProbeError built from a tool, attacker or non-string value (amendment 5: through toolReason). */
  const messageFor = async (reason: unknown): Promise<unknown> => messageOf(new ProbeError(toolReason(reason as string)));
  /** The message for a ProbeError built from an app text. */
  const appMessageFor = async (reason: AppReason): Promise<unknown> => messageOf(new ProbeError(reason));
  const messageOf = async (error: ProbeError): Promise<unknown> => {
    const r = makeRig();
    const requestId = await failWith(r, error);
    const res = resultOf(r, requestId);
    expect(res).toMatchObject({ state: 'done', outcome: 'probe_failed' });
    return (res as { message: unknown }).message;
  };

  /** The eleven characters BIDI matches (protocol.test.ts lists the same ones). */
  const BIDI_CHARS = [0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069].map((c) => String.fromCodePoint(c));
  const CONTROLS = ['\u0000', '\u0001', '\t', '\n', '\r', '\u001f', '\u007f'];
  const emoji = '\u{1F600}';
  /** AM2-1: the seven characters that make a path, a query, a fragment or a percent-encoded value (`://` is covered by `/`). */
  const PATH_CHARS = ['/', '\\', '?', '#', '&', '=', '%'];
  const hex4 = (c: string): string => `U+${(c.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`;

  // AM3-1 and AM3-5: the message is the reason only when isAppReason says so (the allowlist). The amendment 2 cases that gave a clean reason
  // back are rewritten below and each says "AM3-5 (supersedes ...)"; the checks in front of the allowlist (length, control, bidi, `://` and
  // the seven characters) are defence in depth and are not observable by behaviour (AM3-1), so their cases stay and still give UNREADABLE.
  it('AM3-5 (supersedes "passes a clean reason as it is"): a clean tool line gives the fixed text, not the line', async () => {
    expect(await messageFor('HTTP Error 404: Not Found')).toBe(UNREADABLE);
    expect(await messageFor('ERROR: [youtube] abc: Video unavailable')).toBe(UNREADABLE);
  });

  it('AM3-5 (supersedes the MESSAGE_MAX case): a string of 299, 300 or 301 units gives the fixed text, so the length is no longer how a reason passes', async () => {
    expect(MESSAGE_MAX).toBe(300); // the protocol constant; it stays observable only in the extension's toast filter (AM3-5, section 11)
    for (const length of [1, 299, MESSAGE_MAX, 301, 5000]) expect(await messageFor('a'.repeat(length)), `${length} units`).toBe(UNREADABLE);
  });

  it('AM3-5 (supersedes "counts UTF-16 units"): 150 emoji (300 units), 150 emoji and a letter (301) and 151 emoji all give the fixed text', async () => {
    expect(await messageFor(emoji.repeat(150))).toBe(UNREADABLE);
    expect(await messageFor(`${emoji.repeat(150)}a`)).toBe(UNREADABLE);
    expect(await messageFor(emoji.repeat(151))).toBe(UNREADABLE);
  });

  it.each(CONTROLS.map((c) => [`U+${c.charCodeAt(0).toString(16).padStart(4, '0')}`, c]))('a reason with %s gives the fixed text, wherever it is', async (_name, c) => {
    expect(await messageFor(`ab${c}cd`)).toBe(UNREADABLE);
    expect(await messageFor(`${c}abcd`)).toBe(UNREADABLE);
    expect(await messageFor(`abcd${c}`)).toBe(UNREADABLE);
  });

  it('BIDI_CHARS are the characters BIDI matches (a check of this spec)', () => {
    for (const c of BIDI_CHARS) expect(BIDI.test(c)).toBe(true);
  });

  it.each(BIDI_CHARS.map((c) => [`U+${c.codePointAt(0)?.toString(16)}`, c]))('a reason with the bidi character %s gives the fixed text, wherever it is', async (_name, c) => {
    expect(await messageFor(`ab${c}cd`)).toBe(UNREADABLE);
    expect(await messageFor(`${c}abcd`)).toBe(UNREADABLE);
    expect(await messageFor(`abcd${c}`)).toBe(UNREADABLE);
  });

  it('AM3-5 (supersedes "passes characters next to the bidi and control ranges, and Arabic letters"): they give the fixed text, in a clean reason and next to an app text', async () => {
    for (const c of ['\u200d', '\u200b', '\u2065', '\u206a', '\u061c', '\u0080', ' ']) {
      expect(await messageFor(`ab${c}cd`), `U+${c.charCodeAt(0).toString(16)}`).toBe(UNREADABLE);
      expect(await messageFor(`${PROTECTED}${c}`), `protected and U+${c.charCodeAt(0).toString(16)}`).toBe(UNREADABLE);
    }
    expect(await messageFor('متصفح')).toBe(UNREADABLE);
  });

  it.each([
    ['a full link with a query', 'https://a.example/x?token=1'],
    ['a link inside a sentence', 'ERROR: unable to download https://a.example/v/1: HTTP Error 403'],
    ['ftp', 'ftp://a.example/x'],
    ['an upper-case scheme', 'HTTPS://A.EXAMPLE/X'],
    ['a file link', 'file://C:/x'],
    ['just the separator', '://'],
    ['a separator with spaces around', 'a :// b'],
    ['a link at the very end', `${'a'.repeat(100)} http://`],
  ])('a reason holding "://" gives the fixed text: %s', async (_name, reason) => {
    expect(await messageFor(reason)).toBe(UNREADABLE);
  });

  it.each(PATH_CHARS.map((c) => [`${hex4(c)} ${c}`, c]))('AM2-1: a reason with %s gives the fixed text, at the start, the middle and the end, between spaces, alone and twice', async (_name, c) => {
    expect(await messageFor(`${c}abcd`)).toBe(UNREADABLE);
    expect(await messageFor(`ab${c}cd`)).toBe(UNREADABLE);
    expect(await messageFor(`abcd${c}`)).toBe(UNREADABLE);
    expect(await messageFor(`ab ${c} cd`)).toBe(UNREADABLE);
    expect(await messageFor(c)).toBe(UNREADABLE);
    expect(await messageFor(`${c}${c}`)).toBe(UNREADABLE);
  });

  it.each([
    ['a host, path and query with no scheme and a sentence around them', 'failed for a.example/x?token=1'],
    ['an absolute path', 'cannot read /private/video'],
    ['a relative path', 'a/b'],
    ['a Windows path', 'cannot write C:\\Users\\x\\a.mp4'],
    ['a UNC path', '\\\\server\\share\\a.mp4'],
    ['a drive path with forward slashes', 'C:/Users/x/a.mp4'],
    ['one query pair', 'v=abc'],
    ['two query pairs', 'a=1&b=2'],
    ['a fragment', 'page #top'],
    ['a percent-encoded value', 'a%20b'],
    ['a percent sign and two hex digits', 'a%2Fb'],
    ['a percent sign and one hex digit', 'a%2'],
    ['a percent sign and no hex digit', 'a%zz'],
    ['a percent sign at the end', '100%'],
    ['a percent sign in a sentence', '50% of the video'],
    ['a lone ampersand', 'fish & chips'],
    ['a lone equals sign', 'a = b'],
    ['a lone question mark', 'what?'],
    ['a lone number sign', 'item #5'],
  ])('AM2-1: %s gives the fixed text', async (_name, reason) => {
    expect(await messageFor(reason)).toBe(UNREADABLE);
  });

  it('AM2-1 at the boundary: a reason of 299, 300 or 301 units with one of the seven gives the fixed text wherever it is; AM3-5: 299 and 300 clean units give it too', async () => {
    for (const c of PATH_CHARS) {
      for (const length of [MESSAGE_MAX - 1, MESSAGE_MAX, MESSAGE_MAX + 1]) {
        for (const at of [0, 1, Math.floor(length / 2), length - 2, length - 1]) {
          const reason = `${'a'.repeat(at)}${c}${'a'.repeat(length - 1 - at)}`;
          expect(reason).toHaveLength(length);
          expect(await messageFor(reason), `${hex4(c)} at ${at} of ${length}`).toBe(UNREADABLE);
        }
      }
    }
    expect(await messageFor('a'.repeat(MESSAGE_MAX - 1))).toBe(UNREADABLE); // AM3-5 (supersedes "pass"): the length passes nothing
    expect(await messageFor('a'.repeat(MESSAGE_MAX))).toBe(UNREADABLE);
    // Two-unit characters count as two: 149 emoji and two more units are 300 units, with the character last or clean.
    for (const c of PATH_CHARS) {
      const reason = `${emoji.repeat(149)}a${c}`;
      expect(reason).toHaveLength(MESSAGE_MAX);
      expect(await messageFor(reason), hex4(c)).toBe(UNREADABLE);
    }
    const clean = `${emoji.repeat(149)}ab`;
    expect(clean).toHaveLength(MESSAGE_MAX);
    expect(await messageFor(clean)).toBe(UNREADABLE); // AM3-5 (supersedes "passes")
  });

  it('AM2-1: the answer for a reason does not depend on the calls before it (one shared pattern with a /g flag would flip it)', async () => {
    for (const reason of ['a/b', 'a\\b', 'a?b', 'a#b', 'a&b', 'a=b', 'a%b', 'ab/', '/ab']) {
      for (let call = 1; call <= 4; call += 1) expect(await messageFor(reason), `${reason}, call ${call}`).toBe(UNREADABLE);
    }
    // AM3-5: 'a.example' is no longer an app reason; an app reason is the answer that a shared /g pattern would flip, and the answer is not cached either.
    for (let call = 1; call <= 4; call += 1) expect(await appMessageFor(UNREACHABLE), `call ${call}`).toBe(UNREACHABLE);
    for (let call = 1; call <= 4; call += 1) expect(await messageFor('a.example'), `call ${call}`).toBe(UNREADABLE);
  });

  it('AM3-5 (supersedes "AM2 acceptance ... pass unchanged"): a clean reason, a colon alone, a host name, a video id, Arabic text and the other tool-text forms give the fixed text', async () => {
    for (const reason of [
      'a clean reason',
      'HTTP Error 404: Not Found',
      'a.example',
      'failed for a.example',
      'ERROR: [youtube] dQw4w9WgXcQ: Video unavailable',
      'ERROR: [youtube] a-b_c-D_e12: Video unavailable',
      '-_-_-_-_-_-',
      'متصفح',
      'تعذّر قراءة الفيديو: متصفح',
      'mailto:reader@example.invalid',
      'javascript:void(0)',
      'data:,hello',
      'C:report.txt',
      'a.example:8080',
      'user@a.example',
      'Zm9vYmFyLV9iYXNlNjR1cmw',
      'preview',
    ]) {
      expect(await messageFor(reason), reason).toBe(UNREADABLE);
    }
  });

  it('AM3-5 (supersedes "AM2-1: every printable ASCII character that is not one of the seven passes"): each gives the fixed text, at the start, the middle and the end', async () => {
    const others: string[] = [];
    for (let code = 0x20; code <= 0x7e; code += 1) {
      const c = String.fromCharCode(code);
      if (!PATH_CHARS.includes(c)) others.push(c);
    }
    expect(others).toHaveLength(0x7e - 0x20 + 1 - PATH_CHARS.length); // 88 characters
    for (const c of ':.-_+@!()[]') expect(others, c).toContain(c); // the ones next to the set of AM2-1
    for (const c of others) {
      for (const reason of [`${c}abcd`, `ab${c}cd`, `abcd${c}`]) expect(await messageFor(reason), JSON.stringify(reason)).toBe(UNREADABLE);
    }
  });

  it('AM3-5 (supersedes "keeps what is not a link"): a host name and a video id give the fixed text; the residual of A3-Q17 and AM2-2 is withdrawn', async () => {
    expect(await messageFor('a.example')).toBe(UNREADABLE);
    expect(await messageFor('dQw4w9WgXcQ: Video unavailable')).toBe(UNREADABLE);
    expect(await messageFor('a-b_c-D_e12')).toBe(UNREADABLE);
  });

  it.each([
    ['a scheme and one slash', 'a:/b'],
    ['a host, path and query with no scheme', 'a.example/x?token=1'],
    ['two slashes with no scheme', 'a//b'],
    ['http and one slash', 'http:/x'],
  ])('AM2-3 (supersedes the old "keeps what is not a link" case): %s gives the fixed text, not the reason', async (_name, reason) => {
    expect(await messageFor(reason)).toBe(UNREADABLE);
  });

  describe('every app reason passes unchanged (AM3-1, AM3-2; plan section 8, row X19); protected and login required keep their own outcome', () => {
    /** The two RULES reasons the slot gives their own outcome (X3); they never reach the message. */
    const ownOutcome = (): Map<AppReason, HandoffResult> =>
      new Map<AppReason, HandoffResult>([
        [PROTECTED, doneResult('protected')],
        [LOGIN_REQUIRED, doneResult('login_required', 'sign in needed')],
      ]);

    /** Every app text that reaches the message, each read from its export (AM3-2): all but protected and login required. */
    const passing = (): [string, AppReason][] => [
      ...[...RULE_REASONS]
        .filter((text) => text !== PROTECTED && text !== LOGIN_REQUIRED)
        .map((text): [string, AppReason] => [`RULE_REASONS: ${text}`, text]),
      ['GENERIC_FAILURE', GENERIC_FAILURE],
      ['STOPPED_EARLY', STOPPED_EARLY],
      ['UNREADABLE', UNREADABLE],
      ['TIMED_OUT', TIMED_OUT],
      ['NOT_INSTALLED', NOT_INSTALLED],
      ['UNREACHABLE', UNREACHABLE],
      ['WEB_PAGE', WEB_PAGE],
      ...[100, 301, 403, 404, 500, 503, 599, 999].map((n): [string, AppReason] => [`serverAnswered(${n})`, serverAnswered(n)]),
    ];

    it('passes each of them through the slot unchanged: six RULES texts, the generic text, the six probe texts and the statuses', async () => {
      const all = passing();
      expect(all.length).toBe(6 + 1 + 6 + 8);
      for (const [name, text] of all) expect(await appMessageFor(text), name).toBe(text);
    });

    it('protected and login required keep their own outcome before X19, read from PROTECTED and LOGIN_REQUIRED (X3 regression)', async () => {
      expect(RULE_REASONS).toContain(PROTECTED);
      expect(RULE_REASONS).toContain(LOGIN_REQUIRED);
      for (const [reason, expected] of ownOutcome()) {
        const r = makeRig();
        const requestId = await failWith(r, new ProbeError(reason));
        expect(resultOf(r, requestId), reason).toStrictEqual(expected);
      }
    });

    it('an app reason with one character added, before or after it, gives the fixed text (strict equality, no trim)', async () => {
      for (const [name, text] of passing()) {
        for (const extra of [' ', 'x', '.', '\u0000', '\u200e', '/']) {
          expect(await messageFor(`${text}${extra}`), `${name} and ${JSON.stringify(extra)}`).toBe(UNREADABLE);
          expect(await messageFor(`${extra}${text}`), `${JSON.stringify(extra)} and ${name}`).toBe(UNREADABLE);
        }
      }
    });

    it('two app reasons joined give the fixed text', async () => {
      expect(await messageFor(`${TIMED_OUT} ${UNREACHABLE}`)).toBe(UNREADABLE);
      expect(await messageFor(`${PROTECTED}${LOGIN_REQUIRED}`)).toBe(UNREADABLE);
      expect(await messageFor(`${GENERIC_FAILURE}\n${GENERIC_FAILURE}`)).toBe(UNREADABLE);
      expect(await messageFor(`${serverAnswered(404)} ${serverAnswered(500)}`)).toBe(UNREADABLE);
    });

    it('a status outside 100 to 999, and a malformed one, gives the fixed text', async () => {
      for (const reason of ['server answered 99', 'server answered 099', 'server answered 1000', 'server answered 404 ', 'Server answered 404', 'server answered 4e2', 'server answered ']) {
        expect(await messageFor(reason), reason).toBe(UNREADABLE);
      }
    });

    it('a tool ERROR: line whose text equals an app reason passes: the accepted exception (AM3-2), through the real classifyError', async () => {
      const generic = classifyError('ERROR: download failed').reason;
      expect(generic).toBe(GENERIC_FAILURE);
      expect(await messageFor(generic)).toBe(GENERIC_FAILURE);
      const unreachable = classifyError(`ERROR: ${UNREACHABLE}`).reason;
      expect(unreachable).toBe(UNREACHABLE);
      expect(await messageFor(unreachable)).toBe(UNREACHABLE);
    });

    it('classifyError\'s other result, the last ERROR: line of the tool, gives the fixed text: a clean line, a link, an address and a 200-unit line with the ellipsis', async () => {
      for (const line of ['HTTP Error 404: Not Found', '[youtube] abc: something nobody wrote a rule for', 'mailto:reader@example.invalid', 'unable to download a.example/v?id=1', 'x'.repeat(500)]) {
        const { reason } = classifyError(`ERROR: ${line}`);
        expect(reason, 'the check of this spec: the line reaches the last-line branch of classifyError').not.toBe(GENERIC_FAILURE);
        expect(await messageFor(reason), line).toBe(UNREADABLE);
      }
      expect(classifyError(`ERROR: ${'x'.repeat(500)}`).reason).toHaveLength(200);
    });

    it('a throw that is not a ProbeError gives the fixed text even when it carries an app reason', async () => {
      const r = makeRig();
      expect(resultOf(r, await failWith(r, Object.assign(new Error('x'), { reason: 'private' })))).toStrictEqual(doneResult('probe_failed', UNREADABLE));
      const r2 = makeRig();
      expect(resultOf(r2, await failWith(r2, { reason: PROTECTED }))).toStrictEqual(doneResult('probe_failed', UNREADABLE));
    });
  });

  it('gives the fixed text for a reason that is not a string', async () => {
    expect(await messageFor(5)).toBe(UNREADABLE);
    expect(await messageFor(undefined)).toBe(UNREADABLE);
    expect(await messageFor(null)).toBe(UNREADABLE);
    expect(await messageFor({ toString: () => 'private' })).toBe(UNREADABLE);
  });

  it('gives only this message and nothing of the request: a reason that names the link never reaches the result', async () => {
    const r = makeRig();
    const requestId = await failWith(r, new ProbeError(toolReason('failed for https://a.example/MARKER_URL?token=MARKER_TOKEN')), hand({ url: 'https://a.example/MARKER_URL?token=MARKER_TOKEN' }));
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('probe_failed', UNREADABLE));
    expect(JSON.stringify(resultOf(r, requestId))).not.toContain('MARKER');
  });
});

describe('the ack (X4, Q22)', () => {
  it('is pending at 9 999 ms, app_unresponsive at 10 000 ms, and the slot is cleared', async () => {
    const r = makeRig();
    const { requestId, handoffId } = await toReady(r);
    r.clock.advance(ACK_MS - 1);
    expect(resultOf(r, requestId)).toStrictEqual(pendingResult);
    expect(r.slot.take()).not.toBeNull();
    r.clock.advance(1);
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('app_unresponsive'));
    expect(r.slot.take()).toBeNull();
    expect(r.slot.shown(handoffId)).toBe(false); // the late ack: the dialog is told to close (12)
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('app_unresponsive'));
    expect(r.clock.pending()).toEqual([]);
  });

  it('asks for exactly one timer of 10 000 ms at ready', async () => {
    const r = makeRig();
    await toReady(r);
    expect(r.clock.pending()).toEqual([ACK_MS]);
  });

  it('shown at 9 999 ms wins: opened, and nothing fires at 10 000 ms or later', async () => {
    const r = makeRig();
    const { requestId, handoffId } = await toReady(r);
    r.clock.advance(ACK_MS - 1);
    expect(r.slot.shown(handoffId)).toBe(true);
    expect(r.clock.pending()).toEqual([]);
    r.clock.advance(1);
    r.clock.advance(100_000); // far past the deadline, still inside the 330 000 ms retention of the `opened` result
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('opened'));
    expect(r.slot.take()).not.toBeNull();
    expect(r.slot.peek(handoffId)).not.toBeNull();
  });

  it('shown at 10 000 ms loses: the deadline came first', async () => {
    const r = makeRig();
    const { requestId, handoffId } = await toReady(r);
    r.clock.advance(ACK_MS);
    expect(r.slot.shown(handoffId)).toBe(false);
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('app_unresponsive'));
  });

  it('shown on the same live id again is true and changes nothing (idempotent); the result stays opened', async () => {
    const r = makeRig();
    const { requestId, handoffId } = await toShown(r);
    for (let i = 0; i < 3; i += 1) expect(r.slot.shown(handoffId)).toBe(true);
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('opened'));
    expect(r.slot.peek(handoffId)).not.toBeNull();
    expect(r.count('showWindow')).toBe(1);
    expect(r.count('notify')).toBe(1);
    expect(r.clock.pending()).toEqual([]);
  });
});

// A3b-B2 (A3b review, BLOCKING): the ack deadline does not depend on timer delivery.
//
// TEST CONTRACT (plan X4 and 4.2 "Ack deadline", with the decision on A3b-B2): at `ready` the slot records a monotonic deadline,
// deps.now() + 10 000 ms. Whenever the slot is observed or changed (accept, result, take, shown, declined, peek, close, added,
// windowGone, quit) while it is still `ready` and deps.now() >= the deadline, the deadline has passed, whether or not the timer callback
// has run: the slot first ends with `app_unresponsive`, then the call answers as it does on an ended slot (shown false, declined false,
// take null, result `done` / `app_unresponsive`, peek null, a new accept starts a probe). At deadline - 1 ms nothing has expired and
// `shown` still wins. A timer that fires late changes nothing more: not the result, not when the result expires, and not a later slot.
// Not pinned: whether a result that expired this way counts its 330 000 ms from the deadline or from the call that saw it, so no case
// below reads such a result later than 330 000 ms - 1 after either moment.
//
// These cases move the clock with `jump`, which runs no timer callback; `clock.advance` (which delivers the timer first) is what the
// cases of "the ack (X4, Q22)" use, and it cannot tell a timer-driven deadline from a time-driven one.

/** Moves the clock and runs no timer callback: the time has passed, the timer has not been delivered (a late event loop). */
const jump = (r: Rig, ms: number): void => {
  r.clock.t += ms;
};

describe('the ack deadline does not wait for its timer (A3b-B2, X4)', () => {
  interface Ids {
    requestId: string;
    handoffId: string;
  }

  /** A `ready` slot `ACK_MS + extra` after ready by the clock, whose timer callback has not run. */
  async function overdue(extra: number): Promise<{ r: Rig; ids: Ids }> {
    const r = makeRig();
    const ids = await toReady(r);
    jump(r, ACK_MS + extra);
    expect(r.clock.pending(), 'the set-up must leave the timer undelivered').toEqual([0 - extra]);
    return { r, ids };
  }

  /** What each way of looking at or changing the slot does first, and what it answers once the deadline has passed. */
  const FIRST: [string, (r: Rig, ids: Ids) => unknown, (answer: unknown) => void][] = [
    ['shown', (r, i) => r.slot.shown(i.handoffId), (a) => expect(a).toBe(false)],
    ['declined', (r, i) => r.slot.declined(i.handoffId), (a) => expect(a).toBe(false)],
    ['take', (r) => r.slot.take(), (a) => expect(a).toBeNull()],
    ['result', (r, i) => resultOf(r, i.requestId), (a) => expect(a).toStrictEqual(doneResult('app_unresponsive'))],
    ['peek', (r, i) => r.slot.peek(i.handoffId), (a) => expect(a).toBeNull()],
    ['close', (r, i) => r.slot.close(i.handoffId), (a) => expect(a).toBe(false)],
    ['added', (r, i) => r.slot.added(i.handoffId), (a) => expect(a).toBe(false)],
    ['windowGone', (r) => r.slot.windowGone(), (a) => expect(a).toBeUndefined()],
    ['quit', (r) => r.slot.quit(), (a) => expect(a).toBeUndefined()],
    ['accept', (r) => r.slot.accept(hand({ url: 'https://a.example/second' }), PAIRING), (a) => expect(a).toEqual({ ok: true, requestId: expect.any(String) as string })],
  ];
  /** At the deadline, one millisecond after it, and well after it but inside the retention of a result. */
  const LATENESS = [0, 1, 100_000];

  const CASES: [string, number, (r: Rig, ids: Ids) => unknown, (answer: unknown) => void][] = [];
  for (const [name, call, check] of FIRST) for (const extra of LATENESS) CASES.push([name, extra, call, check]);

  it.each(CASES)(
    '%s as the first call %i ms after the deadline, no timer delivered: it answers as on an ended slot and the result is app_unresponsive',
    async (name, extra, call, expectAnswer) => {
      const { r, ids } = await overdue(extra);
      expectAnswer(call(r, ids));
      expect(resultOf(r, ids.requestId)).toStrictEqual(doneResult('app_unresponsive'));
      expect(r.slot.take()).toBeNull();
      expect(r.slot.shown(ids.handoffId)).toBe(false);
      expect(r.slot.peek(ids.handoffId)).toBeNull();
      if (name !== 'accept') expect(r.slot.accept(hand(), PAIRING).ok, 'the slot is free').toBe(true);
    },
  );

  it('a new accept after the deadline is a new hand-off, not busy: no window is shown for it, a second probe starts, and the old result stays', async () => {
    const { r, ids } = await overdue(0);
    const showsBefore = r.count('showWindow');
    const res = r.slot.accept(hand({ url: 'https://a.example/second' }), PAIRING);
    expect(res.ok).toBe(true);
    expect(r.count('showWindow')).toBe(showsBefore);
    expect(r.calls).toHaveLength(2);
    expect(r.calls[1]?.url).toBe('https://a.example/second');
    expect(res.ok && res.requestId).not.toBe(ids.requestId);
    expect(resultOf(r, ids.requestId)).toStrictEqual(doneResult('app_unresponsive'));
    expect(res.ok && resultOf(r, res.requestId)).toStrictEqual(pendingResult);
  });

  it('one millisecond before the deadline, no timer delivered, nothing has expired: take gives the offer, the result is pending, accept is busy', async () => {
    const r = makeRig();
    const ids = await toReady(r);
    jump(r, ACK_MS - 1);
    expect(r.slot.take()).not.toBeNull();
    expect(resultOf(r, ids.requestId)).toStrictEqual(pendingResult);
    const showsBefore = r.count('showWindow');
    expect(r.slot.accept(H, PAIRING)).toEqual({ ok: false, error: 'busy' });
    expect(r.count('showWindow')).toBe(showsBefore + 1);
    expect(resultOf(r, ids.requestId)).toStrictEqual(pendingResult);
  });

  it('one millisecond before the deadline, no timer delivered: shown still wins, and nothing the deadline does later changes it', async () => {
    const r = makeRig();
    const ids = await toReady(r);
    jump(r, ACK_MS - 1);
    expect(r.slot.shown(ids.handoffId)).toBe(true);
    expect(r.clock.pending()).toEqual([]);
    jump(r, 1);
    expect(r.slot.shown(ids.handoffId)).toBe(true);
    expect(r.slot.take()).not.toBeNull();
    expect(r.slot.peek(ids.handoffId)).not.toBeNull();
    expect(resultOf(r, ids.requestId)).toStrictEqual(doneResult('opened'));
    jump(r, 100_000); // a shown slot has no deadline: far past ACK_MS it is still shown, and the result is still inside its retention
    expect(r.slot.take()).not.toBeNull();
    expect(r.slot.peek(ids.handoffId)).not.toBeNull();
    expect(resultOf(r, ids.requestId)).toStrictEqual(doneResult('opened'));
    expect(r.slot.close(ids.handoffId)).toBe(true);
    expect(resultOf(r, ids.requestId)).toStrictEqual(doneResult('opened'));
  });

  it('one millisecond before the deadline, no timer delivered: declined still wins and gives app_busy', async () => {
    const r = makeRig();
    const ids = await toReady(r);
    jump(r, ACK_MS - 1);
    expect(r.slot.declined(ids.handoffId)).toBe(true);
    expect(resultOf(r, ids.requestId)).toStrictEqual(doneResult('app_busy'));
  });

  it('the deadline counts from ready, not from accept: a slot that probed for 3 x ACK_MS still has its full window after ready', async () => {
    const r = makeRig();
    const requestId = accept(r);
    jump(r, 3 * ACK_MS);
    expect(resultOf(r, requestId)).toStrictEqual(pendingResult); // probing has no deadline
    expect(r.slot.accept(H, PAIRING)).toEqual({ ok: false, error: 'busy' });
    r.last().resolve(MEDIA);
    await settle();
    const offer = r.slot.take();
    if (offer === null) throw new Error('the slot is not ready');
    jump(r, ACK_MS - 1);
    expect(r.slot.take()).not.toBeNull();
    expect(r.slot.shown(offer.handoffId)).toBe(true);
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('opened'));
  });

  it('a timer that fires late changes nothing: the result stays, its retention is not restarted, and the slot stays free', async () => {
    const r = makeRig();
    const ids = await toReady(r);
    jump(r, ACK_MS);
    expect(r.slot.shown(ids.handoffId)).toBe(false); // the deadline is enforced here, by the clock alone
    jump(r, 200_000);
    r.clock.advance(0); // the timer, if the slot still holds it, is delivered now, very late
    expect(resultOf(r, ids.requestId)).toStrictEqual(doneResult('app_unresponsive'));
    expect(r.slot.take()).toBeNull();
    expect(r.slot.accept(H, PAIRING).ok).toBe(true);
    // The late timer did not stamp the result again: it expires 330 000 ms after the call that saw the deadline (the clock was at the
    // deadline then), not 330 000 ms after the timer ran.
    jump(r, RETAIN_MS - 200_000 - 1);
    expect(resultOf(r, ids.requestId)).toStrictEqual(doneResult('app_unresponsive'));
    jump(r, 1);
    expect(resultOf(r, ids.requestId)).toBeNull();
  });

  it('a timer that fires late does not touch the next hand-off: it keeps its offer and its own full window', async () => {
    const r = makeRig();
    const a = await toReady(r);
    jump(r, ACK_MS); // A is overdue; its timer is due and has not run
    const b = await toReady(r, hand({ url: 'https://a.example/second' })); // the accept sees A's deadline; B is ready at this time
    expect(b.handoffId).not.toBe(a.handoffId);
    r.clock.advance(1); // delivers A's timer, very late, and nothing of B's (due 10 000 ms after B's ready)
    expect(r.slot.take()?.handoffId).toBe(b.handoffId);
    expect(resultOf(r, b.requestId)).toStrictEqual(pendingResult);
    expect(resultOf(r, a.requestId)).toStrictEqual(doneResult('app_unresponsive'));
    jump(r, ACK_MS - 2); // 9 999 ms after B's ready
    expect(r.slot.shown(b.handoffId)).toBe(true);
    expect(resultOf(r, b.requestId)).toStrictEqual(doneResult('opened'));
  });

  it('the next hand-off has its own deadline: it expires ACK_MS after its own ready, by the clock alone', async () => {
    const r = makeRig();
    await toReady(r);
    jump(r, ACK_MS);
    const b = await toReady(r, hand({ url: 'https://a.example/second' }));
    jump(r, ACK_MS - 1);
    expect(r.slot.take()?.handoffId).toBe(b.handoffId);
    jump(r, 1);
    expect(r.slot.take()).toBeNull();
    expect(resultOf(r, b.requestId)).toStrictEqual(doneResult('app_unresponsive'));
  });
});

// N1 (A3b review, NON-BLOCKING, fixed now): a delivery error stays inside the slot.
//
// TEST CONTRACT (X3, X4 and the review's N1): if deps.showWindow or deps.notify throws while the slot handles a usable probe, nothing
// escapes: no rejection reaches the process. The slot is then exactly as X3 and X4 say: `ready`, the offer there for take(), one ack
// timer of 10 000 ms armed, the result pending. The outcome is never `probe_failed` (or any other probe outcome), and the deadline and
// `shown` behave as ever. Not pinned: whether notify is still called after showWindow threw, and what is logged (the app logs one line).
// The renderer's rejected hand-off IPC calls (App.tsx handoffTake and handoffDeclined, AddDialog.tsx handoffShown and handoffClose)
// have no test: the renderer specs run with no DOM. They are for the implementer to catch, not to leave unhandled.

/** Runs `body` with the process's unhandled-rejection listeners replaced by one that records, then puts them back; returns what was recorded. */
async function collectingRejections(body: () => Promise<void>): Promise<unknown[]> {
  const seen: unknown[] = [];
  const saved = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  const record = (reason: unknown): void => void seen.push(reason);
  process.on('unhandledRejection', record);
  try {
    await body();
    // Node reports a rejection nobody handled once the microtask queue has drained; give it two turns.
    await settle();
    await settle();
  } finally {
    process.off('unhandledRejection', record);
    for (const listener of saved) process.on('unhandledRejection', listener);
  }
  return seen;
}

describe('delivery errors stay inside the slot (N1, X3, X4)', () => {
  interface Delivery {
    showWindow?: () => void;
    notify?: () => void;
  }
  interface DeliveryRig {
    slot: Slot;
    clock: FakeClock;
    calls: Call[];
    count: { showWindow: number; notify: number };
  }

  function deliveryRig(over: Delivery): DeliveryRig {
    const clock = new FakeClock(START);
    const calls: Call[] = [];
    const count = { showWindow: 0, notify: 0 };
    let n = 0;
    const slot = createHandoff({
      resolve: controlledResolver(calls),
      hasQueue: () => true,
      showWindow: () => {
        count.showWindow += 1;
        over.showWindow?.();
      },
      notify: () => {
        count.notify += 1;
        over.notify?.();
      },
      randomId: () => idOf((n += 1)),
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    return { slot, clock, calls, count };
  }

  /** Accepts, lets the probe give MEDIA, and returns what escaped as an unhandled rejection while that happened. */
  async function toReadyCollecting(r: DeliveryRig): Promise<{ requestId: string; escaped: unknown[] }> {
    const res = r.slot.accept(H, PAIRING);
    if (!res.ok) throw new Error(`accept was refused: ${res.error}`);
    const escaped = await collectingRejections(async () => {
      r.calls[0]?.resolve(MEDIA);
      await settle();
    });
    return { requestId: res.requestId, escaped };
  }

  const fail = (message: string) => (): void => {
    throw new Error(message);
  };
  const THROWERS: [string, Delivery][] = [
    ['showWindow throws', { showWindow: fail('no window') }],
    ['notify throws', { notify: fail('no channel') }],
    ['both throw', { showWindow: fail('no window'), notify: fail('no channel') }],
    [
      'notify throws a ProbeError (it is still no probe outcome)',
      {
        notify: () => {
          throw new ProbeError(appText('protected'));
        },
      },
    ],
    [
      'showWindow throws a ProbeError (it is still no probe outcome)',
      {
        showWindow: () => {
          throw new ProbeError(appText('login required'));
        },
      },
    ],
  ];

  it.each(THROWERS)('%s: no rejection escapes; the slot is ready, take gives the offer, one ack timer is armed, and the result is pending', async (_name, over) => {
    const r = deliveryRig(over);
    const { requestId, escaped } = await toReadyCollecting(r);
    expect(escaped).toEqual([]);
    expect(r.slot.result(requestId, PAIRING)).toStrictEqual(pendingResult);
    expect(r.slot.take()).toEqual({ handoffId: expect.any(String) as string, url: H.url, probe: MEDIA });
    expect(r.clock.pending()).toEqual([ACK_MS]);
    expect(r.count.showWindow).toBe(1);
  });

  it.each(THROWERS)('%s: shown at 9 999 ms still wins, and the result is opened', async (_name, over) => {
    const r = deliveryRig(over);
    const { requestId, escaped } = await toReadyCollecting(r);
    expect(escaped).toEqual([]);
    const offer = r.slot.take();
    if (offer === null) throw new Error('the slot is not ready');
    r.clock.advance(ACK_MS - 1);
    expect(r.slot.result(requestId, PAIRING)).toStrictEqual(pendingResult);
    expect(r.slot.shown(offer.handoffId)).toBe(true);
    expect(r.slot.result(requestId, PAIRING)).toStrictEqual(doneResult('opened'));
    expect(r.slot.peek(offer.handoffId)).not.toBeNull();
  });

  it.each(THROWERS)('%s: the ack deadline still ends the slot at 10 000 ms with app_unresponsive, and a new accept then succeeds', async (_name, over) => {
    const r = deliveryRig(over);
    const { requestId, escaped } = await toReadyCollecting(r);
    expect(escaped).toEqual([]);
    r.clock.advance(ACK_MS);
    expect(r.slot.result(requestId, PAIRING)).toStrictEqual(doneResult('app_unresponsive'));
    expect(r.slot.take()).toBeNull();
    expect(r.slot.accept(H, PAIRING).ok).toBe(true);
  });

  it.each(THROWERS)('%s: declined still ends it with app_busy', async (_name, over) => {
    const r = deliveryRig(over);
    const { requestId, escaped } = await toReadyCollecting(r);
    expect(escaped).toEqual([]);
    const offer = r.slot.take();
    if (offer === null) throw new Error('the slot is not ready');
    expect(r.slot.declined(offer.handoffId)).toBe(true);
    expect(r.slot.result(requestId, PAIRING)).toStrictEqual(doneResult('app_busy'));
  });

  it('notify throwing is called once, after showWindow was called once', async () => {
    const r = deliveryRig({ notify: fail('no channel') });
    const { escaped } = await toReadyCollecting(r);
    expect(escaped).toEqual([]);
    expect(r.count).toEqual({ showWindow: 1, notify: 1 });
  });

  it('a delivery error after a probe that was already aborted by quit changes nothing and escapes nowhere', async () => {
    const r = deliveryRig({ showWindow: fail('no window'), notify: fail('no channel') });
    const res = r.slot.accept(H, PAIRING);
    if (!res.ok) throw new Error('refused');
    r.slot.quit();
    const escaped = await collectingRejections(async () => {
      r.calls[0]?.resolve(MEDIA); // a probe that ends after quit is ignored, so nothing is delivered
      await settle();
    });
    expect(escaped).toEqual([]);
    expect(r.count).toEqual({ showWindow: 0, notify: 0 });
    expect(r.slot.result(res.requestId, PAIRING)).toStrictEqual(doneResult('app_unresponsive'));
  });

  it('collectingRejections itself sees an unhandled rejection (the guard is not blind)', async () => {
    const escaped = await collectingRejections(async () => {
      void Promise.reject(new Error('nobody handles this'));
      await settle();
    });
    expect(escaped).toHaveLength(1);
  });
});

describe('take (X5)', () => {
  it('gives null while probing, and null with no slot', () => {
    const r = makeRig();
    expect(r.slot.take()).toBeNull();
    accept(r);
    expect(r.slot.take()).toBeNull();
  });

  it('gives the same object each time while the slot is ready or shown (three takes)', async () => {
    const r = makeRig();
    const { handoffId } = await toReady(r);
    const first = r.slot.take();
    expect(r.slot.take()).toBe(first);
    expect(r.slot.take()).toBe(first);
    r.slot.shown(handoffId);
    expect(r.slot.take()).toBe(first);
  });

  it('recovers a dropped event: with notify a no-op, take still gives the offer', async () => {
    const r = makeRig({ notify: () => undefined });
    await toReady(r);
    const offer = r.slot.take();
    expect(offer).toEqual({ handoffId: expect.any(String) as string, url: H.url, probe: MEDIA });
  });

  it('gives exactly { handoffId, url, probe }: no referer, no User-Agent, no title, no source, no requestId (X2, 6)', async () => {
    const r = makeRig();
    const h = hand({ referer: 'https://a.example/MARKER_REF', userAgent: 'MARKER_UA', pageTitle: 'MARKER_TITLE' });
    const { requestId } = await toReady(r, h);
    const offer = r.slot.take();
    expect(Object.keys(offer ?? {}).sort()).toEqual(['handoffId', 'probe', 'url']);
    expect(JSON.stringify(offer)).not.toContain('MARKER');
    expect(JSON.stringify(offer)).not.toContain(requestId);
  });

  it('gives null again once the slot has ended, however it ended', async () => {
    const r = makeRig();
    const { handoffId } = await toShown(r);
    r.slot.close(handoffId);
    expect(r.slot.take()).toBeNull();
  });
});

describe('peek and what the slot keeps', () => {
  it('gives { url, probe, referer, userAgent, oneShotCookies } of the live shown hand-off, and no title, source or id', async () => {
    const r = makeRig();
    const { handoffId } = await toShown(r, hand({ url: 'https://a.example/v', referer: 'https://a.example/p', userAgent: 'UA/2' }), LIST);
    expect(r.slot.peek(handoffId)).toStrictEqual({ url: 'https://a.example/v', probe: LIST, oneShotCookies: null, referer: 'https://a.example/p', userAgent: 'UA/2' });
  });

  it('keeps nulls as nulls (a button hand-off)', async () => {
    const r = makeRig();
    const { handoffId } = await toShown(r, hand({ source: 'button', referer: null, userAgent: null }));
    expect(r.slot.peek(handoffId)).toStrictEqual({ url: H.url, probe: MEDIA, oneShotCookies: null, referer: null, userAgent: null });
  });

  it('keeps the values of the hand-off that was accepted, not those of a later refused one', async () => {
    const r = makeRig();
    const { handoffId } = await toShown(r, hand({ url: 'https://a.example/first', referer: 'https://a.example/first' }));
    r.slot.accept(hand({ url: 'https://a.example/second', referer: 'https://a.example/second' }), PAIRING);
    expect(r.slot.peek(handoffId)).toMatchObject({ url: 'https://a.example/first', referer: 'https://a.example/first' });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// The state table of 4.2, cell by cell.

type Phase = 'probing' | 'ready' | 'shown';
type After = Phase | 'cleared';

interface Ctx {
  r: Rig;
  requestId: string;
  /** null while probing: the window side has not been told the id. */
  handoffId: string | null;
  /** The ids an event is tried with: the real handoffId when it is revealed; while probing, every issued id but the requestId, and a stranger. */
  ids: string[];
}

async function inPhase(phase: Phase, prior: 'none' | 'ended slot' = 'none'): Promise<Ctx & { old: string | null }> {
  const r = makeRig();
  let old: string | null = null;
  if (prior === 'ended slot') {
    const a = await toReady(r);
    expect(r.slot.declined(a.handoffId)).toBe(true);
    old = a.handoffId;
  }
  if (phase === 'probing') {
    const requestId = accept(r);
    const ids = [...r.issued.filter((i) => i !== requestId && i !== old), STRANGER];
    return { r, requestId, handoffId: null, ids, old };
  }
  const { requestId, handoffId } = phase === 'ready' ? await toReady(r) : await toShown(r);
  return { r, requestId, handoffId, ids: [handoffId], old };
}

interface Ev {
  withId: boolean;
  run(c: Ctx, id: string): unknown;
}

const EV: Record<string, Ev> = {
  'shown(id)': { withId: true, run: (c, id) => c.r.slot.shown(id) },
  'declined(id)': { withId: true, run: (c, id) => c.r.slot.declined(id) },
  'close(id)': { withId: true, run: (c, id) => c.r.slot.close(id) },
  'added(id)': { withId: true, run: (c, id) => c.r.slot.added(id) },
  'peek(id)': { withId: true, run: (c, id) => c.r.slot.peek(id) },
  'windowGone()': { withId: false, run: (c) => c.r.slot.windowGone() },
  'quit()': { withId: false, run: (c) => c.r.slot.quit() },
  'ack deadline (10 000 ms)': { withId: false, run: (c) => c.r.clock.advance(ACK_MS) },
};

const STORED = { oneShotCookies: null, url: H.url, probe: MEDIA, referer: H.referer, userAgent: H.userAgent };

/** [phase, event, what each call answers, the slot afterwards, the outcome afterwards (null = still pending)] */
const CELLS: [Phase, string, unknown, After, Outcome | null][] = [
  ['probing', 'shown(id)', false, 'probing', null],
  ['probing', 'declined(id)', false, 'probing', null],
  ['probing', 'close(id)', false, 'probing', null],
  ['probing', 'added(id)', false, 'probing', null],
  ['probing', 'peek(id)', null, 'probing', null],
  ['probing', 'windowGone()', undefined, 'probing', null], // DV5: nothing
  ['probing', 'quit()', undefined, 'cleared', 'app_unresponsive'],
  ['probing', 'ack deadline (10 000 ms)', undefined, 'probing', null], // n/a: no timer runs while probing
  ['ready', 'shown(id)', true, 'shown', 'opened'],
  ['ready', 'declined(id)', true, 'cleared', 'app_busy'],
  ['ready', 'close(id)', false, 'ready', null],
  ['ready', 'added(id)', false, 'ready', null],
  ['ready', 'peek(id)', null, 'ready', null],
  ['ready', 'windowGone()', undefined, 'cleared', 'app_unresponsive'],
  ['ready', 'quit()', undefined, 'cleared', 'app_unresponsive'],
  ['ready', 'ack deadline (10 000 ms)', undefined, 'cleared', 'app_unresponsive'],
  ['shown', 'shown(id)', true, 'shown', 'opened'],
  ['shown', 'declined(id)', false, 'shown', 'opened'],
  ['shown', 'close(id)', true, 'cleared', 'opened'],
  ['shown', 'added(id)', true, 'cleared', 'opened'],
  ['shown', 'peek(id)', STORED, 'shown', 'opened'],
  ['shown', 'windowGone()', undefined, 'cleared', 'opened'],
  ['shown', 'quit()', undefined, 'cleared', 'opened'],
  ['shown', 'ack deadline (10 000 ms)', undefined, 'shown', 'opened'], // n/a: the timer was cleared by shown
];

/** What the window side can see of the slot without changing it. */
function seen(c: Ctx): { take: string | null; shownNow: boolean; result: HandoffResult | null } {
  const offer = c.r.slot.take();
  return {
    take: offer === null ? null : offer.handoffId,
    shownNow: offer !== null && c.r.slot.peek(offer.handoffId) !== null,
    result: c.r.slot.result(c.requestId, PAIRING),
  };
}

describe('the state table (4.2): every cell', () => {
  it('lists every cell: 8 events in each of the 3 states, with the probe events covered by X3 and the tests above', () => {
    expect(CELLS).toHaveLength(Object.keys(EV).length * 3);
    expect(new Set(CELLS.map(([phase, ev]) => `${phase}|${ev}`)).size).toBe(CELLS.length);
  });

  it.each(CELLS)('%s × %s: answers %j, the slot is then %s, the result %s', async (phase, ev, answers, after, outcome) => {
    const c = await inPhase(phase);
    const event = EV[ev] as Ev;
    const shownWindow = c.r.count('showWindow');
    const notified = c.r.count('notify');
    const signal = phase === 'probing' ? c.r.last().signal : null;

    const got = event.withId ? c.ids.map((id) => event.run(c, id)) : [event.run(c, '')];
    for (const g of got) expect(g).toEqual(answers);

    // The result: still pending, or done with the outcome and no message.
    expect(resultOf(c.r, c.requestId)).toEqual(outcome === null ? pendingResult : doneResult(outcome));
    expect(resultOf(c.r, c.requestId, OTHER_PAIRING)).toBeNull();

    // The slot afterwards, seen from the window side.
    const now = seen(c);
    if (after === 'ready' || after === 'shown') {
      expect(now.take).toBe(c.handoffId);
      expect(now.shownNow).toBe(after === 'shown');
    } else {
      expect(now.take).toBeNull();
    }

    // The timer: one ack timer only while ready; none otherwise (cleared by every way out, never started while probing).
    expect(c.r.clock.pending()).toHaveLength(after === 'ready' ? 1 : 0);

    // No event in this table shows the window or notifies again, and only quit aborts the probe.
    expect(c.r.count('showWindow')).toBe(shownWindow);
    expect(c.r.count('notify')).toBe(notified);
    if (signal !== null) expect(signal.aborted).toBe(ev === 'quit()');

    // Probing or cleared: a new accept tells them apart. Every way out frees the slot; staying in a state keeps it busy.
    if (after === 'probing' || after === 'ready' || after === 'shown') {
      expect(c.r.slot.accept(H, PAIRING)).toEqual({ ok: false, error: 'busy' });
    } else {
      expect(c.r.slot.accept(H, PAIRING).ok).toBe(true);
    }
  });

  it('probe usable: probing goes to ready, and the probe-fails row is the table of X3 (every reason class and a plain throw, above)', async () => {
    const r = makeRig();
    const requestId = accept(r);
    expect(r.slot.take()).toBeNull();
    r.last().resolve(MEDIA);
    await settle();
    expect(r.slot.take()).not.toBeNull();
    expect(resultOf(r, requestId)).toStrictEqual(pendingResult);
  });
});

describe('another id, and no slot (the last column of 4.2)', () => {
  const idKinds: [string, (c: Ctx & { old: string | null }) => string][] = [
    ['an id the slot never issued', () => STRANGER],
    ['the other kind of id (the wire requestId)', (c) => c.requestId],
    ['the empty string', () => ''],
    ['a near miss of the live id', (c) => `${(c.handoffId ?? c.ids[0] ?? STRANGER).slice(0, -1)}x`],
    ['the id of an ended slot', (c) => c.old ?? STRANGER],
  ];
  const idEvents = ['shown(id)', 'declined(id)', 'close(id)', 'added(id)', 'peek(id)'] as const;
  const phases: Phase[] = ['probing', 'ready', 'shown'];

  for (const phase of phases) {
    for (const [kind, pick] of idKinds) {
      it(`${phase}, ${kind}: every id event answers false or null and changes nothing`, async () => {
        const c = await inPhase(phase, kind === 'the id of an ended slot' ? 'ended slot' : 'none');
        const id = pick(c);
        const before = seen(c);
        const timers = c.r.clock.pending();
        const events = [...c.r.events];
        for (const name of idEvents) {
          const answer = (EV[name] as Ev).run(c, id);
          expect(answer, `${name}(${kind})`).toEqual(name === 'peek(id)' ? null : false);
        }
        expect(seen(c)).toEqual(before);
        expect(c.r.clock.pending()).toEqual(timers);
        expect(c.r.events).toEqual(events);
        if (phase === 'probing') expect(c.r.last().signal.aborted).toBe(false);
      });
    }
  }

  it('no slot: every id event answers false or null; windowGone and quit do nothing at all', () => {
    const r = makeRig();
    const c: Ctx = { r, requestId: STRANGER, handoffId: null, ids: [STRANGER] };
    for (const name of idEvents) expect((EV[name] as Ev).run(c, STRANGER), name).toEqual(name === 'peek(id)' ? null : false);
    expect(r.slot.take()).toBeNull();
    expect(r.slot.windowGone()).toBeUndefined();
    expect(r.slot.quit()).toBeUndefined();
    expect(r.events).toEqual([]);
    expect(r.calls).toHaveLength(0);
    expect(r.clock.pending()).toEqual([]);
    expect(resultOf(r, STRANGER)).toBeNull();
  });

  it('after a slot ended: the same, and windowGone and quit leave the done result as it was', async () => {
    const r = makeRig();
    const { requestId, handoffId } = await toShown(r);
    expect(r.slot.close(handoffId)).toBe(true);
    const c: Ctx = { r, requestId, handoffId, ids: [handoffId] };
    for (const name of idEvents) expect((EV[name] as Ev).run(c, handoffId), name).toEqual(name === 'peek(id)' ? null : false);
    r.slot.windowGone();
    r.slot.quit();
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('opened'));
    expect(r.count('showWindow')).toBe(1);
  });

  it('a reused id: added twice is true once; close, then added, is false', async () => {
    const r = makeRig();
    const a = await toShown(r);
    expect(r.slot.added(a.handoffId)).toBe(true);
    expect(r.slot.added(a.handoffId)).toBe(false);
    const b = await toShown(r);
    expect(r.slot.close(b.handoffId)).toBe(true);
    expect(r.slot.added(b.handoffId)).toBe(false);
    expect(r.slot.close(b.handoffId)).toBe(false);
  });
});

describe('every way out of a slot leaves a done result and frees the slot (N1)', () => {
  const EXITS: [string, (r: Rig) => Promise<{ requestId: string; outcome: Outcome; message: string }>][] = [
    ['the probe fails', async (r) => ({ requestId: await failWith(r, new ProbeError(appText('private'))), outcome: 'probe_failed', message: 'private' })],
    ['declined', async (r) => {
      const { requestId, handoffId } = await toReady(r);
      r.slot.declined(handoffId);
      return { requestId, outcome: 'app_busy', message: '' };
    }],
    ['the ack deadline', async (r) => {
      const { requestId } = await toReady(r);
      r.clock.advance(ACK_MS);
      return { requestId, outcome: 'app_unresponsive', message: '' };
    }],
    ['windowGone while ready', async (r) => {
      const { requestId } = await toReady(r);
      r.slot.windowGone();
      return { requestId, outcome: 'app_unresponsive', message: '' };
    }],
    ['quit while probing', async (r) => {
      const requestId = accept(r);
      r.slot.quit();
      return { requestId, outcome: 'app_unresponsive', message: '' };
    }],
    ['quit while ready', async (r) => {
      const { requestId } = await toReady(r);
      r.slot.quit();
      return { requestId, outcome: 'app_unresponsive', message: '' };
    }],
    ['added', async (r) => {
      const { requestId, handoffId } = await toShown(r);
      r.slot.added(handoffId);
      return { requestId, outcome: 'opened', message: '' };
    }],
    ['close', async (r) => {
      const { requestId, handoffId } = await toShown(r);
      r.slot.close(handoffId);
      return { requestId, outcome: 'opened', message: '' };
    }],
    ['windowGone while shown', async (r) => {
      const { requestId } = await toShown(r);
      r.slot.windowGone();
      return { requestId, outcome: 'opened', message: '' };
    }],
    ['quit while shown', async (r) => {
      const { requestId } = await toShown(r);
      r.slot.quit();
      return { requestId, outcome: 'opened', message: '' };
    }],
  ];

  it.each(EXITS)('%s: a done result, the slot free, and the next hand-off runs to ready', async (_name, exit) => {
    const r = makeRig();
    const { requestId, outcome, message } = await exit(r);
    expect(resultOf(r, requestId)).toStrictEqual(doneResult(outcome, message));
    expect(r.clock.pending()).toEqual([]);
    expect(r.slot.take()).toBeNull();
    const second = accept(r);
    r.last().resolve(FILE);
    await settle();
    expect(r.slot.take()).toMatchObject({ probe: FILE });
    expect(resultOf(r, second)).toStrictEqual(pendingResult);
    expect(resultOf(r, requestId)).toStrictEqual(doneResult(outcome, message)); // the first result is not overwritten
  });
});

describe('quit (4.2, 4.3, G12)', () => {
  it('while probing: aborts the signal, answers at once without awaiting the probe, and the result is app_unresponsive', () => {
    const r = makeRig();
    const requestId = accept(r);
    const { signal } = r.last();
    expect(signal.aborted).toBe(false);
    expect(r.slot.quit()).toBeUndefined();
    expect(signal.aborted).toBe(true);
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('app_unresponsive'));
  });

  it.each<[string, (c: Call) => void]>([
    ['a usable result', (c) => c.resolve(MEDIA)],
    ['a ProbeError', (c) => c.reject(new ProbeError(appText('private')))],
    ['a protected ProbeError', (c) => c.reject(new ProbeError(appText('protected')))],
    ['a plain throw', (c) => c.reject(new Error('aborted'))],
  ])('a late probe result after quit changes nothing: %s', async (_name, finish) => {
    const r = makeRig();
    const requestId = accept(r);
    r.slot.quit();
    const eventsBefore = [...r.events];
    finish(r.last());
    await settle();
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('app_unresponsive'));
    expect(r.slot.take()).toBeNull();
    expect(r.events).toEqual(eventsBefore);
    expect(r.clock.pending()).toEqual([]);
    expect(r.slot.accept(H, PAIRING).ok).toBe(true); // the slot is free, not taken over by the late result
  });

  // The old probe may end after quit() in any of the ways a probe ends; none of them may touch the hand-off accepted since (D3 pin 3).
  it.each<[string, (c: Call) => void]>([
    ['a usable result', (c) => c.resolve(MEDIA)],
    ['a ProbeError', (c) => c.reject(new ProbeError(appText('private')))],
    ['a protected ProbeError', (c) => c.reject(new ProbeError(appText('protected')))],
    ['a plain throw', (c) => c.reject(new Error('aborted'))],
  ])('a late end of the old probe does not touch the next hand-off, whose probe has its own signal: %s', async (_name, finish) => {
    const r = makeRig();
    const first = accept(r);
    r.slot.quit();
    const second = accept(r);
    expect(r.calls).toHaveLength(2);
    expect(r.calls[1]?.signal).not.toBe(r.calls[0]?.signal);
    expect(r.calls[1]?.signal.aborted).toBe(false);
    finish(r.calls[0] as Call); // late
    await settle();
    expect(r.calls[1]?.signal.aborted).toBe(false);
    expect(r.slot.take()).toBeNull();
    expect(r.count('showWindow')).toBe(0);
    expect(r.clock.pending()).toEqual([]);
    expect(resultOf(r, second)).toStrictEqual(pendingResult); // the second hand-off is still pending, not ended by the late end
    r.calls[1]?.resolve(FILE);
    await settle();
    expect(r.slot.take()).toMatchObject({ probe: FILE }); // and it reaches ready
    expect(resultOf(r, second)).toStrictEqual(pendingResult);
    expect(resultOf(r, first)).toStrictEqual(doneResult('app_unresponsive'));
  });

  it('while ready or shown it needs no abort: the result is as the table says and nothing throws', async () => {
    const r = makeRig();
    const { requestId } = await toReady(r);
    expect(() => r.slot.quit()).not.toThrow();
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('app_unresponsive'));
  });
});

describe('windowGone while probing (DV5): nothing ends, the window is made when the slot is ready', () => {
  it('keeps the probe and the slot; a usable result then shows the window once and makes the offer', async () => {
    const r = makeRig();
    const requestId = accept(r);
    r.slot.windowGone();
    r.slot.windowGone();
    expect(r.last().signal.aborted).toBe(false);
    expect(resultOf(r, requestId)).toStrictEqual(pendingResult);
    expect(r.count('showWindow')).toBe(0);
    r.last().resolve(MEDIA);
    await settle();
    expect(r.count('showWindow')).toBe(1);
    expect(r.slot.take()).not.toBeNull();
    expect(resultOf(r, requestId)).toStrictEqual(pendingResult);
  });

  it('a failing probe after windowGone gives its own outcome', async () => {
    const r = makeRig();
    const requestId = accept(r);
    r.slot.windowGone();
    r.last().reject(new ProbeError(appText('protected')));
    await settle();
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('protected'));
  });
});

describe('the results (X7, Q5)', () => {
  it('reads nothing for another pairing, pending or done, and nothing for the handoffId or an unknown id', async () => {
    const r = makeRig();
    const { requestId, handoffId } = await toReady(r);
    expect(resultOf(r, requestId, OTHER_PAIRING)).toBeNull();
    r.slot.declined(handoffId);
    expect(resultOf(r, requestId, OTHER_PAIRING)).toBeNull();
    expect(resultOf(r, requestId, PAIRING)).toStrictEqual(doneResult('app_busy'));
    expect(resultOf(r, STRANGER)).toBeNull();
    expect(resultOf(r, handoffId)).toBeNull();
    expect(resultOf(r, '')).toBeNull();
  });

  it('answers exactly { state: "pending" } or exactly { state, outcome, message }', async () => {
    const r = makeRig();
    const requestId = accept(r);
    expect(Object.keys(resultOf(r, requestId) ?? {})).toEqual(['state']);
    r.last().reject(new ProbeError(appText('private')));
    await settle();
    expect(Object.keys(resultOf(r, requestId) ?? {}).sort()).toEqual(['message', 'outcome', 'state']);
  });

  it('a done result is readable at 329 999 ms after done and gone at 330 000 ms (probe failure)', async () => {
    const r = makeRig();
    const requestId = await failWith(r, new ProbeError(appText('private')));
    r.clock.advance(RETAIN_MS - 1);
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('probe_failed', 'private'));
    r.clock.advance(1);
    expect(resultOf(r, requestId)).toBeNull();
    expect(resultOf(r, requestId)).toBeNull();
  });

  it('counts from the moment the outcome was set: opened at 5 000 ms after ready lives until 335 000 ms after ready, while the slot stays shown', async () => {
    const r = makeRig();
    const { requestId, handoffId } = await toReady(r);
    r.clock.advance(5_000);
    expect(r.slot.shown(handoffId)).toBe(true);
    r.clock.advance(RETAIN_MS - 1);
    expect(resultOf(r, requestId)).toStrictEqual(doneResult('opened'));
    r.clock.advance(1);
    expect(resultOf(r, requestId)).toBeNull();
    expect(r.slot.peek(handoffId)).not.toBeNull(); // the slot is not the result
  });

  it('counts from the ack deadline for app_unresponsive, and from the decline for app_busy', async () => {
    const r = makeRig();
    const a = await toReady(r);
    r.clock.advance(ACK_MS); // done here
    r.clock.advance(RETAIN_MS - 1);
    expect(resultOf(r, a.requestId)).toStrictEqual(doneResult('app_unresponsive'));
    r.clock.advance(1);
    expect(resultOf(r, a.requestId)).toBeNull();

    const b = await toReady(r);
    r.clock.advance(3_000);
    r.slot.declined(b.handoffId);
    r.clock.advance(RETAIN_MS - 1);
    expect(resultOf(r, b.requestId)).toStrictEqual(doneResult('app_busy'));
    r.clock.advance(1);
    expect(resultOf(r, b.requestId)).toBeNull();
  });

  it('a pending entry exists as long as its slot, however long: a probe still running after 600 000 ms is pending', () => {
    const r = makeRig();
    const requestId = accept(r);
    r.clock.advance(600_000);
    expect(resultOf(r, requestId)).toStrictEqual(pendingResult);
  });

  it.each(['added', 'close', 'windowGone', 'quit'] as const)(
    'an opened result is retained from the moment it became done (the shown), not from the later end of the slot (%s)',
    async (exit) => {
      const r = makeRig();
      const { requestId, handoffId } = await toShown(r);
      r.clock.advance(100_000);
      const ends: Record<typeof exit, () => unknown> = {
        added: () => r.slot.added(handoffId),
        close: () => r.slot.close(handoffId),
        windowGone: () => r.slot.windowGone(),
        quit: () => r.slot.quit(),
      };
      ends[exit]();
      expect(r.slot.take()).toBeNull(); // the slot is gone
      r.clock.advance(RETAIN_MS - 100_000 - 1); // 329 999 ms after the shown
      expect(resultOf(r, requestId)).toStrictEqual(doneResult('opened'));
      r.clock.advance(1); // 330 000 ms after the shown
      expect(resultOf(r, requestId)).toBeNull();
    },
  );

  it('keeps at most 64 entries: 64 are all readable, the 65th drops the oldest done one and never the pending one', async () => {
    const r = makeRig();
    const ids: string[] = [];
    for (let i = 0; i < MAX_ENTRIES; i += 1) {
      ids.push(await failWith(r, new ProbeError(toolReason(`reason ${i}`))));
      r.clock.advance(1);
    }
    expect(ids).toHaveLength(MAX_ENTRIES);
    for (const id of ids) expect(resultOf(r, id)?.state, id).toBe('done'); // 64 done entries, none dropped

    const open = accept(r); // the 65th entry, pending
    expect(resultOf(r, ids[0] as string)).toBeNull();
    for (const id of ids.slice(1)) expect(resultOf(r, id)?.state, id).toBe('done');
    expect(resultOf(r, open)).toStrictEqual(pendingResult);

    r.last().reject(new ProbeError(toolReason('reason 64')));
    await settle();
    expect(resultOf(r, open)).toStrictEqual(doneResult('probe_failed', UNREADABLE)); // AM3-5: 'reason 64' is tool-like text, not an app reason
    const next = accept(r); // the 66th: the oldest is now ids[1]
    expect(resultOf(r, ids[1] as string)).toBeNull();
    expect(resultOf(r, ids[2] as string)?.state).toBe('done');
    expect(resultOf(r, open)?.state).toBe('done');
    expect(resultOf(r, next)).toStrictEqual(pendingResult);
  });

  it('a refused accept (busy, not_ready) leaves no entry behind: after ten of them the cap still keeps 64 done results', async () => {
    const r = makeRig();
    const first = accept(r);
    for (let i = 0; i < 5; i += 1) expect(r.slot.accept(hand(), PAIRING)).toStrictEqual({ ok: false, error: 'busy' });
    r.flags.hasQueue = false;
    for (let i = 0; i < 5; i += 1) expect(r.slot.accept(hand(), PAIRING)).toStrictEqual({ ok: false, error: 'not_ready' });
    r.flags.hasQueue = true;
    r.last().reject(new ProbeError(appText('private')));
    await settle();
    const ids = [first];
    for (let i = 1; i < MAX_ENTRIES; i += 1) {
      ids.push(await failWith(r, new ProbeError(appText('private'))));
      r.clock.advance(1);
    }
    expect(ids).toHaveLength(MAX_ENTRIES);
    for (const id of ids) expect(resultOf(r, id)?.state, id).toBe('done');
  });

  it('a caller that changes a result it was given changes nothing in the table', async () => {
    const r = makeRig();
    const done = await failWith(r, new ProbeError(appText('private')));
    const gotDone = resultOf(r, done) as { outcome: string; message: string };
    try {
      gotDone.outcome = 'opened';
      gotDone.message = 'changed';
    } catch {
      // a frozen result refuses the write: also fine
    }
    expect(resultOf(r, done)).toStrictEqual(doneResult('probe_failed', 'private'));
    const open = accept(r);
    const gotPending = resultOf(r, open) as { state: string };
    try {
      gotPending.state = 'done';
    } catch {
      // as above
    }
    expect(resultOf(r, open)).toStrictEqual(pendingResult);
  });

  it('64 entries with one of them pending is still within the cap: nothing is dropped', async () => {
    const r = makeRig();
    const ids: string[] = [];
    for (let i = 0; i < MAX_ENTRIES - 1; i += 1) {
      ids.push(await failWith(r, new ProbeError(appText('private'))));
      r.clock.advance(1);
    }
    const open = accept(r);
    for (const id of ids) expect(resultOf(r, id)?.state).toBe('done');
    expect(resultOf(r, open)).toStrictEqual(pendingResult);
  });

  it('drops entries by age as well as by count: an entry past 330 000 ms is gone whatever the count', async () => {
    const r = makeRig();
    const old = await failWith(r, new ProbeError(appText('private')));
    r.clock.advance(RETAIN_MS);
    const fresh = await failWith(r, new ProbeError(appText('removed')));
    expect(resultOf(r, old)).toBeNull();
    expect(resultOf(r, fresh)).toStrictEqual(doneResult('probe_failed', 'removed'));
  });
});

describe('what leaves the slot never holds a request value (6)', () => {
  it('the result of every outcome the slot gives holds only a fixed text or the X19 message (the offer holds the url by design, X5)', async () => {
    const MARK = 'MARKER_9';
    const h = hand({ url: `https://a.example/${MARK}?token=${MARK}`, referer: `https://a.example/${MARK}`, userAgent: `UA ${MARK}`, pageTitle: `Title ${MARK}` });
    const r = makeRig();
    const seenTexts: string[] = [];
    const take = (id: string): void => void seenTexts.push(JSON.stringify(resultOf(r, id)));

    take(await failWith(r, new ProbeError(appText('protected')), h));
    take(await failWith(r, new ProbeError(appText('login required')), h));
    take(await failWith(r, new Error(`broke on ${h.url}`), h));
    take(await failWith(r, new ProbeError(toolReason(`broke on ${h.url}`)), h));
    const a = await toReady(r, h);
    r.slot.declined(a.handoffId);
    take(a.requestId);
    const b = await toReady(r, h);
    r.clock.advance(ACK_MS);
    take(b.requestId);
    const c = await toShown(r, h);
    take(c.requestId);
    r.slot.close(c.handoffId);
    take(c.requestId);

    expect(seenTexts.filter((t) => t.includes(MARK))).toEqual([]);
  });
});

// NB4 (A3b review run 3, NON-BLOCKING): the retention decision's distinguishing test.
//
// TEST CONTRACT (X7 with the fix-round decision on A3b-B2; the same shapes as "the ack deadline does not wait for its timer"): a hand-off
// that ends because its ack deadline passed is `done` AT THE DEADLINE ITSELF, whoever looks at the slot first and however late. Its
// result is readable while now - deadline < 330 000 ms and gone at exactly 330 000 ms. The cases of the B2 block observe the expiry at the
// deadline, where "done at the deadline" and "done at the first look" give the same answer. Here the FIRST look at an overdue `ready`
// slot is late, one millisecond before and exactly at the end of the retention, where the two differ. The timer is never delivered
// (`jump` runs no timer callback). Each case is a separate fixture: nothing looks at the slot between its ready and the first look.
describe('an expired result is retained from the deadline, not from the first look at it (NB4, X7)', () => {
  interface Ids {
    requestId: string;
    handoffId: string;
  }

  it('first looked at 329 999 ms after the deadline: done, app_unresponsive', async () => {
    const r = makeRig();
    const ids = await toReady(r);
    jump(r, ACK_MS + RETAIN_MS - 1);
    expect(resultOf(r, ids.requestId)).toStrictEqual(doneResult('app_unresponsive'));
  });

  it('first looked at 330 000 ms after the deadline: gone', async () => {
    const r = makeRig();
    const ids = await toReady(r);
    jump(r, ACK_MS + RETAIN_MS);
    expect(resultOf(r, ids.requestId)).toBeNull();
  });

  it('once gone it stays gone, and a result read just before the end is still the same result', async () => {
    const r = makeRig();
    const ids = await toReady(r);
    jump(r, ACK_MS + RETAIN_MS);
    expect(resultOf(r, ids.requestId)).toBeNull();
    jump(r, 1);
    expect(resultOf(r, ids.requestId)).toBeNull();
    const again = makeRig();
    const ids2 = await toReady(again);
    jump(again, ACK_MS + RETAIN_MS - 1);
    expect(resultOf(again, ids2.requestId)).toStrictEqual(doneResult('app_unresponsive'));
    expect(resultOf(again, ids2.requestId)).toStrictEqual(doneResult('app_unresponsive'));
  });

  it('the first look stamps the result once: a look one millisecond after the deadline does not move the end of the retention', async () => {
    const r = makeRig();
    const ids = await toReady(r);
    jump(r, ACK_MS + 1);
    expect(resultOf(r, ids.requestId)).toStrictEqual(doneResult('app_unresponsive'));
    jump(r, RETAIN_MS - 2); // 329 999 ms after the deadline
    expect(resultOf(r, ids.requestId)).toStrictEqual(doneResult('app_unresponsive'));
    jump(r, 1); // 330 000 ms after the deadline
    expect(resultOf(r, ids.requestId)).toBeNull();
  });

  /** Every way of being the first to look at the slot, other than reading the result (the two cases above). */
  const FIRST_LOOKS: [string, (r: Rig, ids: Ids) => void][] = [
    ['take', (r) => void r.slot.take()],
    ['shown', (r, i) => void r.slot.shown(i.handoffId)],
    ['declined', (r, i) => void r.slot.declined(i.handoffId)],
    ['peek', (r, i) => void r.slot.peek(i.handoffId)],
    ['close', (r, i) => void r.slot.close(i.handoffId)],
    ['added', (r, i) => void r.slot.added(i.handoffId)],
    ['windowGone', (r) => r.slot.windowGone()],
    ['quit', (r) => r.slot.quit()],
    ['accept', (r) => void r.slot.accept(hand({ url: 'https://a.example/second' }), PAIRING)],
  ];
  const AFTER = [RETAIN_MS - 1, RETAIN_MS];

  const CASES: [string, number, (r: Rig, ids: Ids) => void][] = [];
  for (const [name, look] of FIRST_LOOKS) for (const after of AFTER) CASES.push([name, after, look]);

  it.each(CASES)('%s as the first look, %i ms after the deadline: the result is done while it is under 330 000 ms, and gone at 330 000 ms', async (_name, after, look) => {
    const r = makeRig();
    const ids = await toReady(r);
    jump(r, ACK_MS + after);
    look(r, ids);
    expect(resultOf(r, ids.requestId)).toStrictEqual(after < RETAIN_MS ? doneResult('app_unresponsive') : null);
  });
});

describe('Y25 resolved slot, X19 result privacy', () => {
  const candidate = { url: 'https://marker-cdn.example/movie?marker=1', kind: 'file' as const, referer: 'https://player.example/embed', size: null, contentType: null };
  const h = hand({ source: 'button', referer: null, candidates: [candidate] });

  it('shows exactly the resolved offer and keeps the resolved Referer and original User-Agent for add', async () => {
    const r = makeRig();
    accept(r, h);
    expect(r.last().h).toStrictEqual(h);
    r.last().finish({ pass: 1, url: candidate.url, referer: candidate.referer, probe: FILE });
    await settle();
    const id = r.slot.take()?.handoffId;
    if (!id) throw new Error('expected a ready offer');
    expect(r.slot.take()).toStrictEqual({ handoffId: id, url: candidate.url, probe: FILE });
    expect(r.slot.peek(id)).toBeNull();
    expect(r.slot.shown(id)).toBe(true);
    expect(r.slot.peek(id)).toStrictEqual({ url: candidate.url, referer: candidate.referer, userAgent: h.userAgent, oneShotCookies: null, probe: FILE });
  });

  const web = new ProbeError(WEB_PAGE);
  const protectedError = new ProbeError(PROTECTED);
  const unsafe = new ProbeError(toolReason(candidate.url));
  type Answer = ProbeResult | Error | 'hang';
  it.each<[string, Answer, Answer, Outcome, string]>([
    ['0a', MEDIA, unsafe, 'opened', ''],
    ['0b protected', protectedError, unsafe, 'protected', ''],
    ['0b blocked', new ProbeError(LOGIN_REQUIRED), unsafe, 'login_required', 'sign in needed'],
    ['0c missing', new ProbeError(NOT_INSTALLED), unsafe, 'probe_failed', NOT_INSTALLED],
    ['0c timed out', new ProbeError(TIMED_OUT), unsafe, 'probe_failed', TIMED_OUT],
    ['0c stopped', new ProbeError(STOPPED_EARLY), unsafe, 'probe_failed', STOPPED_EARLY],
    ['0c unexpected', new Error(candidate.url), unsafe, 'probe_failed', UNREADABLE],
    ['1', web, FILE, 'opened', ''],
    ['2', web, new ProbeError(NOT_INSTALLED), 'probe_failed', NOT_INSTALLED],
    ['3', web, protectedError, 'protected', ''],
    ['4', new ProbeError(appText('private')), unsafe, 'probe_failed', 'private'],
    ['5', web, 'hang', 'probe_failed', TIMED_OUT],
    ['5a', web, new ProbeError(STOPPED_EARLY), 'probe_failed', STOPPED_EARLY],
    ['6', web, unsafe, 'no_video', 'no downloadable video found on this page'],
  ])('Y23 row %s returns only the public outcome and fixed text', async (_row, page, attempt, outcome, message) => {
    const r = makeRig({ probe: async (url) => {
      const value = url === h.url ? page : attempt;
      if (value === 'hang') return new Promise<ProbeResult>(() => {});
      if (value instanceof Error) throw value;
      return value;
    } });
    const requestId = accept(r, h);
    await settle();
    if (attempt === 'hang') {
      r.clock.advance(20000);
      await settle();
    }
    if (outcome === 'opened') {
      const offer = r.slot.take();
      if (!offer) throw new Error('expected a ready offer');
      expect(r.slot.shown(offer.handoffId)).toBe(true);
    }
    const result = resultOf(r, requestId);
    expect(result).toStrictEqual(doneResult(outcome, message));
    expect(JSON.stringify(result)).not.toContain(candidate.url);
    expect(JSON.stringify(result)).not.toContain(new URL(candidate.url).hostname);
  });
});

// PLAN-QUESTION: section 9 groups Resolution and peek shape edits together. C10 exposes oneShotCookies on peek and keeps pass internal.
describe('C8-C10 cookie lifetime', () => {
  it.each([1, 2, undefined, 0, '2'] as const)('at ready retains only numeric pass 2 (%s)', async pass => {
    const r = makeRig();
    const rid = accept(r, hand({ cookies: [cookie] }));
    const call = r.last();
    expect(call.h.cookies).toBeNull();
    expect(call.getCookies()).toEqual([cookie]);
    call.finish({ url: H.url, referer: H.referer, probe: MEDIA, ...(pass === undefined ? {} : { pass }) } as Parameters<Call['finish']>[0]);
    await settle();
    expect(call.getCookies()).toEqual(pass === 2 ? [cookie] : null);
    const offer = r.slot.take()!;
    expect(offer).toStrictEqual({ handoffId: offer.handoffId, url: H.url, probe: MEDIA });
    r.slot.shown(offer.handoffId);
    expect(r.slot.peek(offer.handoffId)?.oneShotCookies).toEqual(pass === 2 ? [cookie] : null);
    expect(resultOf(r, rid)).toStrictEqual(doneResult('opened'));
  });
  it.each(['added', 'close', 'declined', 'probe failure', 'ack deadline', 'window gone', 'quit'] as const)('invalidates the resolver getter at %s and through the next hand-off', async end => {
    const r = makeRig();
    accept(r, hand({ cookies: [cookie] }));
    const call = r.last();
    expect(call.getCookies()).toEqual([cookie]);
    if (end === 'probe failure') call.reject(new ProbeError(UNREADABLE));
    else if (end === 'quit') r.slot.quit();
    else {
      call.finish({ pass: 2, url: H.url, referer: H.referer, probe: MEDIA });
      await settle();
      const id = r.slot.take()!.handoffId;
      if (end === 'ack deadline') r.clock.advance(10000);
      else if (end === 'window gone') r.slot.windowGone();
      else if (end === 'declined') r.slot.declined(id);
      else { r.slot.shown(id); r.slot[end](id); }
    }
    await settle();
    expect(call.getCookies()).toBeNull();
    if (end !== 'quit') {
      accept(r, hand({ cookies: [{ ...cookie, value: 'other' }] }));
      expect(call.getCookies()).toBeNull();
    }
  });
  it('maps signed-in playlists to login_required with the playlist reason', async () => {
    const r = makeRig();
    const id = await failWith(r, new ProbeError(PLAYLIST_SIGN_IN));
    expect(resultOf(r, id)).toStrictEqual(doneResult('login_required', PLAYLIST_SIGN_IN));
  });
});
