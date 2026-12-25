/**
 * Task T11 (A3c): extension/src/lib/contentModel.ts, plan X10 (video choice), X15 (poll loop), X16 (toast), X22 (send failure)
 * and the content side of the message table (5.2). Pure: every clock, timer and send is injected. No DOM, no chrome.
 *
 * TEST CONTRACT: the implementer creates extension/src/lib/contentModel.ts with exactly these exports. The module names no
 * `chrome`, `document`, `window` or `indexedDB` (the E1 check of manifest.test.ts covers every lib file), and uses
 * `console` nowhere.
 *
 *   import type { Strings } from './strings';
 *   export type ToastKey = keyof Strings;                       a text key; every key below is a key of EN and AR
 *   export interface ToastView { key: ToastKey; detail: string | null; final: boolean }
 *       detail: the text shown below the title (only probe_failed has one); final: the toast hides itself after 8 000 ms.
 *
 *   export function doneToast(outcome: unknown, message: unknown): ToastView            X16
 *       opened -> opened, app_busy -> appBusy, app_unresponsive -> appUnresponsive, no_video -> noVideo,
 *       protected -> protectedLink, login_required -> loginRequired, login_expired -> loginExpired, probe_failed -> probeFailed;
 *       every result has final: true. detail is `message` itself for probe_failed when it is a string of 1..300 UTF-16
 *       units matching neither CONTROL (C0 + DEL, src/shared/text) nor BIDI (src/shared/protocol); else null. For every
 *       other outcome detail is null whatever `message` is. An outcome that is not one of the eight (any value, also
 *       'toString' or '__proto__') gives { key: 'mismatch', detail: null, final: true }.
 *
 *   export function isWorkerSender(sender: unknown, runtimeId: string): boolean         content side of the message table
 *       true only for an object with `id === runtimeId` and `tab === undefined` (a `tab: null` is refused).
 *   export type WorkerMessage = { type: 'toast'; toast: ToastKey } | { type: 'track'; requestId: string };
 *   export function parseWorkerMessage(message: unknown): WorkerMessage | null
 *       { type: 'fetchly:toast', toast } with exactly those two own keys and `toast` one of the worker toast keys
 *       (pairFirst, storageBlocked, appNotRunning, mediaUnavailable, wrongProgram, tryAgain, busy, rateLimited, notReady, requestLost,
 *       appError, badLink, mismatch); { type: 'fetchly:track', requestId } with exactly those two own keys and a requestId
 *       matching REQUEST_ID_RE. Anything else is null.
 *
 *   export type SendFailure = { how: 'threw'; error: unknown } | { how: 'rejected'; error: unknown } | { how: 'unanswered' };
 *   export function sendFailure(f: SendFailure): 'teardown' | 'failed'                  X22
 *       threw (runtime.sendMessage threw synchronously), any error -> teardown. rejected with an error whose message includes
 *       'Extension context invalidated' -> teardown; any other rejection (also a value with no message) -> failed.
 *       unanswered (a reply of undefined) -> failed.
 *   export function clickAction(f: SendFailure): 'remove' | 'wait'                      X22: teardown -> remove, failed -> wait
 *   export function clickReply(reply: unknown): 'shown' | 'failed'                      A3c fix loop 1, R3 (NEW), X10
 *       What a click's runtime.sendMessage({ type: 'fetchly:handoff' }) resolved with. 'shown' ONLY for a plain object whose one and only own
 *       key is `shown` and whose value is exactly the boolean true: { shown: true }; the button then comes back at once (frame 0 showed a
 *       toast). Everything else is 'failed': undefined (X22: no reply; the button comes back by its 5 s timer, which sendFailure
 *       ({ how: 'unanswered' }) and clickAction (-> 'wait') keep as they were), null, a boolean, a number, a string, an array, {}, { shown: false },
 *       { shown: 1 }, { shown: 'true' }, a reply with any extra own key (also an undefined one), a different key name, a `shown` that is only
 *       inherited, an array or a function that carries the key. content.ts maps 'failed' exactly like a reply of undefined (the 5 s timer).
 *       Not pinned: an object that is not plain (a class instance, a null prototype) whose one own key is `shown: true`; runtime.sendMessage
 *       delivers JSON-shaped values only, so it cannot arrive (the mutant that drops the prototype check survives by design).
 *   (parseWorkerMessage is unchanged by R3: a worker message still has exactly its two keys, so { shown: true }, the frame-0 reply, is
 *    not one; the frame-0 reply itself is pinned in build.test.ts as a source check of content.ts, and the worker side in handoff.test.ts.)
 *
 *   export interface PollDeps {
 *     send(message: unknown): Promise<unknown>;        the raw runtime.sendMessage; it may throw synchronously or reject
 *     setTimer(fn: () => void, ms: number): unknown;
 *     clearTimer(handle: unknown): void;
 *     monoNow(): number;                                performance.now(): a MONOTONIC clock in ms [NEW in fix loop 3, G1; see G1 below]
 *     wallNow(): number;                                Date.now(); [CHANGED in fix loop 3, G1: read ONLY for a run's wall-clock start and
 *                                                       for the 120 000 ms check at each gap tick; the earliest send time E is on monoNow]
 *     onFinal(view: ToastView): void;                   called at most once per run, when the loop has stopped with a toast
 *     onTeardown(): void;                               called at most once per run, when the script is dead (X22); no toast
 *   }
 *   export interface PollLoop { start(requestId: string): void; pagehide(): void; readonly running: boolean }
 *   export function createPollLoop(deps: PollDeps): PollLoop                            X15
 *       start: the first poll is sent at once: send({ type: 'fetchly:poll', requestId }) (exactly those two keys). The next is
 *       sent 2 000 ms after the previous REPLY or FAILED SEND (not after the previous send). At most one poll is in flight.
 *       A stop timer, armed at start and never re-armed, fires 120 000 ms after start even when a poll is outstanding and
 *       ends the run with { key: 'stillWorking', detail: null, final: true }. Each time the 2 000 ms timer fires, if
 *       wallNow() - (wallNow() at start) >= 120 000 the run ends with stillWorking and nothing is sent (a backward step
 *       changes nothing). A reply that arrives after any stop is ignored.
 *       Reply handling: { state: 'pending' } -> reset the failure counter, poll again 2 000 ms later;
 *       { state: 'done', outcome, message } -> stop with doneToast(outcome, message);
 *       { state: 'stop', toast } with toast 'appNotRunning' or 'tryAgain' -> a failed poll; any other toast -> stop with
 *       { key: toast, detail: null, final: true }.
 *       Failed polls: those two replies, and failed sends (sendFailure 'failed': a rejection, or a reply of undefined) share
 *       ONE counter; a pending reply resets it; three in a row are tolerated and the fourth stops the run with its own toast:
 *       for a reply the toast of that reply; for a failed send 'tryAgain'.
 *       pagehide(): stops the run silently (no onFinal, no onTeardown). A teardown send failure (sync throw, or a rejection
 *       with 'Extension context invalidated'): onTeardown() once, no toast, no timer left, nothing sent afterwards.
 *       After a run has stopped, start() begins a fresh one (fresh counter, fresh 120 000 ms from that start).
 *       `running` is true from start() until the run stops.
 *       A3c fix loop 1, R2 (BLOCKING; NEW RULES). The loop keeps one piece of state ACROSS runs: the OUTSTANDING SEND, a send of any run whose
 *       promise has not settled (fulfilled or rejected). The worker's X20 refuses a second poll of a tab while its first call is in flight
 *       and four refusals end in tryAgain, so a run that starts while a send is outstanding must not send:
 *         - start() while a send is outstanding (the previous run was replaced by this track, or had ended, or was stopped by pagehide)
 *           makes the new run at once, with a failure counter of 0, its own wall-clock start and its OWN 120 000 ms stop timer, armed now,
 *           and `running` is true, but it does NOT call send yet. A start() while no send is outstanding sends at once (as before) [CHANGED in fix loop 2, F1: only when the earliest send time E has passed, see F1 below].
 *         - The new run's first poll goes out when the outstanding send has settled, never before. [CHANGED in fix loop 2, F1: it was "at the
 *           earliest as it settles, at the latest 2 000 ms after it settled"; it is now EXACTLY 2 000 ms after the settle, see F1 below.
 *           handoff.test.ts pins that the real worker then refuses none of the loop's polls.]
 *         - The settled send's result (any reply, any rejection, also 'Extension context invalidated') is DISCARDED: it is never a failed poll
 *           of the new run, never resets its counter, never ends it (no done, no stop toast, no teardown) and never schedules anything.
 *         - The new run's 120 000 ms count from ITS start() (not from the replaced run's), also while it waits: a send that never settles
 *           still gives stillWorking at its own 120 000 ms, with nothing sent. The wall-clock check uses the new run's own start too.
 *         - If the waiting run stops first (its stop timer, pagehide(), or a newer start()) it never sends; a newer start() replaces the
 *           waiting run, so only the newest run polls, once, with its own request id.
 *         - Replaced and stopped runs keep no timer (unchanged).
 *
 *       A3c fix loop 2, F1 (BLOCKING; NEW RULE; it REPLACES the R2 "first poll window" above and the R2 sentence "A start() while no send is
 *       outstanding sends at once"). Finding: the old poll is accepted at 0 ms and settles at 50 ms, a new track arrives at 200 ms, nothing is
 *       outstanding any more, so the loop sent at once; the worker's X20 (no call less than 1 000 ms after the previous call STARTED) refused
 *       it, and a refusal is a failed send, so the new request carried one failure before the app had seen it (the fourth failure then came
 *       one poll early). The loop therefore keeps one more piece of state across runs, the EARLIEST SEND TIME E: the first moment at which the
 *       next send of ANY run may go out, kept after a settle too, not only while a send is outstanding. The rule, for every send of the loop:
 *         - A send goes out no sooner than POLL_GAP_MS (2 000 ms) after the previous send SETTLED (fulfilled or rejected, whatever the reply
 *           said, also a reply that ended the old run: done, a hard stop), and no sooner than 1 000 ms after the previous send STARTED. The
 *           first bound is always the later one (a send settles at or after its start), so the SINGLE rule is: E = (settle time of the
 *           previous send) + 2 000 ms. It already was the rule for the same run's next poll; it now holds across runs too.
 *         - A send goes out AT E, not later: start() at a time A < E makes the new run (running true, fresh counter, own 120 000 ms from A)
 *           and sends exactly at E; start() at A >= E sends at once. While the previous send is still outstanding E is not known: the run sends
 *           exactly 2 000 ms after that send settles (R2, now exact).
 *         - The very first send of a loop (there is no previous send) goes out at once, and so does one that comes 2 000 ms or more after
 *           the last settle (1 999 ms: it waits 1 ms).
 *         - E is not reset by a new run, by a replacing start(), by the settle that releases a run that waited for the outstanding send (a
 *           start() that replaces that run still waits for E), or by pagehide() (a page that is restored and gets a new track within 2 000 ms
 *           of the last settle waits for E too; pinned for the pagehide before and after the settle). A run that waits for E and is replaced
 *           or stopped (pagehide(), which still leaves no timer behind, as before) never sends. The new run keeps ITS OWN 120 000 ms deadline
 *           (from its start()) and a FRESH failure counter (0).
 *         - [SUPERSEDED by fix loop 3, G1, which also removes the "E is a wallNow() value" wording of this block: E is measured on monoNow(),
 *           not on the wall clock. It used to read: "E does not trust the wall clock to be monotonic (PollDeps is unchanged: no new dependency,
 *           so E is a wallNow() value, or timers): after a wall-clock step BACK following the settle the first poll still goes out no sooner
 *           than E and no later than 2 000 ms after the new run's start(). A step forward is not pinned." Both halves are replaced: a step
 *           in either direction is pinned now, and nothing is capped.]
 *       Superseded cases of this file (each is changed below, nothing else is): the control "with NO send outstanding a second start sends at
 *       once" (the second start right after a settle now waits for E; the control now starts 2 000 ms after the settle), and the R2 window
 *       assertion "at most one poll right after the settle" (now: none, the poll is exactly 2 000 ms after the settle).
 *
 *       A3c fix loop 3, G1 (BLOCKING; NEW DEPENDENCY `monoNow`; it REPLACES the F1 wall-clock bullet above). Finding: E was measured on
 *       wallNow(). The worker accepts a poll at monotonic 0 ms and it settles at 50 ms; at monotonic 200 ms the wall clock jumps forward 3 s and
 *       a replacement track arrives: the loop saw "2 000 ms have passed", sent at once, and the worker (X20, which runs on its own MONOTONIC
 *       clock: service-worker.ts passes performance.now()) refused the poll as a second poll 200 ms after the first. Three more transient
 *       failures then ended the replacement before it saw done. The rule:
 *         - PollDeps gains monoNow(): number, a monotonic clock in milliseconds (content.ts wires it to performance.now(), build.test.ts pins
 *           that). The loop reads it at every settle and every start, and nowhere else does it measure E.
 *         - E = monoNow() at the last settle of any send + 2 000. A start() whose monoNow() is A < E makes the run and sends exactly when
 *           monoNow() reaches E (E - A ms later); A >= E, or no send ever settled: at once. Everything F1 says about E (kept across runs,
 *           a replacing start(), the settle that releases a waiting run, pagehide(); a fresh counter and its own deadline) holds unchanged.
 *         - wallNow() is read ONLY for a run's wall-clock start and for the check at each gap tick, wallNow() - start >= 120 000 (N16, X15).
 *           It plays no part in E: a wall-clock step of ANY size and direction, at ANY moment (before the settle, between the settle and the
 *           replacement, at the replacement, while a run waits for E, while a run waits for the outstanding send), never moves a send away
 *           from monotonic settle + 2 000 ms: not earlier (forward step), not later (backward step). Pinned steps: +3 000, +60 000,
 *           -3 000 and -3 600 000 ms, and a wall clock that answers NaN. A forward step of 120 000 ms or more still ends a run at its next
 *           gap tick (N16, the existing cases), and nothing else about the 120 000 ms check changes.
 *         - Not pinned: what the loop does when monoNow() itself goes backward (a monotonic clock does not); the old "never more than 2 000 ms"
 *           cap on the wait is gone and is neither required nor forbidden.
 *       Superseded by G1: the F1 bullet quoted above; the test "a wall-clock step BACK after the settle does not strand the new run ... no later
 *       than 2 000 ms after its own start" (it pinned the cap; its scenario is now the exact cases of the G1 block); the PollDeps rows above.
 *       Every `rig()` of this file now passes monoNow: clock.now (the FakeClock's monotonic clock, which also runs the timers).
 *
 *       A3c amendment 1, AM1 (docs/plans/2026-11-25-phase2-a3-amendment-1.md; owner decision 2026-11-25, option (a), on review finding H1). The worker answers a poll that its X20
 *       throttle refuses with { state: 'wait' } (one own key); a fresh document's loop gets it after a navigation. The amendment wins where it differs from the text above. WHAT CHANGES HERE:
 *         - Reply handling gains a fourth reply, { state: 'wait' }, accepted only with exactly that one own key. It is NOT a failed poll: it does not add to the failure counter and does
 *           not reset it (only a pending reply resets it). It settles the send like any reply (the outstanding send is released and the last settle is monoNow()), and the next poll goes out
 *           at E = that settle's monoNow() + 2 000 ms (the G1 rule: a wall-clock step in either direction moves nothing), also when a replacement run starts during the gap (F1). The
 *           120 000 ms stop timer and the N16 wall-clock check are unchanged and bound a run that only ever gets wait: it ends with stillWorking. A wait that arrives after any stop is
 *           ignored, like every late reply. A wait that settles the outstanding send of a REPLACED run is discarded like any discarded reply (not a failure, not a reset, no new run
 *           ended by it); the waiting run polls at E, with its own counter untouched.
 *         - { state: 'wait', x: 1 }, that is a reply whose key set is not exactly { state }, is an unknown reply, which ends the run with mismatch (the existing handling of an unknown
 *           reply). pending and done keep their current NON-strict parsing: AM1 does not change them (pinned as unchanged).
 *         - Unchanged: no reply (undefined) is still a failed send (X22); a rejection, a soft stop and a hard stop keep their rules.
 *         - New describe: "the poll loop: a wait reply is not a failed poll ... (AM1, X15, X20)". No existing case of this file is superseded.
 *
 *   export interface ToastDeps { setTimer(fn: () => void, ms: number): unknown; clearTimer(handle: unknown): void; onChange(view: ToastView | null): void }
 *   export interface ToastState { show(view: ToastView): void; close(): void; readonly current: ToastView | null }
 *   export function createToastState(deps: ToastDeps): ToastState                       X16
 *       show: onChange(view); a final view hides itself 8 000 ms after it was shown (onChange(null)); a new show replaces the
 *       view and re-arms (or cancels, for a non-final view) the hide timer; close() hides at once and clears the timer;
 *       a view that is not final never hides by itself.
 *
 *   export interface VideoBox { left: number; top: number; width: number; height: number }
 *   export function chooseVideo(boxes: readonly VideoBox[], viewport: { width: number; height: number }): number | null   X10
 *       The index of the largest box (by area) that is at least 200 wide and 120 high and lies inside the viewport; null when
 *       none does. A NaN left, top, width or height, or a negative size, never qualifies. A box fully outside the viewport (any of the four sides) never
 *       qualifies. Partly visible boxes are not pinned here, and neither is a tie.
 *
 *   export interface Placement { left: number; top: number }
 *   export function buttonPlace(box: VideoBox, viewport: { width: number; height: number }, button: { width: number; height: number },
 *                               dir: 'ltr' | 'rtl'): Placement | null                          A3c fix loop 1, NB-d (NEW), X10
 *       Where the button goes, in viewport coordinates (the host is position: fixed), for the chosen video `box`; null hides it.
 *       The visible rectangle is the box cut to the viewport: vL = max(box.left, 0), vR = min(box.left + box.width, viewport.width),
 *       vT = max(box.top, 0), vB = min(box.top + box.height, viewport.height). The button sits 8 px inside the visible rectangle's top
 *       corner at the inline end: top = vT + 8; left = vR - 8 - button.width for 'ltr', left = vL + 8 for 'rtl'.
 *       It FITS when vR - vL >= button.width + 8 and vB - vT >= button.height + 8, which is the same as saying that the button's rectangle lies fully inside
 *       the visible rectangle (and so inside the viewport); an exact fit touches the far edge. When it does not fit, and when the box does not
 *       overlap the viewport at all, the result is null: never a negative or an off-screen position, never a clamp that moves the button
 *       out of its corner. Any number that is not finite in box, viewport or button, and any negative width or height, gives null
 *       (unknown is not zero). The inputs are not changed. For whole-number inputs the result is whole numbers (this function does not
 *       round; content.ts rounds what it writes). content.ts calls it with the measured host size and
 *       the video's computed direction, and hides the button when it returns null (source checks in build.test.ts).
 *
 *   export function ackFor(handled: 'shown' | 'tracking' | 'failed'): { shown: true } | undefined      A3c fix loop 2, F2 (NEW), R3
 *       What frame 0 answers the worker with, decided from the OUTCOME of handling a worker message: 'shown' (the toast is on screen) and
 *       'tracking' (the poll loop was started) give { shown: true }: a plain object whose one own key is `shown`, the boolean true (so
 *       clickReply of it is 'shown'). 'failed' (the toast host could not be built or its sheet could not be adopted, so nothing was
 *       shown) gives undefined: no answer. It FAILS CLOSED: any other input (undefined, null, a boolean, a number, NaN, an object, an array,
 *       a String object, the strings '', 'ok', 'Shown', 'SHOWN', ' shown', 'shown ', 'Tracking', 'toString', 'constructor', '__proto__', ...)
 *       gives undefined too. The parameter type is the union of the three strings (a type alias of any name; the specs do not import it).
 *       Why it exists: frame 0 used to end its listener with an unconditional sendResponse({ shown: true }), so a toast that failed to
 *       render was acknowledged and the clicking frame's button came back at once. build.test.ts pins how content.ts uses ackFor.
 *
 *   export interface ClickGateDeps { setTimer(fn: () => void, ms: number): unknown; clearTimer(handle: unknown): void; onBusy(busy: boolean): void }
 *   export interface ClickGate { begin(): ClickToken | null; settle(token: ClickToken, reply: unknown): void; expire(token: ClickToken): void; readonly busy: boolean }
 *   export function createClickGate(deps: ClickGateDeps): ClickGate                  A3c fix loop 2, NB-4 (NEW), X10
 *       The busy state of the button belongs to ONE CLICK (a token), not to the button: only the reply, the expiry or the timer of the CURRENT
 *       click can release it, so the late reply of an earlier click never clears the timer of a newer click. (Finding: the 5 s fallback expires
 *       while the first hand-off is still pending, the user clicks again, then the first reply arrives and cancels the second click's timer.)
 *       ClickToken is opaque (any type; the specs compare tokens with ===, and never use 0 or 1 as a made-up token).
 *         - begin(): when idle, starts a click: busy true, onBusy(true) once, ONE timer, setTimer(fn, 5000), whose fn is expire(token) of that
 *           click, and returns a token that no earlier click of this gate had. When busy it returns null and changes nothing: no onBusy call,
 *           no new timer, the 5 000 ms of the current click are not moved (a click while busy is ignored, as the button is disabled).
 *         - settle(token, reply): the reply of the click `token` (what runtime.sendMessage resolved with). IGNORED (no onBusy call, no timer
 *           touched, busy unchanged) unless `token` is the CURRENT click: a reply of a click that was released by its expiry or by its own
 *           reply, a repeated reply, and any value that never came from begin() are ignored. For the current click: a reply for which
 *           clickReply(reply) is 'shown' releases it (clearTimer of its timer, busy false, onBusy(false) once); any other reply leaves it busy
 *           and its timer running (the 5 s fallback, X22).
 *         - expire(token): the 5 000 ms of the click `token` ran out. For the CURRENT click it releases it (busy false, onBusy(false) once, its
 *           timer cleared); for any other token it does nothing. The timer from begin() calls it, so an unanswered click is released after
 *           exactly 5 000 ms (4 999 ms: still busy). Calling it directly must leave no timer of that click behind.
 *         - busy: true from begin() until the click is released. After a release the gate is idle and begin() starts a new click.
 *       Not pinned: the type of the token, what else a reply holds, a token from another gate.
 *       content.ts uses it instead of its own reenable timer (source checks in build.test.ts, NB-4).
 *
 * What content.ts (the DOM glue) must and must not contain is checked by build.test.ts (X21, X10, X16 source checks); its
 * behaviour is covered by the manual rows listed in the lane report (plan section 9 rows 1, 4, 9, 17 to 19, 21, 22).
 */
