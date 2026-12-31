import { cookie } from '../logins/fixtures';
/**
 * Task T10 (A3c): extension/src/lib/handoff.ts, the worker's handlers for the button, the menu and the poll (plan 5.2, X11, X12,
 * X20, section 7, and the A3b/A3c boundary of 4.6). A fake chrome, injected clocks and a stub client; one section runs the REAL
 * client, store and fake app so that the boundary values are the ones A3b produces and the secrecy check has a real token.
 *
 * TEST CONTRACT: the implementer creates extension/src/lib/handoff.ts with exactly this export.
 *
 *   export interface HandoffDeps {
 *     runtime: { id: string; onMessage: { addListener(l: (message: unknown, sender: unknown, sendResponse: (reply?: unknown) => void) => boolean): void } };
 *     contextMenus: {
 *       removeAll(): Promise<void>;
 *       create(props: { id: string; title: string; contexts: [MenuContext, ...MenuContext[]]; documentUrlPatterns: string[] }): unknown;
 *                                                              with type MenuContext = 'link' | 'video' | 'audio'. `contexts` is a
 *                                                              TUPLE type on purpose: with string[] the real chrome.contextMenus is
 *                                                              not assignable in service-worker.ts and `npm run typecheck` fails
 *                                                              (checked against the scratch reference with tsc -p tsconfig.ext.json)
 *       onClicked: { addListener(l: (info: unknown, tab?: unknown) => void): void };
 *     };
 *     tabs: { sendMessage(tabId: number, message: unknown, options: { frameId: number }): Promise<unknown> };
 *     i18n: { getUILanguage(): string };                       the menu title is pick(i18n.getUILanguage()).sendWithFetchly
 *     client: { call(path: string, body: object): Promise<unknown> };   a structural type of its own: handoff.ts must NOT import
 *                                                              './client' (the existing E8d check allows only service-worker.ts
 *                                                              and, type-only, messages.ts); a CallResult is read by its shape
 *     nav: { userAgent: string };
 *     now(): number;                                           monotonic milliseconds (the throttles)
 *   }
 *   export interface HandoffProbe { sizes(): { handoffs: number; polls: number } }          A3c fix loop 1, NB-e (NEW)
 *   export function registerHandoff(deps: HandoffDeps): HandoffProbe                         (CHANGED: it used to return nothing)
 *       sizes() is the size probe: how many entries the two throttle maps hold NOW (handoffs: the X12 map, one entry per tab that had
 *       an accepted hand-off; polls: the X20 map, one entry per tab that polled). Production code may ignore the result (service-worker.ts
 *       does). A worker that lives long and sees many tabs must keep both bounded:
 *         - X20 map: an entry is KEPT while its call is in flight and for 1 000 ms after the poll was accepted (the spacing it enforces);
 *           a settled entry that is older than that is DROPPED, at the latest when the next poll of ANY tab is accepted. (Dropping must change no
 *           answer: a tab whose entry was dropped could not have been refused by it, which the existing X20 specs keep proving.)
 *         - X12 map: an entry older than 3 000 ms is dropped, at the latest when the next hand-off is accepted (as it is today).
 *       Before anything happened both sizes are 0.
 *
 *   A3c fix loop 1, R3 (BLOCKING; NEW, replaces "the handoff message's own reply is unspecified"): an ACCEPTED fetchly:handoff (a valid
 *   message from a valid sender, in any frame) is answered EXACTLY ONCE, and the listener RETURNS TRUE for it (the answer is asynchronous);
 *   so a hand-off the worker drops (the X12 throttle) is answered too, and the channel never stays open without an answer for ever.
 *     - The worker does what it did (throttle, build, client.call, ONE tabs.sendMessage to frame 0 with the track or the toast; none when the
 *       throttle dropped it) and THEN answers: it awaits that tabs.sendMessage promise. If frame 0 answered exactly { shown: true } (a
 *       plain object with that one own key, the boolean true) it calls sendResponse({ shown: true }); in EVERY other case it calls
 *       sendResponse() with nothing: frame 0 answered undefined or anything else (an extra key, shown: false, a string, ...), the promise
 *       rejected (still swallowed), a hand-off dropped by the X12 throttle (no message to wait for: it answers at once),
 *       a client.call that rejected (the mismatch toast is told to frame 0 and the answer follows that call's answer like any other).
 *     - Nothing is forwarded from frame 0's answer: the reply is the literal { shown: true } or nothing. No other value, no secret.
 *     - A badLink hand-off tells frame 0 the badLink toast as before and answers ONCE too. NOT PINNED, because the brief lists badLink among
 *       the dropped hand-offs but the toast IS shown in frame 0: whether the reply then follows frame 0's answer ({ shown: true } when
 *       frame 0 answered it) or is always nothing. Pinned: exactly one reply, either { shown: true } or nothing, and nothing when frame 0
 *       did not answer { shown: true }.
 *     - A refused message (sender or key set wrong) still gets no reply and the listener returns false (expectRefused, unchanged).
 *     - The reply goes to the sender, the content script of whichever frame clicked; the message to frame 0 is still
 *       tabs.sendMessage(tab.id, m, { frameId: 0 }) (a click in a sub-frame is answered once frame 0 has answered).
 *     - The menu click has no reply channel and is unchanged.
 *   contentModel.clickReply (contentModel.test.ts) turns the reply into 'shown' (button back at once) or 'failed' (the 5 s timer).
 *   Frame 0's side, a source check of content.ts in build.test.ts: its listener answers { shown: true } to a toast and to a track
 *   message, after showing the toast or starting the poll loop, and answers nothing to a refused message. [CHANGED in fix loop 2, F2:
 *   frame 0 answers { shown: true } only when it ACTUALLY showed the toast or started tracking (contentModel.ackFor of the outcome);
 *   when the toast host or its sheet could not be built it answers nothing. This file's worker side is unchanged: it already relays only
 *   an exact { shown: true } and answers nothing otherwise (the cases of the R3 block below), which is what makes the missing answer
 *   leave the clicking frame's button to its own 5 s fallback.]
 *
 *   registerHandoff, called once at the top level of the service worker, and SYNCHRONOUSLY (no await before these, in this order):
 *     1. adds ONE runtime.onMessage listener (A3's; A2's registerHandlers adds its own);
 *     2. adds ONE contextMenus.onClicked listener;
 *     3. calls contextMenus.removeAll() once; after it has settled (promise or callback), calls contextMenus.create once with
 *        { id: 'fetchly-send', title: pick(uiLanguage).sendWithFetchly, contexts: ['link','video','audio'] in any order,
 *          documentUrlPatterns: ['http://*\/*', 'https://*\/*'] in any order }.
 *     A rejected removeAll must not throw or leave an unhandled rejection; the listeners stay.
 *   All state (the X12 and X20 throttles) is in the closure: a new call is a restarted worker.
 *
 *   Listener, message table (a refused message: no reply, no call, no tabs.sendMessage, and the listener returns false):
 *     { type: 'fetchly:handoff' }                       exactly this one own key
 *     { type: 'fetchly:poll', requestId }               exactly these two own keys; requestId matches REQUEST_ID_RE
 *     sender: id === runtime.id; sender.tab an object with an integer `id` and a `url` that parses as http(s); sender.frameId an
 *     integer; for a poll also frameId === 0. A message of any other type is not A3's: no reply (A2's listener answers
 *     status, pair and unpair, and refuses a sender with a tab).
 *   handoff: builds the hand-off with buildHandoff (handoffInput.ts) from sender.tab.url and sender.tab.title and nav.userAgent;
 *     on badLink: tabs.sendMessage(tab.id, { type: 'fetchly:toast', toast: 'badLink' }, { frameId: 0 }) and no call. The X12
 *     throttle (per tab.id, shared by the button and the menu, time of the last ACCEPTED hand-off: dropped while
 *     now - last < 3000, accepted at 3000; a dropped one is silent). NOT PINNED, because the plan is silent: whether the URL
 *     check or the throttle comes first (a bad link inside the window may show badLink or nothing, and never makes a call), and
 *     whether a badLink moves the throttle clock. Then client.call('/v1/handoff', handoff), then ONE
 *     tabs.sendMessage(tab.id, m, { frameId: 0 }) with m = { type: 'fetchly:track', requestId } for a 200 whose value has
 *     exactly the key requestId matching REQUEST_ID_RE, else { type: 'fetchly:toast', toast } with the toast of the section-7
 *     mapping below. A tabs.sendMessage rejection is swallowed. The handoff message's own reply: see R3 above.
 *     R4 (A3c fix loop 1): a tab url or a menu link with userinfo, or with a raw control character (C0, DEL, C1), is badLink: the
 *     badLink toast to frame 0, NO client.call (handoffInput.test.ts pins buildHandoff itself).
 *   menu click ({ menuItemId, linkUrl, srcUrl, frameUrl, pageUrl }, tab): ignored (nothing sent or shown) unless menuItemId ===
 *     'fetchly-send' and tab.id is an integer; then as for the button with buildHandoff({ source: 'menu', info, tabTitle: tab.title }).
 *   poll [SUPERSEDED IN PART by AM1, below: a poll that only X20 refuses gets { state: 'wait' }, so "refused, silently" and the last sentence of this paragraph,
 *     "does not return true for anything else", no longer hold for it]: X20 per tab.id (the poll is refused, silently, while another poll of that tab is in flight, and while
 *     now - lastAcceptedPoll < 1000; accepted at 1000), then client.call('/v1/handoff/result', { requestId }), then exactly one
 *     sendResponse: { state: 'pending' } for a value with exactly { state: 'pending' }; { state: 'done', outcome, message } for a
 *     value with exactly those keys, outcome one of the 8 OUTCOMES and message a string (passed through unchanged);
 *     { state: 'stop', toast } for everything else, with the toast of the mapping. The listener RETURNS TRUE for an accepted poll
 *     (the reply is asynchronous; a browser closes the channel otherwise) and does not return true for anything else. The in-flight
 *     latch is released when the call settles, also when it rejects. A call that rejects (the real client never does) is the
 *     catch-all: a poll gets { state: 'stop', toast: 'mismatch' } and a hand-off shows one mismatch toast.
 *   The mapping of a result that is not ok (section 7), by (kind, status, token):
 *     not_paired, unpaired, refused 401 bad_token, refused 403 bad_origin -> pairFirst
 *     storage_blocked -> storageBlocked; app_not_running -> appNotRunning; wrong_program -> wrongProgram; stale_proof -> tryAgain
 *     refused 429 busy -> busy; refused 429 rate_limited -> rateLimited; refused 503 not_ready -> notReady
 *     refused 404 unknown_request -> requestLost; refused 5xx (any other) or refused 200 -> appError; too_large_local with an empty selection -> badLink
 *     wrong_shape -> mismatch; anything else (400, 403 bad_host, 404 not_found, 405, 413, 415, status 0, a 429 with a null or
 *     other token, any other status or kind) -> mismatch
 *   An ok result whose value fails the shape check above is mismatch.
 *   Secrecy: no reply and no tabs.sendMessage payload holds the token, the pairingId, the port or an Authorization header.
 *   Neither handler reads `paired`, `held` or `gen`. A4b injects selectCandidates(tabId, click) for the button.
 *
 * R2 (A3c fix loop 1) against this worker: the poll loop of contentModel is wired to this listener (the loop's send is a dispatch to
 * the real registerHandoff over a fake chrome), the first poll's call is HELD OPEN, a second track starts: the new request must be polled
 * and reach done, and the worker must refuse NONE of the loop's polls (X20: "the content loop never reaches this limit"), also when the
 * first call settles less than 1 000 ms after it started.
 *
 * F1 (A3c fix loop 2, BLOCKING) against this worker: the same wiring, the first call settles FAST (50 ms after it started, inside X20's 1 000 ms
 * spacing) and the new track comes afterwards, at 0, 200, 999, 1 000, 1 999, 2 050 or 3 000 ms after the old poll started. The loop must send the
 * new request's first poll no sooner than 2 000 ms after the old call settled (contentModel.test.ts pins the exact times), so the worker refuses NONE
 * of the loop's polls, the new request carries no failure of its own before the app has seen it (it then tolerates three failed polls, X15, and the
 * fourth poll reaches done), and every poll of the new request is sent. CHANGED case of the R2 block: the control "a second track while the first
 * call has settled long ago ... is polled at once" (the first call had settled 1 500 ms before the track; the poll now waits until 2 000 ms after
 * that settle).
 *
 * G1 (A3c fix loop 3, BLOCKING) against this worker: the same wiring and the same F1 cases, with the WALL clock stepped by +3 000, +60 000 and
 * -3 600 000 ms at the replacement, right before the new track (the monotonic clock does not move by it). The worker's X20 spaces polls on its own
 * monotonic clock (service-worker.ts passes performance.now()), so the loop's first poll of the replacement must go out at monotonic max(track,
 * settle + 2 000 ms) whatever the wall clock did: no poll is refused, the new request has a fresh failure budget (three tolerated failures, then done),
 * and done is reached. The wiring of the loop here passes the new dependency `monoNow` (the FakeClock's monotonic clock, the one the worker's `now`
 * is), as service-worker.ts's worker and content.ts's loop do with performance.now(); every `createPollLoop(...)` of this file does. One more case
 * pins the premise: the worker's X20 itself is unmoved by a wall-clock step (999 ms refused, 1 000 ms accepted). The F1 and R2 cases above are
 * unchanged (the F1 cases now run through the shared playCase helper with no step).
 *
 * AM1 (A3c amendment 1, docs/plans/2026-11-25-phase2-a3-amendment-1.md; owner decision 2026-11-25 on review finding H1): a poll that X20 refuses gets the reply
 * { state: 'wait' }. The amendment wins where it differs from the text above. WHAT CHANGES IN THIS FILE'S CONTRACT:
 *   - SUPERSEDED, the "poll:" paragraph of the message table above (where it says X20 refuses a poll "silently" and where it says the listener "does not return true for
 *     anything else"): a poll that passes the sender rules, the exact key set and REQUEST_ID_RE and is then refused ONLY by X20 (a call of its tab is in flight, or the
 *     previous call of its tab STARTED under 1 000 ms ago) gets EXACTLY ONE reply, { state: 'wait' } (one own key, `state`), sent SYNCHRONOUSLY inside the listener (the specs
 *     read it in the same turn as the dispatch, before anything is awaited), and the listener RETURNS FALSE for it (the channel is not held open). A wait makes no client.call,
 *     sends nothing to a tab, and changes nothing in the worker: it neither moves nor clears the tab's X20 entry (its start time and its in-flight flag stay) and it adds no
 *     entry (sizes() does not change: PA3-3). If sendResponse throws for it (the tab is gone) the error is swallowed: the listener neither throws nor changes state. X20's own
 *     limits are unchanged: one call in flight per tab, starts at least 1 000 ms apart, counted from a call's START. The reply set of a poll is now pending, done, stop or wait.
 *     (The R2 sentence above, "the content loop never reaches this limit", is replaced in the plan by: one content loop never reaches it; only a fresh document's loop after a
 *     navigation can.)
 *   - UNCHANGED, and now REPEATED under X20: every refusal of the message table (each failing sender property, frameId !== 0, a wrong key set, a requestId that fails
 *     REQUEST_ID_RE) is decided FIRST: no reply, no call, no tab message and a listener that does not return true, WHATEVER the tab's X20 entry is (a call in flight, or a
 *     call that started under 1 000 ms ago). A refusal under X20 is never a wait. Where: the nested describe at the end of "sender rules".
 *   - NEW (4.6): wait is a worker-to-content word only. An app reply 200 { state: 'wait' } is not a poll reply; it is a 200 value that fails the shape check, so the poll gets
 *     { state: 'stop', toast: 'mismatch' }, as for any unknown app reply (stub client in "a 200 value", real client in the A3b block).
 *   - NEW, secrecy: no wait reply holds the token, the pairingId, the port or a header (the A3b block, real client).
 *   - NEW, the "AM1: two content loops" describe: two independent content loops (the real createPollLoop, one per document) share ONE registerHandoff and ONE tab. The old
 *     document's loop starts its poll at 0 ms; the new document's loop starts at `navigateAt` ms, when the old loop is page-hidden (the old document is gone). Six variants, each
 *     with explicit start and settle times: the old call held open until 18 000 ms (the client's own bound); started 200 ms before and settled at once; started 900 ms before and
 *     settled at once; started 300 ms before and failed (once with a not-ok result, once with a rejected call); and (plan section 3) started 1 100 ms before and settled 200 ms
 *     before, which gets no wait. Each runs three cases: A (the exact number and times of the waits, the exact times of every poll of the new run, the new run reaches done, and the
 *     app sees at most one call in flight per tab with starts at least 1 000 ms apart), B1 (after the waits, three failed polls, then done: the waits cost no failure) and B2
 *     (after the waits, four failed polls stop the run with tryAgain: the budget is still four). The restart variant (a fresh registerHandoff between the old poll and the new
 *     first poll, the old call still in flight) has its own assertions: ZERO waits, the new poll makes a call at ONCE, and the run reaches done; it is exempt from the spacing
 *     assertion (the limit holds per worker lifetime only, A3-Q21).
 *   - CHANGED helper: the counting helper of the R2, F1 and G1 blocks (`wire`, `wireLoop`) counts a refusal as "no reply, or a wait reply" (read when a case asserts, so that a
 *     wait sent later still counts) instead of "the channel was not held open"; the cases still assert zero refusals: they remain the cross-component proof of E.
 *   - SUPERSEDED CASES (each CHANGED; the line numbers are those of this file BEFORE AM1): :846 (999 ms refused), :861 (a refused poll does not move the limit), :874 (a second
 *     poll while one is in flight), :896 (settled, a poll before 1 000 ms from the START), :1401 (in-flight entries are kept), :1444 (a settled entry younger than 1 000 ms),
 *     :1797 (G1, the worker's X20 follows the monotonic clock). Each asserted "no reply, the channel not held open" for a poll X20 refused; each now asserts one { state: 'wait' }
 *     sent synchronously, the listener returning false, no call, nothing to a tab and an unchanged size probe (the helper `expectWait`). Also CHANGED: :1511 and :1658 (the
 *     counting helpers, above). The amendment names ":2062, the X20-refused poll" as superseded: the case at :2062 (both listeners registered together) contains NO X20-refused
 *     poll (each of its worlds gets one poll or none), so nothing there is superseded; a new case in that block pins a wait with both listeners registered. Reviewed and
 *     UNCHANGED: :1353 (its X20-refused poll is now answered with a wait; its assertion, that nothing is added to the maps, still holds and is the PA3-3 pin for that poll).
 *     Every other poll in this file is accepted or is refused by the message table: no further case is superseded.
 *
 * Not pinned (plan silent): a synchronous throw from tabs.sendMessage, a throwing sendResponse for a pending, done or stop reply (defensive branches; AM1 pins it for a wait), the
 * order of the URL check and the throttle, whether a badLink moves the throttle clock, the reply of a badLink hand-off beyond R3's "once".
 * What these specs do not cover (manual rows of plan section 9): the real menu item's behaviour (rows 12 to 15, 20), a menu click
 * that wakes a stopped worker (row 20), the worker stopping between polls (row 17).
 */
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { CallResult } from '../../extension/src/lib/client';
import { type Candidate, OUTCOMES, REQUEST_ID_RE, TITLE_MAX, URL_MAX } from '../../src/shared/protocol';
import { a3Routes } from '../../src/main/server/handoffRoutes';
import { clickReply, createPollLoop, parseWorkerMessage, type ToastView } from '../../extension/src/lib/contentModel';
import { registerHandoff } from '../../extension/src/lib/handoff';
import { change, select } from '../../extension/src/lib/candidateModel';
import { registerHandlers } from '../../extension/src/lib/messages';
import { AR, EN } from '../../extension/src/lib/strings';
import { createFakeChrome, popupSender, tabSender, type Dispatched, type FakeChrome, type TabSenderOptions } from '../fakes/fake-chrome';
import { FakeClock, flush, until } from './clock';
import { err, json, reject, text } from './fakeFetch';
import { MARKERS, MENU_ID, NAV_CHROME, NAV_EDGE, OUTCOME_TOASTS, PAGE_URL, PAGE_URL_REDUCED, PAIRING_ID, PORT, RID, RID_B, TOKEN, WORKER_TOAST_KEYS, makeRecord, units } from './fixtures';
import { makeWorld, pairMsg, statusMsg, unpairMsg, type World } from './world';

const UA = NAV_CHROME.userAgent;
const HANDOFF = { type: 'fetchly:handoff' };
const poll = (requestId: string = RID): { type: string; requestId: string } => ({ type: 'fetchly:poll', requestId });
const OK_ACCEPTED = { ok: true, value: { requestId: RID } };
const OK_PENDING = { ok: true, value: { state: 'pending' } };
const refused = (status: number, token: string | null): { ok: false; kind: 'refused'; status: number; token: string | null } => ({ ok: false, kind: 'refused', status, token });

interface Call {
  path: string;
  body: unknown;
}

