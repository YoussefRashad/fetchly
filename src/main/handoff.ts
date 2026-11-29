/**
 * The hand-off slot (A3, plan 4.2): one browser hand-off at a time, from its probe to the add dialog, and the table of
 * results the extension polls. No Electron import: the clock, the timers, the ids, the resolver and the window are
 * injected.
 */
import { BIDI, MESSAGE_MAX, NO_VIDEO_MESSAGE, type Handoff, type HandoffResult, type Outcome, type WireCookie } from '../shared/protocol';
import { CONTROL } from '../shared/text';
import type { HandoffOffer, ProbeResult } from '../shared/types';
import { PLAYLIST_SIGN_IN } from './appReason';
import { NoVideo, type Resolution } from './fallback';
import { isAppReason, ProbeError, UNREADABLE } from './probe';

/** A hand-off whose body passed the route's checks; its Referers (its own and each candidate's) are already reduced. */
export type ValidHandoff = Handoff;

export interface HandoffDeps {
  /**
   * A4 (DR3, Y25): reads the hand-off (the page, then for `button` its candidates) and gives the url, Referer and probe to
   * offer; NoVideo when nothing usable was found. Aborting the signal ends the run.
   * A5 C8: `h` never holds cookies (`cookies: null`); `cookies` answers the slot's one-shot cookies while the slot is
   * live, and null once it ended.
   */
  resolve(h: ValidHandoff, signal: AbortSignal, cookies: () => readonly WireCookie[] | null): Promise<Resolution>;
  /** The engines made a queue (a hand-off needs one). */
  hasQueue(): boolean;
  showWindow(): void;
  /** Tells the window a hand-off is ready to take (an event with no payload). */
  notify(): void;
  /** 16 random bytes, base64url without padding (22 characters). */
  randomId(): string;
  /** Monotonic milliseconds. */
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(h: unknown): void;
}

/**
 * What `peek` gives `add`, never the window's values: the resolved url, probe and Referer (Y25) and the hand-off's
 * User-Agent; and (A5 C10) the one-shot cookies when pass 2 made the probe, else null.
 */
export interface StoredHandoff {
  url: string;
  probe: ProbeResult;
  referer: string | null;
  userAgent: string | null;
  oneShotCookies: readonly WireCookie[] | null;
}

/** The window has this long from `ready` to acknowledge the dialog (Q22). */
const ACK_MS = 10_000;
/** A `done` result is readable while less than this has passed since it became `done` (Q5, monotonic). */
const RETAIN_MS = 330_000;
/** The most result entries kept; the oldest `done` one is dropped first. */
const MAX_ENTRIES = 64;

const SIGN_IN_NEEDED = 'sign in needed';

interface Live {
  state: 'probing' | 'ready' | 'shown';
  requestId: string;
  handoffId: string;
  /** The hand-off's url until `ready`, then the resolved one (Y25). */
  url: string;
  /** The hand-off's Referer until `ready`, then the resolved one (Y25). */
  referer: string | null;
  userAgent: string | null;
  abort: AbortController;
  /** Set at `ready`; the same object on every take. */
  offer: HandoffOffer | null;
  /** The ack timer while `ready`; it only cleans up, the deadline below decides. */
  timer: { handle: unknown } | null;
  /** now() at `ready` + ACK_MS (monotonic); null before `ready`. */
  deadline: number | null;
  /**
   * A5 C8 to C10: the validated hand-off's cookies, the only reference this module keeps. Null at `ready` unless pass 2
   * made the probe, and at every end.
   */
  cookies: readonly WireCookie[] | null;
  /** A5 C9: the pass that made the probe; 1 until `ready`. */
  pass: 1 | 2;
}

interface Entry {
  pairingId: string;
  result: HandoffResult;
  /** now() when the result became `done`; null while `pending`. */
  doneAt: number | null;
}

/**
 * X19 (amendment 2, kept by amendment 3 as a front check): a path, query, fragment, percent-encoded or Windows-path
 * character. No `g` flag, so `test` keeps no state between calls.
 */