import { describe, expect, it } from 'vitest';
import { REQUEST_ID_RE } from '../../src/shared/protocol';
import {
  ackFor,
  buttonPlace,
  chooseVideo,
  clickAction,
  clickReply,
  createClickGate,
  createPollLoop,
  createToastState,
  doneToast,
  isWorkerSender,
  parseWorkerMessage,
  sendFailure,
  type ToastView,
} from '../../extension/src/lib/contentModel';
import { EN } from '../../extension/src/lib/strings';
import { FakeClock, flush } from './clock';
import { EXT_ID } from '../fakes/fake-chrome';
import { OUTCOME_TOASTS, RID, RID_B, WORKER_TOAST_KEYS, units } from './fixtures';

const view = (key: string, over: Partial<ToastView> = {}): ToastView => ({ key: key as ToastView['key'], detail: null, final: true, ...over });
const PENDING = { state: 'pending' };
const stop = (toast: string): unknown => ({ state: 'stop', toast });
const done = (outcome: unknown, message: unknown = ''): unknown => ({ state: 'done', outcome, message });
const INVALIDATED = new Error('Extension context invalidated.');
const NO_PORT = new Error('The message port closed before a response was received.');

// ---------------------------------------------------------------------------------------------
describe('doneToast (X16)', () => {
  it.each(OUTCOME_TOASTS)('%s shows the toast %s, final, with no detail', (outcome, key) => {
    expect(doneToast(outcome, '')).toEqual({ key, detail: null, final: true });
  });

  it('every toast key is a key of both string tables', () => {
    for (const [, key] of OUTCOME_TOASTS) expect(Object.keys(EN)).toContain(key);
    expect(Object.keys(EN)).toContain('mismatch');
  });

  it('only probe_failed shows the message; for the other seven outcomes it is never shown', () => {
    for (const [outcome] of OUTCOME_TOASTS) {
      if (outcome === 'probe_failed') continue;
      expect(doneToast(outcome, 'sign in needed').detail, outcome).toBeNull();
    }
    expect(doneToast('probe_failed', 'sign in needed').detail).toBe('sign in needed');
  });

  it('probe_failed: the message is shown as sent, 1 to 300 units', () => {
    expect(doneToast('probe_failed', 'could not read the video information')).toEqual({ key: 'probeFailed', detail: 'could not read the video information', final: true });
    expect(doneToast('probe_failed', 'x').detail).toBe('x');
    expect(doneToast('probe_failed', 'تعذّر').detail).toBe('تعذّر');
  });

  it('probe_failed: 300 units are shown, 301 are not (the title alone)', () => {
    expect(doneToast('probe_failed', units(299)).detail).toBe(units(299));
    expect(doneToast('probe_failed', units(300)).detail).toBe(units(300));
    expect(doneToast('probe_failed', units(301))).toEqual({ key: 'probeFailed', detail: null, final: true });
    // Units, not characters: 150 emoji are 300 units, one more unit makes 301.
    expect(doneToast('probe_failed', '\u{1F600}'.repeat(150)).detail).toBe('\u{1F600}'.repeat(150));
    expect(doneToast('probe_failed', `${'\u{1F600}'.repeat(150)}a`).detail).toBeNull();
  });

  it.each(['\u0000', '\u0001', '\t', '\n', '\r', '\u001f', '\u007f'])('probe_failed: a control character (%j) anywhere drops the message', (c) => {
    for (const m of [`a${c}b`, `${c}ab`, `ab${c}`]) expect(doneToast('probe_failed', m)).toEqual({ key: 'probeFailed', detail: null, final: true });
  });

  it.each(['\u200e', '\u200f', '\u202a', '\u202b', '\u202c', '\u202d', '\u202e', '\u2066', '\u2067', '\u2068', '\u2069'])('probe_failed: the bidi character U+%s drops the message', (c) => {
    for (const m of [`a${c}b`, `${c}ab`, `ab${c}`]) expect(doneToast('probe_failed', m).detail, m).toBeNull();
  });

  it('probe_failed: characters beside the bidi block and the control range are kept (U+200D, U+202F, U+2065, U+206A, space, ~)', () => {
    for (const m of ['a\u200db', 'a\u202fb', 'a\u2065b', 'a\u206ab', 'a b~c']) expect(doneToast('probe_failed', m).detail, m).toBe(m);
  });

  it('probe_failed: an empty message and a message that is not a string show the title alone', () => {
    for (const m of ['', undefined, null, 5, {}, ['x']]) expect(doneToast('probe_failed', m), String(m)).toEqual({ key: 'probeFailed', detail: null, final: true });
  });

  it.each(['bogus', '', 'OPENED', 'Opened', 'opened ', 'toString', '__proto__', 'constructor', 'hasOwnProperty', 'no-video', undefined, null, 0, 1, true, {}, ['opened']] as unknown[])(
    'an outcome outside the eight (%j) is mismatch',
    (outcome) => {
      expect(doneToast(outcome, 'a message')).toEqual({ key: 'mismatch', detail: null, final: true });
    },
  );
});