/** The handlers over a fake chrome and a stub client. */
function rig(o: {
  storeEdition?: boolean;
  cookies?: { getAll(d: { url: string }): Promise<unknown> };
  uiLanguage?: string;
  chrome?: FakeChrome;
  clock?: FakeClock;
  selectCandidates?: (tabId: number, click: { frameId: number; documentId?: unknown; tabUrl: string }) => Promise<Candidate[]>;
} = {}) {
  const clock = o.clock ?? new FakeClock();
  const chrome = o.chrome ?? createFakeChrome(o.uiLanguage ? { uiLanguage: o.uiLanguage } : {});
  const calls: Call[] = [];
  const state: { answer: (c: Call) => unknown | Promise<unknown> } = {
    answer: (c) => (c.path === '/v1/handoff' ? OK_ACCEPTED : OK_PENDING),
  };
  const client = {
    call(path: string, body: object): Promise<unknown> {
      const c = { path, body: JSON.parse(JSON.stringify(body)) as unknown };
      calls.push(c);
      return Promise.resolve(state.answer(c));
    },
  };
  /** The size probe of the current module start (NB-e); undefined until the probe exists. */
  let probe: { sizes(): { handoffs: number; polls: number } } | undefined;
  const start = (): void => {
    probe = registerHandoff({
      storeEdition: o.storeEdition ?? false,
      cookies: o.cookies ?? { getAll: async () => null },
      runtime: chrome.runtime, contextMenus: chrome.contextMenus, tabs: chrome.tabs, i18n: chrome.i18n,
      client, nav: { userAgent: UA }, now: clock.now, selectCandidates: o.selectCandidates ?? (async () => []),
    });
  };
  start();
  return {
    clock,
    chrome,
    calls,
    state,
    /** NB-e: the sizes of the two throttle maps now. */
    sizes(): { handoffs: number; polls: number } {
      if (probe === undefined || typeof probe.sizes !== 'function') throw new Error('registerHandoff returns no size probe (NB-e)');
      return probe.sizes();
    },
    /** A restarted worker: listeners gone, menu items kept, closure state gone. */
    restart(): void {
      chrome.restartWorker();
      start();
    },
    answer(v: unknown): void {
      state.answer = () => v;
    },
    /** Dispatches a content-script message and lets the handler finish. An explicit `undefined` sender is sent as it is. */
    async send(message: unknown, ...rest: [sender?: unknown]) {
      const d = chrome.runtime.onMessage.dispatch(message, rest.length > 0 ? rest[0] : tabSender(chrome));
      await flush();
      return d;
    },
    /** Dispatches a menu click. An explicit `undefined` tab is passed as it is (a rest parameter: a default would replace it). */
    async click(info: Record<string, unknown>, ...rest: [tab?: unknown]): Promise<void> {
      const tab = rest.length > 0 ? rest[0] : { id: 7, url: PAGE_URL, title: 'Tab title' };
      chrome.contextMenus.onClicked.dispatch({ menuItemId: MENU_ID, ...info }, tab);
      await flush();
    },
    toasts: () => chrome.tabs.sent.map((s) => s.message),
  };
}
type Rig = ReturnType<typeof rig>;

async function verifyReceiver(r: Rig): Promise<void> {
  const accept = vi.fn(() => ({ ok: true as const, requestId: RID }));
  const route = a3Routes({ handoff: { accept, result: () => null } }).find(entry => entry.path === '/v1/handoff')!;
  const response = await route.handle({
    body: r.calls[0]!.body as Record<string, unknown>, origin: 'chrome-extension://' + r.chrome.runtime.id,
    pairing: { id: PAIRING_ID } as never, port: PORT,
  });
  expect(response.status).toBe(200);
  expect(accept).toHaveBeenCalledTimes(1);
}

describe('YouTube inline preview handoff', () => {
  const url = 'https://www.youtube.com/results?search_query=sample';
  const message = { type: 'fetchly:preview', videoId: 'abcde123_-Z' };
  it('builds the canonical watch URL in the worker, reuses throttling and never reads browser data', async () => {
    let reads = 0;
    const r = rig({
      cookies: { getAll: async () => { reads++; return []; } },
      selectCandidates: async () => { reads++; return []; },
    });
    const sender = tabSender(r.chrome, { url });
    await r.send(message, sender);
    await verifyReceiver(r);
    await r.send(HANDOFF, sender);
    expect(reads).toBe(0);
    expect(r.calls).toEqual([{ path: '/v1/handoff', body: {
      source: 'button', url: 'https://www.youtube.com/watch?v=abcde123_-Z',
      pageTitle: null, referer: null, candidates: [], cookies: null, userAgent: null,
    } }]);
  });
  it('refuses wrong senders, embedded frames, extra keys, invalid IDs and store builds before any call', async () => {
    for (const storeEdition of [false, true]) {
      const r = rig({ storeEdition });
      const sender = tabSender(r.chrome, { url });
      for (const videoId of [true, 'abc', 'abcde123_-Z&', 'a/bcde12345', 'abcde123_-Z\n', null]) {
        await r.send({ ...message, videoId }, sender);
      }
      await r.send({ ...message, url }, sender);
      for (const bad of ['https://youtube.com.fake.org/', 'http://www.youtube.com/', 'https://www.youtube.com:81/', 'https://example.org/']) {
        await r.send(message, tabSender(r.chrome, { url: bad }));
        await r.send(message, tabSender(r.chrome, { url, frameUrl: bad }));
      }
      await r.send(message, tabSender(r.chrome, { url, frameUrl: 'https://m.youtube.com/results' }));
      await r.send(message, { ...sender, url: undefined });
      await r.send(message, { ...sender, id: 'other' });
      await r.send(message, tabSender(r.chrome, { url, frameId: 1 }));
      if (storeEdition) await r.send(message, sender);
      expect(r.calls).toEqual([]);
    }
  });
});

describe('Chrome Web Store edition', () => {
  for (const input of ['menu', 'button']) {
    it(input + ' sends only the selected URL and source and never reads cookies or stream history', async () => {
      let reads = 0;
      const r = rig({ storeEdition: true,
        cookies: { getAll: async () => { reads++; return []; } },
        selectCandidates: async () => { reads++; return []; },
      });
      const url = 'https://files.example.org/clip.mp4';
      if (input === 'menu') await r.click({ linkUrl: url, pageUrl: PAGE_URL });
      else await r.send(HANDOFF, tabSender(r.chrome, { frameId: 0, url }));
      await verifyReceiver(r);
      expect(reads).toBe(0);
      expect(r.calls).toEqual([{ path: '/v1/handoff', body: {
        source: input, url, cookies: null, candidates: [], userAgent: null, pageTitle: null, referer: null,
      } }]);
    });
  }

  it('refuses embedded buttons and restricted origins in both flows', async () => {
    const r = rig({ storeEdition: true });
    await r.send(HANDOFF, tabSender(r.chrome, { frameId: 1 }));
    for (const host of ['YOUTUBE.COM.', 'm.youtube.com', 'youtu.be', 'www.youtube-nocookie.com', 'cdn.googlevideo.com']) {
      const url = 'https://' + host + '/watch';
      await r.click({ linkUrl: url });
      await r.click({ linkUrl: PAGE_URL, pageUrl: url });
      await r.click({ linkUrl: PAGE_URL, frameUrl: url });
      await r.click({ linkUrl: PAGE_URL }, { id: 1, url });
      await r.send(HANDOFF, tabSender(r.chrome, { frameId: 0, url }));
    }
    expect(r.calls).toHaveLength(0);
    await r.click({ linkUrl: 'https://notyoutube.com/file' });
    expect(r.calls).toHaveLength(1);
  });
});

/** Asserts that a message was refused: no reply, no call, nothing to a tab, and the channel not held open. */
async function expectRefused(r: Rig, message: unknown, sender: unknown, why = ''): Promise<void> {
  const before = { calls: r.calls.length, tabs: r.chrome.tabs.sent.length };
  const d = await r.send(message, sender);
  expect(d.sent, `${why}: a reply was sent`).toEqual([]);
  expect(d.returned, `${why}: the channel was kept open`).not.toBe(true);
  expect(r.calls.length, `${why}: a call was made`).toBe(before.calls);
  expect(r.chrome.tabs.sent.length, `${why}: a message went to a tab`).toBe(before.tabs);
}

/** Asserts an accepted poll: the channel was kept open (a browser closes it otherwise) and the delivered reply is exactly `value`. */
async function expectReply(d: Dispatched, value: unknown, why = ''): Promise<void> {
  expect(d.returned, `${why}: the channel was not kept open`).toBe(true);
  expect(d.sent, why).toEqual([value]);
  expect(await d.reply, `${why}: the delivered reply`).toEqual(value);
}

// ---------------------------------------------------------------------------------------------
/** AM1: the one reply of a poll that X20 refuses. */
const WAIT = { state: 'wait' };
/** AM1: a reply that is exactly { state: 'wait' } (one own key). */
const isWaitReply = (v: unknown): boolean => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 1 && (v as { state?: unknown }).state === 'wait';
/**
 * AM1: how many of these dispatched polls the worker refused: no reply (it neither held the channel nor sent anything), or a { state: 'wait' } reply. Meant to be read late, when a
 * case asserts, so that a wait sent after the dispatch counts too.
 */
const refusals = (ds: Dispatched[]): number => ds.filter((d) => (d.returned !== true && d.sent.length === 0) || d.sent.some(isWaitReply)).length;

/**
 * AM1 (AM1-2): a poll that passes the message table and is refused only by X20. It is dispatched and looked at IN THE SAME TURN: the first expectations run before anything is
 * awaited, so a wait that is sent later (with the channel held open) fails them. It gets exactly one reply, { state: 'wait' } with one own key; the listener returns false; no call is
 * made; nothing goes to a tab; and the X20 map is as it was (a wait adds no state and moves no entry).
 */
async function expectWait(r: Rig, tabId = 7, why = '', requestId: string = RID): Promise<void> {
  const before = { calls: r.calls.length, tabs: r.chrome.tabs.sent.length, sizes: r.sizes() };
  const d = r.chrome.runtime.onMessage.dispatch(poll(requestId), tabSender(r.chrome, { tabId }));
  expect(d.sent, `${why}: no { state: 'wait' } was sent inside the listener`).toStrictEqual([WAIT]);
  expect(d.returned, `${why}: the listener did not return false`).toBe(false);
  expect(r.calls.length, `${why}: a call was made`).toBe(before.calls);
  await flush();
  expect(d.sent, `${why}: the poll got more than one reply`).toStrictEqual([WAIT]);
  expect(Object.keys(d.sent[0] as object), `${why}: the wait has another key`).toEqual(['state']);
  expect(await d.reply, `${why}: the delivered reply`).toStrictEqual(WAIT);
  expect(r.calls.length, `${why}: a call was made later`).toBe(before.calls);
  expect(r.chrome.tabs.sent.length, `${why}: a message went to a tab`).toBe(before.tabs);
  expect(r.sizes(), `${why}: a wait changed the X20 map`).toEqual(before.sizes);
}

describe('sender rules (N9): each failing property gives no reply and no call', () => {
  const good = (r: Rig, over: Record<string, unknown> = {}): Record<string, unknown> => ({ ...tabSender(r.chrome), ...over });
  const goodTab = (r: Rig, over: Record<string, unknown>): Record<string, unknown> => ({ ...tabSender(r.chrome), tab: { ...tabSender(r.chrome).tab, ...over } });
  const senders = (r: Rig): [string, unknown][] => [
    ['another extension id', good(r, { id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' })],
    ['no id', good(r, { id: undefined })],
    ['an id of another type', good(r, { id: 7 })],
    ['no tab', good(r, { tab: undefined })],
    ['tab null', good(r, { tab: null })],
    ['tab a string', good(r, { tab: 'https://example.com/' })],
    ['tab.id undefined', goodTab(r, { id: undefined })],
    ['tab.id a string', goodTab(r, { id: '7' })],
    ['tab.id a fraction', goodTab(r, { id: 1.5 })],
    ['tab.id NaN', goodTab(r, { id: Number.NaN })],
    ['tab.id Infinity', goodTab(r, { id: Number.POSITIVE_INFINITY })],
    ['tab.id null', goodTab(r, { id: null })],
    ['frameId undefined', good(r, { frameId: undefined })],
    ['frameId a string', good(r, { frameId: '0' })],
    ['frameId a fraction', good(r, { frameId: 0.5 })],
    ['frameId NaN', good(r, { frameId: Number.NaN })],
    ['frameId null', good(r, { frameId: null })],
    ['tab.url undefined', goodTab(r, { url: undefined })],
    ['tab.url empty', goodTab(r, { url: '' })],
    ['tab.url text that is not a URL', goodTab(r, { url: 'not a url' })],
    ['tab.url of the extension itself', goodTab(r, { url: r.chrome.runtime.getURL('popup.html') })],
    ['tab.url chrome://', goodTab(r, { url: 'chrome://settings/' })],
    ['tab.url about:blank', goodTab(r, { url: 'about:blank' })],
    ['tab.url file:', goodTab(r, { url: 'file:///C:/a.html' })],
    ['tab.url ftp:', goodTab(r, { url: 'ftp://example.com/a' })],
    ['tab.url javascript:', goodTab(r, { url: 'javascript:void(0)' })],
    ['tab.url data:', goodTab(r, { url: 'data:text/html,x' })],
    ['tab.url blob:', goodTab(r, { url: 'blob:https://example.com/1' })],
    ['tab.url a number', goodTab(r, { url: 5 })],
    ['a sender that is null', null],
    ['a sender that is undefined', undefined],
    ['a sender that is a string', 'sender'],
    ['a sender that is a number', 3],
    ['the popup (no tab)', popupSender(r.chrome)],
  ];

  it('the handoff message is accepted from a good sender, in the top frame and in a sub-frame', async () => {
    for (const frameId of [0, 5]) {
      const r = rig();
      const d = await r.send(HANDOFF, tabSender(r.chrome, { frameId }));
      expect(r.calls, `frame ${frameId}`).toHaveLength(1);
      // R3 (CHANGED from "at most one"): an accepted hand-off is answered exactly once, and the channel was kept open for it.
      expect(d.sent, `frame ${frameId}`).toHaveLength(1);
      expect(d.returned, `frame ${frameId}`).toBe(true);
    }
  });

  it('the handoff message is refused for every failing sender property', async () => {
    const r = rig();
    for (const [why, sender] of senders(r)) await expectRefused(r, HANDOFF, sender, why);
  });

  it('the poll message is accepted from a good sender in frame 0 and refused for every failing sender property', async () => {
    const ok = rig();
    const d = await ok.send(poll(), tabSender(ok.chrome));
    expect(ok.calls).toEqual([{ path: '/v1/handoff/result', body: { requestId: RID } }]);
    await expectReply(d, { state: 'pending' });
    const r = rig();
    for (const [why, sender] of senders(r)) await expectRefused(r, poll(), sender, why);
  });

  it('a poll from a sub-frame is refused: frameId must be 0', async () => {
    const r = rig();
    for (const frameId of [1, 2, 7, 100]) await expectRefused(r, poll(), tabSender(r.chrome, { frameId, tabId: 50 + frameId }), `frame ${frameId}`);
    await expectRefused(r, poll(), { ...tabSender(r.chrome), frameId: -1 }, 'frame -1');
  });

  it('a tab.url of http: and https: (any case, with query and hash) is accepted', async () => {
    for (const url of ['http://a.example/', 'https://a.example/x?y=1#z', 'HTTPS://A.EXAMPLE/']) {
      const r = rig();
      await r.send(HANDOFF, tabSender(r.chrome, { url }));
      expect(r.calls, url).toHaveLength(1);
    }
  });

  describe('the message must have exactly its key set', () => {
    it.each([
      ['handoff with an extra key', { type: 'fetchly:handoff', url: 'https://evil.example/' }],
      ['handoff with an extra undefined key', { type: 'fetchly:handoff', extra: undefined }],
      ['handoff with no type', {}],
      ['handoff in another case', { type: 'FETCHLY:HANDOFF' }],
      ['an unknown type', { type: 'fetchly:other' }],
      ['an array', ['fetchly:handoff']],
      ['a string', 'fetchly:handoff'],
      ['null', null],
      ['undefined', undefined],
      ['a message that inherits its type', Object.create({ type: 'fetchly:handoff' })],
      ['poll with no requestId', { type: 'fetchly:poll' }],
      ['poll with an extra key', { type: 'fetchly:poll', requestId: RID, extra: 1 }],
      ['poll with a 21-character id', poll(RID.slice(0, 21))],
      ['poll with a 23-character id', poll(`${RID}a`)],
      ['poll with a base64 character (+)', poll(`${RID.slice(0, 21)}+`)],
      ['poll with a base64 character (/)', poll(`${RID.slice(0, 21)}/`)],
      ['poll with padding (=)', poll(`${RID.slice(0, 21)}=`)],
      ['poll with an empty id', poll('')],
      ['poll with a space in the id', poll(`${RID.slice(0, 21)} `)],
      ['poll with a number as id', { type: 'fetchly:poll', requestId: 1234567890 }],
      ['poll with null as id', { type: 'fetchly:poll', requestId: null }],
      ['poll with an array as id', { type: 'fetchly:poll', requestId: [RID] }],
      ['poll with a newline in the id', poll(`${RID.slice(0, 21)}\n`)],
    ] as [string, unknown][])('refuses %s', async (why, message) => {
      const r = rig();
      await expectRefused(r, message, tabSender(r.chrome), why);
    });

    it('accepts a request id of exactly 22 characters of the alphabet (every class: upper, lower, digit, - and _)', async () => {
      const r = rig();
      const id = 'AZaz09-_AZaz09-_AZaz09';
      expect(REQUEST_ID_RE.test(id)).toBe(true);
      const d = await r.send(poll(id), tabSender(r.chrome));
      expect(r.calls).toEqual([{ path: '/v1/handoff/result', body: { requestId: id } }]);
      expect(d.sent).toHaveLength(1);
    });
  });

  it('a status, pair or unpair message from a tab is not A3\'s: it gets no reply from the A3 listener', async () => {
    const r = rig();
    for (const m of [statusMsg, unpairMsg, pairMsg()]) await expectRefused(r, m, tabSender(r.chrome), String(m.type));
  });

  // AM1 (AM1-2, step 1): the sender rules, the exact key set and REQUEST_ID_RE are checked BEFORE X20, whatever the tab's X20 entry is. A message that fails any of them gets no
  // reply, makes no call and does not hold the channel: never a wait. Each refusal below is repeated in the two X20 states of tab 7.
  describe('AM1: the same refusals while the tab\'s X20 entry is refusing: no reply, no call, never a wait', () => {
    const STATES = ['a call in flight', 'a call that started under 1 000 ms ago'] as const;
    type State = (typeof STATES)[number];

    /**
     * A rig whose tab 7 has an X20 entry that refuses a good poll right now. The premise is asserted (a good poll gets a wait), so a refusal below cannot pass because the entry
     * was not there. `finish` lets a held call settle.
     */
    async function refusing(state: State): Promise<{ r: Rig; finish(): Promise<void> }> {
      const r = rig();
      let release: (v: unknown) => void = () => undefined;
      if (state === 'a call in flight') {
        r.state.answer = () => new Promise((resolve) => (release = resolve));
        r.chrome.runtime.onMessage.dispatch(poll(), tabSender(r.chrome));
        await flush();
        r.clock.advance(300);
      } else {
        await r.send(poll(), tabSender(r.chrome));
        r.clock.advance(400);
      }
      expect(r.calls, `${state}: the first poll made one call`).toHaveLength(1);
      await expectWait(r, 7, `${state}: the premise, a good poll is refused by X20`);
      return {
        r,
        finish: async () => {
          release(OK_PENDING);
          await flush();
        },
      };
    }

    const BAD_MESSAGES: [string, unknown][] = [
      ['a poll with no requestId', { type: 'fetchly:poll' }],
      ['a poll with an extra key', { type: 'fetchly:poll', requestId: RID, extra: 1 }],
      ['a poll with an extra undefined key', { type: 'fetchly:poll', requestId: RID, extra: undefined }],
      ['a poll with no type', { requestId: RID }],
      ['a poll type in another case', { type: 'FETCHLY:POLL', requestId: RID }],
      ['a poll with a 21-character id', poll(RID.slice(0, 21))],
      ['a poll with a 23-character id', poll(`${RID}a`)],
      ['a poll with a base64 character (+)', poll(`${RID.slice(0, 21)}+`)],
      ['a poll with a base64 character (/)', poll(`${RID.slice(0, 21)}/`)],
      ['a poll with padding (=)', poll(`${RID.slice(0, 21)}=`)],
      ['a poll with an empty id', poll('')],
      ['a poll with a space in the id', poll(`${RID.slice(0, 21)} `)],
      ['a poll with a number as id', { type: 'fetchly:poll', requestId: 1234567890 }],
      ['a poll with null as id', { type: 'fetchly:poll', requestId: null }],
      ['a poll with an array as id', { type: 'fetchly:poll', requestId: [RID] }],
      ['a poll with a newline in the id', poll(`${RID.slice(0, 21)}\n`)],
      ['a message that is not A3\'s (status)', statusMsg],
    ];

    it.each(STATES)('%s: every failing sender property gives no reply and no call', async (state) => {
      const { r, finish } = await refusing(state);
      for (const [why, sender] of senders(r)) await expectRefused(r, poll(), sender, `${state}: ${why}`);
      // The refusals left the entry as it was.
      await expectWait(r, 7, `${state}: a good poll afterwards`);
      await finish();
    });

    it.each(STATES)('%s: a poll from a sub-frame (frameId !== 0) gets no reply and no call', async (state) => {
      const { r, finish } = await refusing(state);
      for (const frameId of [1, 2, 7, 100, -1]) await expectRefused(r, poll(), tabSender(r.chrome, { frameId }), `${state}: frame ${frameId}`);
      await expectWait(r, 7, `${state}: a good poll afterwards`);
      await finish();
    });

    it.each(STATES)('%s: a wrong key set, a requestId that fails REQUEST_ID_RE and a message of another kind get no reply and no call', async (state) => {
      const { r, finish } = await refusing(state);
      for (const [why, message] of BAD_MESSAGES) await expectRefused(r, message, tabSender(r.chrome), `${state}: ${why}`);
      await expectWait(r, 7, `${state}: a good poll afterwards`);
      await finish();
    });
  });
});

// ---------------------------------------------------------------------------------------------
describe('the button (X10 message, X12)', () => {
  it('a sender without documentId still posts once with the tab URL, title, user agent and an empty selection', async () => {
    const r = rig();
    await r.send(HANDOFF, tabSender(r.chrome, { url: PAGE_URL, title: 'My title' }));
    expect(r.calls).toEqual([{ path: '/v1/handoff', body: { source: 'button', url: PAGE_URL, pageTitle: 'My title', referer: null, userAgent: UA, candidates: [], cookies: null } }]);
  });

  it('the message carries no URL: a url the page might add to a message is not used (a refused message), and the tab\'s url is', async () => {
    const r = rig();
    await expectRefused(r, { type: 'fetchly:handoff', url: 'https://evil.example/' }, tabSender(r.chrome), 'extra url key');
    await r.send(HANDOFF, tabSender(r.chrome, { url: 'https://good.example/p' }));
    expect((r.calls[0]?.body as { url: string }).url).toBe('https://good.example/p');
  });

  it('a click in a sub-frame sends the TAB\'s url, and the track message goes to frame 0 of that tab', async () => {
    const r = rig();
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 9, frameId: 4, url: PAGE_URL, frameUrl: 'https://embed.example/player?x=1' }));
    expect((r.calls[0]?.body as { url: string }).url).toBe(PAGE_URL);
    expect(r.chrome.tabs.sent).toHaveLength(1);
    expect(r.chrome.tabs.sent[0]).toMatchObject({ tabId: 9, message: { type: 'fetchly:track', requestId: RID }, options: { frameId: 0 } });
  });

  it('a tab with no title sends pageTitle null; a title with a control character loses it; a long title is cut to 512', async () => {
    const r = rig();
    await r.send(HANDOFF, { ...tabSender(r.chrome, { tabId: 1 }), tab: { id: 1, url: PAGE_URL } });
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 2, title: 'a\nb' }));
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 3, title: units(600) }));
    expect(r.calls.map((c) => (c.body as { pageTitle: unknown }).pageTitle)).toEqual([null, 'ab', units(TITLE_MAX)]);
  });

  it('a url over URL_MAX shows badLink in frame 0 and calls nothing; exactly URL_MAX is sent', async () => {
    const base = 'https://example.com/';
    const r = rig();
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 1, url: base + units(URL_MAX - base.length + 1) }));
    expect(r.calls).toHaveLength(0);
    expect(r.chrome.tabs.sent.map((s) => [s.tabId, s.message, s.options])).toEqual([[1, { type: 'fetchly:toast', toast: 'badLink' }, { frameId: 0 }]]);
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 2, url: base + units(URL_MAX - base.length) }));
    expect(r.calls).toHaveLength(1);
  });

  it('a successful accept sends exactly one track message, { type, requestId }, to frame 0 of the tab', async () => {
    const r = rig();
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 12 }));
    expect(r.chrome.tabs.sent).toHaveLength(1);
    const sent = r.chrome.tabs.sent[0];
    expect(sent?.tabId).toBe(12);
    expect(sent?.message).toEqual({ type: 'fetchly:track', requestId: RID });
    expect(sent?.options).toEqual({ frameId: 0 });
  });
});