const PATH_OR_QUERY = /[/\\?#&=%]/;

/**
 * X19 (amendment 3, AM3-1): the `probe_failed` message. The probe's reason only when it is word for word one of
 * Fetchly's own reason texts (isAppReason); otherwise the fixed text (UNREADABLE). So no tool text leaves the app in a
 * message: a tool line passes only when it is exactly an app reason. The amendment-2 checks (a string, at most
 * MESSAGE_MAX UTF-16 units, no control or bidi character, no `://`, none of `/`, `\`, `?`, `#`, `&`, `=` and `%`) stay
 * in front of the allowlist as defence in depth; no app reason fails them.
 */
function safeMessage(reason: unknown): string {
  if (typeof reason !== 'string') return UNREADABLE;
  if (reason.length > MESSAGE_MAX || CONTROL.test(reason) || BIDI.test(reason)) return UNREADABLE;
  if (reason.includes('://') || PATH_OR_QUERY.test(reason)) return UNREADABLE;
  return isAppReason(reason) ? reason : UNREADABLE;
}

export function createHandoff(deps: HandoffDeps) {
  let live: Live | null = null;
  /** Keyed by requestId, in the order they were made (which is also the order they became `done`). */
  const entries = new Map<string, Entry>();

  const expired = (e: Entry): boolean => e.doneAt !== null && deps.now() - e.doneAt >= RETAIN_MS;

  function stopTimer(slot: Live): void {
    if (slot.timer === null) return;
    deps.clearTimer(slot.timer.handle);
    slot.timer = null;
  }

  /** Sets the slot's result to `done` with this outcome at time `at`, unless it is `done` already. */
  function setDone(slot: Live, outcome: Outcome, message: string, at: number): void {
    const entry = entries.get(slot.requestId);
    if (entry === undefined || entry.doneAt !== null) return;
    entry.result = { state: 'done', outcome, message };
    entry.doneAt = at;
  }

  /** Ends the slot; a result still `pending` becomes `done` with this outcome, done at `at` (now by default). */
  function end(slot: Live, outcome: Outcome, message = '', at = deps.now()): void {
    stopTimer(slot);
    // C10: every end drops the cookies (and the resolver's getter answers null from now on).
    slot.cookies = null;
    setDone(slot, outcome, message, at);
    if (live === slot) live = null;
  }

  /** A `ready` slot whose deadline has passed ends as `app_unresponsive`, done at the deadline itself. */
  function lapseIfDue(slot: Live): void {
    if (live === slot && slot.state === 'ready' && slot.deadline !== null && deps.now() >= slot.deadline) {
      end(slot, 'app_unresponsive', '', slot.deadline);
    }
  }

  /**
   * X4 (A3b-B2): the deadline holds by the clock, not by timer delivery. Every call that observes or changes the slot
   * runs this first, so a late timer can never let `shown` or `declined` win, or leave an overdue slot `ready`.
   */
  function enforceDeadline(): void {
    if (live !== null) lapseIfDue(live);
  }

  /** Runs a window delivery; its error is contained, since the probe has succeeded and the deadline settles the slot (N1). */
  function deliver(fn: () => void): void {
    try {
      fn();
    } catch {
      // Nothing to log: the app logs one line only. An unshown window ends the slot as app_unresponsive at the deadline.
    }
  }

  function onUsable(slot: Live, resolved: Resolution): void {
    // A probe that ends after its slot (quit) changes nothing.
    if (live !== slot || slot.state !== 'probing') return;
    slot.state = 'ready';
    // C9: only a numeric pass 2 keeps the cookies, for the job `add` makes.
    slot.pass = resolved.pass === 2 ? 2 : 1;
    if (slot.pass !== 2) slot.cookies = null;
    // Y25: the resolved url and Referer are what the window sees and what `add` reads.
    slot.url = resolved.url;
    slot.referer = resolved.referer;
    slot.offer = { handoffId: slot.handoffId, url: resolved.url, probe: resolved.probe };
    slot.deadline = deps.now() + ACK_MS;
    // A timer that runs late changes nothing more: by then a call has ended this slot, or `live` is another one.
    slot.timer = { handle: deps.setTimer(() => lapseIfDue(slot), ACK_MS) };
    deliver(() => deps.showWindow());
    deliver(() => deps.notify());
  }

  function onFailed(slot: Live, e: unknown): void {
    if (live !== slot || slot.state !== 'probing') return;
    if (e instanceof NoVideo) return end(slot, 'no_video', NO_VIDEO_MESSAGE);
    if (!(e instanceof ProbeError)) return end(slot, 'probe_failed', UNREADABLE);
    if (e.reason === 'protected') return end(slot, 'protected');
    if (e.reason === 'login required') return end(slot, 'login_required', SIGN_IN_NEEDED);
    // C14: a playlist behind the one-shot sign-in cannot be used; the same outcome, with its own fixed text.
    if (e.reason === PLAYLIST_SIGN_IN) return end(slot, 'login_required', PLAYLIST_SIGN_IN);
    end(slot, 'probe_failed', safeMessage(e.reason));
  }

  /** The live slot when `id` is its handoffId; never matches an ended slot or a requestId. */
  const slotFor = (id: string): Live | null => (live !== null && typeof id === 'string' && id === live.handoffId ? live : null);

  /** Makes room for one more entry: expired ones go, then the oldest `done` ones while the table is full. */
  function makeRoom(): void {
    for (const [id, e] of entries) if (expired(e)) entries.delete(id);
    for (const [id, e] of entries) {
      if (entries.size < MAX_ENTRIES) break;
      if (e.doneAt !== null) entries.delete(id);
    }
  }

  return {
    /** X1: never awaits. not_ready with no queue; busy (and the window shown) while a slot exists; else the probe starts. */
    accept(h: ValidHandoff, pairingId: string): { ok: true; requestId: string } | { ok: false; error: 'busy' | 'not_ready' } {
      enforceDeadline();
      if (!deps.hasQueue()) return { ok: false, error: 'not_ready' };
      if (live !== null) {
        // The answer is busy whether or not the window could be shown (N1).
        deliver(() => deps.showWindow());
        return { ok: false, error: 'busy' };
      }
      makeRoom();
      const requestId = deps.randomId();
      const handoffId = deps.randomId();
      entries.set(requestId, { pairingId, result: { state: 'pending' }, doneAt: null });
      const slot: Live = {
        state: 'probing',
        requestId,
        handoffId,
        url: h.url,
        referer: h.referer,
        userAgent: h.userAgent,
        abort: new AbortController(),
        offer: null,
        timer: null,
        deadline: null,
        cookies: h.cookies,
        pass: 1,
      };
      live = slot;
      let running: Promise<Resolution>;
      try {
        // C8: the hand-off the resolver keeps holds no cookies; it reads them through the getter, which answers null
        // once this slot ended.
        running = deps.resolve({ ...h, cookies: null }, slot.abort.signal, () => (live === slot ? slot.cookies : null));
      } catch (e) {
        running = Promise.reject(e);
      }
      running.then(
        (resolved) => onUsable(slot, resolved),
        (e: unknown) => onFailed(slot, e),
      );
      return { ok: true, requestId };
    },

    /** X7: the result for this pairing, or null (unknown, expired, or made by another pairing). A copy each time. */
    result(requestId: string, pairingId: string): HandoffResult | null {
      enforceDeadline();
      const e = entries.get(requestId);
      if (e === undefined || e.pairingId !== pairingId) return null;
      if (expired(e)) {
        entries.delete(requestId);
        return null;
      }
      return e.result.state === 'pending' ? { state: 'pending' } : { state: 'done', outcome: e.result.outcome, message: e.result.message };
    },

    /** X5: the offer while `ready` or `shown`, the same object each time; else null. */
    take(): HandoffOffer | null {
      enforceDeadline();
      return live !== null && live.state !== 'probing' ? live.offer : null;
    },

    /** X4: the dialog is showing. `opened` on a `ready` slot; true again on a `shown` one. */
    shown(id: string): boolean {
      enforceDeadline();
      const slot = slotFor(id);
      if (slot === null || slot.state === 'probing') return false;
      if (slot.state === 'shown') return true;
      stopTimer(slot);
      slot.state = 'shown';
      setDone(slot, 'opened', '', deps.now());
      return true;
    },

    /** The window cannot show it: `app_busy` on a `ready` slot. */
    declined(id: string): boolean {
      enforceDeadline();
      const slot = slotFor(id);
      if (slot === null || slot.state !== 'ready') return false;
      end(slot, 'app_busy');
      return true;
    },

    /** The dialog closed without adding; only a `shown` slot ends (its result stays `opened`). */
    close(id: string): boolean {
      enforceDeadline();
      const slot = slotFor(id);
      if (slot === null || slot.state !== 'shown') return false;
      end(slot, 'opened');
      return true;
    },

    /** The stored values for `add`, only while the slot is `shown`. */
    peek(id: string): StoredHandoff | null {
      enforceDeadline();
      const slot = slotFor(id);
      if (slot === null || slot.state !== 'shown' || slot.offer === null) return null;
      return {
        url: slot.url,
        probe: slot.offer.probe,
        referer: slot.referer,
        userAgent: slot.userAgent,
        oneShotCookies: slot.pass === 2 ? slot.cookies : null,
      };
    },

    /** The job was added; only a `shown` slot ends (its result stays `opened`). */
    added(id: string): boolean {
      enforceDeadline();
      const slot = slotFor(id);
      if (slot === null || slot.state !== 'shown') return false;
      end(slot, 'opened');
      return true;
    },

    /** The window was destroyed or its renderer crashed. A `probing` slot goes on (DV5): a new window is made at `ready`. */
    windowGone(): void {
      enforceDeadline();
      if (live === null || live.state === 'probing') return;
      end(live, 'app_unresponsive');
    },

    /** The app quits: a running probe is aborted, not awaited, and the slot ends. */
    quit(): void {
      enforceDeadline();
      if (live === null) return;
      const slot = live;
      if (slot.state === 'probing') slot.abort.abort();
      end(slot, 'app_unresponsive');
    },
  };
}

export type Handoffs = ReturnType<typeof createHandoff>;