// ---------------------------------------------------------------------------------------------
describe('isWorkerSender and parseWorkerMessage (message table, content side)', () => {
  it('accepts only { id: runtime.id, tab: undefined }', () => {
    expect(isWorkerSender({ id: EXT_ID }, EXT_ID)).toBe(true);
    expect(isWorkerSender({ id: EXT_ID, tab: undefined }, EXT_ID)).toBe(true);
    expect(isWorkerSender({ id: EXT_ID, url: `chrome-extension://${EXT_ID}/service-worker.js` }, EXT_ID)).toBe(true);
  });

  it.each([
    ['another extension id', { id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }],
    ['no id', {}],
    ['id undefined', { id: undefined }],
    ['id of another type', { id: 7 }],
    ['a tab (a page or a content script sent it)', { id: EXT_ID, tab: { id: 1, url: 'https://example.com/' } }],
    ['tab null', { id: EXT_ID, tab: null }],
    ['tab false', { id: EXT_ID, tab: false }],
    ['tab 0', { id: EXT_ID, tab: 0 }],
    ['tab an empty string', { id: EXT_ID, tab: '' }],
    ['a sender that inherits its tab', Object.create({ tab: {} }, { id: { value: EXT_ID, enumerable: true } })],
    ['null', null],
    ['undefined', undefined],
    ['a string', EXT_ID],
    ['a number', 1],
  ] as [string, unknown][])('refuses %s', (_n, sender) => {
    expect(isWorkerSender(sender, EXT_ID)).toBe(false);
  });

  it('parses a track message', () => {
    expect(parseWorkerMessage({ type: 'fetchly:track', requestId: RID })).toEqual({ type: 'track', requestId: RID });
    expect(REQUEST_ID_RE.test(RID)).toBe(true);
  });

  it('covers exactly the localized keys accepted by the content-side toast parser', () => {
    const accepted = Object.keys(EN).filter(toast => parseWorkerMessage({ type: 'fetchly:toast', toast }) !== null);
    expect(accepted.sort()).toEqual([...WORKER_TOAST_KEYS].sort());
  });

  it.each(WORKER_TOAST_KEYS)('parses a toast message for %s', (toast) => {
    expect(parseWorkerMessage({ type: 'fetchly:toast', toast })).toEqual({ type: 'toast', toast });
    expect(Object.keys(EN)).toContain(toast);
  });

  it.each([
    ['a track with a 21-character id', { type: 'fetchly:track', requestId: RID.slice(0, 21) }],
    ['a track with a 23-character id', { type: 'fetchly:track', requestId: `${RID}a` }],
    ['a track with a base64 character (+)', { type: 'fetchly:track', requestId: `${RID.slice(0, 21)}+` }],
    ['a track with a padded id (=)', { type: 'fetchly:track', requestId: `${RID.slice(0, 21)}=` }],
    ['a track with a non-string id', { type: 'fetchly:track', requestId: 12 }],
    ['a track without an id', { type: 'fetchly:track' }],
    ['a track with an extra key', { type: 'fetchly:track', requestId: RID, extra: 1 }],
    ['a toast with an unknown key', { type: 'fetchly:toast', toast: 'nonsense' }],
    ['a toast with a prototype name', { type: 'fetchly:toast', toast: 'toString' }],
    ['a toast with __proto__', { type: 'fetchly:toast', toast: '__proto__' }],
    ['a toast with constructor', { type: 'fetchly:toast', toast: 'constructor' }],
    ['a toast with an empty key', { type: 'fetchly:toast', toast: '' }],
    ['a toast with a non-string key', { type: 'fetchly:toast', toast: 5 }],
    ['a toast without a key', { type: 'fetchly:toast' }],
    ['a toast with an extra key', { type: 'fetchly:toast', toast: 'busy', detail: 'x' }],
    ['a poll (a worker-bound message)', { type: 'fetchly:poll', requestId: RID }],
    ['a handoff (a worker-bound message)', { type: 'fetchly:handoff' }],
    ['a status', { type: 'fetchly:status' }],
    ['no type', { requestId: RID }],
    ['a type of another case', { type: 'FETCHLY:TRACK', requestId: RID }],
    ['an array', ['fetchly:track', RID]],
    ['an array that carries the two track keys', Object.assign([], { type: 'fetchly:track', requestId: RID })],
    ['an array that carries the two toast keys', Object.assign([], { type: 'fetchly:toast', toast: 'busy' })],
    ['a string', 'fetchly:track'],
    ['null', null],
    ['undefined', undefined],
    ['a message that inherits its keys', Object.create({ type: 'fetchly:track', requestId: RID })],
  ] as [string, unknown][])('refuses %s', (_n, message) => {
    expect(parseWorkerMessage(message)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe('sendFailure and clickAction (X22)', () => {
  it.each([new Error('anything'), 'a string', undefined, null, 0, { message: 'Extension context invalidated.' }, INVALIDATED] as unknown[])(
    'a synchronous throw of %j is teardown',
    (error) => {
      expect(sendFailure({ how: 'threw', error })).toBe('teardown');
    },
  );

  it.each([
    ['the exact text', new Error('Extension context invalidated.')],
    ['the text without the dot', new Error('Extension context invalidated')],
    ['the text inside a longer message', new Error('Uncaught (in promise) Error: Extension context invalidated. (while sending)')],
    ['the text at the start', new Error('Extension context invalidated. Reload the page.')],
  ])('a rejection with %s is teardown', (_n, error) => {
    expect(sendFailure({ how: 'rejected', error })).toBe('teardown');
  });

  it.each([
    ['no receiver', new Error('Could not establish connection. Receiving end does not exist.')],
    ['a closed port', NO_PORT],
    ['an unrelated error', new Error('boom')],
    ['a near miss', new Error('Extension context')],
    ['an empty message', new Error('')],
    ['undefined', undefined],
    ['null', null],
    ['a number', 7],
    ['an object with no message', {}],
    ['a string that is not the text', 'something else'],
  ] as [string, unknown][])('a rejection with %s is failed', (_n, error) => {
    expect(sendFailure({ how: 'rejected', error })).toBe('failed');
  });

  it('a reply of undefined (unanswered) is failed', () => {
    expect(sendFailure({ how: 'unanswered' })).toBe('failed');
  });

  it('clickAction: teardown removes the button, failed waits', () => {
    expect(clickAction({ how: 'threw', error: new Error('x') })).toBe('remove');
    expect(clickAction({ how: 'rejected', error: INVALIDATED })).toBe('remove');
    expect(clickAction({ how: 'rejected', error: NO_PORT })).toBe('wait');
    expect(clickAction({ how: 'unanswered' })).toBe('wait');
  });
});

// ---------------------------------------------------------------------------------------------
describe('clickReply: what a click\'s reply means (R3, X10: the button comes back at once only for { shown: true })', () => {
  it('exactly { shown: true } is shown', () => {
    expect(clickReply({ shown: true })).toBe('shown');
    expect(clickReply(Object.freeze({ shown: true }))).toBe('shown');
    expect(clickReply(JSON.parse('{"shown":true}'))).toBe('shown');
  });

  it('undefined (no reply: the worker refused the message, or stopped) stays failed (X22), and the model still says wait for it', () => {
    expect(clickReply(undefined)).toBe('failed');
    expect(sendFailure({ how: 'unanswered' })).toBe('failed');
    expect(clickAction({ how: 'unanswered' })).toBe('wait');
  });

  it.each([
    ['null', null],
    ['true', true],
    ['false', false],
    ['0', 0],
    ['1', 1],
    ['a string', 'shown'],
    ['the string true', 'true'],
    ['an empty object', {}],
    ['{ shown: false }', { shown: false }],
    ['{ shown: 1 }', { shown: 1 }],
    ['{ shown: "true" }', { shown: 'true' }],
    ['{ shown: null }', { shown: null }],
    ['{ shown: undefined }', { shown: undefined }],
    ['{ shown: [true] }', { shown: [true] }],
    ['{ shown: {} }', { shown: {} }],
    ['{ shown: true, extra: 1 }', { shown: true, extra: 1 }],
    ['{ shown: true, token: "x" }', { shown: true, token: 'x' }],
    ['{ shown: true, extra: undefined }', { shown: true, extra: undefined }],
    ['{ shown: true, shownAt: 3 }', { shown: true, shownAt: 3 }],
    ['{ SHOWN: true }', { SHOWN: true }],
    ['{ Shown: true }', { Shown: true }],
    ['{ shown_: true }', { shown_: true }],
    ['{ ok: true }', { ok: true }],
    ['{ state: "pending" }', { state: 'pending' }],
    ['an object that only inherits shown', Object.create({ shown: true })],
    ['an array', [true]],
    ['an array that carries the key', Object.assign([], { shown: true })],
    ['a function that carries the key', Object.assign(() => undefined, { shown: true })],
    ['a Boolean object in shown', { shown: Object(true) as unknown }],
    ['a Symbol', Symbol('shown')],
    ['a bigint', 1n],
  ] as [string, unknown][])('%s is failed', (_n, reply) => {
    expect(clickReply(reply)).toBe('failed');
  });

  it('a reply from a hand-off that the worker itself would answer with nothing is failed, and a worker message is not a click reply', () => {
    expect(clickReply({ type: 'fetchly:toast', toast: 'busy' })).toBe('failed');
    expect(clickReply({ type: 'fetchly:track', requestId: RID })).toBe('failed');
    expect(clickReply({ state: 'pending' })).toBe('failed');
  });

  it('the frame-0 reply { shown: true } is not a worker message: parseWorkerMessage is not asked to understand it', () => {
    expect(parseWorkerMessage({ shown: true })).toBeNull();
    expect(parseWorkerMessage({ type: 'fetchly:toast', toast: 'busy', shown: true })).toBeNull();
    expect(parseWorkerMessage({ type: 'fetchly:track', requestId: RID, shown: true })).toBeNull();
    expect(parseWorkerMessage({ type: 'fetchly:shown' })).toBeNull();
    // The two messages the worker sends are still understood, exactly as before.
    expect(parseWorkerMessage({ type: 'fetchly:toast', toast: 'busy' })).toEqual({ type: 'toast', toast: 'busy' });
    expect(parseWorkerMessage({ type: 'fetchly:track', requestId: RID })).toEqual({ type: 'track', requestId: RID });
  });
});

// ---------------------------------------------------------------------------------------------
interface Pending {
  message: unknown;
  resolve(v: unknown): void;
  reject(e: unknown): void;
}

/** `wallNow` replaces the FakeClock's wall clock (G1: a wall clock that answers NaN). */
function rig(o: { wallNow?: () => number } = {}) {
  const clock = new FakeClock();
  /** Every poll that went out and returned a promise, in order. */
  const sends: Pending[] = [];
  /** Every call of send, also the ones that threw. */
  const attempts: unknown[] = [];
  const finals: ToastView[] = [];
  /** inFlight and maxInFlight (R2): how many sends are unsettled now, and the most there ever were at once, over every run. */
  const state = { teardowns: 0, throwNext: false, thrown: undefined as unknown, inFlight: 0, maxInFlight: 0 };
  const loop = createPollLoop({
    send: (message) => {
      attempts.push(message);
      if (state.throwNext) {
        state.throwNext = false;
        throw state.thrown;
      }
      return new Promise<unknown>((resolve, reject) => {
        state.inFlight += 1;
        state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
        sends.push({
          message,
          resolve: (v) => {
            state.inFlight -= 1;
            resolve(v);
          },
          reject: (e) => {
            state.inFlight -= 1;
            reject(e);
          },
        });
      });
    },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    // G1: the monotonic clock of the loop (content.ts: performance.now()); the wall clock stays for the 120 000 ms check only.
    monoNow: clock.now,
    wallNow: o.wallNow ?? clock.wallNow,
    onFinal: (v) => finals.push(v),
    onTeardown: () => {
      state.teardowns += 1;
    },
  });
  return {
    clock,
    sends,
    attempts,
    finals,
    state,
    loop,
    async start(id = RID): Promise<void> {
      loop.start(id);
      await flush();
    },
    async reply(i: number, value: unknown): Promise<void> {
      sends[i]?.resolve(value);
      await flush();
    },
    async fail(i: number, error: unknown): Promise<void> {
      sends[i]?.reject(error);
      await flush();
    },
    async tick(ms: number): Promise<void> {
      clock.advance(ms);
      await flush();
    },
    throwOnNext(error: unknown): void {
      state.throwNext = true;
      state.thrown = error;
    },
  };
}

describe('the poll loop: schedule (X15, B3)', () => {
  it('sends the first poll at the track, with exactly { type, requestId }, and nothing else', async () => {
    const r = await (async () => {
      const x = rig();
      await x.start();
      return x;
    })();
    expect(r.attempts).toEqual([{ type: 'fetchly:poll', requestId: RID }]);
    expect(Object.keys(r.attempts[0] as object).sort()).toEqual(['requestId', 'type']);
    expect(r.loop.running).toBe(true);
    expect(r.finals).toEqual([]);
    expect(r.clock.pending()).toEqual([120_000]);
  });

  it('is not running before start', () => {
    expect(rig().loop.running).toBe(false);
  });

  it('the second poll goes out 2 000 ms after the first REPLY: 1 999 ms is too early', async () => {
    const r = rig();
    await r.start();
    await r.reply(0, PENDING);
    await r.tick(1999);
    expect(r.sends).toHaveLength(1);
    await r.tick(1);
    expect(r.sends).toHaveLength(2);
    expect(r.sends[1]?.message).toEqual({ type: 'fetchly:poll', requestId: RID });
  });

  it('is timed from the reply, not from the send: a reply after 5 000 ms still waits 2 000 ms', async () => {
    const r = rig();
    await r.start();
    await r.tick(5000);
    expect(r.sends).toHaveLength(1);
    await r.reply(0, PENDING);
    await r.tick(1999);
    expect(r.sends).toHaveLength(1);
    await r.tick(1);
    expect(r.sends).toHaveLength(2);
  });

  it('a reply that takes 18 s causes no second poll meanwhile, then the next one is 2 s later', async () => {
    const r = rig();
    await r.start();
    for (let t = 0; t < 18; t += 1) {
      await r.tick(1000);
      expect(r.sends, `after ${t + 1} s`).toHaveLength(1);
    }
    await r.reply(0, PENDING);
    await r.tick(1999);
    expect(r.sends).toHaveLength(1);
    await r.tick(1);
    expect(r.sends).toHaveLength(2);
  });

  it('at most one poll is in flight: while one is outstanding no timer sends another', async () => {
    const r = rig();
    await r.start();
    await r.tick(60_000);
    expect(r.attempts).toHaveLength(1);
  });

  it('keeps polling every 2 s while the replies are pending: 60 polls, then stillWorking at 120 000 ms', async () => {
    const r = rig();
    await r.start();
    for (let i = 0; i < 60; i += 1) {
      await r.reply(i, PENDING);
      if (i < 59) {
        await r.tick(2000);
        expect(r.sends).toHaveLength(i + 2);
      }
    }
    // The 60th reply came at t = 118 000 ms.
    expect(r.finals).toEqual([]);
    await r.tick(1999);
    expect(r.finals).toEqual([]);
    expect(r.loop.running).toBe(true);
    await r.tick(1);
    expect(r.finals).toEqual([view('stillWorking')]);
    expect(r.loop.running).toBe(false);
    expect(r.sends).toHaveLength(60);
    expect(r.clock.pending()).toEqual([]);
  });
});

describe('the poll loop: the stop timer (X15)', () => {
  it('a poll that never answers ends at 120 000 ms with stillWorking: 119 999 ms still runs', async () => {
    const r = rig();
    await r.start();
    await r.tick(119_999);
    expect(r.finals).toEqual([]);
    expect(r.loop.running).toBe(true);
    await r.tick(1);
    expect(r.finals).toEqual([view('stillWorking', { detail: null, final: true })]);
    expect(r.loop.running).toBe(false);
    expect(r.clock.pending()).toEqual([]);
  });

  it('is armed at start and not moved by replies: pending replies do not push it back', async () => {
    const r = rig();
    await r.start();
    await r.tick(100_000);
    await r.reply(0, PENDING);
    await r.tick(2000);
    await r.reply(1, PENDING);
    // t = 102 000 ms now; 119 999 ms is one millisecond short of the stop.
    await r.tick(17_999);
    expect(r.finals).toEqual([]);
    await r.tick(1);
    expect(r.finals).toEqual([view('stillWorking')]);
  });

  it('a late reply after the stop changes nothing: no toast, no new poll, no timer', async () => {
    for (const late of [PENDING, done('opened'), stop('busy'), stop('appNotRunning'), undefined]) {
      const r = rig();
      await r.start();
      await r.tick(120_000);
      expect(r.finals).toHaveLength(1);
      await r.reply(0, late);
      await r.tick(10_000);
      expect(r.finals, JSON.stringify(late)).toEqual([view('stillWorking')]);
      expect(r.attempts).toHaveLength(1);
      expect(r.clock.pending()).toEqual([]);
      expect(r.loop.running).toBe(false);
    }
  });

  it('a late failed send after the stop changes nothing either', async () => {
    const r = rig();
    await r.start();
    await r.tick(120_000);
    await r.fail(0, NO_PORT);
    await r.tick(10_000);
    expect(r.finals).toEqual([view('stillWorking')]);
    expect(r.attempts).toHaveLength(1);
    expect(r.state.teardowns).toBe(0);
  });

  it('start after a stopped run begins a fresh run: its own 120 000 ms and a fresh failure counter', async () => {
    const r = rig();
    await r.start();
    for (let i = 0; i < 3; i += 1) {
      await r.reply(i, stop('appNotRunning'));
      await r.tick(2000);
    }
    await r.reply(3, done('opened'));
    expect(r.finals).toEqual([view('opened')]);
    await r.tick(50_000);
    await r.start(RID_B);
    expect(r.loop.running).toBe(true);
    expect(r.attempts[r.attempts.length - 1]).toEqual({ type: 'fetchly:poll', requestId: RID_B });
    const base = r.sends.length - 1;
    // Three failures are tolerated again.
    for (let i = 0; i < 3; i += 1) {
      await r.reply(base + i, stop('appNotRunning'));
      expect(r.finals, `failure ${i + 1} of the second run`).toHaveLength(1);
      await r.tick(2000);
    }
    // The stop timer counts from the second start: 6 000 ms have passed, so 113 999 more still run.
    await r.tick(113_999);
    expect(r.finals).toHaveLength(1);
    await r.tick(1);
    expect(r.finals).toEqual([view('opened'), view('stillWorking')]);
  });
});

describe('the poll loop: the wall clock (X15, N16)', () => {
  it('a forward jump of 120 000 ms stops at the next tick, with nothing sent', async () => {
    const r = rig();
    await r.start();
    await r.reply(0, PENDING);
    r.clock.skew({ wall: 120_000 });
    await r.tick(2000);
    expect(r.finals).toEqual([view('stillWorking')]);
    expect(r.attempts).toHaveLength(1);
    expect(r.loop.running).toBe(false);
    expect(r.clock.pending()).toEqual([]);
  });

  it('the boundary is >= 120 000 ms of wall time: 119 999 keeps going, 120 000 stops', async () => {
    // At the next tick 2 000 ms of wall time have passed on their own, so a jump of 117 999 makes 119 999.
    const keep = rig();
    await keep.start();
    await keep.reply(0, PENDING);
    keep.clock.skew({ wall: 117_999 });
    await keep.tick(2000);
    expect(keep.finals).toEqual([]);
    expect(keep.sends).toHaveLength(2);

    const stopNow = rig();
    await stopNow.start();
    await stopNow.reply(0, PENDING);
    stopNow.clock.skew({ wall: 118_000 });
    await stopNow.tick(2000);
    expect(stopNow.finals).toEqual([view('stillWorking')]);
    expect(stopNow.sends).toHaveLength(1);
  });

  it('a backward step is ignored: polling goes on and the monotonic stop timer still ends it at 120 000 ms', async () => {
    const r = rig();
    await r.start();
    r.clock.skew({ wall: -500_000 });
    await r.reply(0, PENDING);
    await r.tick(2000);
    expect(r.finals).toEqual([]);
    expect(r.sends).toHaveLength(2);
    await r.reply(1, PENDING);
    await r.tick(2000);
    expect(r.sends).toHaveLength(3);
    // The wall clock reads 500 000 ms early; only the stop timer ends the run (120 000 ms from start).
    await r.tick(120_000 - 4000 - 1);
    expect(r.finals).toEqual([]);
    await r.tick(1);
    expect(r.finals).toEqual([view('stillWorking')]);
  });

  it('a small backward step (1 ms) changes nothing', async () => {
    const r = rig();
    await r.start();
    await r.reply(0, PENDING);
    r.clock.skew({ wall: -1 });
    await r.tick(2000);
    expect(r.sends).toHaveLength(2);
    expect(r.finals).toEqual([]);
  });
});

describe('the poll loop: replies (X15)', () => {
  it.each(OUTCOME_TOASTS)('done with %s ends the run with the toast %s and polls no more', async (outcome, key) => {
    const r = rig();
    await r.start();
    await r.reply(0, done(outcome, ''));
    expect(r.finals).toEqual([view(key)]);
    expect(r.loop.running).toBe(false);
    expect(r.clock.pending()).toEqual([]);
    await r.tick(200_000);
    expect(r.attempts).toHaveLength(1);
    expect(r.finals).toHaveLength(1);
  });

  it('done with probe_failed carries the filtered message into the toast', async () => {
    const ok = rig();
    await ok.start();
    await ok.reply(0, done('probe_failed', 'could not read the video information'));
    expect(ok.finals).toEqual([{ key: 'probeFailed', detail: 'could not read the video information', final: true }]);
    const bad = rig();
    await bad.start();
    await bad.reply(0, done('probe_failed', units(301)));
    expect(bad.finals).toEqual([{ key: 'probeFailed', detail: null, final: true }]);
  });

  it('done with an unknown outcome ends the run with mismatch', async () => {
    const r = rig();
    await r.start();
    await r.reply(0, done('bogus', ''));
    expect(r.finals).toEqual([view('mismatch')]);
  });

  it.each(['pairFirst', 'storageBlocked', 'wrongProgram', 'busy', 'rateLimited', 'notReady', 'requestLost', 'appError', 'badLink', 'mismatch'])(
    'a stop reply with the toast %s ends the run at once, with no retry',
    async (toast) => {
      const r = rig();
      await r.start();
      await r.reply(0, stop(toast));
      expect(r.finals).toEqual([view(toast)]);
      expect(r.loop.running).toBe(false);
      expect(r.clock.pending()).toEqual([]);
      await r.tick(10_000);
      expect(r.attempts).toHaveLength(1);
    },
  );

  it('a stop reply for a hard failure ends the run even after tolerated soft failures', async () => {
    const r = rig();
    await r.start();
    await r.reply(0, stop('appNotRunning'));
    await r.tick(2000);
    await r.reply(1, stop('pairFirst'));
    expect(r.finals).toEqual([view('pairFirst')]);
  });
});

describe('the poll loop: failed polls share one counter (X15)', () => {
  type Step = 'app' | 'stale' | 'rej' | 'undef' | 'pending';
  const apply = async (r: ReturnType<typeof rig>, i: number, step: Step): Promise<void> => {
    if (step === 'app') await r.reply(i, stop('appNotRunning'));
    else if (step === 'stale') await r.reply(i, stop('tryAgain'));
    else if (step === 'pending') await r.reply(i, PENDING);
    else if (step === 'undef') await r.reply(i, undefined);
    else await r.fail(i, NO_PORT);
  };
  /** Runs the steps, each one after the 2 000 ms wait; returns the rig after the last step. */
  const run = async (steps: Step[]): Promise<ReturnType<typeof rig>> => {
    const r = rig();
    await r.start();
    for (let i = 0; i < steps.length; i += 1) {
      await apply(r, i, steps[i] as Step);
      if (r.finals.length === 0 && i < steps.length - 1) {
        await r.tick(2000);
        expect(r.sends, `a poll after step ${i + 1}`).toHaveLength(i + 2);
      }
    }
    return r;
  };

  it.each([
    [['app', 'app', 'app', 'app'], 'appNotRunning'],
    [['stale', 'stale', 'stale', 'stale'], 'tryAgain'],
    [['rej', 'rej', 'rej', 'rej'], 'tryAgain'],
    [['undef', 'undef', 'undef', 'undef'], 'tryAgain'],
    [['app', 'rej', 'app', 'rej'], 'tryAgain'],
    [['rej', 'rej', 'rej', 'app'], 'appNotRunning'],
    [['stale', 'app', 'stale', 'app'], 'appNotRunning'],
    [['app', 'stale', 'rej', 'undef'], 'tryAgain'],
    [['undef', 'rej', 'stale', 'app'], 'appNotRunning'],
  ] as [Step[], string][])('%j: three are tolerated and the fourth stops with %s (its own toast)', async (steps, toast) => {
    const r = await run(steps.slice(0, 3));
    expect(r.finals, 'three failures are tolerated').toEqual([]);
    expect(r.loop.running).toBe(true);
    await r.tick(2000);
    expect(r.sends).toHaveLength(4);
    await apply(r, 3, steps[3] as Step);
    expect(r.finals).toEqual([view(toast)]);
    expect(r.loop.running).toBe(false);
    expect(r.clock.pending()).toEqual([]);
    await r.tick(100_000);
    expect(r.attempts).toHaveLength(4);
  });

  it('a pending reply between failures resets the counter', async () => {
    const r = await run(['app', 'app', 'app', 'pending', 'app', 'app', 'app']);
    expect(r.finals).toEqual([]);
    expect(r.loop.running).toBe(true);
    await r.tick(2000);
    await r.reply(7, stop('appNotRunning'));
    expect(r.finals).toEqual([view('appNotRunning')]);
  });

  it('a pending reply resets a counter that failed sends raised', async () => {
    const r = await run(['rej', 'rej', 'pending', 'rej', 'rej', 'pending', 'rej', 'rej', 'rej']);
    expect(r.finals).toEqual([]);
    await r.tick(2000);
    await r.fail(9, NO_PORT);
    expect(r.finals).toEqual([view('tryAgain')]);
  });

  it('a failed send of any kind never resets the counter: two replies, a failed send, then the fourth stops', async () => {
    const r = await run(['app', 'app', 'rej']);
    expect(r.finals).toEqual([]);
    await r.tick(2000);
    await r.reply(3, stop('appNotRunning'));
    expect(r.finals).toEqual([view('appNotRunning')]);
  });

  it('the poll after a failed send goes out 2 000 ms after the failure', async () => {
    const r = rig();
    await r.start();
    await r.tick(5000);
    await r.fail(0, NO_PORT);
    await r.tick(1999);
    expect(r.sends).toHaveLength(1);
    await r.tick(1);
    expect(r.sends).toHaveLength(2);
  });

  it('the poll after an unanswered poll (reply undefined) goes out 2 000 ms after it', async () => {
    const r = rig();
    await r.start();
    await r.reply(0, undefined);
    await r.tick(1999);
    expect(r.sends).toHaveLength(1);
    await r.tick(1);
    expect(r.sends).toHaveLength(2);
  });

  it('the poll after a tolerated failure reply goes out 2 000 ms after the reply', async () => {
    const r = rig();
    await r.start();
    await r.tick(3000);
    await r.reply(0, stop('tryAgain'));
    await r.tick(1999);
    expect(r.sends).toHaveLength(1);
    await r.tick(1);
    expect(r.sends).toHaveLength(2);
  });

  it('a failed send while the failure counter is at three still gives the fourth stop (no off-by-one on the send path)', async () => {
    const r = await run(['rej', 'rej', 'rej']);
    expect(r.finals).toEqual([]);
    await r.tick(2000);
    await r.fail(3, NO_PORT);
    expect(r.finals).toEqual([view('tryAgain')]);
  });
});

describe('the poll loop: pagehide and teardown (X15, X22)', () => {
  it('pagehide while a poll is outstanding stops silently: no toast, no teardown, no timer; a late reply is ignored', async () => {
    const r = rig();
    await r.start();
    r.loop.pagehide();
    expect(r.loop.running).toBe(false);
    expect(r.clock.pending()).toEqual([]);
    await r.reply(0, done('opened'));
    await r.tick(200_000);
    expect(r.finals).toEqual([]);
    expect(r.state.teardowns).toBe(0);
    expect(r.attempts).toHaveLength(1);
  });

  it('pagehide while waiting for the next tick clears the timer: nothing is sent later', async () => {
    const r = rig();
    await r.start();
    await r.reply(0, PENDING);
    r.loop.pagehide();
    await r.tick(200_000);
    expect(r.attempts).toHaveLength(1);
    expect(r.finals).toEqual([]);
  });

  it('pagehide with no run, or twice, does nothing', () => {
    const r = rig();
    r.loop.pagehide();
    r.loop.pagehide();
    expect(r.loop.running).toBe(false);
    expect(r.finals).toEqual([]);
    expect(r.state.teardowns).toBe(0);
  });

  it.each([new Error('boom'), 'a string', undefined, null, 0, INVALIDATED])('a synchronous throw (%j) at the first poll is teardown: once, no toast, no timer, nothing later', async (error) => {
    const r = rig();
    r.throwOnNext(error);
    await r.start();
    expect(r.state.teardowns).toBe(1);
    expect(r.finals).toEqual([]);
    expect(r.loop.running).toBe(false);
    expect(r.clock.pending()).toEqual([]);
    await r.tick(200_000);
    expect(r.attempts).toHaveLength(1);
    expect(r.state.teardowns).toBe(1);
  });

  it('a synchronous throw at a later tick is teardown, and no later tick sends', async () => {
    const r = rig();
    await r.start();
    await r.reply(0, PENDING);
    r.throwOnNext(new Error('anything'));
    await r.tick(2000);
    expect(r.attempts).toHaveLength(2);
    expect(r.state.teardowns).toBe(1);
    expect(r.finals).toEqual([]);
    expect(r.loop.running).toBe(false);
    await r.tick(200_000);
    expect(r.attempts).toHaveLength(2);
  });

  it.each([INVALIDATED, new Error('Error: Extension context invalidated. (x)')])('a rejection with %j is teardown: once, no toast, no timer', async (error) => {
    const r = rig();
    await r.start();
    await r.fail(0, error);
    expect(r.state.teardowns).toBe(1);
    expect(r.finals).toEqual([]);
    expect(r.loop.running).toBe(false);
    expect(r.clock.pending()).toEqual([]);
    await r.tick(200_000);
    expect(r.attempts).toHaveLength(1);
  });

  it('teardown during a later poll stops the loop: the stop timer does not show stillWorking afterwards', async () => {
    const r = rig();
    await r.start();
    await r.reply(0, PENDING);
    await r.tick(2000);
    await r.fail(1, INVALIDATED);
    await r.tick(200_000);
    expect(r.finals).toEqual([]);
    expect(r.state.teardowns).toBe(1);
  });

  it('a rejection with other text is a failed poll, not teardown', async () => {
    const r = rig();
    await r.start();
    await r.fail(0, NO_PORT);
    expect(r.state.teardowns).toBe(0);
    expect(r.loop.running).toBe(true);
    await r.tick(2000);
    expect(r.sends).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------------------------
describe('the poll loop: a new track while a send is outstanding (R2, X15, X20)', () => {
  const RID_C = 'RQ_C_abcdefghijklmnopq';
  const GAP = 2000;
  const ids = (r: ReturnType<typeof rig>): unknown[] => r.attempts.map((m) => (m as { requestId: string }).requestId);

  // F1 (fix loop 2): SUPERSEDED. It used to start the second run in the same instant as the settle (pending reply) and expect an immediate
  // send: that is the finding itself (the worker's X20 refuses such a poll). The control now lets the last settle be 2 000 ms old, and uses a
  // reply that ends the old run so that no gap poll of the old run comes in between. The sweep of start times is in the F1 block below.
  it('control: with NO send outstanding and the last settle 2 000 ms ago a second start sends at once, and nothing of the old run keeps a timer', async () => {
    const r = rig();
    await r.start();
    await r.reply(0, done('opened'));
    await r.tick(2000);
    await r.start(RID_B);
    expect(ids(r)).toEqual([RID, RID_B]);
    expect(r.clock.pending()).toEqual([120_000]);
    expect(r.state.maxInFlight).toBe(1);
  });

  it('a second start while the first poll is outstanding sends nothing, however long that poll stays outstanding; the new run is running', async () => {
    const r = rig();
    await r.start();
    await r.tick(3000);
    await r.start(RID_B);
    expect(ids(r)).toEqual([RID]);
    expect(r.loop.running).toBe(true);
    for (const ms of [1, 1999, 2000, 5000, 50_000]) {
      await r.tick(ms);
      expect(ids(r), `after ${ms} ms more`).toEqual([RID]);
    }
    expect(r.finals).toEqual([]);
    expect(r.state.maxInFlight).toBe(1);
  });

  it.each([[300], [1999], [5000], [60_000]])('the outstanding poll settles %s ms after the new track: the new run then polls ONCE, for its own id, exactly 2 000 ms after the settle, and nothing else is sent', async (after) => {
    const r = rig();
    await r.start();
    await r.tick(100);
    await r.start(RID_B);
    await r.tick(after);
    expect(ids(r)).toEqual([RID]);
    await r.reply(0, PENDING);
    // F1 (fix loop 2): CHANGED. This was `expect(ids(r).length).toBeLessThanOrEqual(2)` (a poll at the settle was allowed). Now no poll at the
    // settle and none 1 ms early: the first poll comes exactly 2 000 ms after it.
    expect(ids(r), 'F1: nothing at the settle').toEqual([RID]);
    await r.tick(GAP - 1);
    expect(ids(r), 'F1: nothing 1 ms early').toEqual([RID]);
    await r.tick(1);
    expect(ids(r)).toEqual([RID, RID_B]);
    expect(r.attempts[1]).toEqual({ type: 'fetchly:poll', requestId: RID_B });
    expect(Object.keys(r.attempts[1] as object).sort()).toEqual(['requestId', 'type']);
    // That poll is outstanding now: the discarded pending reply scheduled nothing of its own.
    await r.tick(30_000);
    expect(ids(r)).toEqual([RID, RID_B]);
    expect(r.finals).toEqual([]);
    expect(r.state.teardowns).toBe(0);
    expect(r.loop.running).toBe(true);
    expect(r.state.maxInFlight).toBe(1);
  });

  it('afterwards the new run is an ordinary run: its reply is handled, its next poll comes 2 000 ms after that reply, a done reply ends it', async () => {
    const r = rig();
    await r.start();
    await r.start(RID_B);
    await r.reply(0, PENDING);
    await r.tick(GAP);
    expect(r.sends).toHaveLength(2);
    await r.reply(1, PENDING);
    await r.tick(GAP - 1);
    expect(r.sends).toHaveLength(2);
    await r.tick(1);
    expect(r.sends).toHaveLength(3);
    expect(r.sends[2]?.message).toEqual({ type: 'fetchly:poll', requestId: RID_B });
    await r.reply(2, done('opened'));
    expect(r.finals).toEqual([view('opened')]);
    expect(r.loop.running).toBe(false);
    expect(r.clock.pending()).toEqual([]);
    expect(r.state.maxInFlight).toBe(1);
  });

  const DISCARDED: [string, 'resolve' | 'reject', unknown][] = [
    ['a pending reply', 'resolve', PENDING],
    ['a done reply (it would end a run)', 'resolve', done('opened')],
    ['a done reply for probe_failed', 'resolve', done('probe_failed', 'could not read it')],
    ['a stop reply that ends a run (busy)', 'resolve', stop('busy')],
    ['a stop reply that ends a run (requestLost)', 'resolve', stop('requestLost')],
    ['a soft stop reply (appNotRunning: a failed poll if it counted)', 'resolve', stop('appNotRunning')],
    ['a soft stop reply (tryAgain: a failed poll if it counted)', 'resolve', stop('tryAgain')],
    ['no reply (undefined: a failed send if it counted)', 'resolve', undefined],
    ['a reply that is not an object (it would end a run with mismatch)', 'resolve', 'garbage'],
    ['a reply the worker never gives', 'resolve', { state: 'other' }],
    ['a rejection (a closed port: a failed send if it counted)', 'reject', NO_PORT],
    ['a rejection with no error', 'reject', undefined],
    ['Extension context invalidated (a teardown if it counted)', 'reject', INVALIDATED],
  ];

  it.each(DISCARDED)('the outstanding send settling with %s is DISCARDED: it neither ends the new run nor counts against it (three failed polls of its own are still tolerated, the fourth stops it)', async (_n, how, value) => {
    const r = rig();
    await r.start();
    await r.start(RID_B);
    if (how === 'resolve') await r.reply(0, value);
    else await r.fail(0, value);
    expect(r.finals, 'the discarded result ended the new run').toEqual([]);
    expect(r.state.teardowns, 'the discarded result tore the script down').toBe(0);
    expect(r.loop.running).toBe(true);
    await r.tick(GAP);
    expect(ids(r)).toEqual([RID, RID_B]);
    for (let i = 1; i <= 3; i += 1) {
      await r.reply(i, stop('appNotRunning'));
      expect(r.finals, `after its own failed poll ${i}`).toEqual([]);
      await r.tick(GAP);
      expect(r.sends, `after its own failed poll ${i}`).toHaveLength(i + 2);
    }
    await r.reply(4, stop('appNotRunning'));
    expect(r.finals, 'its own fourth failed poll').toEqual([view('appNotRunning')]);
    expect(r.state.teardowns).toBe(0);
    expect(r.state.maxInFlight).toBe(1);
  });

  it('after a replacement the new run\'s counter works as any run\'s: a pending reply of its own resets it (three more failures tolerated, the fourth stops)', async () => {
    const r = rig();
    await r.start();
    await r.start(RID_B);
    await r.reply(0, PENDING);
    await r.tick(GAP);
    // Two failed polls of its own, then a pending reply (reset), then three more failures are tolerated.
    await r.reply(1, stop('tryAgain'));
    await r.tick(GAP);
    await r.reply(2, stop('tryAgain'));
    await r.tick(GAP);
    await r.reply(3, PENDING);
    await r.tick(GAP);
    for (let i = 4; i <= 6; i += 1) {
      await r.reply(i, stop('tryAgain'));
      expect(r.finals, `failure ${i - 3} after the reset`).toEqual([]);
      await r.tick(GAP);
    }
    await r.reply(7, stop('tryAgain'));
    expect(r.finals).toEqual([view('tryAgain')]);
  });

  it('the replaced run\'s failed polls are NOT carried over: its counter stood at three, and the new run still tolerates three failures of its own before the fourth stops it', async () => {
    const r = rig();
    await r.start();
    // Three failed polls of the first run (counter 3), then its fourth poll is outstanding.
    for (let i = 0; i < 3; i += 1) {
      await r.reply(i, stop('appNotRunning'));
      await r.tick(GAP);
    }
    expect(r.sends).toHaveLength(4);
    await r.start(RID_B);
    expect(r.sends, 'the new run waits for the outstanding fourth poll').toHaveLength(4);
    await r.reply(3, PENDING);
    await r.tick(GAP);
    expect(r.sends).toHaveLength(5);
    expect(r.sends[4]?.message).toEqual({ type: 'fetchly:poll', requestId: RID_B });
    for (let i = 4; i <= 6; i += 1) {
      await r.reply(i, stop('appNotRunning'));
      expect(r.finals, `its own failed poll ${i - 3}`).toEqual([]);
      await r.tick(GAP);
    }
    expect(r.sends).toHaveLength(8);
    await r.reply(7, stop('appNotRunning'));
    expect(r.finals, 'its own fourth failed poll').toEqual([view('appNotRunning')]);
  });

  it('Extension context invalidated on the outstanding send is discarded (no teardown from it); the new run\'s OWN send that finds the context dead is the teardown', async () => {
    const r = rig();
    await r.start();
    await r.start(RID_B);
    await r.fail(0, INVALIDATED);
    expect(r.state.teardowns).toBe(0);
    expect(r.loop.running).toBe(true);
    await r.tick(GAP);
    expect(r.sends).toHaveLength(2);
    await r.fail(1, INVALIDATED);
    expect(r.state.teardowns).toBe(1);
    expect(r.finals).toEqual([]);
    expect(r.loop.running).toBe(false);
    await r.tick(200_000);
    expect(r.attempts).toHaveLength(2);
  });

  it('the new run\'s 120 000 ms count from ITS start: the replaced run\'s deadline passes and it keeps running; it ends at its own 120 000 ms with stillWorking, once', async () => {
    const r = rig();
    await r.start();
    await r.tick(100_000);
    await r.start(RID_B);
    await r.tick(19_999);
    expect(r.finals, 'at 119 999 ms after the first track').toEqual([]);
    await r.tick(1);
    expect(r.finals, 'at the replaced run\'s own deadline, 120 000 ms after the first track').toEqual([]);
    expect(r.loop.running).toBe(true);
    // 19 999 + 1 = 20 000 ms have passed since the new track; 99 999 more is 119 999, one more is 120 000.
    await r.tick(99_999);
    expect(r.finals, '119 999 ms after the new track').toEqual([]);
    expect(r.loop.running).toBe(true);
    await r.tick(1);
    expect(r.finals, '120 000 ms after the new track').toEqual([view('stillWorking')]);
    expect(r.loop.running).toBe(false);
    expect(r.attempts, 'it never sent: the outstanding send never settled').toHaveLength(1);
    await r.tick(50_000);
    expect(r.finals).toHaveLength(1);
  });

  it('a held send that never settles: the new run ends with stillWorking at its own 120 000 ms, sends nothing, and a late settle changes nothing', async () => {
    const r = rig();
    await r.start();
    await r.tick(50_000);
    await r.start(RID_B);
    await r.tick(119_999);
    expect(r.finals).toEqual([]);
    expect(r.loop.running).toBe(true);
    await r.tick(1);
    expect(r.finals).toEqual([view('stillWorking')]);
    expect(r.loop.running).toBe(false);
    expect(r.attempts).toHaveLength(1);
    expect(r.clock.pending()).toEqual([]);
    await r.reply(0, done('opened'));
    await r.tick(10_000);
    expect(r.finals).toEqual([view('stillWorking')]);
    expect(r.attempts).toHaveLength(1);
    expect(r.clock.pending()).toEqual([]);
  });

  it('the outstanding send settles late, after the replaced run\'s own deadline would have passed: the new run still polls within 2 000 ms, and ends at ITS deadline, 120 000 ms after its start', async () => {
    const r = rig();
    await r.start();
    await r.tick(10_000);
    await r.start(RID_B);
    await r.tick(100_000);
    await r.reply(0, PENDING);
    await r.tick(GAP);
    expect(ids(r)).toEqual([RID, RID_B]);
    // The clock is at 112 000 ms; the replaced run's deadline (120 000) passes inside this step and the new run goes on.
    await r.tick(17_999);
    expect(r.finals).toEqual([]);
    expect(r.loop.running).toBe(true);
    await r.tick(1);
    expect(r.finals).toEqual([view('stillWorking')]);
  });

  it('pagehide while the new run waits: it never sends, also after the outstanding send settles', async () => {
    const r = rig();
    await r.start();
    await r.start(RID_B);
    r.loop.pagehide();
    expect(r.loop.running).toBe(false);
    await r.reply(0, PENDING);
    await r.tick(200_000);
    expect(r.attempts).toHaveLength(1);
    expect(r.finals).toEqual([]);
    expect(r.state.teardowns).toBe(0);
    expect(r.clock.pending()).toEqual([]);
  });

  it('a start over a start over a start: only the newest run polls, once, with its own id and its own deadline', async () => {
    const r = rig();
    await r.start();
    await r.tick(10_000);
    await r.start(RID_B);
    await r.tick(10_000);
    await r.start(RID_C);
    expect(ids(r)).toEqual([RID]);
    await r.reply(0, PENDING);
    await r.tick(GAP);
    expect(ids(r)).toEqual([RID, RID_C]);
    await r.tick(60_000);
    expect(ids(r)).toEqual([RID, RID_C]);
    // The clock is at 82 000 ms. RID_C started at 20 000 ms, so its deadline is 140 000 ms; the deadlines of the two runs it replaced
    // (120 000 and 130 000 ms) pass without a toast.
    await r.tick(140_000 - 82_000 - 1);
    expect(r.finals).toEqual([]);
    await r.tick(1);
    expect(r.finals).toEqual([view('stillWorking')]);
    expect(r.state.maxInFlight).toBe(1);
  });

  it('a start over a run that was already replaced, with the first send still held, and then a new one after pagehide: still one send at a time', async () => {
    const r = rig();
    await r.start();
    await r.start(RID_B);
    r.loop.pagehide();
    await r.start(RID_C);
    expect(ids(r)).toEqual([RID]);
    expect(r.loop.running).toBe(true);
    await r.reply(0, PENDING);
    await r.tick(GAP);
    expect(ids(r)).toEqual([RID, RID_C]);
    expect(r.state.maxInFlight).toBe(1);
  });

  it('a rejected outstanding send releases the new run just as a reply does', async () => {
    const r = rig();
    await r.start();
    await r.start(RID_B);
    await r.fail(0, NO_PORT);
    await r.tick(GAP);
    expect(ids(r)).toEqual([RID, RID_B]);
    expect(r.finals).toEqual([]);
  });

  it('the rule holds when the previous run had already ended with its poll still outstanding (stillWorking at 120 000 ms): a new track waits for that send too', async () => {
    const r = rig();
    await r.start();
    await r.tick(120_000);
    expect(r.finals).toEqual([view('stillWorking')]);
    await r.start(RID_B);
    expect(ids(r)).toEqual([RID]);
    expect(r.loop.running).toBe(true);
    await r.tick(10_000);
    expect(ids(r)).toEqual([RID]);
    await r.reply(0, PENDING);
    await r.tick(GAP);
    expect(ids(r)).toEqual([RID, RID_B]);
    expect(r.state.maxInFlight).toBe(1);
  });

  it('the new run\'s wall-clock start is its own: a forward clock step older than the new track does not end it at its first tick', async () => {
    const r = rig();
    await r.start();
    r.clock.skew({ wall: 119_000 });
    await r.start(RID_B);
    await r.reply(0, PENDING);
    await r.tick(GAP);
    expect(ids(r)).toEqual([RID, RID_B]);
    expect(r.finals).toEqual([]);
    expect(r.loop.running).toBe(true);
  });

  it('a forward wall-clock step after the new track still ends the new run at its tick (N16 holds for it too)', async () => {
    const r = rig();
    await r.start();
    await r.start(RID_B);
    await r.reply(0, PENDING);
    await r.tick(GAP);
    await r.reply(1, PENDING);
    r.clock.skew({ wall: 120_000 });
    await r.tick(GAP);
    expect(r.finals).toEqual([view('stillWorking')]);
    expect(ids(r)).toEqual([RID, RID_B]);
  });
});

// ---------------------------------------------------------------------------------------------
// A3c fix loop 2, F1 (BLOCKING): the earliest send time E survives across runs, also after a settle (X15, X20). See the header.
describe('the poll loop: the earliest send time survives across runs, also after a settle (F1, X15, X20)', () => {
  const RID_C = 'RQ_C_abcdefghijklmnopq';
  const GAP = 2000;
  /** The old poll starts at 0 ms and settles at SETTLE ms: a fast call, inside the worker's 1 000 ms X20 spacing. */
  const SETTLE = 50;
  type Rig = ReturnType<typeof rig>;
  const ids = (r: Rig): unknown[] => r.attempts.map((m) => (m as { requestId: string }).requestId);

  /** The clock is at `now`; no poll of the new run may go out before `at`, and exactly one does at `at` (at once when `at` is `now`). */
  async function firstPollAt(r: Rig, now: number, at: number): Promise<void> {
    if (at > now) {
      await r.tick(at - now - 1);
      expect(ids(r), `a poll went out before ${at} ms, 1 ms early`).toEqual([RID]);
      await r.tick(1);
    }
    expect(ids(r), `no poll of the new run at ${at} ms`).toEqual([RID, RID_B]);
    expect(r.attempts[1]).toEqual({ type: 'fetchly:poll', requestId: RID_B });
    expect(Object.keys(r.attempts[1] as object).sort()).toEqual(['requestId', 'type']);
  }

  it('the finding: the old poll settles at 50 ms, a new track arrives at 200 ms: the new run does NOT send at once; its one first poll goes out at 2 050 ms', async () => {
    const r = rig();
    await r.start();
    await r.tick(SETTLE);
    await r.reply(0, PENDING);
    await r.tick(150);
    await r.start(RID_B);
    expect(ids(r), 'sent at once: the worker refuses it (X20, under 1 000 ms after the old call started)').toEqual([RID]);
    expect(r.loop.running).toBe(true);
    // 999 ms and 1 000 ms after the old poll started are not enough either: only 2 000 ms after it SETTLED.
    await r.tick(799);
    expect(ids(r), 'at 999 ms').toEqual([RID]);
    await r.tick(1);
    expect(ids(r), 'at 1 000 ms').toEqual([RID]);
    await r.tick(999);
    expect(ids(r), 'at 1 999 ms').toEqual([RID]);
    await r.tick(50);
    expect(ids(r), 'at 2 049 ms').toEqual([RID]);
    await r.tick(1);
    expect(ids(r), 'at 2 050 ms').toEqual([RID, RID_B]);
    expect(r.attempts[1]).toEqual({ type: 'fetchly:poll', requestId: RID_B });
    // That poll is outstanding: nothing else goes out, and the old run's own gap poll was cancelled by the replacement.
    await r.tick(30_000);
    expect(ids(r)).toEqual([RID, RID_B]);
    expect(r.finals).toEqual([]);
    expect(r.state.teardowns).toBe(0);
    expect(r.state.maxInFlight).toBe(1);
    expect(r.clock.pending(), 'only the new run\'s stop timer is left: 120 000 ms after its start at 200 ms, now at 32 050 ms').toEqual([200 + 120_000 - 32_050]);
  });

  const SETTLES: [string, (r: Rig) => Promise<void>][] = [
    ['a pending reply (the old run goes on)', (r) => r.reply(0, PENDING)],
    ['a rejection (a closed port: a failed send of the old run)', (r) => r.fail(0, NO_PORT)],
    ['no reply (undefined: a failed send of the old run)', (r) => r.reply(0, undefined)],
    ['a soft stop reply (appNotRunning: a failed poll of the old run)', (r) => r.reply(0, stop('appNotRunning'))],
    ['a done reply (the old run ends)', (r) => r.reply(0, done('opened'))],
    ['a hard stop reply (busy: the old run ends)', (r) => r.reply(0, stop('busy'))],
    ['a reply that is not an object (mismatch: the old run ends)', (r) => r.reply(0, 'garbage')],
  ];

  it.each(SETTLES)('the old send settled at 50 ms with %s: a track at 200 ms still waits and polls at 2 050 ms, however the old send ended', async (_n, settle) => {
    const r = rig();
    await r.start();
    await r.tick(SETTLE);
    await settle(r);
    await r.tick(150);
    await r.start(RID_B);
    expect(r.loop.running).toBe(true);
    await firstPollAt(r, 200, SETTLE + GAP);
    expect(r.state.maxInFlight).toBe(1);
    expect(r.state.teardowns).toBe(0);
  });

  // The old send settles at 50 ms; the replacement comes `after` ms after the old poll STARTED: before the settle (the send is outstanding), just
  // before and after the worker's 1 000 ms spacing, just before and after 2 000 ms, and well after E = 2 050 ms. The old run ends with done, so
  // that no gap poll of the old run is mixed in.
  it.each([0, 1, 49, 50, 51, 200, 999, 1000, 1001, 1999, 2000, 2049, 2050, 2051, 3000, 60_000])(
    'a replacement %s ms after the old poll started (it settles at 50 ms): the first poll of the new run goes out at max(that time, 2 050 ms), not earlier and not later',
    async (after) => {
      const r = rig();
      await r.start();
      if (after < SETTLE) {
        await r.tick(after);
        await r.start(RID_B);
        await r.tick(SETTLE - after);
        await r.reply(0, done('opened'));
      } else {
        await r.tick(SETTLE);
        await r.reply(0, done('opened'));
        await r.tick(after - SETTLE);
        await r.start(RID_B);
      }
      await firstPollAt(r, Math.max(after, SETTLE), Math.max(after, SETTLE + GAP));
      expect(r.state.maxInFlight).toBe(1);
      expect(r.loop.running).toBe(true);
    },
  );

  it.each([
    [1999, 1],
    [2000, 0],
    [2001, 0],
    [5000, 0],
  ])('the last settle was %s ms ago: a start waits %s ms (the very first send of a loop, and one 2 000 ms after a settle, go out at once)', async (ago, wait) => {
    const r = rig();
    await r.start();
    expect(ids(r), 'the very first send of a loop goes out at once').toEqual([RID]);
    await r.reply(0, done('opened'));
    await r.tick(ago);
    await r.start(RID_B);
    await firstPollAt(r, ago, ago + wait);
  });

  it('the replacement carries NO failure: the old run stood at three failed polls, its fourth poll settled at 50 ms, and the new run still tolerates three failures of its own; the fourth stops it', async () => {
    const r = rig();
    await r.start();
    for (let i = 0; i < 3; i += 1) {
      await r.reply(i, stop('appNotRunning'));
      await r.tick(GAP);
    }
    expect(r.sends, 'the old run\'s fourth poll, started at 6 000 ms').toHaveLength(4);
    await r.tick(SETTLE);
    await r.reply(3, PENDING);
    await r.tick(150);
    await r.start(RID_B);
    expect(r.sends).toHaveLength(4);
    await r.tick(GAP - 150 - 1);
    expect(r.sends, 'at 8 049 ms').toHaveLength(4);
    await r.tick(1);
    expect(r.sends, 'at 8 050 ms, 2 000 ms after the settle').toHaveLength(5);
    expect(r.sends[4]?.message).toEqual({ type: 'fetchly:poll', requestId: RID_B });
    for (let i = 4; i <= 6; i += 1) {
      await r.reply(i, stop('appNotRunning'));
      expect(r.finals, `its own failed poll ${i - 3}`).toEqual([]);
      await r.tick(GAP);
    }
    expect(r.sends).toHaveLength(8);
    await r.reply(7, stop('appNotRunning'));
    expect(r.finals, 'its own fourth failed poll').toEqual([view('appNotRunning')]);
    expect(r.state.teardowns).toBe(0);
  });

  it('the new run keeps its OWN deadline: 120 000 ms after its start, not after the old track, not after its first poll', async () => {
    const r = rig();
    await r.start();
    await r.tick(SETTLE);
    await r.reply(0, PENDING);
    await r.tick(150);
    await r.start(RID_B);
    await r.tick(GAP - 150);
    expect(ids(r)).toEqual([RID, RID_B]);
    // Now at 2 050 ms. The deadline is 200 + 120 000 = 120 200 ms; the old run's would have been 120 000 ms.
    await r.tick(120_000 - 2050);
    expect(r.finals, 'at the old run\'s deadline, 120 000 ms').toEqual([]);
    expect(r.loop.running).toBe(true);
    await r.tick(199);
    expect(r.finals, 'at 120 199 ms').toEqual([]);
    await r.tick(1);
    expect(r.finals, 'at its own deadline, 120 200 ms').toEqual([view('stillWorking')]);
    expect(r.loop.running).toBe(false);
    await r.tick(60_000);
    expect(r.finals).toHaveLength(1);
  });

  it('a run that waits for the earliest send time and is replaced never sends; only the newest run polls, at that time', async () => {
    const r = rig();
    await r.start();
    await r.tick(SETTLE);
    await r.reply(0, PENDING);
    await r.tick(150);
    await r.start(RID_B);
    await r.tick(100);
    await r.start(RID_C);
    expect(ids(r)).toEqual([RID]);
    await r.tick(GAP + SETTLE - 300 - 1);
    expect(ids(r), 'at 2 049 ms').toEqual([RID]);
    await r.tick(1);
    expect(ids(r), 'at 2 050 ms').toEqual([RID, RID_C]);
    await r.tick(60_000);
    expect(ids(r)).toEqual([RID, RID_C]);
    expect(r.state.maxInFlight).toBe(1);
  });

  it('pagehide while the new run waits for the earliest send time: it never sends, however long the page stays', async () => {
    const r = rig();
    await r.start();
    await r.tick(SETTLE);
    await r.reply(0, PENDING);
    await r.tick(150);
    await r.start(RID_B);
    r.loop.pagehide();
    expect(r.loop.running).toBe(false);
    await r.tick(200_000);
    expect(ids(r)).toEqual([RID]);
    expect(r.finals).toEqual([]);
    expect(r.state.teardowns).toBe(0);
    expect(r.clock.pending()).toEqual([]);
  });

  // The time is kept by the loop, not by the run that waits for it: a run that was released by the settle (its own poll is due at the earliest
  // send time) and is then replaced must not take the time with it.
  it.each([0, 1, 300, 1999])(
    'a run that waited for the OUTSTANDING send is released by its settle at 50 ms and replaced %s ms later: the newest run still waits for the earliest send time (2 050 ms), it never sends at once',
    async (after) => {
      const r = rig();
      await r.start();
      await r.tick(10);
      await r.start(RID_B);
      expect(ids(r), 'a second start while the first poll is outstanding sends nothing (R2)').toEqual([RID]);
      await r.tick(40);
      await r.reply(0, PENDING);
      await r.tick(after);
      await r.start(RID_C);
      expect(ids(r), 'the newest run sent at once, before the earliest send time').toEqual([RID]);
      await r.tick(GAP + SETTLE - (SETTLE + after) - 1);
      expect(ids(r), 'at 2 049 ms').toEqual([RID]);
      await r.tick(1);
      expect(ids(r), 'at 2 050 ms').toEqual([RID, RID_C]);
      await r.tick(60_000);
      expect(ids(r), 'only the newest run polled, once').toEqual([RID, RID_C]);
      expect(r.state.maxInFlight).toBe(1);
    },
  );

  // A run that pagehide ended is a run like any other: the earliest send time is the loop's, so a page that comes back (a restored page) and gets a
  // new track within 2 000 ms of the last settle still waits for it. (Both orders: the pagehide before the settle, and after it.)
  it.each(['before', 'after'])('pagehide %s the old poll settles at 50 ms: a new track at 200 ms still waits for the earliest send time, 2 050 ms', async (when) => {
    const r = rig();
    await r.start();
    await r.tick(10);
    if (when === 'before') r.loop.pagehide();
    await r.tick(40);
    await r.reply(0, PENDING);
    if (when === 'after') r.loop.pagehide();
    expect(r.loop.running).toBe(false);
    await r.tick(150);
    await r.start(RID_B);
    expect(ids(r), 'sent at once after a pagehide, before the earliest send time').toEqual([RID]);
    await r.tick(GAP + SETTLE - 200 - 1);
    expect(ids(r), 'at 2 049 ms').toEqual([RID]);
    await r.tick(1);
    expect(ids(r), 'at 2 050 ms').toEqual([RID, RID_B]);
    expect(r.state.maxInFlight).toBe(1);
  });

  // G1 (fix loop 3): the case "a wall-clock step BACK after the settle does not strand the new run: its first poll goes out no sooner than 2 050 ms
  // and no later than 2 000 ms after its own start" stood here. SUPERSEDED: it pinned the wall-clock cap; the exact cases are in the G1 block below.

  it('afterwards the new run is an ordinary run: a pending reply is followed by the next poll 2 000 ms later, a done reply ends it', async () => {
    const r = rig();
    await r.start();
    await r.tick(SETTLE);
    await r.reply(0, PENDING);
    await r.tick(150);
    await r.start(RID_B);
    await firstPollAt(r, 200, SETTLE + GAP);
    await r.reply(1, PENDING);
    await r.tick(GAP - 1);
    expect(r.sends).toHaveLength(2);
    await r.tick(1);
    expect(r.sends).toHaveLength(3);
    expect(r.sends[2]?.message).toEqual({ type: 'fetchly:poll', requestId: RID_B });
    await r.reply(2, done('opened'));
    expect(r.finals).toEqual([view('opened')]);
    expect(r.clock.pending()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// A3c fix loop 3, G1 (BLOCKING): the earliest send time E is measured on the MONOTONIC clock (monoNow); a wall-clock step moves nothing (X15, X20).
// See the header. The scenario of the finding: the old poll starts at 0 ms and settles at 50 ms, the replacement track comes at 200 ms, E = 2 050 ms.
describe('the poll loop: E is measured on the monotonic clock, a wall-clock step never moves a send (G1, X15, X20)', () => {
  const GAP = 2000;
  const SETTLE = 50;
  const E = SETTLE + GAP;
  type Rig = ReturnType<typeof rig>;
  const ids = (r: Rig): unknown[] => r.attempts.map((m) => (m as { requestId: string }).requestId);
  /** The pinned wall-clock steps, in ms: a forward step under a gap, a forward step of a minute, and two backward steps. */
  const STEPS = [3000, 60_000, -3000, -3_600_000];

  /** The clock is at `now` ms (since the first poll started): nothing of the new run goes out before E; exactly one poll goes out at E. */
  async function sendsExactlyAtE(r: Rig, now: number): Promise<void> {
    await r.tick(E - now - 1);
    expect(ids(r), `a poll went out before ${E} ms (monotonic), 1 ms early`).toEqual([RID]);
    await r.tick(1);
    expect(ids(r), `no poll of the new run at ${E} ms (monotonic)`).toEqual([RID, RID_B]);
    expect(r.attempts[1]).toEqual({ type: 'fetchly:poll', requestId: RID_B });
    expect(Object.keys(r.attempts[1] as object).sort()).toEqual(['requestId', 'type']);
    expect(r.finals).toEqual([]);
    expect(r.loop.running).toBe(true);
    expect(r.state.maxInFlight).toBe(1);
    expect(r.state.teardowns).toBe(0);
  }

  const POINTS = [
    'before the settle (the old send is outstanding)',
    'right after the settle',
    'between the settle and the replacement',
    'at the replacement, just before the new track (the finding)',
    'at the replacement, just after the new track (the new run waits for E)',
    'while the new run waits for E (at 1 000 ms)',
  ] as const;
  type Point = (typeof POINTS)[number];

  /** Plays the finding with the wall clock stepped by `step` ms at `point`; returns the time (ms since the first poll started) it ends at. */
  async function play(r: Rig, point: Point, step: number): Promise<number> {
    const wall = (): void => r.clock.skew({ wall: step });
    await r.start();
    if (point === POINTS[0]) {
      await r.tick(20);
      wall();
      await r.tick(SETTLE - 20);
    } else {
      await r.tick(SETTLE);
    }
    await r.reply(0, PENDING);
    if (point === POINTS[1]) wall();
    if (point === POINTS[2]) {
      await r.tick(70);
      wall();
      await r.tick(80);
    } else {
      await r.tick(150);
    }
    if (point === POINTS[3]) wall();
    await r.start(RID_B);
    expect(ids(r), 'the new run sent at once, before E').toEqual([RID]);
    expect(r.loop.running).toBe(true);
    if (point === POINTS[4]) wall();
    if (point === POINTS[5]) {
      await r.tick(800);
      expect(ids(r)).toEqual([RID]);
      wall();
      return 1000;
    }
    return 200;
  }

  it.each(POINTS.flatMap((p) => STEPS.map((s): [Point, number] => [p, s])))(
    '%s, the wall clock steps by %s ms: the new run\'s first poll still goes out at monotonic settle + 2 000 ms, not before and not after',
    async (point, step) => {
      const r = rig();
      const now = await play(r, point, step);
      await sendsExactlyAtE(r, now);
    },
  );

  it.each(STEPS)('control: a step of %s ms while a run waits for the OUTSTANDING send (R2): it polls exactly 2 000 ms after that send settles', async (step) => {
    const r = rig();
    await r.start();
    await r.tick(10);
    await r.start(RID_B);
    expect(ids(r)).toEqual([RID]);
    await r.tick(10);
    r.clock.skew({ wall: step });
    await r.tick(30);
    await r.reply(0, PENDING);
    await sendsExactlyAtE(r, SETTLE);
  });

  // E has long passed on the monotonic clock: the poll goes out at once, whatever the wall clock did (a backward step must not delay it).
  it.each(STEPS)('the replacement comes 2 950 ms after the settle (E passed) and the wall clock stepped by %s ms: the poll goes out at once', async (step) => {
    const r = rig();
    await r.start();
    await r.tick(SETTLE);
    await r.reply(0, done('opened'));
    await r.tick(3000 - SETTLE);
    r.clock.skew({ wall: step });
    await r.start(RID_B);
    expect(ids(r), 'a backward wall-clock step delayed a poll whose earliest send time had passed').toEqual([RID, RID_B]);
    expect(r.attempts[1]).toEqual({ type: 'fetchly:poll', requestId: RID_B });
  });

  // The boundary: 1 999 ms after the settle the poll waits exactly 1 ms, however the wall clock stepped.
  it.each(STEPS)('the replacement comes 1 999 ms after the settle and the wall clock stepped by %s ms: it waits exactly 1 ms', async (step) => {
    const r = rig();
    await r.start();
    await r.reply(0, done('opened'));
    await r.tick(1999);
    r.clock.skew({ wall: step });
    await r.start(RID_B);
    expect(ids(r), 'sent at once, 1 ms before E').toEqual([RID]);
    await r.tick(1);
    expect(ids(r)).toEqual([RID, RID_B]);
  });

  it('a wall clock that answers NaN does not matter: the first poll of the replacement still goes out exactly at monotonic settle + 2 000 ms', async () => {
    const r = rig({ wallNow: () => Number.NaN });
    await r.start();
    await r.tick(SETTLE);
    await r.reply(0, PENDING);
    await r.tick(150);
    await r.start(RID_B);
    expect(ids(r)).toEqual([RID]);
    await sendsExactlyAtE(r, 200);
  });

  it('the new run is an ordinary run after a wall-clock step: a pending reply is followed by the next poll 2 000 ms later, a done reply ends it', async () => {
    const r = rig();
    const now = await play(r, POINTS[3], 60_000);
    await sendsExactlyAtE(r, now);
    await r.reply(1, PENDING);
    await r.tick(GAP - 1);
    expect(r.sends).toHaveLength(2);
    await r.tick(1);
    expect(r.sends).toHaveLength(3);
    expect(r.sends[2]?.message).toEqual({ type: 'fetchly:poll', requestId: RID_B });
    await r.reply(2, done('opened'));
    expect(r.finals).toEqual([view('opened')]);
    expect(r.clock.pending()).toEqual([]);
  });

  it('the 120 000 ms wall-clock check is still the wall clock\'s (N16): a forward step of 120 000 ms ends the new run at its next gap tick, with nothing sent', async () => {
    const r = rig();
    await r.start();
    await r.reply(0, PENDING);
    await r.tick(GAP);
    await r.reply(1, PENDING);
    r.clock.skew({ wall: 120_000 });
    await r.tick(GAP);
    expect(r.finals).toEqual([view('stillWorking')]);
    expect(r.sends).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------------------------
// A3c amendment 1, AM1: the worker's { state: 'wait' } (a poll its X20 throttle refused). Not a failed poll, not a reset; it settles the send; the next poll goes out at E. See the header.
describe('the poll loop: a wait reply is not a failed poll and does not reset the counter; the next poll goes out 2 000 ms after it (AM1, X15, X20)', () => {
  const GAP = 2000;
  const WAIT = { state: 'wait' };
  type Rig = ReturnType<typeof rig>;
  const ids = (r: Rig): unknown[] => r.attempts.map((m) => (m as { requestId: string }).requestId);
  /** The pinned wall-clock steps (as in G1): a forward step under a gap, a forward step of a minute, and two backward steps. */
  const STEPS = [3000, 60_000, -3000, -3_600_000];

  type Step = 'app' | 'stale' | 'rej' | 'undef' | 'pending' | 'wait';
  const apply = async (r: Rig, i: number, step: Step): Promise<void> => {
    if (step === 'app') await r.reply(i, stop('appNotRunning'));
    else if (step === 'stale') await r.reply(i, stop('tryAgain'));
    else if (step === 'pending') await r.reply(i, PENDING);
    else if (step === 'wait') await r.reply(i, WAIT);
    else if (step === 'undef') await r.reply(i, undefined);
    else await r.fail(i, NO_PORT);
  };
  /** Plays the steps, each followed by the 2 000 ms gap; none may stop the run. Returns the rig with the poll after the last step outstanding (index steps.length). */
  const run = async (steps: Step[]): Promise<Rig> => {
    const r = rig();
    await r.start();
    for (let i = 0; i < steps.length; i += 1) {
      await apply(r, i, steps[i] as Step);
      expect(r.finals, `the run stopped at step ${i + 1} (${steps[i]})`).toEqual([]);
      await r.tick(GAP);
      expect(r.sends, `a poll 2 000 ms after step ${i + 1} (${steps[i]})`).toHaveLength(i + 2);
    }
    return r;
  };

  it('the next poll goes out exactly 2 000 ms after the wait REPLY, not after the send: a reply after 5 000 ms still waits 2 000 ms (1 999 ms is too early), again and again', async () => {
    const r = rig();
    await r.start();
    await r.tick(5000);
    expect(r.sends).toHaveLength(1);
    await r.reply(0, WAIT);
    expect(r.loop.running).toBe(true);
    expect(r.finals).toEqual([]);
    await r.tick(GAP - 1);
    expect(r.sends, '1 999 ms after a wait').toHaveLength(1);
    await r.tick(1);
    expect(r.sends).toHaveLength(2);
    expect(r.sends[1]?.message).toEqual({ type: 'fetchly:poll', requestId: RID });
    // And again, with the reply 700 ms after its send.
    await r.tick(700);
    await r.reply(1, WAIT);
    await r.tick(GAP - 1);
    expect(r.sends).toHaveLength(2);
    await r.tick(1);
    expect(r.sends).toHaveLength(3);
    expect(r.state.maxInFlight).toBe(1);
    expect(r.state.teardowns).toBe(0);
    expect(r.finals).toEqual([]);
  });

  it.each(STEPS)('a wall-clock step of %s ms during a wait gap moves nothing: the next poll still goes out exactly 2 000 ms (monotonic) after the wait', async (step) => {
    const r = rig();
    await r.start();
    await r.reply(0, WAIT);
    r.clock.skew({ wall: step });
    await r.tick(GAP - 1);
    expect(r.sends, `1 ms early, after a step of ${step} ms`).toHaveLength(1);
    await r.tick(1);
    expect(r.sends).toHaveLength(2);
    expect(r.finals).toEqual([]);
  });

  it('a forward wall-clock jump of 120 000 ms during a wait gap stops the run at the next tick with stillWorking, and nothing is sent; one ms less keeps going (N16)', async () => {
    const stopNow = rig();
    await stopNow.start();
    await stopNow.reply(0, WAIT);
    stopNow.clock.skew({ wall: 120_000 });
    await stopNow.tick(GAP);
    expect(stopNow.finals).toEqual([view('stillWorking')]);
    expect(stopNow.attempts).toHaveLength(1);
    expect(stopNow.loop.running).toBe(false);
    expect(stopNow.clock.pending()).toEqual([]);

    // At the next tick 2 000 ms of wall time have passed on their own, so a jump of 117 999 makes 119 999.
    const keep = rig();
    await keep.start();
    await keep.reply(0, WAIT);
    keep.clock.skew({ wall: 117_999 });
    await keep.tick(GAP);
    expect(keep.finals).toEqual([]);
    expect(keep.sends).toHaveLength(2);
  });

  it.each([
    [['app', 'app', 'app', 'wait'], 'app', 'appNotRunning'],
    [['app', 'app', 'wait', 'app'], 'app', 'appNotRunning'],
    [['wait', 'wait', 'wait', 'wait', 'wait', 'app', 'app', 'app'], 'app', 'appNotRunning'],
    [['rej', 'wait', 'undef', 'wait', 'stale', 'wait'], 'rej', 'tryAgain'],
    [['app', 'wait', 'stale', 'wait', 'rej', 'wait'], 'undef', 'tryAgain'],
    [['wait', 'app', 'wait', 'app', 'wait', 'app'], 'stale', 'tryAgain'],
  ] as [Step[], Step, string][])('%j: three failures are tolerated whatever waits come between, and the next failure (%s) stops the run with %s: a wait neither adds nor resets', async (steps, last, toast) => {
    const r = await run(steps);
    expect(r.finals, 'a wait was counted as a failure').toEqual([]);
    expect(r.loop.running).toBe(true);
    expect(r.sends).toHaveLength(steps.length + 1);
    await apply(r, steps.length, last);
    expect(r.finals, 'a wait reset the counter, or the fourth failure did not stop the run').toEqual([view(toast)]);
    expect(r.loop.running).toBe(false);
    expect(r.clock.pending()).toEqual([]);
    await r.tick(100_000);
    expect(r.attempts).toHaveLength(steps.length + 1);
  });

  it('fail, wait, pending: the pending resets the counter (three more failures are tolerated, the fourth stops); without the pending the same failures stop the run one failure sooner', async () => {
    const reset = await run(['app', 'wait', 'pending', 'app', 'app', 'app']);
    expect(reset.finals).toEqual([]);
    await reset.reply(6, stop('appNotRunning'));
    expect(reset.finals).toEqual([view('appNotRunning')]);
    const plain = await run(['app', 'wait', 'app', 'app']);
    expect(plain.finals).toEqual([]);
    await plain.reply(4, stop('appNotRunning'));
    expect(plain.finals).toEqual([view('appNotRunning')]);
  });

  it('a run of only wait replies ends at 120 000 ms with stillWorking: 60 polls, each answered wait, then the stop timer (119 999 ms still runs)', async () => {
    const r = rig();
    await r.start();
    for (let i = 0; i < 60; i += 1) {
      await r.reply(i, WAIT);
      if (i < 59) {
        await r.tick(GAP);
        expect(r.sends).toHaveLength(i + 2);
      }
    }
    // The 60th reply came at t = 118 000 ms.
    expect(r.finals).toEqual([]);
    await r.tick(1999);
    expect(r.finals).toEqual([]);
    expect(r.loop.running).toBe(true);
    await r.tick(1);
    expect(r.finals).toEqual([view('stillWorking')]);
    expect(r.loop.running).toBe(false);
    expect(r.sends).toHaveLength(60);
    expect(r.clock.pending()).toEqual([]);
    expect(r.state.teardowns).toBe(0);
  });

  it('a late wait after a stop changes nothing: no toast, no new poll, no timer (after the stop timer, and after pagehide)', async () => {
    const timed = rig();
    await timed.start();
    await timed.tick(120_000);
    expect(timed.finals).toEqual([view('stillWorking')]);
    await timed.reply(0, WAIT);
    // Right after the late wait, before any time passes: a wait on a dead run must not even arm a timer (it would fire later and do nothing, which hides it).
    expect(timed.clock.pending()).toEqual([]);
    await timed.tick(10_000);
    expect(timed.finals).toEqual([view('stillWorking')]);
    expect(timed.attempts).toHaveLength(1);
    expect(timed.clock.pending()).toEqual([]);
    expect(timed.loop.running).toBe(false);

    const hidden = rig();
    await hidden.start();
    hidden.loop.pagehide();
    await hidden.reply(0, WAIT);
    expect(hidden.clock.pending()).toEqual([]);
    await hidden.tick(200_000);
    expect(hidden.finals).toEqual([]);
    expect(hidden.attempts).toHaveLength(1);
    expect(hidden.state.teardowns).toBe(0);
    expect(hidden.clock.pending()).toEqual([]);
    expect(hidden.loop.running).toBe(false);
  });

  it.each([[300], [1999], [5000]])('a wait that settles the outstanding send of a REPLACED run %s ms after the new track is discarded: the waiting run polls exactly 2 000 ms after it (E), once, with its own counter untouched', async (after) => {
    const r = rig();
    await r.start();
    await r.tick(100);
    await r.start(RID_B);
    await r.tick(after);
    expect(ids(r)).toEqual([RID]);
    await r.reply(0, WAIT);
    expect(r.finals, 'the discarded wait ended the new run').toEqual([]);
    expect(r.state.teardowns).toBe(0);
    expect(r.loop.running).toBe(true);
    expect(ids(r), 'a poll at the settle').toEqual([RID]);
    await r.tick(GAP - 1);
    expect(ids(r), '1 ms before E').toEqual([RID]);
    await r.tick(1);
    expect(ids(r)).toEqual([RID, RID_B]);
    // Its own counter: three failed polls are tolerated and the fourth stops it (the discarded wait counted for nothing).
    for (let i = 1; i <= 3; i += 1) {
      await r.reply(i, stop('appNotRunning'));
      expect(r.finals, `its own failed poll ${i}`).toEqual([]);
      await r.tick(GAP);
      expect(r.sends).toHaveLength(i + 2);
    }
    await r.reply(4, stop('appNotRunning'));
    expect(r.finals, 'its own fourth failed poll').toEqual([view('appNotRunning')]);
    expect(r.state.maxInFlight).toBe(1);
  });

  it('E is kept across runs after a wait too (F1): a replacement 500 ms after a wait polls exactly 2 000 ms after that wait', async () => {
    const r = rig();
    await r.start();
    await r.reply(0, WAIT);
    await r.tick(500);
    await r.start(RID_B);
    expect(ids(r), 'the replacement sent at once, 500 ms after a wait').toEqual([RID]);
    expect(r.loop.running).toBe(true);
    await r.tick(GAP - 500 - 1);
    expect(ids(r), '1 ms before E').toEqual([RID]);
    await r.tick(1);
    expect(ids(r)).toEqual([RID, RID_B]);
    expect(r.attempts[1]).toEqual({ type: 'fetchly:poll', requestId: RID_B });
    expect(r.state.maxInFlight).toBe(1);
    expect(r.finals).toEqual([]);
  });

  it.each([
    ['an extra key', { state: 'wait', x: 1 }],
    ['an extra key that is undefined', { state: 'wait', x: undefined }],
    ['a toast key', { state: 'wait', toast: 'busy' }],
    ['the keys of done', { state: 'wait', outcome: 'opened', message: '' }],
    ['a requestId', { state: 'wait', requestId: RID }],
    ['two extra keys', { state: 'wait', a: 1, b: 2 }],
  ] as [string, unknown][])('{ state: "wait" } with %s is an unknown reply: the run ends with mismatch and nothing is polled again', async (_n, reply) => {
    const r = rig();
    await r.start();
    await r.reply(0, reply);
    expect(r.finals).toEqual([view('mismatch')]);
    expect(r.loop.running).toBe(false);
    expect(r.clock.pending()).toEqual([]);
    await r.tick(10_000);
    expect(r.attempts).toHaveLength(1);
  });

  // Each value is wrapped in its own row: it.each would spread the array ['wait'] into arguments, and the case would send the exact valid reply.
  it.each((['WAIT', 'Wait', ' wait', 'wait ', 'waiting', 'wait\u0000', ['wait'], 1, null, true] as unknown[]).map((v) => [v]))('a reply whose state is %j (not exactly the string "wait") is an unknown reply: mismatch', async (state) => {
    const r = rig();
    await r.start();
    await r.reply(0, { state });
    expect(r.finals).toEqual([view('mismatch')]);
    expect(r.loop.running).toBe(false);
  });

  it('AM1 changes neither pending nor done: both keep their non-strict parsing (an extra key is still accepted)', async () => {
    const p = rig();
    await p.start();
    await p.reply(0, { state: 'pending', x: 1 });
    expect(p.finals).toEqual([]);
    await p.tick(GAP);
    expect(p.sends).toHaveLength(2);
    const d = rig();
    await d.start();
    await d.reply(0, { state: 'done', outcome: 'opened', message: '', x: 1 });
    expect(d.finals).toEqual([view('opened')]);
  });
});

// ---------------------------------------------------------------------------------------------
// A3c fix loop 2, F2 (BLOCKING): frame 0 acknowledges only what it actually did.
describe('ackFor: frame 0 answers { shown: true } only when it showed the toast or started tracking (F2, R3)', () => {
  it("'shown' (the toast is on screen) and 'tracking' (the poll loop started) are answered with { shown: true }", () => {
    expect(ackFor('shown')).toEqual({ shown: true });
    expect(ackFor('tracking')).toEqual({ shown: true });
  });

  it("'failed' (the toast host or its sheet could not be built: nothing is on screen) is not answered at all", () => {
    expect(ackFor('failed')).toBeUndefined();
  });

  it.each([
    undefined,
    null,
    true,
    false,
    0,
    1,
    NaN,
    '',
    'ok',
    'Shown',
    'SHOWN',
    ' shown',
    'shown ',
    'Tracking',
    'tracking\n',
    'FAILED',
    'failed ',
    'toString',
    'constructor',
    '__proto__',
    'hasOwnProperty',
    {},
    { shown: true },
    ['shown'],
    new String('shown'),
  ] as unknown[])('fails closed: the input %j is not answered (only the exact strings shown and tracking are)', (handled) => {
    expect(ackFor(handled as never)).toBeUndefined();
  });

  it('the answer is a plain object with the one own key shown: true, and a click takes it for shown (the two sides agree)', () => {
    for (const handled of ['shown', 'tracking'] as const) {
      const a = ackFor(handled);
      expect(Object.getPrototypeOf(a)).toBe(Object.prototype);
      expect(Reflect.ownKeys(a as object)).toEqual(['shown']);
      expect((a as { shown: unknown }).shown).toBe(true);
      expect(clickReply(a)).toBe('shown');
    }
  });

  it('what is not answered is what a click would not take for shown either', () => {
    expect(clickReply(ackFor('failed'))).toBe('failed');
  });
});

// ---------------------------------------------------------------------------------------------
// A3c fix loop 2, NB-4: the busy state of the button belongs to one click.
describe('createClickGate: the busy state belongs to one click, so a late reply of an earlier click cannot clear a newer click\'s timer (NB-4, X10)', () => {
  const SHOWN = { shown: true };
  type Gate = ReturnType<typeof createClickGate>;
  type Token = NonNullable<ReturnType<Gate['begin']>>;

  function gateRig() {
    const clock = new FakeClock();
    /** Every onBusy call, in order: true when a click starts, false when it is released. */
    const busy: boolean[] = [];
    const gate = createClickGate({ setTimer: clock.setTimer, clearTimer: clock.clearTimer, onBusy: (b: boolean) => busy.push(b) });
    const begin = (): Token => {
      const t = gate.begin();
      if (t === null) throw new Error('begin() gave null while the gate should be idle');
      return t;
    };
    return { clock, busy, gate, begin };
  }

  it('begin() on an idle gate starts a click: busy, onBusy(true) once, one timer of 5 000 ms, a token', () => {
    const g = gateRig();
    expect(g.gate.busy).toBe(false);
    const t = g.gate.begin();
    expect(t).not.toBeNull();
    expect(g.busy).toEqual([true]);
    expect(g.gate.busy).toBe(true);
    expect(g.clock.pending()).toEqual([5000]);
  });

  it('a click nobody answers is released by itself after exactly 5 000 ms (4 999 ms: still busy), once', () => {
    const g = gateRig();
    g.begin();
    g.clock.advance(4999);
    expect(g.busy).toEqual([true]);
    expect(g.gate.busy).toBe(true);
    g.clock.advance(1);
    expect(g.busy).toEqual([true, false]);
    expect(g.gate.busy).toBe(false);
    expect(g.clock.pending()).toEqual([]);
    g.clock.advance(60_000);
    expect(g.busy).toEqual([true, false]);
  });

  it('a reply { shown: true } for the current click releases it at once and cancels its timer: no second release later', () => {
    const g = gateRig();
    const t = g.begin();
    g.clock.advance(100);
    g.gate.settle(t, SHOWN);
    expect(g.busy).toEqual([true, false]);
    expect(g.gate.busy).toBe(false);
    expect(g.clock.pending()).toEqual([]);
    g.clock.advance(60_000);
    expect(g.busy).toEqual([true, false]);
  });

  it.each([
    undefined,
    null,
    true,
    1,
    'shown',
    [],
    {},
    { shown: false },
    { shown: 1 },
    { shown: 'true' },
    { shown: true, extra: 1 },
    { Shown: true },
    ['shown'],
    [true],
  ] as unknown[])('a reply of %j for the current click leaves it busy, its timer running, and the 5 s fallback releases it', (reply) => {
    const g = gateRig();
    const t = g.begin();
    g.clock.advance(1000);
    g.gate.settle(t, reply);
    expect(g.busy).toEqual([true]);
    expect(g.gate.busy).toBe(true);
    expect(g.clock.pending()).toEqual([4000]);
    g.clock.advance(4000);
    expect(g.busy).toEqual([true, false]);
  });

  it('settle releases exactly the replies that clickReply calls shown (the gate and clickReply cannot disagree)', () => {
    const replies: unknown[] = [SHOWN, { shown: true, x: 1 }, { shown: false }, undefined, null, [], 'shown', { shown: 1 }, Object.create({ shown: true }) as unknown, { shown: undefined }];
    for (const reply of replies) {
      const g = gateRig();
      g.gate.settle(g.begin(), reply);
      expect(g.gate.busy, JSON.stringify(reply)).toBe(clickReply(reply) !== 'shown');
    }
  });

  it('begin() while busy gives null and changes nothing: no onBusy call, no new timer, the 5 000 ms of the current click are not moved', () => {
    const g = gateRig();
    const t = g.begin();
    g.clock.advance(3000);
    expect(g.gate.begin()).toBeNull();
    expect(g.gate.begin()).toBeNull();
    expect(g.busy).toEqual([true]);
    expect(g.clock.pending()).toEqual([2000]);
    g.clock.advance(1999);
    expect(g.gate.busy).toBe(true);
    g.clock.advance(1);
    expect(g.busy).toEqual([true, false]);
    // The click of the first begin() is the one that was released: its token is now stale.
    g.gate.settle(t, SHOWN);
    expect(g.busy).toEqual([true, false]);
  });

  it('every click gets a token of its own: two clicks, released, give two different tokens', () => {
    const g = gateRig();
    const t1 = g.begin();
    g.gate.settle(t1, SHOWN);
    const t2 = g.begin();
    g.gate.settle(t2, SHOWN);
    const t3 = g.begin();
    expect(t2).not.toBe(t1);
    expect(t3).not.toBe(t2);
    expect(t3).not.toBe(t1);
  });

  it('NB-4, the finding: two clicks in one frame, the first reply delayed past 5 s. The first reply is ignored, and the second click\'s timer still runs', () => {
    const g = gateRig();
    const t1 = g.begin(); // 0 ms
    g.clock.advance(5000); // the fallback released click 1
    expect(g.busy).toEqual([true, false]);
    g.clock.advance(1000); // 6 000 ms: the user clicks again
    const t2 = g.begin();
    expect(g.busy).toEqual([true, false, true]);
    expect(g.clock.pending()).toEqual([5000]);
    g.clock.advance(1000); // 7 000 ms: the late reply of click 1
    g.gate.settle(t1, SHOWN);
    expect(g.busy, 'the late reply of click 1 released click 2').toEqual([true, false, true]);
    expect(g.gate.busy).toBe(true);
    expect(g.clock.pending(), 'the late reply cleared the timer of click 2').toEqual([4000]);
    g.clock.advance(3999); // 10 999 ms
    expect(g.gate.busy).toBe(true);
    expect(g.busy).toEqual([true, false, true]);
    g.clock.advance(1); // 11 000 ms: click 2's own timer
    expect(g.busy).toEqual([true, false, true, false]);
    expect(g.gate.busy).toBe(false);
    // And click 2's own reply, had it come, would have been accepted.
    expect(t2).not.toBe(t1);
  });

  it('the late reply of the first click that is NOT a shown reply (no answer) changes nothing either', () => {
    const g = gateRig();
    const t1 = g.begin();
    g.clock.advance(6000);
    g.begin();
    g.clock.advance(500);
    g.gate.settle(t1, undefined);
    g.gate.settle(t1, SHOWN);
    expect(g.busy).toEqual([true, false, true]);
    expect(g.clock.pending()).toEqual([4500]);
  });

  it('a reply of the SECOND click, after the first click\'s late reply, still releases the second click at once', () => {
    const g = gateRig();
    const t1 = g.begin();
    g.clock.advance(6000);
    const t2 = g.begin();
    g.gate.settle(t1, SHOWN);
    g.clock.advance(300);
    g.gate.settle(t2, SHOWN);
    expect(g.busy).toEqual([true, false, true, false]);
    expect(g.clock.pending()).toEqual([]);
  });

  it('a repeated reply of a click that already released the gate is ignored: it does not release the next click', () => {
    const g = gateRig();
    const t1 = g.begin();
    g.clock.advance(1000);
    g.gate.settle(t1, SHOWN);
    g.clock.advance(1000);
    g.begin();
    g.clock.advance(1000);
    g.gate.settle(t1, SHOWN);
    expect(g.busy).toEqual([true, false, true]);
    expect(g.gate.busy).toBe(true);
    expect(g.clock.pending()).toEqual([4000]);
  });

  it.each([undefined, null, NaN, -1, 12_345, 'abc', {}, [], true] as unknown[])('a value that never came from begin() (%j) settles nothing, whatever the reply', (junk) => {
    const g = gateRig();
    g.begin();
    g.clock.advance(100);
    g.gate.settle(junk as never, SHOWN);
    g.gate.expire(junk as never);
    expect(g.busy).toEqual([true]);
    expect(g.gate.busy).toBe(true);
    expect(g.clock.pending()).toEqual([4900]);
  });

  it('expire(token) of the current click releases it once and leaves no timer of that click behind; a second expire does nothing', () => {
    const g = gateRig();
    const t = g.begin();
    g.clock.advance(2000);
    g.gate.expire(t);
    expect(g.busy).toEqual([true, false]);
    expect(g.gate.busy).toBe(false);
    expect(g.clock.pending()).toEqual([]);
    g.gate.expire(t);
    g.clock.advance(60_000);
    expect(g.busy).toEqual([true, false]);
  });

  it('expire of an earlier click\'s token does nothing to a newer click, and the earlier click\'s timer cannot release it either', () => {
    const g = gateRig();
    const t1 = g.begin();
    g.clock.advance(1000);
    g.gate.expire(t1);
    g.clock.advance(500);
    const t2 = g.begin(); // 1 500 ms; its timer ends at 6 500 ms
    g.gate.expire(t1);
    expect(g.busy).toEqual([true, false, true]);
    g.clock.advance(4999); // 6 499 ms: the first click's timer would have fired at 5 000 ms
    expect(g.gate.busy).toBe(true);
    expect(g.busy).toEqual([true, false, true]);
    g.clock.advance(1);
    expect(g.busy).toEqual([true, false, true, false]);
    g.gate.expire(t2);
    expect(g.busy).toEqual([true, false, true, false]);
  });

  it('a click released by its own reply is idle at once: the next begin() starts a click with a fresh 5 000 ms', () => {
    const g = gateRig();
    g.gate.settle(g.begin(), SHOWN);
    g.clock.advance(3000);
    g.begin();
    expect(g.busy).toEqual([true, false, true]);
    expect(g.clock.pending()).toEqual([5000]);
    g.clock.advance(4999);
    expect(g.gate.busy).toBe(true);
    g.clock.advance(1);
    expect(g.gate.busy).toBe(false);
  });

  it('a click released by the 5 s fallback is idle: the next begin() works, and the late reply of the released click is ignored', () => {
    const g = gateRig();
    const t1 = g.begin();
    g.clock.advance(5000);
    const t2 = g.begin();
    expect(t2).not.toBeNull();
    g.gate.settle(t1, SHOWN);
    expect(g.gate.busy).toBe(true);
    expect(g.busy).toEqual([true, false, true]);
  });

  it('two gates are independent (each has its own busy state and timers)', () => {
    const a = gateRig();
    const b = gateRig();
    a.begin();
    expect(b.gate.busy).toBe(false);
    expect(b.busy).toEqual([]);
    expect(b.clock.pending()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('the toast state (X16)', () => {
  function toastRig() {
    const clock = new FakeClock();
    const changes: (ToastView | null)[] = [];
    const t = createToastState({ setTimer: clock.setTimer, clearTimer: clock.clearTimer, onChange: (v) => changes.push(v) });
    return { clock, changes, t };
  }
  const working = view('working', { final: false });

  it('shows a view at once and keeps it as current', () => {
    const { t, changes } = toastRig();
    expect(t.current).toBeNull();
    t.show(view('opened'));
    expect(changes).toEqual([view('opened')]);
    expect(t.current).toEqual(view('opened'));
  });

  it('a final toast hides after 8 000 ms: 7 999 ms still shows it', () => {
    const { t, changes, clock } = toastRig();
    t.show(view('opened'));
    clock.advance(7999);
    expect(t.current).toEqual(view('opened'));
    expect(changes).toEqual([view('opened')]);
    clock.advance(1);
    expect(t.current).toBeNull();
    expect(changes).toEqual([view('opened'), null]);
    clock.advance(100_000);
    expect(changes).toHaveLength(2);
    expect(clock.pending()).toEqual([]);
  });

  it('a toast that is not final never hides by itself', () => {
    const { t, changes, clock } = toastRig();
    t.show(working);
    clock.advance(500_000);
    expect(t.current).toEqual(working);
    expect(changes).toEqual([working]);
    expect(clock.pending()).toEqual([]);
  });

  it('a final toast replacing a progress toast starts its own 8 000 ms', () => {
    const { t, clock } = toastRig();
    t.show(working);
    clock.advance(60_000);
    t.show(view('opened'));
    clock.advance(7999);
    expect(t.current).toEqual(view('opened'));
    clock.advance(1);
    expect(t.current).toBeNull();
  });

  it('a new final toast re-arms the timer: the first one does not hide the second early', () => {
    const { t, clock } = toastRig();
    t.show(view('opened'));
    clock.advance(5000);
    t.show(view('busy'));
    clock.advance(7999);
    expect(t.current).toEqual(view('busy'));
    clock.advance(1);
    expect(t.current).toBeNull();
  });

  it('a progress toast after a final one cancels its hide', () => {
    const { t, changes, clock } = toastRig();
    t.show(view('opened'));
    clock.advance(3000);
    t.show(working);
    clock.advance(100_000);
    expect(t.current).toEqual(working);
    expect(changes).toEqual([view('opened'), working]);
  });

  it('close hides at once and clears the timer: no second hide later', () => {
    const { t, changes, clock } = toastRig();
    t.show(view('opened'));
    clock.advance(1000);
    t.close();
    expect(t.current).toBeNull();
    expect(changes).toEqual([view('opened'), null]);
    expect(clock.pending()).toEqual([]);
    clock.advance(100_000);
    expect(changes).toHaveLength(2);
  });

  it('close with nothing shown does nothing; showing again after a hide gets a fresh 8 000 ms', () => {
    const { t, changes, clock } = toastRig();
    t.close();
    expect(changes).toEqual([]);
    t.show(view('opened'));
    clock.advance(8000);
    t.show(view('busy'));
    clock.advance(7999);
    expect(t.current).toEqual(view('busy'));
    clock.advance(1);
    expect(t.current).toBeNull();
  });

  it('close of a progress toast hides it too', () => {
    const { t, changes } = toastRig();
    t.show(working);
    t.close();
    expect(changes).toEqual([working, null]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('chooseVideo (X10)', () => {
  const VIEW = { width: 1280, height: 720 };
  const at = (width: number, height: number, left = 10, top = 10): { left: number; top: number; width: number; height: number } => ({ left, top, width, height });

  it('200 by 120 qualifies', () => {
    expect(chooseVideo([at(200, 120)], VIEW)).toBe(0);
  });

  it('199 by 120 and 200 by 119 do not; neither does anything smaller', () => {
    expect(chooseVideo([at(199, 120)], VIEW)).toBeNull();
    expect(chooseVideo([at(200, 119)], VIEW)).toBeNull();
    expect(chooseVideo([at(199, 119)], VIEW)).toBeNull();
    expect(chooseVideo([at(1000, 119)], VIEW)).toBeNull();
    expect(chooseVideo([at(199, 1000)], VIEW)).toBeNull();
    expect(chooseVideo([at(0, 0)], VIEW)).toBeNull();
  });

  it('201 by 121 qualifies (both sides of both numbers)', () => {
    expect(chooseVideo([at(201, 120)], VIEW)).toBe(0);
    expect(chooseVideo([at(200, 121)], VIEW)).toBe(0);
    expect(chooseVideo([at(201, 121)], VIEW)).toBe(0);
  });

  it('no boxes, or none that qualify, gives null', () => {
    expect(chooseVideo([], VIEW)).toBeNull();
    expect(chooseVideo([at(100, 100), at(150, 50)], VIEW)).toBeNull();
  });

  it('the largest qualifying box wins, wherever it is in the list', () => {
    expect(chooseVideo([at(300, 200), at(640, 360), at(400, 300)], VIEW)).toBe(1);
    expect(chooseVideo([at(640, 360), at(300, 200)], VIEW)).toBe(0);
    expect(chooseVideo([at(300, 200), at(400, 300), at(640, 360)], VIEW)).toBe(2);
  });

  it('largest means largest area: a wide strip loses to a taller box of more area', () => {
    // 1000 x 200 = 200 000 units of area, 600 x 400 = 240 000: the second is larger although the first is wider.
    expect(chooseVideo([at(1000, 200), at(600, 400)], VIEW)).toBe(1);
    expect(chooseVideo([at(600, 400), at(1000, 200)], VIEW)).toBe(0);
  });

  it('a box that is too small never beats one that qualifies, and a qualifying box beats a bigger one that is outside the viewport', () => {
    expect(chooseVideo([at(199, 5000), at(200, 120)], VIEW)).toBe(1);
    expect(chooseVideo([at(900, 500, 2000, 10), at(200, 120)], VIEW)).toBe(1);
  });

  it('a box that fills the viewport exactly is inside it', () => {
    expect(chooseVideo([{ left: 0, top: 0, width: 1280, height: 720 }], VIEW)).toBe(0);
  });

  it.each([
    ['below the viewport', { left: 100, top: 800, width: 400, height: 300 }],
    ['above the viewport', { left: 100, top: -500, width: 400, height: 300 }],
    ['to the right of the viewport', { left: 1400, top: 100, width: 400, height: 300 }],
    ['to the left of the viewport', { left: -600, top: 100, width: 400, height: 300 }],
  ])('a box %s does not qualify', (_n, box) => {
    expect(chooseVideo([box], VIEW)).toBeNull();
  });

  it.each([
    ['a NaN width', { left: 0, top: 0, width: Number.NaN, height: 300 }],
    ['a NaN height', { left: 0, top: 0, width: 300, height: Number.NaN }],
    ['a NaN left', { left: Number.NaN, top: 0, width: 300, height: 300 }],
    ['a NaN top', { left: 0, top: Number.NaN, width: 300, height: 300 }],
    ['a negative width', { left: 0, top: 0, width: -300, height: 300 }],
    ['a negative height', { left: 0, top: 0, width: 300, height: -300 }],
  ])('a box with %s does not qualify', (_n, box) => {
    expect(chooseVideo([box], VIEW)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe('buttonPlace (X10, NB-d): inside the visible part of the video and the viewport, or hidden', () => {
  const VP = { width: 1280, height: 720 };
  const BTN = { width: 100, height: 30 };
  const INSET = 8;
  type Dir = 'ltr' | 'rtl';
  const place = (box: { left: number; top: number; width: number; height: number }, dir: Dir = 'ltr', btn = BTN, vp = VP) => buttonPlace(box, vp, btn, dir);
  /** A box 640 by 360 whose visible part, cut to the viewport, is the strip described. */
  const stripLeft = (visible: number) => ({ left: visible - 640, top: 100, width: 640, height: 360 });
  const stripRight = (visible: number) => ({ left: VP.width - visible, top: 100, width: 640, height: 360 });
  const stripTop = (visible: number) => ({ left: 100, top: visible - 360, width: 640, height: 360 });
  const stripBottom = (visible: number) => ({ left: 100, top: VP.height - visible, width: 640, height: 360 });
  const NEED_W = BTN.width + INSET; // 108
  const NEED_H = BTN.height + INSET; // 38

  describe('a video fully in view', () => {
    const box = { left: 100, top: 100, width: 640, height: 360 };
    it('ltr: 8 px inside the top right corner (the inline end)', () => {
      expect(place(box, 'ltr')).toEqual({ left: 100 + 640 - INSET - BTN.width, top: 100 + INSET });
      expect(place(box, 'ltr')).toEqual({ left: 632, top: 108 });
    });
    it('rtl: 8 px inside the top left corner (the inline end is the left)', () => {
      expect(place(box, 'rtl')).toEqual({ left: 100 + INSET, top: 100 + INSET });
      expect(place(box, 'rtl')).toEqual({ left: 108, top: 108 });
    });
    it('a box that is the viewport itself: the corner of the viewport, 8 px in', () => {
      const all = { left: 0, top: 0, width: VP.width, height: VP.height };
      expect(place(all, 'ltr')).toEqual({ left: 1172, top: 8 });
      expect(place(all, 'rtl')).toEqual({ left: 8, top: 8 });
    });
    it('the size of the button moves the ltr corner and not the rtl one', () => {
      expect(place(box, 'ltr', { width: 140, height: 36 })).toEqual({ left: 100 + 640 - INSET - 140, top: 108 });
      expect(place(box, 'rtl', { width: 140, height: 36 })).toEqual({ left: 108, top: 108 });
    });
    it('the function does not round (content.ts rounds what it writes): fractional inputs give the exact fractional corner', () => {
      // Every value is a multiple of 0.25, so the arithmetic is exact in binary and the expected numbers are exact.
      const frac = { left: 10.5, top: 20.25, width: 300.5, height: 200.75 };
      const btn = { width: 80.5, height: 30.25 };
      expect(place(frac, 'ltr', btn)).toEqual({ left: 10.5 + 300.5 - 8 - 80.5, top: 20.25 + 8 });
      expect(place(frac, 'ltr', btn)).toEqual({ left: 222.5, top: 28.25 });
      expect(place(frac, 'rtl', btn)).toEqual({ left: 18.5, top: 28.25 });
      // The viewport's own fractional edge (a zoomed page) is used as it is, too.
      const cut = place({ left: 900.25, top: 10.75, width: 640, height: 360 }, 'ltr', btn, { width: 1280.5, height: 720.5 });
      expect(cut).toEqual({ left: 1280.5 - 8 - 80.5, top: 10.75 + 8 });
      expect(cut).toEqual({ left: 1192, top: 18.75 });
    });
  });

  describe('a video partly in view: the button follows the VISIBLE part, never the part outside the viewport', () => {
    it('cut by the left edge', () => {
      const box = { left: -300, top: 100, width: 640, height: 360 };
      expect(place(box, 'ltr')).toEqual({ left: 340 - INSET - BTN.width, top: 108 });
      expect(place(box, 'rtl')).toEqual({ left: 0 + INSET, top: 108 });
    });
    it('cut by the right edge', () => {
      const box = { left: 900, top: 100, width: 640, height: 360 };
      expect(place(box, 'ltr')).toEqual({ left: 1280 - INSET - BTN.width, top: 108 });
      expect(place(box, 'rtl')).toEqual({ left: 900 + INSET, top: 108 });
    });
    it('cut by the top edge: 8 px below the top of the viewport, not above it', () => {
      const box = { left: 100, top: -50, width: 640, height: 400 };
      expect(place(box, 'ltr')).toEqual({ left: 632, top: INSET });
      expect(place(box, 'rtl')).toEqual({ left: 108, top: INSET });
    });
    it('cut by the bottom edge', () => {
      const box = { left: 100, top: 600, width: 640, height: 400 };
      expect(place(box, 'ltr')).toEqual({ left: 632, top: 600 + INSET });
      expect(place(box, 'rtl')).toEqual({ left: 108, top: 600 + INSET });
    });
    it('a video larger than the viewport on every side: the corner of the viewport', () => {
      const box = { left: -100, top: -100, width: 2000, height: 2000 };
      expect(place(box, 'ltr')).toEqual({ left: 1172, top: 8 });
      expect(place(box, 'rtl')).toEqual({ left: 8, top: 8 });
    });
  });

  describe('a narrow strip on the LEFT: 107 is null, 108 fits exactly, 109 fits with one to spare', () => {
    it('ltr', () => {
      expect(place(stripLeft(NEED_W - 1), 'ltr')).toBeNull();
      expect(place(stripLeft(NEED_W), 'ltr')).toEqual({ left: 0, top: 108 });
      expect(place(stripLeft(NEED_W + 1), 'ltr')).toEqual({ left: 1, top: 108 });
    });
    it('rtl', () => {
      expect(place(stripLeft(NEED_W - 1), 'rtl')).toBeNull();
      expect(place(stripLeft(NEED_W), 'rtl')).toEqual({ left: INSET, top: 108 });
      expect(place(stripLeft(NEED_W + 1), 'rtl')).toEqual({ left: INSET, top: 108 });
    });
    it('a strip of 0 or 1 unit, or none, is null', () => {
      for (const visible of [-50, 0, 1, 8]) for (const dir of ['ltr', 'rtl'] as const) expect(place(stripLeft(visible), dir), `${visible} ${dir}`).toBeNull();
    });
  });

  describe('a narrow strip on the RIGHT', () => {
    it('ltr', () => {
      expect(place(stripRight(NEED_W - 1), 'ltr')).toBeNull();
      expect(place(stripRight(NEED_W), 'ltr')).toEqual({ left: 1280 - INSET - BTN.width, top: 108 });
      expect(place(stripRight(NEED_W + 1), 'ltr')).toEqual({ left: 1280 - INSET - BTN.width, top: 108 });
    });
    it('rtl: an exact fit ends at the edge of the viewport', () => {
      expect(place(stripRight(NEED_W - 1), 'rtl')).toBeNull();
      expect(place(stripRight(NEED_W), 'rtl')).toEqual({ left: 1280 - NEED_W + INSET, top: 108 });
      expect(place(stripRight(NEED_W + 1), 'rtl')).toEqual({ left: 1280 - NEED_W - 1 + INSET, top: 108 });
      const exact = place(stripRight(NEED_W), 'rtl');
      expect((exact?.left ?? 0) + BTN.width).toBe(VP.width);
    });
    it('a strip of 0 or 1 unit, or none, is null', () => {
      for (const visible of [-50, 0, 1, 8]) for (const dir of ['ltr', 'rtl'] as const) expect(place(stripRight(visible), dir), `${visible} ${dir}`).toBeNull();
    });
  });

  describe('a narrow strip at the TOP: 37 is null, 38 fits exactly, 39 fits with one to spare', () => {
    it.each(['ltr', 'rtl'] as const)('%s', (dir) => {
      const left = dir === 'ltr' ? 632 : 108;
      expect(place(stripTop(NEED_H - 1), dir)).toBeNull();
      expect(place(stripTop(NEED_H), dir)).toEqual({ left, top: INSET });
      expect(place(stripTop(NEED_H + 1), dir)).toEqual({ left, top: INSET });
      expect(place(stripTop(0), dir)).toBeNull();
      expect(place(stripTop(INSET), dir)).toBeNull();
    });
  });

  describe('a narrow strip at the BOTTOM', () => {
    it.each(['ltr', 'rtl'] as const)('%s', (dir) => {
      const left = dir === 'ltr' ? 632 : 108;
      expect(place(stripBottom(NEED_H - 1), dir)).toBeNull();
      expect(place(stripBottom(NEED_H), dir)).toEqual({ left, top: VP.height - NEED_H + INSET });
      expect(place(stripBottom(NEED_H + 1), dir)).toEqual({ left, top: VP.height - NEED_H - 1 + INSET });
      expect(place(stripBottom(0), dir)).toBeNull();
      const exact = place(stripBottom(NEED_H), dir);
      expect((exact?.top ?? 0) + BTN.height).toBe(VP.height);
    });
  });

  describe('the strip is measured on BOTH axes: a corner strip needs room in width and in height', () => {
    it('wide enough and too short, or tall enough and too narrow, is null; both exact fits', () => {
      const corner = (w: number, h: number) => ({ left: VP.width - w, top: VP.height - h, width: 640, height: 360 });
      for (const dir of ['ltr', 'rtl'] as const) {
        expect(place(corner(NEED_W, NEED_H - 1), dir), dir).toBeNull();
        expect(place(corner(NEED_W - 1, NEED_H), dir), dir).toBeNull();
        expect(place(corner(NEED_W, NEED_H), dir), dir).not.toBeNull();
      }
    });
  });

  describe('a video that is not in view at all', () => {
    it.each([
      ['to the left of the viewport', { left: -700, top: 100, width: 640, height: 360 }],
      ['touching the left edge from outside (nothing of it is in view)', { left: -640, top: 100, width: 640, height: 360 }],
      ['to the right of the viewport', { left: 1280, top: 100, width: 640, height: 360 }],
      ['above the viewport', { left: 100, top: -360, width: 640, height: 360 }],
      ['below the viewport', { left: 100, top: 720, width: 640, height: 360 }],
      ['far away', { left: 5000, top: 5000, width: 640, height: 360 }],
    ])('%s: null', (_n, box) => {
      for (const dir of ['ltr', 'rtl'] as const) expect(place(box, dir), dir).toBeNull();
    });
  });

  describe('numbers that are not numbers, or not sizes: unknown is null, never a position', () => {
    const good = { left: 100, top: 100, width: 640, height: 360 };
    it.each([
      ['left NaN', { ...good, left: Number.NaN }],
      ['top NaN', { ...good, top: Number.NaN }],
      ['width NaN', { ...good, width: Number.NaN }],
      ['height NaN', { ...good, height: Number.NaN }],
      ['left Infinity', { ...good, left: Number.POSITIVE_INFINITY }],
      ['left -Infinity', { ...good, left: Number.NEGATIVE_INFINITY }],
      ['top Infinity', { ...good, top: Number.POSITIVE_INFINITY }],
      ['width Infinity', { ...good, width: Number.POSITIVE_INFINITY }],
      ['height Infinity', { ...good, height: Number.POSITIVE_INFINITY }],
      ['a negative width', { ...good, width: -640 }],
      ['a negative height', { ...good, height: -360 }],
    ])('a box with %s', (_n, box) => {
      for (const dir of ['ltr', 'rtl'] as const) expect(place(box, dir), dir).toBeNull();
    });

    it.each([
      ['a NaN button width', { width: Number.NaN, height: 30 }],
      ['a NaN button height', { width: 100, height: Number.NaN }],
      ['an infinite button width', { width: Number.POSITIVE_INFINITY, height: 30 }],
      ['a negative button width', { width: -100, height: 30 }],
      ['a negative button height', { width: 100, height: -30 }],
    ])('%s', (_n, btn) => {
      for (const dir of ['ltr', 'rtl'] as const) expect(place(good, dir, btn), dir).toBeNull();
    });

    it.each([
      ['a NaN viewport width', { width: Number.NaN, height: 720 }],
      ['a NaN viewport height', { width: 1280, height: Number.NaN }],
      ['an infinite viewport width', { width: Number.POSITIVE_INFINITY, height: 720 }],
      ['a negative viewport width', { width: -1280, height: 720 }],
      ['a zero viewport', { width: 0, height: 0 }],
    ])('%s', (_n, vp) => {
      for (const dir of ['ltr', 'rtl'] as const) expect(place(good, dir, BTN, vp), dir).toBeNull();
    });
  });

  it('does not change what it is given', () => {
    const box = Object.freeze({ left: 100, top: 100, width: 640, height: 360 });
    const vp = Object.freeze({ width: 1280, height: 720 });
    const btn = Object.freeze({ width: 100, height: 30 });
    expect(() => buttonPlace(box, vp, btn, 'ltr')).not.toThrow();
    expect(() => buttonPlace(box, vp, btn, 'rtl')).not.toThrow();
    expect(box).toEqual({ left: 100, top: 100, width: 640, height: 360 });
  });

  it('over a grid of boxes, buttons, viewports and both directions: null exactly when the button does not fit, otherwise the 8 px corner of the visible part, fully inside it', () => {
    const lefts = [-700, -500, -400, -300, -108, -50, 0, 8, 100, 640, 1100, 1172, 1200, 1272, 1280, 1300];
    const tops = [-400, -360, -300, -38, 0, 100, 600, 682, 700, 720, 800];
    const widths = [200, 640, 1280, 2000];
    const heights = [120, 360, 720, 1000];
    const buttons = [BTN, { width: 140, height: 36 }, { width: 1, height: 1 }, { width: 640, height: 200 }];
    const viewports = [VP, { width: 400, height: 300 }];
    let fits = 0;
    let hidden = 0;
    for (const vp of viewports) {
      for (const btn of buttons) {
        for (const dir of ['ltr', 'rtl'] as const) {
          for (const left of lefts) {
            for (const top of tops) {
              for (const width of widths) {
                for (const height of heights) {
                  const box = { left, top, width, height };
                  const vL = Math.max(left, 0);
                  const vR = Math.min(left + width, vp.width);
                  const vT = Math.max(top, 0);
                  const vB = Math.min(top + height, vp.height);
                  const canFit = vR - vL >= btn.width + INSET && vB - vT >= btn.height + INSET;
                  const got = buttonPlace(box, vp, btn, dir);
                  const label = JSON.stringify({ box, vp, btn, dir });
                  if (!canFit) {
                    expect(got, label).toBeNull();
                    hidden += 1;
                    continue;
                  }
                  fits += 1;
                  expect(got, label).toEqual({ left: dir === 'ltr' ? vR - INSET - btn.width : vL + INSET, top: vT + INSET });
                  const p = got as { left: number; top: number };
                  // Fully inside the visible rectangle, hence inside the viewport.
                  expect(p.left, label).toBeGreaterThanOrEqual(vL);
                  expect(p.left + btn.width, label).toBeLessThanOrEqual(vR);
                  expect(p.top, label).toBeGreaterThanOrEqual(vT);
                  expect(p.top + btn.height, label).toBeLessThanOrEqual(vB);
                  expect(p.left, label).toBeGreaterThanOrEqual(0);
                  expect(p.top, label).toBeGreaterThanOrEqual(0);
                  expect(p.left + btn.width, label).toBeLessThanOrEqual(vp.width);
                  expect(p.top + btn.height, label).toBeLessThanOrEqual(vp.height);
                }
              }
            }
          }
        }
      }
    }
    // Not vacuous: both outcomes are well represented.
    expect(fits).toBeGreaterThan(1000);
    expect(hidden).toBeGreaterThan(1000);
  });
});