describe('the menu (X11)', () => {
  const LINK = 'https://files.example/a.zip';

  it('sends the link, the reduced frame address as the referer and the tab\'s title', async () => {
    const r = rig();
    await r.click({ linkUrl: LINK, frameUrl: 'https://frame.example/dl?x=1#y', pageUrl: PAGE_URL });
    expect(r.calls).toEqual([{ path: '/v1/handoff', body: { source: 'menu', url: LINK, pageTitle: 'Tab title', referer: 'https://frame.example/dl', userAgent: UA, candidates: [], cookies: null } }]);
    expect(r.chrome.tabs.sent).toHaveLength(1);
    expect(r.chrome.tabs.sent[0]).toMatchObject({ tabId: 7, message: { type: 'fetchly:track', requestId: RID }, options: { frameId: 0 } });
  });

  it('prefers linkUrl to srcUrl and frameUrl to pageUrl; falls back to srcUrl and pageUrl; reduces the referer', async () => {
    const r = rig();
    await r.click({ linkUrl: LINK, srcUrl: 'https://cdn.example/c.mp4', frameUrl: 'https://f.example/a?q=1', pageUrl: 'https://top.example/p' });
    r.clock.advance(3000);
    await r.click({ srcUrl: 'https://cdn.example/c.mp4', pageUrl: PAGE_URL });
    const bodies = r.calls.map((c) => c.body as { url: string; referer: string | null });
    expect(bodies.map((b) => b.url)).toEqual([LINK, 'https://cdn.example/c.mp4']);
    expect(bodies.map((b) => b.referer)).toEqual(['https://f.example/a', PAGE_URL_REDUCED]);
  });

  it.each([
    ['a blob: video', { srcUrl: 'blob:https://example.com/7b1d1f0e-5e0a-4c53-9a7c-0d0f1e2a3b4c' }],
    ['a data: source', { srcUrl: 'data:video/mp4;base64,AAAA' }],
    ['a javascript: link', { linkUrl: 'javascript:void(0)', srcUrl: 'https://cdn.example/c.mp4' }],
    ['no url at all', {}],
  ])('%s shows badLink and sends nothing', async (_n, info) => {
    const r = rig();
    await r.click(info);
    expect(r.calls).toHaveLength(0);
    expect(r.chrome.tabs.sent.map((s) => [s.tabId, s.message, s.options])).toEqual([[7, { type: 'fetchly:toast', toast: 'badLink' }, { frameId: 0 }]]);
  });

  it.each([
    ['another menu item id', { menuItemId: 'other-item', linkUrl: LINK }],
    ['no menu item id', { menuItemId: undefined, linkUrl: LINK }],
    ['an id that only starts like ours', { menuItemId: 'fetchly-send2', linkUrl: LINK }],
    ['a numeric id', { menuItemId: 5, linkUrl: LINK }],
  ])('a click with %s is ignored: nothing sent, nothing shown', async (_n, info) => {
    const r = rig();
    r.chrome.contextMenus.onClicked.dispatch(info, { id: 7, url: PAGE_URL, title: 't' });
    await flush();
    expect(r.calls).toHaveLength(0);
    expect(r.chrome.tabs.sent).toHaveLength(0);
  });

  it.each([
    ['no tab', undefined],
    ['a tab without an id', { url: PAGE_URL }],
    ['a tab id that is not an integer', { id: '7', url: PAGE_URL }],
    ['a tab id that is a fraction', { id: 1.5, url: PAGE_URL }],
  ])('a click with %s is ignored: there is no tab to show a toast in', async (_n, tab) => {
    const r = rig();
    await r.click({ linkUrl: LINK }, tab);
    expect(r.calls).toHaveLength(0);
    expect(r.chrome.tabs.sent).toHaveLength(0);
  });

  it('a menu hand-off from a tab with no title sends pageTitle null', async () => {
    const r = rig();
    await r.click({ linkUrl: LINK }, { id: 7, url: PAGE_URL });
    expect((r.calls[0]?.body as { pageTitle: unknown }).pageTitle).toBeNull();
  });

  it('the menu has no sender check to fail, but it is throttled per tab like the button', async () => {
    const r = rig();
    await r.click({ linkUrl: LINK });
    await r.click({ linkUrl: LINK });
    expect(r.calls).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------
describe('the menu item is made at every module start, with the click listener first (X11, G2)', () => {
  it('adds onClicked before removeAll, both in the first turn (no await before them), and creates the item once, after removeAll', async () => {
    const chrome = createFakeChrome();
    rig({ chrome });
    // Nothing has been awaited since registerHandoff returned.
    expect(chrome.contextMenus.calls).toEqual(['onClicked.addListener', 'removeAll']);
    expect(chrome.contextMenus.onClicked.count).toBe(1);
    expect(chrome.runtime.onMessage.count).toBe(1);
    await flush();
    expect(chrome.contextMenus.calls).toEqual(['onClicked.addListener', 'removeAll', 'create']);
    expect(chrome.contextMenus.items).toHaveLength(1);
  });

  it('create waits for removeAll: while removeAll has not settled, nothing is created, yet a click is already handled', async () => {
    const chrome = createFakeChrome();
    const release = chrome.contextMenus.holdRemoveAll();
    const r = rig({ chrome });
    await flush();
    expect(chrome.contextMenus.calls).toEqual(['onClicked.addListener', 'removeAll']);
    expect(chrome.contextMenus.items).toHaveLength(0);
    // The click that woke this worker is delivered although the item is not rebuilt yet.
    await r.click({ linkUrl: 'https://files.example/a.zip' });
    expect(r.calls).toHaveLength(1);
    release();
    await flush();
    expect(chrome.contextMenus.calls).toEqual(['onClicked.addListener', 'removeAll', 'create']);
    expect(chrome.contextMenus.items).toHaveLength(1);
  });

  it('the item has id fetchly-send, the three contexts and the two http(s) document patterns', async () => {
    const chrome = createFakeChrome();
    rig({ chrome });
    await flush();
    const item = chrome.contextMenus.items[0] as { id: unknown; title: unknown; contexts: string[]; documentUrlPatterns: string[] };
    expect(item.id).toBe('fetchly-send');
    expect([...item.contexts].sort()).toEqual(['audio', 'link', 'video']);
    expect([...item.documentUrlPatterns].sort()).toEqual(['http://*/*', 'https://*/*']);
  });

  it('the title is the browser language\'s sendWithFetchly: English, and Arabic for an Arabic browser', async () => {
    for (const [lang, strings] of [['en-US', EN], ['ar-EG', AR], ['fr-FR', EN], ['ar', AR]] as const) {
      const chrome = createFakeChrome({ uiLanguage: lang });
      rig({ chrome });
      await flush();
      expect((chrome.contextMenus.items[0] as { title: unknown }).title, lang).toBe(strings.sendWithFetchly);
    }
    expect(EN.sendWithFetchly).toBe('Download with Fetchly');
  });

  it('a worker restart adds exactly one listener of each kind and one item: never two, never a duplicate id', async () => {
    const r = rig();
    await flush();
    for (let i = 0; i < 3; i += 1) {
      r.restart();
      expect(r.chrome.contextMenus.onClicked.count, `restart ${i + 1}`).toBe(1);
      expect(r.chrome.runtime.onMessage.count, `restart ${i + 1}`).toBe(1);
      await flush();
      expect(r.chrome.contextMenus.items, `restart ${i + 1}`).toHaveLength(1);
    }
    expect(r.chrome.contextMenus.duplicateCreates).toBe(0);
    expect(r.chrome.contextMenus.calls.filter((c) => c === 'removeAll')).toHaveLength(4);
    expect(r.chrome.contextMenus.calls.filter((c) => c === 'create')).toHaveLength(4);
  });

  it('every module start puts onClicked.addListener before that start\'s removeAll', async () => {
    const r = rig();
    await flush();
    r.restart();
    await flush();
    expect(r.chrome.contextMenus.calls).toEqual(['onClicked.addListener', 'removeAll', 'create', 'onClicked.addListener', 'removeAll', 'create']);
  });

  it('a removeAll that rejects throws nothing and leaves no unhandled rejection; the click listener stays and works', async () => {
    const chrome = createFakeChrome();
    chrome.contextMenus.removeAllRejectsWith = new Error('boom');
    const r = rig({ chrome });
    await flush();
    expect(chrome.contextMenus.onClicked.count).toBe(1);
    await r.click({ linkUrl: 'https://files.example/a.zip' });
    expect(r.calls).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------
describe('the CallResult mapping of section 7, row by row', () => {
  // [label, what client.call resolves with, toast key]
  const ROWS = [
    ['not_paired', { ok: false, kind: 'not_paired' }, 'pairFirst'],
    ['unpaired', { ok: false, kind: 'unpaired' }, 'pairFirst'],
    ['401 bad_token', refused(401, 'bad_token'), 'pairFirst'],
    ['403 bad_origin', refused(403, 'bad_origin'), 'pairFirst'],
    ['storage_blocked', { ok: false, kind: 'storage_blocked' }, 'storageBlocked'],
    ['app_not_running', { ok: false, kind: 'app_not_running' }, 'appNotRunning'],
    ['wrong_program', { ok: false, kind: 'wrong_program' }, 'wrongProgram'],
    ['stale_proof', { ok: false, kind: 'stale_proof' }, 'tryAgain'],
    ['429 busy', refused(429, 'busy'), 'busy'],
    ['429 rate_limited', refused(429, 'rate_limited'), 'rateLimited'],
    ['503 not_ready', refused(503, 'not_ready'), 'notReady'],
    ['404 unknown_request', refused(404, 'unknown_request'), 'requestLost'],
    ['500 with no token', refused(500, null), 'appError'],
    ['502 with no token', refused(502, null), 'appError'],
    ['503 with no token (another 5xx reading)', refused(503, null), 'appError'],
    ['503 with another token', refused(503, 'storage_unavailable'), 'appError'],
    ['504 with a busy token', refused(504, 'busy'), 'appError'],
    ['599', refused(599, null), 'appError'],
    ['500 with the not_ready token (the status is not 503)', refused(500, 'not_ready'), 'appError'],
    ['200 that is not JSON', refused(200, null), 'appError'],
    ['too_large_local', { ok: false, kind: 'too_large_local' }, 'badLink'],
    ['wrong_shape', { ok: false, kind: 'wrong_shape' }, 'mismatch'],
    // The catch-all (N9).
    ['400 bad_request', refused(400, 'bad_request'), 'mismatch'],
    ['400 with no token', refused(400, null), 'mismatch'],
    ['403 bad_host', refused(403, 'bad_host'), 'mismatch'],
    ['403 pairing_closed', refused(403, 'pairing_closed'), 'mismatch'],
    ['403 with no token', refused(403, null), 'mismatch'],
    ['401 with no token', refused(401, null), 'mismatch'],
    ['401 bad_code', refused(401, 'bad_code'), 'mismatch'],
    ['404 not_found', refused(404, 'not_found'), 'mismatch'],
    ['404 with no token', refused(404, null), 'mismatch'],
    ['404 with the not_ready token', refused(404, 'not_ready'), 'mismatch'],
    ['405 method_not_allowed', refused(405, 'method_not_allowed'), 'mismatch'],
    ['413 too_large', refused(413, 'too_large'), 'mismatch'],
    ['415 bad_content_type', refused(415, 'bad_content_type'), 'mismatch'],
    ['status 0 (an opaque redirect)', refused(0, null), 'mismatch'],
    ['429 with no token', refused(429, null), 'mismatch'],
    ['429 with another token', refused(429, 'unknown_request'), 'mismatch'],
    ['503 with a busy token (the status is 5xx, the token is not not_ready)', refused(503, 'busy'), 'appError'],
    ['301', refused(301, null), 'mismatch'],
    ['418', refused(418, null), 'mismatch'],
    ['an unknown kind', { ok: false, kind: 'something_new' }, 'mismatch'],
  ] as const;

  it('covers each client failure kind explicitly, independent of the catch-all', () => {
    type FailureKind = Extract<CallResult, { ok: false }>['kind'];
    type Covered = Exclude<(typeof ROWS)[number][1]['kind'], 'something_new'>;
    expectTypeOf<Covered>().toEqualTypeOf<FailureKind>();
  });

  it('covers every bilingual worker toast through client results or exact-media selection', () => {
    const keys = new Set([...ROWS.map((r) => r[2]), 'mediaUnavailable']);
    expect(keys).toEqual(new Set(WORKER_TOAST_KEYS));
    for (const k of WORKER_TOAST_KEYS) {
      expect(Object.keys(EN), k).toContain(k);
      expect(Object.keys(AR), k).toContain(k);
    }
  });

  it.each(ROWS)('hand-off: %s gives the toast', async (_label, result, toast) => {
    const r = rig();
    r.answer(result);
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 7 }));
    expect(r.calls).toHaveLength(1);
    expect(r.chrome.tabs.sent.map((s) => [s.tabId, s.message, s.options])).toEqual([[7, { type: 'fetchly:toast', toast }, { frameId: 0 }]]);
  });

  it.each(ROWS)('menu: %s gives the toast', async (_label, result, toast) => {
    const r = rig();
    r.answer(result);
    await r.click({ linkUrl: 'https://files.example/a.zip' });
    expect(r.chrome.tabs.sent.map((s) => [s.tabId, s.message, s.options])).toEqual([[7, { type: 'fetchly:toast', toast }, { frameId: 0 }]]);
  });

  it.each(ROWS)('poll: %s replies stop with the toast', async (_label, result, toast) => {
    const r = rig();
    r.answer(result);
    const d = await r.send(poll(), tabSender(r.chrome));
    expect(r.calls).toEqual([{ path: '/v1/handoff/result', body: { requestId: RID } }]);
    await expectReply(d, { state: 'stop', toast });
    expect(r.chrome.tabs.sent).toHaveLength(0);
  });

  describe('a 200 value', () => {
    it('a hand-off 200 with exactly { requestId } matching REQUEST_ID_RE starts tracking that id', async () => {
      const r = rig();
      r.answer({ ok: true, value: { requestId: RID_B } });
      await r.send(HANDOFF);
      expect(r.chrome.tabs.sent.map((s) => s.message)).toEqual([{ type: 'fetchly:track', requestId: RID_B }]);
    });

    it.each([
      ['an extra key', { requestId: RID, extra: 1 }],
      ['an extra key holding a secret-looking value', { requestId: RID, token: 'x' }],
      ['no requestId', {}],
      ['a 21-character id', { requestId: RID.slice(0, 21) }],
      ['a 23-character id', { requestId: `${RID}a` }],
      ['a base64 id (+)', { requestId: `${RID.slice(0, 21)}+` }],
      ['a numeric id', { requestId: 12 }],
      ['a null id', { requestId: null }],
      ['the result shape', { state: 'pending' }],
    ])('a hand-off 200 with %s is mismatch, and nothing is tracked', async (_n, value) => {
      const r = rig();
      r.answer({ ok: true, value });
      await r.send(HANDOFF);
      expect(r.chrome.tabs.sent.map((s) => s.message)).toEqual([{ type: 'fetchly:toast', toast: 'mismatch' }]);
    });

    it('a poll 200 of { state: "pending" } replies pending', async () => {
      const r = rig();
      r.answer(OK_PENDING);
      const d = await r.send(poll());
      await expectReply(d, { state: 'pending' });
    });

    it.each(OUTCOME_TOASTS.map((o) => o[0]))('a poll 200 of done with the outcome %s is passed through unchanged, with its message', async (outcome) => {
      const r = rig();
      for (const message of ['', 'some text']) {
        r.answer({ ok: true, value: { state: 'done', outcome, message } });
        r.clock.advance(1000);
        const d = await r.send(poll());
        await expectReply(d, { state: 'done', outcome, message }, `${outcome} ${message}`);
      }
    });

    it('the eight outcomes of the protocol are exactly the eight the worker passes', () => {
      expect([...OUTCOMES].sort()).toEqual(OUTCOME_TOASTS.map((o) => o[0]).sort());
    });

    it.each([
      ['an unknown outcome', { state: 'done', outcome: 'bogus', message: '' }],
      ['a prototype name as the outcome', { state: 'done', outcome: 'toString', message: '' }],
      ['no outcome', { state: 'done', message: '' }],
      ['no message', { state: 'done', outcome: 'opened' }],
      ['a message that is not a string', { state: 'done', outcome: 'opened', message: 5 }],
      ['a null message', { state: 'done', outcome: 'opened', message: null }],
      ['an extra key on done', { state: 'done', outcome: 'opened', message: '', extra: 1 }],
      ['an extra key on pending', { state: 'pending', extra: 1 }],
      ['an unknown state', { state: 'other' }],
      ['no state', {}],
      ['a state of another type', { state: 1 }],
      ['the hand-off shape', { requestId: RID }],
    ])('a poll 200 with %s is stop with mismatch', async (_n, value) => {
      const r = rig();
      r.answer({ ok: true, value });
      const d = await r.send(poll());
      await expectReply(d, { state: 'stop', toast: 'mismatch' });
    });

    // AM1 (4.6): `wait` is a worker-to-content word only. An app reply 200 { state: 'wait' } is not a poll reply: it is an unknown value, so the poll gets stop with mismatch. The
    // call was made, and the channel was held open for its answer (this is not an X20 wait).
    it('AM1: an app reply 200 { state: "wait" } is not passed through: the poll gets stop with mismatch', async () => {
      const r = rig();
      r.answer({ ok: true, value: { state: 'wait' } });
      const d = await r.send(poll());
      expect(r.calls).toEqual([{ path: '/v1/handoff/result', body: { requestId: RID } }]);
      await expectReply(d, { state: 'stop', toast: 'mismatch' });
    });
  });
});

// ---------------------------------------------------------------------------------------------
describe('X12: one hand-off per tab per 3 s', () => {
  const sendFrom = (r: Rig, tabId: number) => r.send(HANDOFF, tabSender(r.chrome, { tabId }));

  it('a second hand-off 2 999 ms after the first is dropped silently; 3 000 ms after it is sent', async () => {
    const r = rig();
    await sendFrom(r, 7);
    expect(r.calls).toHaveLength(1);
    r.clock.advance(2999);
    const dropped = await sendFrom(r, 7);
    expect(r.calls).toHaveLength(1);
    // Dropped silently as far as the user's page goes: no call, nothing to frame 0. R3 (CHANGED from "no reply, channel not kept open"):
    // the hand-off message itself is still answered, once, with nothing, so that the clicked button is not left waiting.
    expect(dropped.sent).toEqual([undefined]);
    expect(dropped.returned).toBe(true);
    expect(r.chrome.tabs.sent).toHaveLength(1);
    r.clock.advance(1);
    await sendFrom(r, 7);
    expect(r.calls).toHaveLength(2);
  });

  it('the 3 000 ms count from the last ACCEPTED hand-off: a dropped one does not move it', async () => {
    const r = rig();
    await sendFrom(r, 7);
    r.clock.advance(2999);
    await sendFrom(r, 7);
    r.clock.advance(1);
    await sendFrom(r, 7);
    expect(r.calls).toHaveLength(2);
    // And the clock restarts at the second accepted one.
    r.clock.advance(2999);
    await sendFrom(r, 7);
    expect(r.calls).toHaveLength(2);
    r.clock.advance(1);
    await sendFrom(r, 7);
    expect(r.calls).toHaveLength(3);
  });

  it('immediately, and at 1 ms, 1 000 ms and 2 000 ms are dropped too', async () => {
    const r = rig();
    await sendFrom(r, 7);
    for (const ms of [0, 1, 999, 1000]) {
      r.clock.advance(ms);
      await sendFrom(r, 7);
    }
    expect(r.calls).toHaveLength(1);
  });

  it('another tab is not affected, and has its own 3 000 ms', async () => {
    const r = rig();
    await sendFrom(r, 7);
    r.clock.advance(1);
    await sendFrom(r, 8);
    expect(r.calls).toHaveLength(2);
    r.clock.advance(2999);
    await sendFrom(r, 8);
    expect(r.calls).toHaveLength(2);
    await sendFrom(r, 7);
    expect(r.calls).toHaveLength(3);
  });

  it('a fresh module (a worker restart) sends at once', async () => {
    const r = rig();
    await sendFrom(r, 7);
    r.clock.advance(1);
    r.restart();
    await sendFrom(r, 7);
    expect(r.calls).toHaveLength(2);
  });

  it('the button and the menu share the limit, both ways round', async () => {
    const a = rig();
    await sendFrom(a, 7);
    a.clock.advance(1000);
    await a.click({ linkUrl: 'https://files.example/a.zip' });
    expect(a.calls).toHaveLength(1);
    a.clock.advance(2000);
    await a.click({ linkUrl: 'https://files.example/a.zip' });
    expect(a.calls).toHaveLength(2);

    const b = rig();
    await b.click({ linkUrl: 'https://files.example/a.zip' });
    b.clock.advance(2999);
    await sendFrom(b, 7);
    expect(b.calls).toHaveLength(1);
    b.clock.advance(1);
    await sendFrom(b, 7);
    expect(b.calls).toHaveLength(2);
  });

  it('a dropped menu click shows nothing either', async () => {
    const r = rig();
    await r.click({ linkUrl: 'https://files.example/a.zip' });
    const shown = r.chrome.tabs.sent.length;
    r.clock.advance(100);
    await r.click({ linkUrl: 'https://files.example/b.zip' });
    expect(r.chrome.tabs.sent).toHaveLength(shown);
    expect(r.calls).toHaveLength(1);
  });

  it('a bad link inside the window makes no call; whether it shows badLink is not pinned (the plan does not order the URL check and the throttle)', async () => {
    const r = rig();
    await r.click({ linkUrl: 'https://files.example/a.zip' });
    const shown = r.chrome.tabs.sent.length;
    r.clock.advance(100);
    await r.click({ srcUrl: 'blob:https://example.com/x' });
    expect(r.calls).toHaveLength(1);
    for (const s of r.chrome.tabs.sent.slice(shown)) expect(s.message).toEqual({ type: 'fetchly:toast', toast: 'badLink' });
  });

  it('a hand-off that is in flight does not stop a second one 3 000 ms later (only the throttle limits hand-offs)', async () => {
    const r = rig();
    let release: (v: unknown) => void = () => undefined;
    r.state.answer = (c) => (c.path === '/v1/handoff' && r.calls.length === 1 ? new Promise((resolve) => (release = resolve)) : OK_ACCEPTED);
    await sendFrom(r, 7);
    r.clock.advance(3000);
    await sendFrom(r, 7);
    expect(r.calls).toHaveLength(2);
    release(OK_ACCEPTED);
    await flush();
  });
});

describe('X20: the poll throttle in the worker', () => {
  const pollFrom = (r: Rig, tabId = 7, requestId = RID) => r.send(poll(requestId), tabSender(r.chrome, { tabId }));

  // AM1: SUPERSEDED (was: "refused (no call, no reply)"). A poll X20 refuses now gets one { state: 'wait' }, sent synchronously, and makes no call.
  it('a poll 999 ms after the previous one gets { state: wait } (no call); 1 000 ms after it is sent', async () => {
    const r = rig();
    await pollFrom(r);
    expect(r.calls).toHaveLength(1);
    r.clock.advance(999);
    await expectWait(r, 7, '999 ms after the previous poll');
    expect(r.calls).toHaveLength(1);
    r.clock.advance(1);
    const ok = await pollFrom(r);
    expect(r.calls).toHaveLength(2);
    await expectReply(ok, { state: 'pending' });
  });

  // AM1: SUPERSEDED (was: refused polls with no reply). Each poll X20 refuses gets a { state: 'wait' }, and a wait moves nothing: not the window, not the entry.
  it('a poll that gets a wait does not move the limit: 1 000 ms count from the last ACCEPTED poll', async () => {
    const r = rig();
    await pollFrom(r);
    r.clock.advance(999);
    await expectWait(r, 7, '999 ms after the first');
    // Again, in the same instant: a wait did not clear the entry (a deleted entry would let this one through).
    await expectWait(r, 7, 'again at 999 ms');
    r.clock.advance(1);
    await pollFrom(r);
    expect(r.calls).toHaveLength(2);
    r.clock.advance(999);
    await expectWait(r, 7, '999 ms after the second');
    expect(r.calls).toHaveLength(2);
  });

  // AM1: SUPERSEDED (was: "gets no reply, however late"). A poll while a call of its tab is in flight gets a { state: 'wait' }, however late, and makes no call.
  it('a second poll while one is in flight makes no call and gets { state: wait }, however late', async () => {
    const r = rig();
    let release: (v: unknown) => void = () => undefined;
    r.state.answer = () => new Promise((resolve) => (release = resolve));
    const first = r.chrome.runtime.onMessage.dispatch(poll(), tabSender(r.chrome));
    await flush();
    expect(r.calls).toHaveLength(1);
    for (const ms of [1000, 1000, 3000, 5000, 20_000]) {
      r.clock.advance(ms);
      await expectWait(r, 7, `after ${ms} ms`);
    }
    expect(r.calls).toHaveLength(1);
    release(OK_PENDING);
    await flush();
    await expectReply(first, { state: 'pending' });
    // Once it has finished, the next poll is accepted (it is long past 1 000 ms).
    await pollFrom(r);
    expect(r.calls).toHaveLength(2);
  });

  // AM1: SUPERSEDED (was: "is still refused", with no reply). The poll before 1 000 ms from the START gets a { state: 'wait' } although the call has settled.
  it('once the first call settles, a poll before 1 000 ms from its START still gets { state: wait }', async () => {
    const r = rig();
    let release: (v: unknown) => void = () => undefined;
    r.state.answer = () => new Promise((resolve) => (release = resolve));
    r.chrome.runtime.onMessage.dispatch(poll(), tabSender(r.chrome));
    await flush();
    r.clock.advance(400);
    release(OK_PENDING);
    await flush();
    r.state.answer = () => OK_PENDING;
    r.clock.advance(599);
    await expectWait(r, 7, '599 ms after the settle, 999 ms after the start');
    expect(r.calls).toHaveLength(1);
    r.clock.advance(1);
    await pollFrom(r);
    expect(r.calls).toHaveLength(2);
  });

  it('another tab is not affected, whether the first is in flight or not', async () => {
    const r = rig();
    let release: (v: unknown) => void = () => undefined;
    r.state.answer = (c) => (c.path === '/v1/handoff/result' && r.calls.length === 1 ? new Promise((resolve) => (release = resolve)) : OK_PENDING);
    r.chrome.runtime.onMessage.dispatch(poll(), tabSender(r.chrome, { tabId: 7 }));
    await flush();
    const other = await pollFrom(r, 8);
    expect(r.calls).toHaveLength(2);
    await expectReply(other, { state: 'pending' });
    release(OK_PENDING);
    await flush();
  });

  it('a fresh module (a worker restart) sends at once, also while the old module\'s poll would still be limited', async () => {
    const r = rig();
    await pollFrom(r);
    r.clock.advance(1);
    r.restart();
    await pollFrom(r);
    expect(r.calls).toHaveLength(2);
  });

  it('a call that rejects (the real client never does) is the catch-all: a poll gets { state: stop, toast: mismatch }, a hand-off one mismatch toast', async () => {
    const p = rig();
    p.state.answer = () => Promise.reject(new Error('boom'));
    await expectReply(await pollFrom(p), { state: 'stop', toast: 'mismatch' });
    const h = rig();
    h.state.answer = () => Promise.reject(new Error('boom'));
    await h.send(HANDOFF, tabSender(h.chrome));
    expect(h.chrome.tabs.sent.map((s) => [s.tabId, s.message, s.options])).toEqual([[7, { type: 'fetchly:toast', toast: 'mismatch' }, { frameId: 0 }]]);
  });

  it('a call that rejects releases the in-flight latch: the next poll after 1 000 ms goes through', async () => {
    const r = rig();
    r.state.answer = () => Promise.reject(new Error('boom'));
    await pollFrom(r);
    expect(r.calls).toHaveLength(1);
    r.state.answer = () => OK_PENDING;
    r.clock.advance(1000);
    const next = await pollFrom(r);
    expect(r.calls).toHaveLength(2);
    await expectReply(next, { state: 'pending' });
  });

  it('hand-offs and polls of one tab limit each other not at all', async () => {
    const r = rig();
    await r.send(HANDOFF, tabSender(r.chrome));
    r.clock.advance(1);
    await pollFrom(r);
    expect(r.calls.map((c) => c.path)).toEqual(['/v1/handoff', '/v1/handoff/result']);
    r.clock.advance(999);
    await r.send(HANDOFF, tabSender(r.chrome));
    expect(r.calls).toHaveLength(2);
    r.clock.advance(1);
    await pollFrom(r);
    expect(r.calls).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------------------------
// AM1 (A3c amendment 1): a poll that X20 refuses gets { state: 'wait' }.
describe('AM1: a poll that only X20 refuses gets one { state: wait }: sent inside the listener, no channel held, no call, no state (AM1-2)', () => {
  const pollFrom = (r: Rig, tabId = 7, requestId = RID) => r.send(poll(requestId), tabSender(r.chrome, { tabId }));

  it('state 1, a call in flight: every poll of the tab gets exactly { state: wait }, however late and from any request id; the held call is undisturbed and answers its own poll', async () => {
    const r = rig();
    let release: (v: unknown) => void = () => undefined;
    r.state.answer = () => new Promise((resolve) => (release = resolve));
    const first = r.chrome.runtime.onMessage.dispatch(poll(), tabSender(r.chrome));
    await flush();
    expect(first.returned).toBe(true);
    const gaps: [number, string][] = [
      [0, RID],
      [1, RID_B],
      [999, RID],
      [1000, RID_B],
      [18_000, RID],
    ];
    for (const [ms, id] of gaps) {
      r.clock.advance(ms);
      await expectWait(r, 7, `${ms} ms later, request ${id.slice(0, 4)}`, id);
    }
    expect(r.calls).toHaveLength(1);
    expect(first.sent, 'the held call was answered by a wait').toEqual([]);
    release(OK_PENDING);
    await flush();
    await expectReply(first, { state: 'pending' });
    // Long past 1 000 ms from its start: the next poll is accepted.
    await pollFrom(r);
    expect(r.calls).toHaveLength(2);
  });

  it('state 2, a call that started under 1 000 ms ago and has settled: a wait at every instant of the window, from any request id; the poll 1 000 ms after the START is accepted', async () => {
    const r = rig();
    await pollFrom(r);
    // 0, 1, 399, 699 and 999 ms after the start.
    const gaps: [number, string][] = [
      [0, RID],
      [1, RID_B],
      [398, RID],
      [300, RID_B],
      [300, RID],
    ];
    for (const [ms, id] of gaps) {
      r.clock.advance(ms);
      await expectWait(r, 7, `${ms} ms later, request ${id.slice(0, 4)}`, id);
    }
    expect(r.calls).toHaveLength(1);
    r.clock.advance(1);
    const ok = await pollFrom(r);
    expect(r.calls).toHaveLength(2);
    await expectReply(ok, { state: 'pending' });
  });

  it('a wait belongs to its tab: tab 8 is polled and gets waits of its own, and neither tab\'s waits touch the other\'s entry', async () => {
    const r = rig();
    await pollFrom(r, 7);
    await pollFrom(r, 8);
    expect(r.calls).toHaveLength(2);
    r.clock.advance(500);
    await expectWait(r, 7, 'tab 7');
    await expectWait(r, 8, 'tab 8');
    r.clock.advance(500);
    await pollFrom(r, 7);
    await pollFrom(r, 8);
    expect(r.calls).toHaveLength(4);
  });

  // The listener itself is called with a sendResponse of the spec's own: the fake chrome's dispatch cannot make its sendResponse throw.
  it('a throwing sendResponse for a wait (the tab is gone): the error is swallowed, no call is made, and nothing changes, in both X20 states', async () => {
    type L = (message: unknown, sender: unknown, sendResponse: (reply?: unknown) => void) => unknown;
    for (const state of ['a call in flight', 'a call that started under 1 000 ms ago'] as const) {
      const clock = new FakeClock();
      const chrome = createFakeChrome();
      const calls: Call[] = [];
      let release: (v: unknown) => void = () => undefined;
      let listener: L | undefined;
      registerHandoff({
        cookies: { getAll: async () => null },
        runtime: {
          id: chrome.runtime.id,
          onMessage: {
            addListener: (l: L) => {
              listener = l;
            },
          },
        },
        contextMenus: chrome.contextMenus,
        tabs: chrome.tabs,
        i18n: chrome.i18n,
        client: {
          call: (path: string, body: object): Promise<unknown> => {
            calls.push({ path, body: JSON.parse(JSON.stringify(body)) as unknown });
            return state === 'a call in flight' && calls.length === 1 ? new Promise((resolve) => (release = resolve)) : Promise.resolve(OK_PENDING);
          },
        },
        nav: { userAgent: UA },
        now: clock.now,
      } as never);
      const send = (message: unknown, sendResponse: (reply?: unknown) => void): unknown => (listener as L)(message, tabSender(chrome), sendResponse);
      const delivered: unknown[] = [];
      send(poll(), (reply) => delivered.push(reply));
      await flush();
      expect(calls, `${state}: the first poll made its call`).toHaveLength(1);
      clock.advance(400);

      const attempts: unknown[] = [];
      const gone = (reply?: unknown): void => {
        attempts.push(reply);
        throw new Error('The message port closed before a response was received.');
      };
      let returned: unknown = 'not called';
      expect(() => {
        returned = send(poll(RID_B), gone);
      }, `${state}: the throw escaped the listener`).not.toThrow();
      expect(attempts, `${state}: the wait was tried exactly once`).toStrictEqual([WAIT]);
      expect(returned, `${state}: the listener did not return false`).toBe(false);
      await flush();
      expect(calls, `${state}: a call was made for the wait`).toHaveLength(1);
      expect(chrome.tabs.sent, `${state}: a message went to a tab`).toHaveLength(0);

      // Nothing changed: 1 000 ms after the first poll's START (the held call having settled) the next poll is accepted, and answered.
      release(OK_PENDING);
      await flush();
      clock.advance(600);
      expect(() => send(poll(), (reply) => delivered.push(reply)), `${state}: a later poll threw`).not.toThrow();
      await flush();
      expect(calls, `${state}: the poll 1 000 ms after the start made no call`).toHaveLength(2);
      expect(delivered.at(-1), `${state}: the later poll was not answered`).toStrictEqual({ state: 'pending' });
    }
  });
});

// ---------------------------------------------------------------------------------------------
describe('tabs.sendMessage rejecting (G12): swallowed, and the hand-off still runs', () => {
  it.each([
    ['no receiving end (frame 0 has no content script)', new Error('Could not establish connection. Receiving end does not exist.')],
    ['an invalidated context', new Error('Extension context invalidated.')],
    ['a value that is not an error', 'nope'],
    ['null', null],
  ])('%s', async (_n, rejection) => {
    const r = rig();
    r.chrome.tabs.rejectWith = rejection;
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 7 }));
    // The call was made and the track message was attempted; nothing threw (an unhandled rejection fails the run).
    expect(r.calls).toHaveLength(1);
    expect(r.chrome.tabs.sent).toHaveLength(1);
    // The worker still works afterwards.
    r.clock.advance(3000);
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 7 }));
    expect(r.calls).toHaveLength(2);
    const d = await r.send(poll(), tabSender(r.chrome, { tabId: 7 }));
    await expectReply(d, { state: 'pending' });
  });

  it('a rejected toast (an error result) is swallowed too, and so is a rejected badLink toast', async () => {
    const r = rig();
    r.chrome.tabs.rejectWith = new Error('Could not establish connection. Receiving end does not exist.');
    r.answer(refused(429, 'busy'));
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 7 }));
    await r.click({ srcUrl: 'blob:https://example.com/x' }, { id: 8, url: PAGE_URL, title: 't' });
    expect(r.chrome.tabs.sent.map((s) => s.message)).toEqual([
      { type: 'fetchly:toast', toast: 'busy' },
      { type: 'fetchly:toast', toast: 'badLink' },
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// R3 (A3c fix loop 1, BLOCKING): the iframe's button comes back at once when frame 0 showed the toast.
describe('R3: the hand-off message is answered once, with { shown: true } only when frame 0 said so (X10)', () => {
  const SHOWN = { shown: true };
  const handoffFrom = (r: Rig, o: TabSenderOptions = {}) => r.send(HANDOFF, tabSender(r.chrome, o));

  it('frame 0 answers { shown: true } to the track: the clicking frame gets { shown: true }, exactly once, over a channel that was kept open', async () => {
    const r = rig();
    r.chrome.tabs.answerWith = SHOWN;
    const d = await handoffFrom(r, { tabId: 9, frameId: 4 });
    expect(d.returned).toBe(true);
    expect(d.sent).toStrictEqual([SHOWN]);
    expect(await d.reply).toStrictEqual(SHOWN);
    // The message to frame 0 is what it was: one track message, to frame 0 of that tab.
    expect(r.chrome.tabs.sent).toHaveLength(1);
    expect(r.chrome.tabs.sent[0]).toMatchObject({ tabId: 9, message: { type: 'fetchly:track', requestId: RID }, options: { frameId: 0 } });
  });

  it('the same from the top frame itself', async () => {
    const r = rig();
    r.chrome.tabs.answerWith = SHOWN;
    const d = await handoffFrom(r, { frameId: 0 });
    expect(d.sent).toStrictEqual([SHOWN]);
  });

  it('frame 0 answers { shown: true } to a TOAST (an error result of the app): the same reply', async () => {
    for (const result of [refused(429, 'busy'), refused(503, 'not_ready'), { ok: false, kind: 'app_not_running' }, { ok: false, kind: 'not_paired' }]) {
      const r = rig();
      r.chrome.tabs.answerWith = SHOWN;
      r.answer(result);
      const d = await handoffFrom(r, { frameId: 2 });
      expect(r.chrome.tabs.sent.map((s) => (s.message as { type: string }).type)).toEqual(['fetchly:toast']);
      expect(d.returned).toBe(true);
      expect(d.sent, JSON.stringify(result)).toStrictEqual([SHOWN]);
    }
  });

  it.each([
    ['undefined (a frame 0 with no reply)', undefined],
    ['null', null],
    ['true', true],
    ['false', false],
    ['the string shown', 'shown'],
    ['0', 0],
    ['1', 1],
    ['an empty object', {}],
    ['{ shown: false }', { shown: false }],
    ['{ shown: 1 }', { shown: 1 }],
    ['{ shown: "true" }', { shown: 'true' }],
    ['{ shown: true, extra: 1 } (an extra key is not forwarded and not accepted)', { shown: true, extra: 1 }],
    ['{ shown: true, token: "x" }', { shown: true, token: 'x' }],
    ['{ shown: true, extra: undefined }', { shown: true, extra: undefined }],
    ['{ SHOWN: true }', { SHOWN: true }],
    ['{ ok: true }', { ok: true }],
    ['an array', [true]],
    ['an object that only inherits shown', Object.create({ shown: true })],
  ] as [string, unknown][])('frame 0 answers %s: the clicking frame gets sendResponse() with nothing, once', async (_n, answer) => {
    const r = rig();
    r.chrome.tabs.answerWith = answer;
    const d = await handoffFrom(r, { frameId: 3 });
    expect(d.returned).toBe(true);
    expect(d.sent).toStrictEqual([undefined]);
    expect(await d.reply).toBeUndefined();
  });

  it.each([
    ['no receiving end (frame 0 has no content script)', new Error('Could not establish connection. Receiving end does not exist.')],
    ['an invalidated context', new Error('Extension context invalidated.')],
    ['a value that is not an error', 'nope'],
    ['null', null],
  ])('tabs.sendMessage rejecting (%s): swallowed as before, and the clicking frame gets sendResponse() with nothing, once', async (_n, rejection) => {
    const r = rig();
    r.chrome.tabs.rejectWith = rejection;
    // Even when frame 0 would have answered: a rejected call never answers.
    r.chrome.tabs.answerWith = SHOWN;
    const d = await handoffFrom(r, { frameId: 1 });
    expect(r.calls).toHaveLength(1);
    expect(r.chrome.tabs.sent).toHaveLength(1);
    expect(d.returned).toBe(true);
    expect(d.sent).toStrictEqual([undefined]);
  });

  it('a hand-off dropped by the X12 throttle: no call, nothing to frame 0, and ONE reply of nothing, at once and also when frame 0 would have said shown', async () => {
    const r = rig();
    r.chrome.tabs.answerWith = SHOWN;
    const first = await handoffFrom(r);
    expect(first.sent).toStrictEqual([SHOWN]);
    r.clock.advance(2999);
    const dropped = await handoffFrom(r, { frameId: 6 });
    expect(r.calls).toHaveLength(1);
    expect(r.chrome.tabs.sent).toHaveLength(1);
    expect(dropped.returned).toBe(true);
    expect(dropped.sent).toStrictEqual([undefined]);
    expect(await dropped.reply).toBeUndefined();
    // And the next one, 1 ms later (3 000 ms after the first accepted), is accepted and answered as shown.
    r.clock.advance(1);
    const again = await handoffFrom(r);
    expect(r.calls).toHaveLength(2);
    expect(again.sent).toStrictEqual([SHOWN]);
  });

  it('a badLink hand-off: the badLink toast goes to frame 0 as before, no call, and the message is answered ONCE with nothing or { shown: true } (not pinned which when frame 0 says shown)', async () => {
    for (const [answer, mustBeNothing] of [[undefined, true], [{ shown: true, extra: 1 }, true], [{ shown: false }, true], [SHOWN, false]] as [unknown, boolean][]) {
      const r = rig();
      r.chrome.tabs.answerWith = answer;
      const d = await handoffFrom(r, { url: 'https://u:p@host.example/x' });
      expect(r.calls).toHaveLength(0);
      expect(r.chrome.tabs.sent.map((s) => s.message)).toEqual([{ type: 'fetchly:toast', toast: 'badLink' }]);
      expect(d.returned).toBe(true);
      expect(d.sent).toHaveLength(1);
      if (mustBeNothing) expect(d.sent[0]).toBeUndefined();
      else expect([undefined, SHOWN]).toContainEqual(d.sent[0]);
    }
  });

  it('a client.call that rejects (the real client never does): the mismatch toast is told to frame 0 and the message is answered once, following frame 0', async () => {
    const shown = rig();
    shown.chrome.tabs.answerWith = SHOWN;
    shown.state.answer = () => Promise.reject(new Error('boom'));
    const d1 = await handoffFrom(shown);
    expect(shown.chrome.tabs.sent.map((s) => s.message)).toEqual([{ type: 'fetchly:toast', toast: 'mismatch' }]);
    expect(d1.returned).toBe(true);
    expect(d1.sent).toStrictEqual([SHOWN]);
    const silent = rig();
    silent.state.answer = () => Promise.reject(new Error('boom'));
    const d2 = await handoffFrom(silent);
    expect(d2.sent).toStrictEqual([undefined]);
  });

  it('the answer waits for frame 0: while tabs.sendMessage is unsettled there is no reply (the channel is open); one reply comes when it settles', async () => {
    const r = rig();
    r.chrome.tabs.holdSends = true;
    const d = await handoffFrom(r, { tabId: 7, frameId: 2 });
    expect(r.calls).toHaveLength(1);
    expect(r.chrome.tabs.held).toHaveLength(1);
    expect(d.returned).toBe(true);
    expect(d.sent).toEqual([]);
    r.clock.advance(60_000);
    await flush();
    expect(d.sent, 'no reply before frame 0 answered').toEqual([]);
    r.chrome.tabs.held[0]?.resolve(SHOWN);
    await flush();
    expect(d.sent).toStrictEqual([SHOWN]);
    expect(await d.reply).toStrictEqual(SHOWN);
  });

  it('a held call that is then rejected, or answered with anything but { shown: true }, gives one reply of nothing, and never an unhandled rejection', async () => {
    for (const settle of [(h: { resolve(a?: unknown): void; reject(e: unknown): void }) => h.reject(new Error('gone')), (h: { resolve(a?: unknown): void; reject(e: unknown): void }) => h.resolve({ shown: false }), (h: { resolve(a?: unknown): void; reject(e: unknown): void }) => h.resolve()]) {
      const r = rig();
      r.chrome.tabs.holdSends = true;
      const d = await handoffFrom(r);
      const held = r.chrome.tabs.held[0];
      expect(held).toBeDefined();
      if (held) settle(held);
      await flush();
      expect(d.sent).toStrictEqual([undefined]);
    }
  });

  it('two hand-offs of two tabs in flight at once are answered each by its own frame 0 answer, in whatever order those come', async () => {
    const r = rig();
    r.chrome.tabs.holdSends = true;
    const d7 = r.chrome.runtime.onMessage.dispatch(HANDOFF, tabSender(r.chrome, { tabId: 7, frameId: 1 }));
    const d8 = r.chrome.runtime.onMessage.dispatch(HANDOFF, tabSender(r.chrome, { tabId: 8, frameId: 2 }));
    await flush();
    expect(r.chrome.tabs.held.map((h) => h.tabId)).toEqual([7, 8]);
    r.chrome.tabs.held[1]?.resolve(SHOWN);
    await flush();
    expect(d8.sent).toStrictEqual([SHOWN]);
    expect(d7.sent).toEqual([]);
    r.chrome.tabs.held[0]?.resolve(undefined);
    await flush();
    expect(d7.sent).toStrictEqual([undefined]);
    expect(d8.sent).toStrictEqual([SHOWN]);
  });

  it('a refused hand-off message still gets no reply and the channel is not held open, whatever frame 0 would answer', async () => {
    const r = rig();
    r.chrome.tabs.answerWith = SHOWN;
    await expectRefused(r, HANDOFF, popupSender(r.chrome), 'the popup');
    await expectRefused(r, HANDOFF, { ...tabSender(r.chrome), id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }, 'another extension');
    await expectRefused(r, { type: 'fetchly:handoff', url: 'https://evil.example/' }, tabSender(r.chrome), 'an extra key');
    await expectRefused(r, HANDOFF, undefined, 'no sender');
    await expectRefused(r, HANDOFF, { ...tabSender(r.chrome), tab: { ...tabSender(r.chrome).tab, url: 'chrome://settings/' } }, 'a tab url that is not http(s)');
  });

  it('the menu click has no reply channel and is unchanged: it tells frame 0 and answers nobody', async () => {
    const r = rig();
    r.chrome.tabs.answerWith = SHOWN;
    await r.click({ linkUrl: 'https://files.example/a.zip' });
    expect(r.chrome.tabs.sent).toHaveLength(1);
  });

  it('a poll is answered exactly as before whatever frame 0 answers: the reply of a poll never holds { shown: true }', async () => {
    const r = rig();
    r.chrome.tabs.answerWith = SHOWN;
    const d = await r.send(poll(), tabSender(r.chrome));
    await expectReply(d, { state: 'pending' });
  });

  it('SWEEP: every client answer x every frame 0 answer x top frame and sub-frame: exactly ONE reply, which is { shown: true } or nothing; { shown: true } exactly when frame 0 answered exactly that', async () => {
    const results: [string, unknown | 'reject'][] = [
      ['accepted', OK_ACCEPTED],
      ['busy', refused(429, 'busy')],
      ['a 500', refused(500, null)],
      ['app not running', { ok: false, kind: 'app_not_running' }],
      ['a rejecting client', 'reject'],
    ];
    const answers: [string, unknown | 'reject'][] = [
      ['shown', SHOWN],
      ['nothing', undefined],
      ['an extra key', { shown: true, extra: 1 }],
      ['shown false', { shown: false }],
      ['a string', 'x'],
      ['null', null],
      ['a rejection', 'reject'],
    ];
    let count = 0;
    for (const [rl, result] of results) {
      for (const [al, answer] of answers) {
        for (const frameId of [0, 3]) {
          const r = rig();
          if (result === 'reject') r.state.answer = () => Promise.reject(new Error('boom'));
          else r.answer(result);
          if (answer === 'reject') r.chrome.tabs.rejectWith = new Error('no receiver');
          else r.chrome.tabs.answerWith = answer;
          const d = await handoffFrom(r, { frameId });
          const label = `${rl} / ${al} / frame ${frameId}`;
          expect(d.returned, label).toBe(true);
          expect(d.sent, label).toHaveLength(1);
          const want = answer !== 'reject' && answer !== null && typeof answer === 'object' && Object.keys(answer).length === 1 && (answer as { shown?: unknown }).shown === true;
          expect(d.sent, label).toStrictEqual([want ? SHOWN : undefined]);
          count += 1;
        }
      }
    }
    expect(count).toBe(70);
  });

  it('end to end with the content model: a click in an iframe whose toast frame 0 showed is "shown" (the button comes back at once); one frame 0 did not answer is "failed" (the 5 s timer)', async () => {
    const shown = rig();
    shown.chrome.tabs.answerWith = SHOWN;
    const d1 = await handoffFrom(shown, { frameId: 5 });
    expect(clickReply(await d1.reply)).toBe('shown');
    const silent = rig();
    const d2 = await handoffFrom(silent, { frameId: 5 });
    expect(clickReply(await d2.reply)).toBe('failed');
    const dropped = rig();
    dropped.chrome.tabs.answerWith = SHOWN;
    await handoffFrom(dropped);
    dropped.clock.advance(100);
    const d3 = await handoffFrom(dropped, { frameId: 5 });
    expect(clickReply(await d3.reply)).toBe('failed');
  });
});

// ---------------------------------------------------------------------------------------------
// R4 (A3c fix loop 1, BLOCKING): no network call for a link the route would refuse.
describe('R4: a tab url or a menu link with userinfo or a raw control character is badLink: the toast, and NO call', () => {
  const GOOD = 'https://files.example/a.zip';
  const BAD_URLS: [string, string][] = [
    ['a username and a password', 'https://u:p@host.example/x'],
    ['a username only', 'http://u@host.example/x'],
    ['a password only', 'http://:p@host.example/x'],
    ['a tab in the path', 'https://example.com/a\tb'],
    ['a newline in the path', 'https://example.com/a\nb'],
    ['a control character at the end', 'https://example.com/a\u0001'],
    ['a control character at the start', '\u0001https://example.com/a'],
    ['DEL', 'https://example.com/a\u007fb'],
    ['a C1 control character', 'https://example.com/a\u0085b'],
    ['a C1 control character in the query', 'https://example.com/a?q=\u009f'],
  ];

  it.each(BAD_URLS)('the button on a tab whose url has %s: one badLink toast to frame 0, no call, and the hand-off message answered once', async (_n, url) => {
    const r = rig();
    const d = await r.send(HANDOFF, tabSender(r.chrome, { tabId: 11, frameId: 2, url }));
    expect(r.calls).toHaveLength(0);
    expect(r.chrome.tabs.sent.map((s) => [s.tabId, s.message, s.options])).toEqual([[11, { type: 'fetchly:toast', toast: 'badLink' }, { frameId: 0 }]]);
    expect(d.returned).toBe(true);
    expect(d.sent).toHaveLength(1);
  });

  it.each(BAD_URLS)('a menu click on a link whose url has %s: one badLink toast, no call', async (_n, url) => {
    const r = rig();
    await r.click({ linkUrl: url });
    expect(r.calls).toHaveLength(0);
    expect(r.chrome.tabs.sent.map((s) => [s.tabId, s.message, s.options])).toEqual([[7, { type: 'fetchly:toast', toast: 'badLink' }, { frameId: 0 }]]);
  });

  it.each(BAD_URLS)('a menu click on a media source whose url has %s: the same', async (_n, url) => {
    const r = rig();
    await r.click({ srcUrl: url });
    expect(r.calls).toHaveLength(0);
    expect(r.chrome.tabs.sent.map((s) => s.message)).toEqual([{ type: 'fetchly:toast', toast: 'badLink' }]);
  });

  it('the next good link of another tab is sent as usual (the refusal left nothing behind)', async () => {
    const r = rig();
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 11, url: 'https://u:p@host.example/x' }));
    await r.click({ linkUrl: GOOD }, { id: 12, url: PAGE_URL, title: 't' });
    expect(r.calls).toHaveLength(1);
    expect((r.calls[0]?.body as { url: string }).url).toBe(GOOD);
  });

  it('with the real client, store and app: the refused link makes no network request at all (not even a hello)', async () => {
    const w = makeWorld();
    w.install(makeRecord());
    registerHandoff({ cookies: { getAll: async () => null }, runtime: w.chrome.runtime, contextMenus: w.chrome.contextMenus, tabs: w.chrome.tabs, i18n: w.chrome.i18n, client: w.client, nav: NAV_CHROME, now: w.clock.now } as never);
    w.chrome.runtime.onMessage.dispatch(HANDOFF, tabSender(w.chrome, { tabId: 3, url: 'https://u:p@host.example/x' }));
    await until(() => w.chrome.tabs.sent.length === 1);
    w.chrome.contextMenus.onClicked.dispatch({ menuItemId: MENU_ID, linkUrl: 'https://example.com/a\tb' }, { id: 4, url: PAGE_URL, title: 't' });
    await until(() => w.chrome.tabs.sent.length === 2);
    expect(w.chrome.tabs.sent.map((s) => s.message)).toEqual([
      { type: 'fetchly:toast', toast: 'badLink' },
      { type: 'fetchly:toast', toast: 'badLink' },
    ]);
    expect(w.net.log).toHaveLength(0);
  });

  it('near misses still go out: an at sign in the path, an empty userinfo', async () => {
    for (const url of ['https://medium.com/@name/post', 'http://@example.com/x']) {
      const r = rig();
      await r.send(HANDOFF, tabSender(r.chrome, { url }));
      expect(r.calls, url).toHaveLength(1);
      expect((r.calls[0]?.body as { url: string }).url).toBe(url);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// NB-e (A3c fix loop 1): the throttle maps of a worker that lives long.
describe('NB-e: the X20 and X12 maps stay bounded in a worker that sees many tabs (the size probe)', () => {
  /** A request id that carries a number: 22 characters of the alphabet. */
  const rid = (n: number): string => `RQ${String(n).padStart(20, '0')}`;
  const pollFrom = (r: Rig, tabId: number) => r.send(poll(rid(tabId)), tabSender(r.chrome, { tabId }));

  it('the probe exists and starts at 0 and 0; one hand-off adds one entry to the first map, one poll adds one to the second', async () => {
    const r = rig();
    expect(r.sizes()).toEqual({ handoffs: 0, polls: 0 });
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 1 }));
    expect(r.sizes()).toEqual({ handoffs: 1, polls: 0 });
    await pollFrom(r, 1);
    expect(r.sizes()).toEqual({ handoffs: 1, polls: 1 });
  });

  it('a refused or dropped message adds nothing', async () => {
    const r = rig();
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 1 }));
    await pollFrom(r, 1);
    r.clock.advance(100);
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 1 }));
    await pollFrom(r, 1);
    await r.send(poll(), popupSender(r.chrome));
    await r.send(poll(), tabSender(r.chrome, { tabId: 99, frameId: 4 }));
    expect(r.sizes()).toEqual({ handoffs: 1, polls: 1 });
  });

  it('1 500 tabs poll one after the other, 1 000 ms apart, each call settled: the poll map never holds more than 2 entries, and every poll was accepted', async () => {
    const r = rig();
    let max = 0;
    for (let tab = 1; tab <= 1500; tab += 1) {
      await pollFrom(r, tab);
      max = Math.max(max, r.sizes().polls);
      r.clock.advance(1000);
    }
    expect(r.calls).toHaveLength(1500);
    expect(max).toBeLessThanOrEqual(2);
    r.clock.advance(60_000);
    await pollFrom(r, 5000);
    expect(r.sizes().polls).toBeLessThanOrEqual(2);
  });

  it('1 500 tabs hand off one after the other, 3 000 ms apart: the hand-off map never holds more than 2 entries', async () => {
    const r = rig();
    let max = 0;
    for (let tab = 1; tab <= 1500; tab += 1) {
      await r.send(HANDOFF, tabSender(r.chrome, { tabId: tab }));
      max = Math.max(max, r.sizes().handoffs);
      r.clock.advance(3000);
    }
    expect(r.calls).toHaveLength(1500);
    expect(max).toBeLessThanOrEqual(2);
  });

  it('many tabs inside one second are all kept (they are all limited), and one accepted poll after that second and more drops the settled ones', async () => {
    const r = rig();
    for (let tab = 1; tab <= 40; tab += 1) await pollFrom(r, tab);
    expect(r.sizes().polls).toBe(40);
    r.clock.advance(1000);
    await pollFrom(r, 500);
    expect(r.sizes().polls).toBeLessThanOrEqual(2);
  });

  // AM1: SUPERSEDED (was: "their tabs stay refused" with no reply). Each of their tabs now gets a { state: 'wait' }, and the waits add and drop nothing in the map.
  it('IN-FLIGHT entries are kept: 5 calls held open stay in the map, and their tabs stay refused (a wait each), however much the other tabs poll in 200 s; once settled and old, the next accepted poll drops them', async () => {
    const r = rig();
    const releases = new Map<number, (v: unknown) => void>();
    r.state.answer = (c) => {
      if (c.path !== '/v1/handoff/result') return OK_ACCEPTED;
      const n = Number((c.body as { requestId: string }).requestId.slice(2));
      if (n >= 1 && n <= 5 && !releases.has(n)) return new Promise((resolve) => releases.set(n, resolve));
      return OK_PENDING;
    };
    const held: Dispatched[] = [];
    for (let tab = 1; tab <= 5; tab += 1) {
      held.push(r.chrome.runtime.onMessage.dispatch(poll(rid(tab)), tabSender(r.chrome, { tabId: tab })));
      await flush();
    }
    expect(releases.size).toBe(5);
    expect(r.calls).toHaveLength(5);
    let max = 0;
    for (let tab = 100; tab < 300; tab += 1) {
      r.clock.advance(1000);
      await pollFrom(r, tab);
      max = Math.max(max, r.sizes().polls);
    }
    expect(r.sizes().polls).toBeGreaterThanOrEqual(5);
    expect(max).toBeLessThanOrEqual(5 + 2);
    // Still in flight, so still refused (a dropped entry would let a second call in).
    const before = r.calls.length;
    for (let tab = 1; tab <= 5; tab += 1) await expectWait(r, tab, `tab ${tab}`, rid(tab));
    expect(r.calls).toHaveLength(before);
    for (const release of releases.values()) release(OK_PENDING);
    await flush();
    for (const d of held) expect(d.sent).toStrictEqual([{ state: 'pending' }]);
    r.clock.advance(2000);
    await pollFrom(r, 9000);
    expect(r.sizes().polls).toBeLessThanOrEqual(2);
    // And those tabs are free again.
    const again = await pollFrom(r, 1);
    expect(again.sent).toStrictEqual([{ state: 'pending' }]);
  });

  // AM1: SUPERSEDED (was: refused at 999 ms with no reply). Its tab now gets a { state: 'wait' } at 999 ms.
  it('a SETTLED entry that is younger than 1 000 ms stays: another tab\'s poll does not drop it, and its tab is refused (a wait) at 999 ms and accepted at 1 000 ms', async () => {
    const r = rig();
    await pollFrom(r, 1);
    r.clock.advance(500);
    await pollFrom(r, 2);
    expect(r.sizes().polls).toBe(2);
    r.clock.advance(499);
    await expectWait(r, 1, 'tab 1 at 999 ms', rid(1));
    expect(r.calls).toHaveLength(2);
    r.clock.advance(1);
    const ok = await pollFrom(r, 1);
    expect(r.calls).toHaveLength(3);
    expect(ok.sent).toStrictEqual([{ state: 'pending' }]);
  });

  it('a dropped entry changes no answer: the tab whose entry was dropped is accepted at once', async () => {
    const r = rig();
    await pollFrom(r, 1);
    r.clock.advance(5000);
    await pollFrom(r, 2);
    expect(r.sizes().polls).toBeLessThanOrEqual(2);
    const d = await pollFrom(r, 1);
    expect(d.sent).toStrictEqual([{ state: 'pending' }]);
    expect(r.calls).toHaveLength(3);
  });

  it('a call that rejects settles its entry like any other: it is dropped later, and its tab is not stuck', async () => {
    const r = rig();
    r.state.answer = () => Promise.reject(new Error('boom'));
    await pollFrom(r, 1);
    r.state.answer = () => OK_PENDING;
    r.clock.advance(2000);
    await pollFrom(r, 2);
    expect(r.sizes().polls).toBeLessThanOrEqual(2);
    const d = await pollFrom(r, 1);
    expect(d.sent).toStrictEqual([{ state: 'pending' }]);
  });

  it('a worker restart starts both maps empty', async () => {
    const r = rig();
    await r.send(HANDOFF, tabSender(r.chrome, { tabId: 1 }));
    await pollFrom(r, 1);
    r.restart();
    expect(r.sizes()).toEqual({ handoffs: 0, polls: 0 });
  });
});

// ---------------------------------------------------------------------------------------------
// R2 (A3c fix loop 1, BLOCKING) against this worker: the poll loop of contentModel wired to the real listener.
describe('R2 against the worker: a second track while the first poll\'s call is held open (X15, X20)', () => {
  const DONE_OPENED = { ok: true, value: { state: 'done', outcome: 'opened', message: '' } };
  const OPENED_VIEW: ToastView = { key: 'opened', detail: null, final: true };
  const STILL_VIEW: ToastView = { key: 'stillWorking', detail: null, final: true };
  const ridOf = (c: Call): string => (c.body as { requestId: string }).requestId;

  /** The first request's call is held until released; every other request is done at once. */
  function heldFirst(r: Rig): { release(v: unknown): void } {
    let release: (v: unknown) => void = () => undefined;
    const promise = new Promise<unknown>((resolve) => {
      release = resolve;
    });
    r.state.answer = (c) => (c.path === '/v1/handoff/result' ? (ridOf(c) === RID ? promise : DONE_OPENED) : OK_ACCEPTED);
    return { release: (v) => release(v) };
  }

  /**
   * The loop's send is a dispatch to the listener, as runtime.sendMessage would be. AM1 (CHANGED helper): `refused` counts the polls the worker refused, that is, polls that got no
   * reply or a { state: 'wait' } reply (read when a case asserts; the cases assert zero: one content loop never reaches X20's limit).
   */
  function wire(r: Rig) {
    const finals: ToastView[] = [];
    const dispatched: Dispatched[] = [];
    const seen = {
      get refused(): number {
        return refusals(dispatched);
      },
      teardowns: 0,
    };
    const loop = createPollLoop({
      send: (message) => {
        const d = r.chrome.runtime.onMessage.dispatch(message, tabSender(r.chrome, { tabId: 7 }));
        dispatched.push(d);
        return d.reply;
      },
      setTimer: r.clock.setTimer,
      clearTimer: r.clock.clearTimer,
      // G1: the loop's monotonic clock is the one the worker runs on (service-worker.ts: performance.now() for both); the wall clock is the
      // FakeClock's, which a case may step on its own.
      monoNow: r.clock.now,
      wallNow: r.clock.wallNow,
      onFinal: (v) => finals.push(v),
      onTeardown: () => {
        seen.teardowns += 1;
      },
    });
    return { loop, finals, seen };
  }

  async function runFor(r: Rig, ms: number, step = 250): Promise<void> {
    for (let t = 0; t < ms; t += step) {
      r.clock.advance(step);
      await flush(2);
    }
  }

  it('control: one track, polled and done, with nothing refused', async () => {
    const r = rig();
    r.answer(DONE_OPENED);
    const w = wire(r);
    w.loop.start(RID_B);
    await runFor(r, 1000);
    expect(w.finals).toEqual([OPENED_VIEW]);
    expect(w.seen.refused).toBe(0);
  });

  it('two tracks, the first call held open for 12 s: nothing is sent meanwhile, then the SECOND request is polled and reaches done; the worker refused none of the loop\'s polls', async () => {
    const r = rig();
    const held = heldFirst(r);
    const w = wire(r);
    w.loop.start(RID);
    await flush();
    expect(r.calls.map((c) => c.path)).toEqual(['/v1/handoff/result']);
    await runFor(r, 2000);
    w.loop.start(RID_B);
    await runFor(r, 10_000);
    // Held for 12 s in all: no second call reached the worker, and the worker was not even asked (no refusal either).
    expect(r.calls).toHaveLength(1);
    expect(w.seen.refused, 'the worker refused a poll while the first call was in flight').toBe(0);
    expect(w.finals).toEqual([]);
    expect(w.loop.running).toBe(true);
    held.release(OK_PENDING);
    await runFor(r, 4000);
    expect(r.calls.map(ridOf)).toEqual([RID, RID_B]);
    expect(w.finals).toEqual([OPENED_VIEW]);
    expect(w.seen.refused).toBe(0);
    expect(w.seen.teardowns).toBe(0);
  });

  it('the first call settles less than 1 000 ms after it started (inside the worker\'s X20 spacing): the new run\'s poll is still not refused, and the request reaches done', async () => {
    const r = rig();
    const held = heldFirst(r);
    const w = wire(r);
    w.loop.start(RID);
    await flush();
    await runFor(r, 250);
    w.loop.start(RID_B);
    await runFor(r, 250);
    held.release(OK_PENDING);
    await runFor(r, 6000);
    expect(w.seen.refused, 'the worker refused the new run\'s first poll').toBe(0);
    expect(r.calls.map(ridOf)).toEqual([RID, RID_B]);
    expect(w.finals).toEqual([OPENED_VIEW]);
  });

  it('three tracks in a row while the first call is held: only the last request is polled, once, after the settle', async () => {
    const r = rig();
    const held = heldFirst(r);
    const w = wire(r);
    w.loop.start(RID);
    await flush();
    await runFor(r, 1000);
    w.loop.start('RQ_C_abcdefghijklmnopq');
    await runFor(r, 1000);
    w.loop.start(RID_B);
    await runFor(r, 5000);
    held.release(OK_PENDING);
    await runFor(r, 6000);
    expect(r.calls.map(ridOf)).toEqual([RID, RID_B]);
    expect(w.seen.refused).toBe(0);
    expect(w.finals).toEqual([OPENED_VIEW]);
  });

  it('a held call that never settles: the new run ends with stillWorking at ITS OWN 120 000 ms, and the worker was never asked a second time', async () => {
    const r = rig();
    heldFirst(r);
    const w = wire(r);
    w.loop.start(RID);
    await flush();
    await runFor(r, 30_000, 1000);
    w.loop.start(RID_B);
    await runFor(r, 119_000, 1000);
    expect(w.finals, '119 000 ms after the second track').toEqual([]);
    expect(w.loop.running).toBe(true);
    await runFor(r, 1000, 1000);
    expect(w.finals).toEqual([STILL_VIEW]);
    expect(w.loop.running).toBe(false);
    expect(r.calls).toHaveLength(1);
    expect(w.seen.refused).toBe(0);
  });

  // F1 (fix loop 2): CHANGED. It said the second track is "polled at once (nothing is outstanding)", asserted after 500 ms. The first call settled at
  // 0 ms, so at 1 500 ms the earliest send time is still 500 ms away: the poll now waits until 2 000 ms (2 000 ms after that settle).
  it('control: a second track while the first call settled 1 500 ms ago is polled at 2 000 ms, 2 000 ms after that settle (not at once), and reaches done with nothing refused', async () => {
    const r = rig();
    r.answer(OK_PENDING);
    const w = wire(r);
    w.loop.start(RID);
    // CHANGED with F1: the settle must be at 0 ms (the old control let the first step run before the reply was processed).
    await flush();
    await runFor(r, 1500);
    expect(r.calls).toHaveLength(1);
    r.answer(DONE_OPENED);
    w.loop.start(RID_B);
    await runFor(r, 250);
    expect(r.calls, 'polled before 2 000 ms after the settle').toHaveLength(1);
    await runFor(r, 250);
    expect(r.calls.map(ridOf)).toEqual([RID, RID_B]);
    expect(w.finals).toEqual([OPENED_VIEW]);
    expect(w.seen.refused).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// F1 (A3c fix loop 2, BLOCKING) against the worker: a replacement track after a FAST settle.
describe('F1 against the worker: a replacement track after a fast settle is not refused by X20, carries no failure, and reaches done (X15, X20)', () => {
  const DONE_OPENED = { ok: true, value: { state: 'done', outcome: 'opened', message: '' } };
  const APP_NOT_RUNNING = { ok: false, kind: 'app_not_running' };
  const OPENED_VIEW: ToastView = { key: 'opened', detail: null, final: true };
  const ridOf = (c: Call): string => (c.body as { requestId: string }).requestId;
  const GAP = 2000;

  /**
   * The loop's send is a dispatch to the listener, as runtime.sendMessage would be. AM1 (CHANGED helper): `refused` counts the polls the worker refused, that is, polls that got no
   * reply or a { state: 'wait' } reply (read when a case asserts; the cases assert zero: one content loop never reaches X20's limit).
   */
  function wireLoop(r: Rig) {
    const finals: ToastView[] = [];
    const dispatched: Dispatched[] = [];
    const seen = {
      get refused(): number {
        return refusals(dispatched);
      },
      teardowns: 0,
    };
    const loop = createPollLoop({
      send: (message) => {
        const d = r.chrome.runtime.onMessage.dispatch(message, tabSender(r.chrome, { tabId: 7 }));
        dispatched.push(d);
        return d.reply;
      },
      setTimer: r.clock.setTimer,
      clearTimer: r.clock.clearTimer,
      // G1: the loop's monotonic clock is the one the worker runs on (service-worker.ts: performance.now() for both); the wall clock is the
      // FakeClock's, which a case may step on its own.
      monoNow: r.clock.now,
      wallNow: r.clock.wallNow,
      onFinal: (v) => finals.push(v),
      onTeardown: () => {
        seen.teardowns += 1;
      },
    });
    return { loop, finals, seen };
  }

  /** Moves the clock for `ms`, up to the next pending timer each time, letting every promise chain settle after each move (so a timer armed by a reply is armed at the reply's own time). */
  async function runFor(r: Rig, ms: number): Promise<void> {
    let left = ms;
    for (let i = 0; i < 10_000 && left > 0; i += 1) {
      const next = r.clock.pending()[0];
      const step = next === undefined ? left : Math.min(Math.max(next, 0), left);
      r.clock.advance(step);
      left -= step;
      await flush(2);
    }
  }

  // [the old call settles at `settleAt` ms after it started, the new track comes `after` ms after the old poll started]. Every track comes before
  // the old run's own next poll (settle + 2 000 ms), which the replacement cancels; the cases after that are in contentModel.test.ts (the old run
  // ends there), where the old run's own gap polls do not mix in.
  const TIMINGS: [number, number][] = [
    [50, 0],
    [50, 200],
    [50, 999],
    [50, 1000],
    [50, 1999],
    [50, 2049],
    [900, 950],
  ];
  // The old call ends as a pending reply, or as a FAILED poll (the app is not running: one failure of the old run, X15). The second kind is what
  // makes "the new run has a fresh failure budget" observable here: a counter carried over from the old run would stop the new request at its
  // third failed poll, before the app answers done.
  const CASES: [number, number, 'pending' | 'failed'][] = TIMINGS.flatMap(([s, a]): [number, number, 'pending' | 'failed'][] => [
    [s, a, 'pending'],
    [s, a, 'failed'],
  ]);

  /**
   * One case of the finding: `wallStep` (G1) is the number of ms the WALL clock is stepped by at the replacement, right before the new track
   * (0: no step, the F1 cases). The monotonic clock, which the worker and the loop's E run on, does not move by it.
   */
  async function playCase(settleAt: number, after: number, oldEnd: 'pending' | 'failed', wallStep = 0): Promise<void> {
    const oldReply = oldEnd === 'pending' ? OK_PENDING : APP_NOT_RUNNING;
    const r = rig();
    const t0 = r.clock.mono;
    const times: { rid: string; at: number }[] = [];
    let release: (v: unknown) => void = () => undefined;
    const held = new Promise<unknown>((resolve) => {
      release = resolve;
    });
    let ofSecond = 0;
    r.state.answer = (c) => {
      if (c.path !== '/v1/handoff/result') return OK_ACCEPTED;
      const rid = ridOf(c);
      times.push({ rid, at: r.clock.mono - t0 });
      if (rid === RID) return held;
      ofSecond += 1;
      // The app is not running for the first three polls of the new request (a failed poll each, X15), then it is done.
      return ofSecond <= 3 ? APP_NOT_RUNNING : DONE_OPENED;
    };
    const w = wireLoop(r);
    w.loop.start(RID);
    await flush();
    expect(times).toEqual([{ rid: RID, at: 0 }]);
    // G1: the wall clock steps at the replacement, right before the new track; the monotonic clock does not move by it.
    const monoBefore = r.clock.now();
    if (after < settleAt) {
      r.clock.advance(after);
      r.clock.skew({ wall: wallStep });
      w.loop.start(RID_B);
      await flush();
      r.clock.advance(settleAt - after);
      release(oldReply);
      await flush(2);
    } else {
      r.clock.advance(settleAt);
      release(oldReply);
      await flush(2);
      r.clock.advance(after - settleAt);
      r.clock.skew({ wall: wallStep });
      w.loop.start(RID_B);
      await flush();
    }
    expect(r.clock.now() - monoBefore, 'the wall-clock step moved the monotonic clock').toBe(Math.max(after, settleAt));
    expect(times, 'the new request was polled at once, before the earliest send time').toEqual([{ rid: RID, at: 0 }]);
    await runFor(r, 12_000);
    const first = Math.max(after, settleAt + GAP);
    expect(times, 'the polls of the new request: four, the first at the earliest send time, then one 2 000 ms after each reply').toEqual([
      { rid: RID, at: 0 },
      { rid: RID_B, at: first },
      { rid: RID_B, at: first + GAP },
      { rid: RID_B, at: first + 2 * GAP },
      { rid: RID_B, at: first + 3 * GAP },
    ]);
    expect(w.seen.refused, 'the worker refused a poll of the loop (X20)').toBe(0);
    expect(w.finals, 'the new request did not reach done: it carried a failure before the app saw it').toEqual([OPENED_VIEW]);
    expect(w.seen.teardowns).toBe(0);
    expect(r.calls.map(ridOf)).toEqual([RID, RID_B, RID_B, RID_B, RID_B]);
  }

  it.each(CASES)(
    'the old call settles at %s ms, the new track comes at %s ms, the old poll ends as a %s reply: no poll is refused, the first poll of the new request goes out at max(track, settle + 2 000 ms), its three failures are tolerated (none is carried from the old run), and the fourth poll reaches done',
    async (settleAt, after, oldEnd) => {
      await playCase(settleAt, after, oldEnd);
    },
  );

  // G1 (A3c fix loop 3, BLOCKING): the same cases, with the wall clock stepped at the replacement. The worker spaces polls on its own MONOTONIC clock
  // (X20), so the loop must too: after a forward step the replacement's first poll still waits for monotonic settle + 2 000 ms (the old code
  // measured E on the wall clock, sent at once, and the worker refused it); after a backward step it does not wait longer than that either.
  const WALL_STEPS = [3000, 60_000, -3_600_000];
  it.each(CASES.flatMap(([s, a, e]) => WALL_STEPS.map((step): [number, number, 'pending' | 'failed', number] => [s, a, e, step])))(
    'G1: the old call settles at %s ms, the new track comes at %s ms, the old poll ends as a %s reply, the wall clock steps by %s ms at the replacement: no poll is refused, the first poll goes out at monotonic max(track, settle + 2 000 ms), the failure budget is fresh, and the fourth poll reaches done',
    async (settleAt, after, oldEnd, wallStep) => {
      await playCase(settleAt, after, oldEnd, wallStep);
    },
  );

  // G1: the premise of the integration above. The worker's own clock is the injected monotonic one (service-worker.ts: now: () => performance.now()), so
  // a step of the wall clock moves neither its 1 000 ms spacing nor its refusals. (This is why the loop's E has to be monotonic as well.)
  // AM1: SUPERSEDED (was: refused with no reply). The poll 999 ms (monotonic) after the previous one gets a { state: 'wait' }; the one at 1 000 ms is accepted.
  it.each([3000, 60_000, -3_600_000])('G1: the worker\'s X20 follows the monotonic clock: after a wall-clock step of %s ms a poll 999 ms after the previous one gets a wait and one at 1 000 ms is accepted', async (step) => {
    const r = rig();
    const pollFrom = (): ReturnType<Rig['send']> => r.send(poll(RID), tabSender(r.chrome, { tabId: 7 }));
    await pollFrom();
    expect(r.calls).toHaveLength(1);
    r.clock.advance(500);
    r.clock.skew({ wall: step });
    r.clock.advance(499);
    await expectWait(r, 7, 'a poll 999 ms (monotonic) after the previous one was accepted');
    expect(r.calls, 'a poll 999 ms (monotonic) after the previous one was accepted').toHaveLength(1);
    r.clock.advance(1);
    const ok = await pollFrom();
    expect(r.calls).toHaveLength(2);
    await expectReply(ok, { state: 'pending' });
  });

  it('the finding\'s own numbers: accepted at 0 ms, settled at 50 ms, a track at 200 ms: the poll is not sent at 1 000 ms either (950 ms after the settle), only at 2 050 ms', async () => {
    const r = rig();
    const t0 = r.clock.mono;
    const at: number[] = [];
    const w = wireLoop(r);
    // The first call answers pending 50 ms after it started: its answer is held until then.
    let release: (v: unknown) => void = () => undefined;
    const held = new Promise<unknown>((resolve) => {
      release = resolve;
    });
    r.state.answer = (c) => {
      if (c.path !== '/v1/handoff/result') return OK_ACCEPTED;
      at.push(r.clock.mono - t0);
      return ridOf(c) === RID ? held : DONE_OPENED;
    };
    w.loop.start(RID);
    await flush();
    r.clock.advance(50);
    release(OK_PENDING);
    await flush(2);
    r.clock.advance(150);
    w.loop.start(RID_B);
    await flush();
    await runFor(r, 800);
    expect(at, 'at 1 000 ms, 1 000 ms after the old call started').toEqual([0]);
    await runFor(r, 1050);
    expect(at).toEqual([0, 2050]);
    expect(w.seen.refused).toBe(0);
    expect(w.finals).toEqual([OPENED_VIEW]);
  });
});

// ---------------------------------------------------------------------------------------------
// AM1 (A3c amendment 1): TWO content loops on one tab. A navigation gives the tab a fresh content script with no poll history, while the worker's X20 entry for the tab still
// belongs to the old document: a call still in flight (up to 18 s), or a call that started under 1 000 ms ago. Each loop is the real createPollLoop; its send is a dispatch to
// the listener of the real registerHandoff, as runtime.sendMessage would be. See the header (AM1) for the variants and the cases.
describe('AM1: two content loops on one tab (a navigation): the worker answers the new loop\'s early polls with wait, and they cost it nothing (X15, X20, A3-Q21)', () => {
  const GAP = 2000;
  const DONE_OPENED = { ok: true, value: { state: 'done', outcome: 'opened', message: '' } };
  /** The worker maps stale_proof to stop with tryAgain, a soft stop: one failed poll of the loop (X15). */
  const STALE = { ok: false, kind: 'stale_proof' };
  const APP_NOT_RUNNING = { ok: false, kind: 'app_not_running' };
  const OPENED_VIEW: ToastView = { key: 'opened', detail: null, final: true };
  const TRY_AGAIN_VIEW: ToastView = { key: 'tryAgain', detail: null, final: true };
  const ridOf = (c: Call): string => (c.body as { requestId: string }).requestId;
  const times = (from: number, n: number, step: number): number[] => Array.from({ length: n }, (_, k) => from + k * step);

  type OldEnd = 'pending' | 'not-ok' | 'rejected';
  type Tail = 'A' | 'B1' | 'B2';
  interface Variant {
    name: string;
    /** The old document's poll starts at 0 ms and the app answers it `oldEnd` at this many ms (0: at once, as it starts). */
    oldSettleAt: number;
    oldEnd: OldEnd;
    /** The navigation: the new document's loop starts, and sends its first poll, at this many ms after the old poll started. The old loop is page-hidden then. */
    navigateAt: number;
    /** The exact number of wait replies the new loop gets, and the time (ms) its first poll reaches the app. */
    waits: number;
    firstCallAt: number;
  }
  const VARIANTS: Variant[] = [
    { name: 'the old call is held open until 18 000 ms (the client\'s own bound), the new document starts at 500 ms', oldSettleAt: 18_000, oldEnd: 'pending', navigateAt: 500, waits: 9, firstCallAt: 18_500 },
    { name: 'the old call started 200 ms before and settled at once', oldSettleAt: 0, oldEnd: 'pending', navigateAt: 200, waits: 1, firstCallAt: 2200 },
    { name: 'the old call started 900 ms before and settled at once', oldSettleAt: 0, oldEnd: 'pending', navigateAt: 900, waits: 1, firstCallAt: 2900 },
    { name: 'the old call started 300 ms before and failed with a not-ok result', oldSettleAt: 0, oldEnd: 'not-ok', navigateAt: 300, waits: 1, firstCallAt: 2300 },
    { name: 'the old call started 300 ms before and was rejected', oldSettleAt: 0, oldEnd: 'rejected', navigateAt: 300, waits: 1, firstCallAt: 2300 },
    { name: 'the old call started 1 100 ms before and settled at 900 ms (plan section 3: no wait)', oldSettleAt: 900, oldEnd: 'pending', navigateAt: 1100, waits: 0, firstCallAt: 1100 },
  ];

  /** What the app answers the n-th poll (1-based) of the NEW request with. */
  const newAnswer = (tail: Tail, n: number): unknown => (tail === 'A' ? DONE_OPENED : tail === 'B1' ? (n <= 3 ? STALE : DONE_OPENED) : STALE);

  /** One content loop of one document. `sentAt` times are ms since `t0` (the moment the old poll starts). */
  function loopOf(r: Rig, t0: number) {
    const sent: { at: number; d: Dispatched }[] = [];
    const finals: ToastView[] = [];
    const seen = { teardowns: 0 };
    const loop = createPollLoop({
      send: (message) => {
        const d = r.chrome.runtime.onMessage.dispatch(message, tabSender(r.chrome, { tabId: 7 }));
        sent.push({ at: r.clock.mono - t0, d });
        return d.reply;
      },
      setTimer: r.clock.setTimer,
      clearTimer: r.clock.clearTimer,
      monoNow: r.clock.now,
      wallNow: r.clock.wallNow,
      onFinal: (v) => finals.push(v),
      onTeardown: () => {
        seen.teardowns += 1;
      },
    });
    return {
      loop,
      finals,
      seen,
      sentAt: (): number[] => sent.map((x) => x.at),
      waitsAt: (): number[] => sent.filter((x) => x.d.sent.some(isWaitReply)).map((x) => x.at),
      /** Polls that got no reply and did not hold the channel: a refusal of the message table, or the OLD behaviour of X20. */
      silent: (): number => sent.filter((x) => x.d.returned !== true && x.d.sent.length === 0).length,
    };
  }

  /** Moves the clock to `target` ms since `t0`, up to the next pending timer each time, letting every promise chain settle after each move. */
  async function runTo(r: Rig, t0: number, target: number): Promise<void> {
    for (let i = 0; i < 10_000; i += 1) {
      const left = target - (r.clock.mono - t0);
      if (left <= 0) return;
      const next = r.clock.pending()[0];
      r.clock.advance(next === undefined ? left : Math.min(Math.max(next, 0), left));
      await flush(2);
    }
    throw new Error('runTo did not reach its target');
  }

  interface AppCall {
    rid: string;
    /** ms since the old poll started */
    start: number;
    /** When the app answered it (ms, same origin); null while it is in flight. */
    end: number | null;
  }

  /** The app's side of one case: records every poll it sees, with its start and its answer time, and answers by the variant and the tail. */
  function app(r: Rig, t0: number, v: Pick<Variant, 'oldSettleAt' | 'oldEnd'>, tail: Tail) {
    const calls: AppCall[] = [];
    let ofNew = 0;
    let releaseOld: () => void = () => undefined;
    r.state.answer = (c) => {
      if (c.path !== '/v1/handoff/result') return OK_ACCEPTED;
      const call: AppCall = { rid: ridOf(c), start: r.clock.mono - t0, end: null };
      calls.push(call);
      if (call.rid === RID) {
        const answer = (): Promise<unknown> => (v.oldEnd === 'rejected' ? Promise.reject(new Error('boom')) : Promise.resolve(v.oldEnd === 'pending' ? OK_PENDING : APP_NOT_RUNNING));
        if (v.oldSettleAt === 0) {
          call.end = call.start;
          return answer();
        }
        return new Promise((resolve, reject) => {
          releaseOld = () => {
            call.end = r.clock.mono - t0;
            answer().then(resolve, reject);
          };
        });
      }
      ofNew += 1;
      call.end = call.start;
      return newAnswer(tail, ofNew);
    };
    return { calls, releaseOld: () => releaseOld() };
  }

  /** At most one call in flight at the app per tab, and starts at least 1 000 ms apart (X20; not asserted across a worker restart: A3-Q21). */
  function expectSpacing(calls: AppCall[], why: string): void {
    const ordered = [...calls].sort((x, y) => x.start - y.start);
    for (let i = 1; i < ordered.length; i += 1) {
      const prev = ordered[i - 1] as AppCall;
      const next = ordered[i] as AppCall;
      expect(next.start - prev.start, `${why}: calls ${i} and ${i + 1} started less than 1 000 ms apart`).toBeGreaterThanOrEqual(1000);
      expect(prev.end, `${why}: call ${i} was still in flight when call ${i + 1} started`).not.toBeNull();
      expect(next.start, `${why}: call ${i + 1} started before call ${i} was answered`).toBeGreaterThanOrEqual(prev.end as number);
    }
  }

  /** Plays one variant with one tail; the run goes on 60 000 ms after the later of the navigation and the old call's settle. */
  async function play(v: Variant, tail: Tail) {
    const r = rig();
    const t0 = r.clock.mono;
    const a = app(r, t0, v, tail);
    const oldDoc = loopOf(r, t0);
    const newDoc = loopOf(r, t0);
    oldDoc.loop.start(RID);
    await flush();
    expect(a.calls.map((c) => [c.rid, c.start]), 'the old document\'s poll reached the app at 0 ms').toEqual([[RID, 0]]);
    const events = [
      ...(v.oldSettleAt > 0 ? [{ at: v.oldSettleAt, run: (): void => a.releaseOld() }] : []),
      {
        at: v.navigateAt,
        run: (): void => {
          // The navigation: the old document is gone (its script polls no more) and the tab's new document gets its own content script, which is told to track.
          oldDoc.loop.pagehide();
          newDoc.loop.start(RID_B);
        },
      },
    ].sort((x, y) => x.at - y.at);
    for (const e of events) {
      await runTo(r, t0, e.at);
      e.run();
      await flush(2);
    }
    await runTo(r, t0, Math.max(v.oldSettleAt, v.navigateAt) + 60_000);
    return { r, a, oldDoc, newDoc };
  }

  describe.each(VARIANTS)('$name', (v) => {
    const waitTimes = times(v.navigateAt, v.waits, GAP);
    const ofNew = (calls: AppCall[]): AppCall[] => calls.filter((c) => c.rid === RID_B);
    const polledAt = (tail: Tail): number[] => [...waitTimes, ...times(v.firstCallAt, tail === 'A' ? 1 : 4, GAP)];

    it(`case A: exactly ${v.waits} wait ${v.waits === 1 ? 'reply' : 'replies'}, one every 2 000 ms from ${v.navigateAt} ms; the first call of the new request reaches the app at ${v.firstCallAt} ms and it reaches done; at most one call in flight, starts 1 000 ms apart`, async () => {
      const { r, a, oldDoc, newDoc } = await play(v, 'A');
      expect(newDoc.waitsAt(), 'the wait replies of the new run').toEqual(waitTimes);
      expect(newDoc.sentAt(), 'every poll of the new run: the waits, then the one the app saw').toEqual(polledAt('A'));
      expect(newDoc.silent(), 'a poll of the new run got no reply').toBe(0);
      expect(ofNew(a.calls).map((c) => c.start), 'the polls of the new request the app saw').toEqual([v.firstCallAt]);
      expect(newDoc.finals, 'the new run did not reach done').toEqual([OPENED_VIEW]);
      expect(newDoc.seen.teardowns).toBe(0);
      expect(oldDoc.seen.teardowns).toBe(0);
      expectSpacing(a.calls, 'case A');
      expect(r.clock.pending(), 'a timer was left behind').toEqual([]);
    });

    it(`case B1 (full budget): after the ${v.waits} wait(s), three failed polls are tolerated and the fourth poll reaches done`, async () => {
      const { r, a, newDoc } = await play(v, 'B1');
      expect(newDoc.waitsAt(), 'the wait replies of the new run').toEqual(waitTimes);
      expect(newDoc.sentAt(), 'every poll of the new run').toEqual(polledAt('B1'));
      expect(ofNew(a.calls).map((c) => c.start), 'the polls of the new request the app saw: four, 2 000 ms apart').toEqual(times(v.firstCallAt, 4, GAP));
      expect(newDoc.finals, 'a wait cost the new run a failure: it did not reach done').toEqual([OPENED_VIEW]);
      expectSpacing(a.calls, 'case B1');
      expect(r.clock.pending(), 'a timer was left behind').toEqual([]);
    });

    it(`case B2: after the ${v.waits} wait(s), four failed polls stop the run with tryAgain (the budget is still four failures, not fewer)`, async () => {
      const { r, a, newDoc } = await play(v, 'B2');
      expect(newDoc.waitsAt(), 'the wait replies of the new run').toEqual(waitTimes);
      expect(newDoc.sentAt(), 'every poll of the new run').toEqual(polledAt('B2'));
      expect(ofNew(a.calls).map((c) => c.start), 'the polls of the new request the app saw: exactly four').toEqual(times(v.firstCallAt, 4, GAP));
      expect(newDoc.finals).toEqual([TRY_AGAIN_VIEW]);
      expectSpacing(a.calls, 'case B2');
      expect(r.clock.pending(), 'a timer was left behind').toEqual([]);
    });
  });

  it('the restart variant: a fresh registerHandoff between the old poll (held, 0 ms) and the new first poll (500 ms): ZERO waits, a call at once while the old call is still in flight, and done', async () => {
    const r = rig();
    const t0 = r.clock.mono;
    const a = app(r, t0, { oldSettleAt: 18_000, oldEnd: 'pending' }, 'A');
    const oldDoc = loopOf(r, t0);
    const newDoc = loopOf(r, t0);
    oldDoc.loop.start(RID);
    await flush();
    expect(a.calls.map((c) => [c.rid, c.start, c.end])).toEqual([[RID, 0, null]]);
    await runTo(r, t0, 300);
    // The worker stops and starts again: its closure, and with it the X20 entry of the tab, is gone (A3-Q21).
    r.restart();
    expect(r.sizes()).toEqual({ handoffs: 0, polls: 0 });
    await runTo(r, t0, 500);
    oldDoc.loop.pagehide();
    newDoc.loop.start(RID_B);
    await flush(2);
    // At once, at 500 ms, while the old call is STILL in flight at the app: the exemption from the spacing rule (the limit holds per worker lifetime only).
    expect(newDoc.waitsAt(), 'the first poll after a restart got a wait').toEqual([]);
    expect(a.calls.map((c) => [c.rid, c.start, c.end]), 'the new poll made its call at once, with the old call in flight').toEqual([
      [RID, 0, null],
      [RID_B, 500, 500],
    ]);
    await runTo(r, t0, 10_000);
    expect(newDoc.sentAt()).toEqual([500]);
    expect(newDoc.silent()).toBe(0);
    expect(newDoc.finals, 'the new run did not reach done').toEqual([OPENED_VIEW]);
    // The old call settles at last: nothing happens to anybody.
    a.releaseOld();
    await flush(2);
    expect(newDoc.finals).toEqual([OPENED_VIEW]);
    expect(r.clock.pending()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// The real client, the real store over the fake IndexedDB and the fake app: the A3b values, and a real token.
describe('the real client against A3b\'s answers (boundary A3b/A3c, plan 4.6) and secrecy', () => {
  function real(): World {
    const w = makeWorld();
    w.install(makeRecord());
    registerHandoff({ cookies: { getAll: async () => null }, runtime: w.chrome.runtime, contextMenus: w.chrome.contextMenus, tabs: w.chrome.tabs, i18n: w.chrome.i18n, client: w.client, nav: NAV_CHROME, now: w.clock.now } as never);
    return w;
  }
  const tabMessage = (w: World, message: unknown, opts: TabSenderOptions = {}) => w.chrome.runtime.onMessage.dispatch(message, tabSender(w.chrome, opts));
  /** Sends a hand-off and waits for the one tabs.sendMessage it makes; returns it. */
  async function handoffResult(w: World, answer: unknown, opts: TabSenderOptions = {}): Promise<unknown> {
    const before = w.chrome.tabs.sent.length;
    w.server().once('/v1/handoff', answer as never);
    tabMessage(w, HANDOFF, opts);
    await until(() => w.chrome.tabs.sent.length === before + 1);
    return w.chrome.tabs.sent[before]?.message;
  }
  async function pollResult(w: World, answer: unknown, id = RID): Promise<unknown> {
    w.server().once('/v1/handoff/result', answer as never);
    const d = tabMessage(w, poll(id));
    await until(() => d.sent.length === 1);
    expect(d.returned, 'an accepted poll holds the channel open').toBe(true);
    expect(await d.reply).toEqual(d.sent[0]);
    return d.sent[0];
  }
  const toast = (t: string): unknown => ({ type: 'fetchly:toast', toast: t });
  const spacing = (w: World): void => w.clock.advance(3000);

  it('the A3b values for a hand-off: 200 { requestId } starts tracking; each error body A3b produces gives its toast', async () => {
    const w = real();
    expect(await handoffResult(w, json(200, { requestId: RID }))).toEqual({ type: 'fetchly:track', requestId: RID });
    const rows: [string, unknown, string][] = [
      ['429 busy', err(429, 'busy'), 'busy'],
      ['503 not_ready', err(503, 'not_ready'), 'notReady'],
      ['400 bad_request', err(400, 'bad_request'), 'mismatch'],
      ['429 rate_limited', err(429, 'rate_limited'), 'rateLimited'],
      ['413 too_large', err(413, 'too_large'), 'mismatch'],
      ['200 with an extra key', json(200, { requestId: RID, extra: true }), 'mismatch'],
      ['200 with no key', json(200, {}), 'mismatch'],
      ['200 with an array', json(200, []), 'mismatch'],
      ['200 with a short id', json(200, { requestId: 'short' }), 'mismatch'],
      ['200 that is not JSON', text(200, 'hello'), 'appError'],
      ['500', err(500, 'bad_request'), 'appError'],
    ];
    for (const [label, answer, key] of rows) {
      spacing(w);
      expect(await handoffResult(w, answer), label).toEqual(toast(key));
    }
  });

  it('review-1 #18: a server 413 too_large for a non-empty list sends exactly one hand-off', async () => {
    const w = makeWorld();
    w.install(makeRecord());
    const candidate: Candidate = { url: 'https://cdn.example/a.mpd', kind: 'dash', size: null, contentType: null, referer: null };
    registerHandoff({
      cookies: { getAll: async () => null },
      runtime: w.chrome.runtime, contextMenus: w.chrome.contextMenus, tabs: w.chrome.tabs, i18n: w.chrome.i18n,
      client: w.client, nav: NAV_CHROME, now: w.clock.now, selectCandidates: async () => [candidate],
    });
    expect(await handoffResult(w, err(413, 'too_large'))).toEqual(toast('mismatch'));
    const requests = w.server().requests('/v1/handoff');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.bodyJson).toMatchObject({ candidates: [candidate] });
  });

  it('the A3b values for a poll: pending; done with each of the 8 outcomes and its message; 404 unknown_request', async () => {
    const w = real();
    expect(await pollResult(w, json(200, { state: 'pending' }))).toEqual({ state: 'pending' });
    for (const [outcome] of OUTCOME_TOASTS) {
      w.clock.advance(1000);
      const message = outcome === 'probe_failed' ? 'could not read the video information' : '';
      expect(await pollResult(w, json(200, { state: 'done', outcome, message })), outcome).toEqual({ state: 'done', outcome, message });
    }
    w.clock.advance(1000);
    expect(await pollResult(w, err(404, 'unknown_request'))).toEqual({ state: 'stop', toast: 'requestLost' });
    w.clock.advance(1000);
    expect(await pollResult(w, json(200, { state: 'done', outcome: 'bogus', message: '' }))).toEqual({ state: 'stop', toast: 'mismatch' });
    w.clock.advance(1000);
    expect(await pollResult(w, json(200, { state: 'pending', extra: 1 }))).toEqual({ state: 'stop', toast: 'mismatch' });
    w.clock.advance(1000);
    expect(await pollResult(w, err(429, 'rate_limited'))).toEqual({ state: 'stop', toast: 'rateLimited' });
  });

  it('the requests have the paths, the token and the bodies A3b accepts: the captured bodies pass A3b\'s real route checks', async () => {
    const w = real();
    const seen: { path: string; body: Record<string, unknown> }[] = [];
    const routes = a3Routes({
      handoff: {
        accept: () => ({ ok: true, requestId: RID }),
        result: () => ({ state: 'pending' }),
      },
    });
    await handoffResult(w, json(200, { requestId: RID }), { title: 'Watch this', url: PAGE_URL });
    spacing(w);
    w.chrome.contextMenus.onClicked.dispatch({ menuItemId: MENU_ID, linkUrl: 'https://files.example/a.zip', frameUrl: 'https://frame.example/dl?x=1#y', pageUrl: PAGE_URL }, { id: 7, url: PAGE_URL, title: 'Watch this' });
    await until(() => w.chrome.tabs.sent.length === 2);
    await pollResult(w, json(200, { state: 'pending' }));
    for (const req of [...w.server().requests('/v1/handoff'), ...w.server().requests('/v1/handoff/result')]) {
      expect(req.loopback).toBe(true);
      expect(req.method).toBe('POST');
      expect(req.authorization).toBe(`Bearer ${TOKEN}`);
      seen.push({ path: req.path, body: req.bodyJson as Record<string, unknown> });
    }
    expect(seen.map((s) => s.path)).toEqual(['/v1/handoff', '/v1/handoff', '/v1/handoff/result']);
    for (const s of seen) {
      const route = routes.find((x) => x.path === s.path);
      const out = await route?.handle({ body: s.body, origin: `chrome-extension://${w.chrome.runtime.id}`, pairing: { id: PAIRING_ID } as never, port: PORT });
      expect(out?.status, `${s.path} ${JSON.stringify(s.body).slice(0, 60)}`).toBe(200);
    }
    expect((seen[1]?.body as { referer: unknown }).referer).toBe('https://frame.example/dl');
  });

  it('a 401 bad_token gives pairFirst, and the record is removed by call alone (E8f), not by A3', async () => {
    const w = real();
    expect(await handoffResult(w, err(401, 'bad_token'))).toEqual(toast('pairFirst'));
    await until(() => w.idb.peek() === undefined || w.idb.peek() === null);
    expect(w.idb.log.some((e) => e.op === 'delete')).toBe(true);
  });

  it('with no pairing the hand-off shows pairFirst and sends nothing to the app', async () => {
    const w = makeWorld();
    registerHandoff({ cookies: { getAll: async () => null }, runtime: w.chrome.runtime, contextMenus: w.chrome.contextMenus, tabs: w.chrome.tabs, i18n: w.chrome.i18n, client: w.client, nav: NAV_CHROME, now: w.clock.now } as never);
    tabMessage(w, HANDOFF);
    await until(() => w.chrome.tabs.sent.length === 1);
    expect(w.chrome.tabs.sent[0]?.message).toEqual(toast('pairFirst'));
    expect(w.net.log).toHaveLength(0);
  });

  it('secrecy: with a marker token, no reply and no tabs.sendMessage payload holds the token, the pairingId, the port or a header', async () => {
    const w = real();
    const dispatched: Dispatched[] = [];
    const go = (m: unknown): Dispatched => {
      const d = tabMessage(w, m);
      dispatched.push(d);
      return d;
    };
    // Success, polls, errors from the app, a failure to reach it, and a hand-off from the menu.
    w.server().once('/v1/handoff', json(200, { requestId: RID }));
    go(HANDOFF);
    await until(() => w.chrome.tabs.sent.length === 1);
    w.server().once('/v1/handoff/result', json(200, { state: 'pending' }));
    let d = go(poll());
    await until(() => d.sent.length === 1);
    w.clock.advance(1000);
    w.server().once('/v1/handoff/result', json(200, { state: 'done', outcome: 'probe_failed', message: 'could not read the video information' }));
    d = go(poll());
    await until(() => d.sent.length === 1);
    w.clock.advance(1000);
    w.server().once('/v1/hello', reject());
    d = go(poll());
    await until(() => d.sent.length === 1);
    spacing(w);
    w.server().once('/v1/handoff', err(429, 'busy'));
    go(HANDOFF);
    await until(() => w.chrome.tabs.sent.length === 2);
    spacing(w);
    w.server().once('/v1/handoff', json(200, { requestId: RID_B }));
    w.chrome.contextMenus.onClicked.dispatch({ menuItemId: MENU_ID, linkUrl: 'https://files.example/a.zip', pageUrl: PAGE_URL }, { id: 7, url: PAGE_URL, title: 't' });
    await until(() => w.chrome.tabs.sent.length === 3);
    w.server().once('/v1/handoff/result', err(401, 'bad_token'));
    w.clock.advance(1000);
    d = go(poll());
    await until(() => d.sent.length === 1);
    const replies = dispatched.flatMap((x) => x.sent.map((s) => JSON.stringify(s) ?? 'undefined'));
    const payloads = w.chrome.tabs.sent.map((s) => s.json);
    // Not vacuous: four poll replies and three messages to the tab were checked.
    expect(replies.filter((r) => r.includes('"state"'))).toHaveLength(4);
    expect(payloads).toHaveLength(3);
    for (const text of [...replies, ...payloads]) {
      for (const secret of [...MARKERS, TOKEN, PAIRING_ID, String(PORT), 'Bearer', 'Authorization', 'authorization']) expect(text, `${secret.slice(0, 12)} in ${text.slice(0, 60)}`).not.toContain(secret);
    }
    // The token did go to the app, and only there.
    expect(w.server().requests('/v1/handoff').every((r) => r.authorization === `Bearer ${TOKEN}`)).toBe(true);
  });

  // AM1 (4.6): the app's own answer 200 { state: 'wait' } is not a poll reply, whatever the real client delivers: stop with mismatch.
  it('AM1: an app reply 200 { state: "wait" } is not passed through: the poll gets stop with mismatch', async () => {
    const w = real();
    expect(await pollResult(w, json(200, { state: 'wait' }))).toEqual({ state: 'stop', toast: 'mismatch' });
  });

  it('AM1 secrecy: with a marker token, no wait reply holds the token, the pairingId, the port or a header; a wait is exactly { state: "wait" }, in both X20 states', async () => {
    const w = real();
    const dispatched: Dispatched[] = [];
    const go = (m: unknown): Dispatched => {
      const d = tabMessage(w, m);
      dispatched.push(d);
      return d;
    };
    // State 1, a call in flight: the real client's call is asynchronous, so the next poll is dispatched before it settles.
    w.server().once('/v1/handoff/result', json(200, { state: 'pending' }));
    const first = go(poll());
    const inFlight = go(poll(RID_B));
    expect(inFlight.sent, 'a poll while the first call is in flight gets a wait inside the listener').toStrictEqual([WAIT]);
    await until(() => first.sent.length === 1);
    // State 2, a call that started 300 ms ago and has settled.
    w.clock.advance(300);
    const recent = go(poll(RID_B));
    expect(recent.sent, 'a poll inside the window gets a wait inside the listener').toStrictEqual([WAIT]);
    await w.idle();
    // The waits made no request: one call in all.
    expect(w.server().requests('/v1/handoff/result')).toHaveLength(1);
    const replies = dispatched.flatMap((x) => x.sent.map((s) => JSON.stringify(s) ?? 'undefined'));
    expect(replies.filter((x) => x === '{"state":"wait"}'), 'not vacuous: two waits were checked').toHaveLength(2);
    expect(replies.filter((x) => x.includes('"pending"'))).toHaveLength(1);
    for (const text of replies) {
      for (const secret of [...MARKERS, TOKEN, PAIRING_ID, String(PORT), 'Bearer', 'Authorization', 'authorization']) expect(text, `${secret.slice(0, 12)} in ${text.slice(0, 60)}`).not.toContain(secret);
    }
  });

  it('A3 reads and writes no store key of its own: the IndexedDB log names only the pairing key', async () => {
    const w = real();
    await handoffResult(w, json(200, { requestId: RID }));
    await pollResult(w, json(200, { state: 'pending' }));
    for (const e of w.idb.log) {
      if (e.op === 'open' || e.op === 'createObjectStore') expect(['fetchly', 'kv']).toContain(e.name);
      if (e.op === 'get' || e.op === 'put' || e.op === 'delete') {
        expect(e.key).toBe('pairing');
        expect(e.store).toBe('kv');
      }
    }
    expect(w.idb.log.some((e) => e.op === 'put')).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
describe('both listeners registered together: each of the five worker-side message kinds is answered exactly once or not at all', () => {
  type Kind = 'status' | 'pair' | 'unpair' | 'handoff' | 'poll';
  type Who = 'popup' | 'top' | 'frame' | 'foreign' | 'none';
  const messageOf = (k: Kind): unknown => (k === 'status' ? statusMsg : k === 'pair' ? pairMsg() : k === 'unpair' ? unpairMsg : k === 'handoff' ? HANDOFF : poll());
  const senderOf = (w: World, who: Who): unknown =>
    who === 'popup'
      ? popupSender(w.chrome)
      : who === 'top'
        ? tabSender(w.chrome, { frameId: 0 })
        : who === 'frame'
          ? tabSender(w.chrome, { frameId: 3 })
          : who === 'foreign'
            ? { ...popupSender(w.chrome), id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }
            : undefined;
  /**
   * How many replies the right sender gets: 1 for A2's kinds from the popup, for a poll from frame 0 and (R3, CHANGED from "at most 1")
   * for a hand-off from any frame of a tab; 0 for everything else.
   */
  const expected = (k: Kind, who: Who): 0 | 1 => (k === 'handoff' ? (who === 'top' || who === 'frame' ? 1 : 0) : k === 'poll' ? (who === 'top' ? 1 : 0) : who === 'popup' ? 1 : 0);

  const build = (order: 'a2-first' | 'a3-first'): World => {
    const w = makeWorld();
    w.install(makeRecord());
    // registerHandoff returns the size probe now (NB-e); this block does not use it.
    const a3 = (): void => {
      registerHandoff({ cookies: { getAll: async () => null }, runtime: w.chrome.runtime, contextMenus: w.chrome.contextMenus, tabs: w.chrome.tabs, i18n: w.chrome.i18n, client: w.client, nav: NAV_CHROME, now: w.clock.now } as never);
    };
    if (order === 'a3-first') {
      w.chrome.restartWorker();
      a3();
      registerHandlers({ runtime: w.chrome.runtime, client: w.client, store: w.store, nav: NAV_EDGE });
    } else a3();
    w.server().always('/v1/handoff', json(200, { requestId: RID }));
    w.server().always('/v1/handoff/result', json(200, { state: 'pending' }));
    return w;
  };

  for (const order of ['a2-first', 'a3-first'] as const) {
    it.each(['status', 'pair', 'unpair', 'handoff', 'poll'] as Kind[])(`${order}: %s from each of the five senders`, async (kind) => {
      for (const who of ['popup', 'top', 'frame', 'foreign', 'none'] as Who[]) {
        const w = build(order);
        if (kind === 'pair') w.server().openCode();
        const d = w.chrome.runtime.onMessage.dispatch(messageOf(kind), senderOf(w, who));
        const want = expected(kind, who);
        if (want === 0) {
          await w.idle();
          expect(d.sent, `${kind} from ${who}`).toEqual([]);
          expect(d.returned, `${kind} from ${who}`).not.toBe(true);
        } else {
          await until(() => d.sent.length >= 1 || (kind === 'handoff' && w.chrome.tabs.sent.length >= 1));
          await w.idle();
          // Exactly once, never twice, across both listeners, and the channel was kept open for the asynchronous answer.
          expect(d.sent, `${kind} from ${who}`).toHaveLength(1);
          expect(d.returned, `${kind} from ${who}`).toBe(true);
        }
      }
    });
  }

  it('a status reply stays A2\'s shape, a poll reply stays A3\'s: neither listener answers the other\'s message', async () => {
    const w = build('a2-first');
    const s = w.chrome.runtime.onMessage.dispatch(statusMsg, popupSender(w.chrome));
    await until(() => s.sent.length === 1);
    expect(Object.keys(s.sent[0] as object).sort()).toEqual(['appVersion', 'paired', 'state']);
    const p = w.chrome.runtime.onMessage.dispatch(poll(), tabSender(w.chrome));
    await until(() => p.sent.length === 1);
    expect(p.sent[0]).toEqual({ state: 'pending' });
  });

  // AM1: a poll that X20 refuses gets exactly one reply, in either registration order; A2's listener (which refuses a sender with a tab) adds none.
  it.each(['a2-first', 'a3-first'] as const)('AM1, %s: a poll that X20 refuses gets exactly one reply, { state: "wait" }, sent inside the listener, with no channel held and no request to the app', async (order) => {
    const w = build(order);
    const first = w.chrome.runtime.onMessage.dispatch(poll(), tabSender(w.chrome));
    await until(() => first.sent.length >= 1);
    await w.idle();
    expect(first.sent, `${order}: the accepted poll`).toStrictEqual([{ state: 'pending' }]);
    const requests = w.net.log.length;
    w.clock.advance(300);
    const second = w.chrome.runtime.onMessage.dispatch(poll(RID_B), tabSender(w.chrome));
    expect(second.sent, `${order}: the wait was not sent inside the listener`).toStrictEqual([WAIT]);
    expect(second.returned, `${order}: a channel was held open for a wait`).not.toBe(true);
    await w.idle();
    expect(second.sent, `${order}: more than one reply across both listeners`).toStrictEqual([WAIT]);
    expect(await second.reply).toStrictEqual(WAIT);
    expect(w.net.log, `${order}: a wait reached the app`).toHaveLength(requests);
  });
});

describe('In-flight hand-off results stay with the original page', () => {
  function setup() {
    const chrome = createFakeChrome();
    let update: (id: number, changes: { status?: string; url?: string }) => void = () => undefined;
    let remove: (id: number) => void = () => undefined;
    Object.assign(chrome.tabs, {
      onUpdated: { addListener: (fn: typeof update) => { update = fn; } },
      onRemoved: { addListener: (fn: typeof remove) => { remove = fn; } },
    });
    const r = rig({ chrome });
    let release: (v: unknown) => void = () => undefined;
    r.state.answer = () => new Promise(resolve => { release = resolve; });
    return { r, update, remove, release: (value: unknown) => release(value) };
  }

  it.each(['button', 'iframe', 'menu'])('drops a late %s result after navigation', async source => {
    const { r, update, release } = setup();
    if (source === 'menu') await r.click({ linkUrl: PAGE_URL });
    else await r.send(HANDOFF, { ...tabSender(r.chrome, { frameId: source === 'iframe' ? 5 : 0 }), documentId: 'original' });
    expect(r.calls).toHaveLength(1);
    if (source === 'menu') update(7, { url: 'https://new.example/' });
    else update(7, { status: 'loading' }); // includes a reload at the same URL
    release(source === 'button' ? refused(429, 'busy') : OK_ACCEPTED);
    await flush();
    expect(r.chrome.tabs.sent).toEqual([]);
  });

  it('invalidates closed tabs and still delivers subsequent hand-offs in a reused tab', async () => {
    const { r, remove, release } = setup();
    await r.click({ linkUrl: PAGE_URL });
    remove(7);
    r.clock.advance(3001);
    r.answer(OK_ACCEPTED);
    await r.click({ linkUrl: PAGE_URL });
    release(refused(429, 'busy'));
    await flush();
    expect(r.toasts()).toEqual([{ type: 'fetchly:track', requestId: RID }]);
  });

  it.each([0, 5])('only targets a document ID when it belongs to the top frame (frame %i)', async frameId => {
    const { r, update, release } = setup();
    await r.send(HANDOFF, { ...tabSender(r.chrome, { frameId }), documentId: 'original' });
    update(8, { status: 'loading' });
    update(7, { status: 'complete' });
    release(OK_ACCEPTED);
    await flush();
    expect(r.chrome.tabs.sent[0]?.options).toEqual(frameId === 0 ? { frameId: 0, documentId: 'original' } : { frameId: 0 });
  });
});

describe('A4b button selection and local body-size retry', () => {
  it.each([4096, 4097, 8192])('distinguishes the candidate limit from a playback retry at %i units', async length => {
    const mediaUrl = 'https://cdn.example/video.mp4?'.padEnd(length, 'a');
    const selectCandidates = vi.fn(async () => [
      { url: mediaUrl, kind: 'file' as const, size: null, referer: null, contentType: 'video/mp4' },
    ]);
    const r = rig({ selectCandidates });
    const sender = { ...tabSender(r.chrome, { url: PAGE_URL }), documentId: 'doc' };
    await r.send({ type: 'fetchly:media', mediaUrl }, sender);
    if (length === 4096) {
      expect(r.calls).toHaveLength(1);
      expect(r.calls[0]?.body).toMatchObject({ url: mediaUrl });
      await verifyReceiver(r);
    } else {
      expect(selectCandidates).not.toHaveBeenCalled();
      expect(r.calls).toEqual([]);
      expect(r.toasts()).toEqual([{ type: 'fetchly:toast', toast: 'badLink' }]);
    }
  });

  it('offers only the clicked player media, never the first candidate or the shared page', async () => {
    const mediaUrl = 'https://cdn.example/right.mp4';
    const r = rig({ selectCandidates: async () => ['left', 'right'].map(name => ({
      url: 'https://cdn.example/' + name + '.mp4', kind: 'file', size: null, referer: null, contentType: 'video/mp4',
    })) });
    const sender = { ...tabSender(r.chrome, { url: PAGE_URL }), documentId: 'doc' };
    await r.send({ type: 'fetchly:media', mediaUrl }, sender);
    expect(r.calls).toEqual([{ path: '/v1/handoff', body: {
      source: 'button', url: mediaUrl, pageTitle: null, referer: null, candidates: [], cookies: null, userAgent: null,
    } }]);
    await verifyReceiver(r);
  });

  it.each([
    [0, 'http://page.example', 'http://page.example', false],
    [0, 'https://page.example', 'https://page.example', true],
    [2, 'https://page.example', 'http://frame.example', false],
    [2, 'http://page.example', 'https://frame.example', true],
    [2, 'https://page.example', undefined, false],
    [2, 'https://page.example', 'invalid', false],
  ] as const)('checks the sender of an HTTP media selection in frame %i of %s at %s', async (frameId, tabUrl, frameUrl, allowed) => {
    const url = 'https://cdn.example/video.mp4';
    const record = change(null, { type: 'add', entry: {
      frameId, documentId: 'doc', url, kind: 'file', size: null, referer: null, refererSeen: true, contentType: 'video/mp4',
    } }, 1000);
    const r = rig({ selectCandidates: async (_tabId, click) => select(record, click, 1001) });
    const sender = { ...tabSender(r.chrome, { url: tabUrl, frameId }), url: frameUrl, documentId: 'doc' };
    await r.send({ type: 'fetchly:media', mediaUrl: 'http://cdn.example/video.mp4' }, sender);
    if (allowed) {
      expect(r.calls).toHaveLength(1);
      expect(r.calls[0]?.body).toMatchObject({ url, candidates: [], cookies: null });
    } else {
      expect(r.calls).toEqual([]);
      expect(r.toasts()).toEqual([{ type: 'fetchly:toast', toast: 'mediaUnavailable' }]);
    }
  });

  it('sends the observed address of a redirected player, never the one the page gave', async () => {
    const url = 'https://cdn.example/movie.mp4?sig=1';
    const r = rig({ selectCandidates: async () => [{ url, kind: 'file', size: null, referer: PAGE_URL, contentType: 'video/mp4' }] });
    await r.send({ type: 'fetchly:media', mediaUrl: 'https://page.example/play/1' }, { ...tabSender(r.chrome, { url: PAGE_URL }), documentId: 'doc' });
    expect(r.calls).toEqual([{ path: '/v1/handoff', body: {
      source: 'button', url, pageTitle: null, referer: null, candidates: [], cookies: null, userAgent: null,
    } }]);
    await verifyReceiver(r);
  });

  it.each([
    ['an IP address', ['http://192.168.1.1/a.mp4']],
    ['a local name', ['http://router/a.mp4']],
    ['an excluded path', ['https://cdn.example/seg.m4s']],
    ['more than one record', ['https://cdn.example/a.mp4', 'https://cdn.example/b.mp4']],
  ])('sends nothing when a redirected player leads to %s', async (_name, found) => {
    const r = rig({ selectCandidates: async () => found.map(url => ({ url, kind: 'file' as const, size: null, referer: null, contentType: null })) });
    await r.send({ type: 'fetchly:media', mediaUrl: 'https://page.example/play/1' }, { ...tabSender(r.chrome, { url: PAGE_URL }), documentId: 'doc' });
    expect(r.calls).toEqual([]);
    expect(r.toasts()).toEqual([{ type: 'fetchly:toast', toast: 'mediaUnavailable' }]);
  });

  it.each(['https://cdn.example/right.mp4', 'https://cdn.example/seg.m4s'])(
    'a click that sent nothing (%s) leaves the next one free; a sent one still limits the tab', async first => {
      const mediaUrl = 'https://cdn.example/right.mp4';
      let observed: Candidate[] = [];
      const r = rig({ selectCandidates: async () => observed });
      const sender = { ...tabSender(r.chrome, { url: PAGE_URL }), documentId: 'doc' };
      await r.send({ type: 'fetchly:media', mediaUrl: first }, sender);
      expect(r.calls).toEqual([]);
      observed = [{ url: mediaUrl, kind: 'file', size: null, referer: null, contentType: 'video/mp4' }];
      r.clock.advance(1000);
      await r.send({ type: 'fetchly:media', mediaUrl }, sender);
      expect(r.calls).toHaveLength(1);
      r.clock.advance(2999);
      await r.send({ type: 'fetchly:media', mediaUrl }, sender);
      expect(r.calls).toHaveLength(1);
    },
  );

  it('a click dropped because the tab moved on leaves the next one free at once', async () => {
    const mediaUrl = 'https://cdn.example/right.mp4';
    const found: Candidate[] = [{ url: mediaUrl, kind: 'file', size: null, referer: null, contentType: 'video/mp4' }];
    const settle: ((list: Candidate[]) => void)[] = [];
    let moved: (tabId: number, change: { url?: string }) => void = () => { throw new Error('no listener'); };
    const chrome = createFakeChrome();
    Object.assign(chrome.tabs, { onUpdated: { addListener: (fn: typeof moved) => { moved = fn; } } });
    const r = rig({ chrome, selectCandidates: () => new Promise<Candidate[]>(done => settle.push(done)) });
    const sender = { ...tabSender(r.chrome, { url: PAGE_URL }), documentId: 'doc' };
    const click = () => r.send({ type: 'fetchly:media', mediaUrl }, sender);
    const navigate = () => moved((sender.tab as { id: number }).id, { url: PAGE_URL + '?next' });
    const first = click();
    navigate();
    // The first read is still running, and the clock has not moved.
    const second = click();
    expect(settle).toHaveLength(2);
    settle[0]?.(found);
    await first;
    await flush();
    expect(r.calls).toEqual([]);
    // The late end of the first click left the turn of the second alone.
    void click();
    await flush();
    expect(settle).toHaveLength(2);
    // The app has not answered yet.
    r.state.answer = () => new Promise(() => undefined);
    settle[1]?.(found);
    await second;
    await flush();
    expect(r.calls).toHaveLength(1);
    // A hand-off that reached the app keeps its turn when the tab navigates.
    navigate();
    void click();
    await flush();
    expect(settle).toHaveLength(2);
  });

  it('a candidate store that cannot be read sends nothing and leaves the next click free', async () => {
    const r = rig({ selectCandidates: () => Promise.reject(new Error('store')) });
    const sender = { ...tabSender(r.chrome, { url: PAGE_URL }), documentId: 'doc' };
    const click = () => r.send({ type: 'fetchly:media', mediaUrl: 'https://cdn.example/right.mp4' }, sender);
    await click();
    await click();
    expect(r.calls).toEqual([]);
    expect(r.toasts()).toEqual([1, 2].map(() => ({ type: 'fetchly:toast', toast: 'mediaUnavailable' })));
  });

  it('a slow click that sent nothing never frees the turn of a later one', async () => {
    const mediaUrl = 'https://cdn.example/right.mp4';
    const settle: ((list: Candidate[]) => void)[] = [];
    const r = rig({ selectCandidates: () => new Promise<Candidate[]>(done => settle.push(done)) });
    const sender = { ...tabSender(r.chrome, { url: PAGE_URL }), documentId: 'doc' };
    const click = () => r.send({ type: 'fetchly:media', mediaUrl }, sender);
    const slow = click();
    r.clock.advance(3000);
    const later = click();
    expect(settle).toHaveLength(2);
    settle[0]?.([]);
    await slow;
    await flush();
    void click();
    await flush();
    expect(settle).toHaveLength(2);
    settle[1]?.([]);
    await later;
  });

  it('never substitutes a page or another player for unobserved media', async () => {
    const r = rig();
    const sender = { ...tabSender(r.chrome, { url: PAGE_URL }), documentId: 'doc' };
    await r.send({ type: 'fetchly:media', mediaUrl: 'https://cdn.example/missing.mp4' }, sender);
    expect(r.calls).toEqual([]);
    expect(r.toasts()).toEqual([{ type: 'fetchly:toast', toast: 'mediaUnavailable' }]);
    expect(parseWorkerMessage(r.toasts()[0])).toEqual({ type: 'toast', toast: 'mediaUnavailable' });
  });

  it.each(['', 'https://cdn.example/seg.m4s?q=123', 'https://cdn.example/chunk.ts',
    'https://cdn.example/subs.vtt', 'https://cdn.example/stream.key', 'http://localhost/a.mp4', 'http://127.0.0.1/a.mp4', 'http://[::1]/a.mp4',
    'http://printer.local/a.mp4', 'http://router/a.mp4', 'https://intranet.internal/a.mp4'])(
    'gives a permanent rejection for an unsupported player without looking up history %s', async mediaUrl => {
      const selectCandidates = vi.fn(async () => []);
      const r = rig({ selectCandidates });
      await r.send({ type: 'fetchly:media', mediaUrl }, { ...tabSender(r.chrome), documentId: 'doc' });
      expect(r.calls).toEqual([]);
      expect(selectCandidates).not.toHaveBeenCalled();
      expect(r.toasts()).toEqual([{ type: 'fetchly:toast', toast: 'badLink' }]);
    },
  );

  it('refuses malformed, unbound and Store media selectors before reading any history', async () => {
    for (const storeEdition of [false, true]) {
      const selectCandidates = vi.fn(async () => []);
      const r = rig({ storeEdition, selectCandidates });
      const sender = { ...tabSender(r.chrome), documentId: 'doc' };
      const choice = { type: 'fetchly:media', mediaUrl: 'https://cdn.example/right.mp4' };
      await r.send({ ...choice, extra: true }, sender);
      await r.send({ ...choice, mediaUrl: 'file:///ignored' }, sender);
      await r.send(choice, { ...sender, documentId: undefined });
      await r.send(choice, { ...sender, id: 'different' });
      if (storeEdition) await r.send(choice, sender);
      expect(selectCandidates).not.toHaveBeenCalled();
      expect(r.calls).toEqual([]);
    }
  });
  const selected: Candidate[] = ['second', 'first'].map((name) => ({
    url: 'https://cdn.example/' + name,
    kind: 'hls',
    referer: null,
    size: null,
    contentType: null,
  }));
  it.each([0, 5])('selects for sender frame %i, document and tab URL, and sends that order unchanged', async (frameId) => {
    const selectCandidates = vi.fn(async () => selected);
    const r = rig({ selectCandidates });
    await r.send(HANDOFF, {
      ...tabSender(r.chrome, { tabId: 12, frameId, url: PAGE_URL, frameUrl: 'https://frame.example/' }),
      documentId: 'doc',
    });
    expect(selectCandidates).toHaveBeenCalledExactlyOnceWith(12, { frameId, documentId: 'doc', tabUrl: PAGE_URL });
    expect(r.calls).toMatchObject([{ path: '/v1/handoff', body: { url: PAGE_URL, candidates: selected, cookies: null } }]);
    expect(r.toasts()).toEqual([{ type: 'fetchly:track', requestId: RID }]);
  });
  it('the menu never reads the candidate store, and sends an empty list', async () => {
    const selectCandidates = vi.fn(async () => selected);
    const r = rig({ selectCandidates });
    await r.click({ linkUrl: PAGE_URL });
    expect(selectCandidates).not.toHaveBeenCalled();
    expect(r.calls).toMatchObject([{ body: { source: 'menu', candidates: [] } }]);
  });
  it('review-1 #16: only a button hand-off reads documentId', async () => {
    const selectCandidates = vi.fn(async () => selected);
    const r = rig({ selectCandidates });
    const readId = vi.fn(() => 'clicked-document');
    const sender = Object.defineProperty(tabSender(r.chrome), 'documentId', { get: readId });
    await r.send(poll(), sender);
    expect(r.calls).toMatchObject([{ path: '/v1/handoff/result' }]);
    expect.soft(readId).not.toHaveBeenCalled();
    readId.mockClear();
    const info = Object.defineProperty({ menuItemId: MENU_ID, linkUrl: PAGE_URL }, 'documentId', { get: readId });
    const tab = Object.defineProperty({ id: 12, title: 'Menu' }, 'documentId', { get: readId });
    r.chrome.contextMenus.onClicked.dispatch(info, tab);
    await flush();
    expect(r.calls[1]).toMatchObject({ path: '/v1/handoff', body: { source: 'menu', candidates: [] } });
    expect(readId).not.toHaveBeenCalled();
    expect(selectCandidates).not.toHaveBeenCalled();
    await r.send(HANDOFF, sender);
    expect(readId).toHaveBeenCalled();
    expect(selectCandidates).toHaveBeenCalledWith(7, expect.objectContaining({ documentId: 'clicked-document' }));
  });

  it('a rejected store read still posts the hand-off and tracks its result', async () => {
    const selectCandidates = vi.fn(async () => {
      throw new Error('read failed');
    });
    const r = rig({ selectCandidates });
    await r.send(HANDOFF, { ...tabSender(r.chrome), documentId: 'doc' });
    expect(selectCandidates).toHaveBeenCalledTimes(1);
    expect(r.calls).toMatchObject([{ body: { candidates: [] } }]);
    expect(r.toasts()).toEqual([{ type: 'fetchly:track', requestId: RID }]);
  });
  it.each(['accepted', 'too_large_local', 'refused', 'empty'] as const)(
    'review-1 #18: bounds the local-only retry and reports its final result (%s)',
    async (outcome) => {
      const r = rig({ selectCandidates: async () => (outcome === 'empty' ? [] : selected) });
      const large = { ok: false, kind: 'too_large_local' };
      r.state.answer = () =>
        outcome === 'refused' ? refused(413, 'too_large') : r.calls.length === 1 || outcome === 'too_large_local' ? large : OK_ACCEPTED;
      await r.send(HANDOFF, { ...tabSender(r.chrome), documentId: 'doc' });
      const retry = outcome === 'accepted' || outcome === 'too_large_local';
      expect(r.calls).toHaveLength(retry ? 2 : 1);
      expect(r.calls[0]?.body).toMatchObject({ candidates: outcome === 'empty' ? [] : selected });
      if (retry) expect(r.calls[1]).toEqual({ path: '/v1/handoff', body: { ...(r.calls[0]!.body as object), candidates: [] } });
      expect(r.toasts()).toEqual([
        outcome === 'accepted'
          ? { type: 'fetchly:track', requestId: RID }
          : { type: 'fetchly:toast', toast: outcome === 'refused' ? 'mismatch' : 'badLink' },
      ]);
    },
  );
});

describe('C5-C7 menu collection and bounded resend', () => {
  const url = 'https://a.example/watch';
  it('builds first, collects only for the built menu URL, then posts', async () => {
    const getAll = vi.fn(async () => [{ ...cookie, session: true }]);
    const r = rig({ cookies: { getAll } });
    await r.click({ linkUrl: 'bad link' });
    expect(getAll).not.toHaveBeenCalled();
    r.clock.advance(3001);
    await r.send(HANDOFF);
    expect(getAll).not.toHaveBeenCalled();
    expect(r.calls.at(-1)?.body).toMatchObject({ cookies: null });
    r.clock.advance(3001);
    r.state.answer = () => { expect(getAll.mock.calls).toEqual([[{ url }]]); return OK_ACCEPTED; };
    await r.click({ linkUrl: url, pageUrl: PAGE_URL });
    expect(getAll).toHaveBeenCalledExactlyOnceWith({ url });
    expect(r.calls.at(-1)?.body).toMatchObject({ cookies: [cookie] });
  });
  it.each(['reject', 'non-array'])('posts with null after %s', async mode => {
    const r = rig({ cookies: { getAll: async () => { if (mode === 'reject') throw Error('gone'); return {}; } } });
    await r.click({ linkUrl: url });
    expect(r.calls).toMatchObject([{ body: { cookies: null } }]);
  });
  it('does not retry a too-large menu body that already has null cookies', async () => {
    const r = rig({ cookies: { getAll: async () => null } });
    r.answer({ ok: false, kind: 'too_large_local' });
    await r.click({ linkUrl: url });
    expect(r.calls).toMatchObject([{ body: { cookies: null } }]);
  });
  it.each(['accepted', 'too_large_local', 'refused', 'empty set'] as const)('bounds the resend and validates its body at the real route (%s)', async mode => {
    const getAll = vi.fn(async () => mode === 'empty set' ? [] : [{ ...cookie, session: true }]);
    const r = rig({ cookies: { getAll } });
    const large = { ok: false, kind: 'too_large_local' };
    r.state.answer = () => mode === 'refused' ? refused(413, 'too_large') :
      r.calls.length === 1 || mode === 'too_large_local' ? large : OK_ACCEPTED;
    await r.click({ linkUrl: url });
    expect(getAll).toHaveBeenCalledTimes(1);
    expect(r.calls[0]?.body).toMatchObject({ cookies: mode === 'empty set' ? [] : [cookie] });
    expect(r.calls).toHaveLength(mode === 'refused' ? 1 : 2);
    if (mode === 'refused') return;
    const body = r.calls[1]!.body;
    expect(body).toStrictEqual({ ...(r.calls[0]!.body as object), cookies: null });
    const accept = vi.fn(() => ({ ok: true as const, requestId: RID }));
    const route = a3Routes({ handoff: { accept, result: () => null } }).find(r => r.path === '/v1/handoff')!;
    const response = await route.handle({ body: body as Record<string, unknown>, origin: 'chrome-extension://' + r.chrome.runtime.id, pairing: { id: PAIRING_ID } as never, port: PORT });
    expect(response.status).toBe(200);
    expect(accept).toHaveBeenCalledTimes(1);
    expect(r.toasts().at(-1)).toMatchObject(mode === 'too_large_local' ? { toast: 'badLink' } : { requestId: RID });
  });
});
