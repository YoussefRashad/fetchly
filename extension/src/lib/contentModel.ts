/**
 * The content script's rules (plan 5.2: X10 video choice, X15 poll loop, X16 toast, X22 send failure, and the
 * content side of the message table). Pure: every clock, timer and send is injected; content.ts is the DOM glue.
 */
import { BIDI, MESSAGE_MAX, OUTCOMES, REQUEST_ID_RE } from '../../../src/shared/protocol';
import { CONTROL } from '../../../src/shared/text';
import type { Strings } from './strings';

export type ToastKey = keyof Strings;

/** `detail` is the text below the title (probe_failed only); a `final` toast hides itself after FINAL_TOAST_MS. */
export interface ToastView {
  key: ToastKey;
  detail: string | null;
  final: boolean;
}

/** X15: the gap after a reply or a failed send. */
const POLL_GAP_MS = 2000;
/** X15 (Q18): the run ends this long after the track, on the monotonic timer or on the wall clock. */
const POLL_STOP_MS = 120_000;
/** X15: failed polls in a row that are tolerated; the next one stops the run. */
const FAILURES_TOLERATED = 3;
/** X16. */
const FINAL_TOAST_MS = 8000;
/** A preview can identify a YouTube video, never an arbitrary destination. */
export function isPreviewId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{11}$/u.test(value);
}

export function isPreviewPage(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
      ['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(u.hostname);
  } catch {
    return false;
  }
}

/** X10: the smallest video that gets a button. */
const MIN_VIDEO_WIDTH = 200;
const MIN_VIDEO_HEIGHT = 120;
/** X22 (PA3-3b): what a script whose extension was reloaded, or disabled and enabled, gets. */
const INVALIDATED = 'Extension context invalidated';

const final = (key: ToastKey, detail: string | null = null): ToastView => ({ key, detail, final: true });
const STILL_WORKING = final('stillWorking');
const MISMATCH = final('mismatch');

const OUTCOME_KEYS = new Map<unknown, ToastKey>([
  ['opened', 'opened'],
  ['app_busy', 'appBusy'],
  ['app_unresponsive', 'appUnresponsive'],
  ['no_video', 'noVideo'],
  ['protected', 'protectedLink'],
  ['login_required', 'loginRequired'],
  ['login_expired', 'loginExpired'],
  ['probe_failed', 'probeFailed'],
]);

/** The toasts the worker sends or puts in a stop reply (plan section 7). */
const WORKER_TOASTS: ReadonlySet<unknown> = new Set<ToastKey>([
  'pairFirst',
  'storageBlocked',
  'appNotRunning',
  'mediaUnavailable',
  'wrongProgram',
  'tryAgain',
  'busy',
  'rateLimited',
  'notReady',
  'requestLost',
  'appError',
  'badLink',
  'mismatch',
]);

/** X15: the stop replies that count as a failed poll instead of ending the run. */
const SOFT_TOASTS: ReadonlySet<unknown> = new Set<ToastKey>(['appNotRunning', 'tryAgain']);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** X16: the final toast of a `done` reply. The message is shown only for probe_failed, and only when it passes the filter. */
export function doneToast(outcome: unknown, message: unknown): ToastView {
  // A guard that the protocol list and this table agree: an outcome the protocol does not name is mismatch.
  const key = (OUTCOMES as readonly unknown[]).includes(outcome) ? OUTCOME_KEYS.get(outcome) : undefined;
  if (key === undefined) return MISMATCH;
  if (key !== 'probeFailed') return final(key);
  const shown = typeof message === 'string' && message.length >= 1 && message.length <= MESSAGE_MAX && !CONTROL.test(message) && !BIDI.test(message);
  return final(key, shown ? message : null);
}

/** The content side of the message table: the extension's own worker, which has no tab. */
export function isWorkerSender(sender: unknown, runtimeId: string): boolean {
  if (typeof sender !== 'object' || sender === null) return false;
  const s = sender as Record<string, unknown>;
  return s['id'] === runtimeId && s['tab'] === undefined;
}

export type WorkerMessage = { type: 'toast'; toast: ToastKey } | { type: 'track'; requestId: string };

/** fetchly:toast { toast } and fetchly:track { requestId }, each with exactly its own two keys. */
export function parseWorkerMessage(message: unknown): WorkerMessage | null {
  if (!isRecord(message) || Object.keys(message).length !== 2 || !Object.hasOwn(message, 'type')) return null;
  if (message['type'] === 'fetchly:toast' && Object.hasOwn(message, 'toast')) {
    const toast = message['toast'];
    return WORKER_TOASTS.has(toast) ? { type: 'toast', toast: toast as ToastKey } : null;
  }
  if (message['type'] === 'fetchly:track' && Object.hasOwn(message, 'requestId')) {
    const requestId = message['requestId'];
    return typeof requestId === 'string' && REQUEST_ID_RE.test(requestId) ? { type: 'track', requestId } : null;
  }
  return null;
}

export type SendFailure = { how: 'threw'; error: unknown } | { how: 'rejected'; error: unknown } | { how: 'unanswered' };

/** X22: `teardown` when the script's extension context is gone, `failed` for anything else. */
export function sendFailure(f: SendFailure): 'teardown' | 'failed' {
  if (f.how === 'threw') return 'teardown';
  if (f.how === 'unanswered') return 'failed';
  const error = f.error;
  const text = typeof error === 'object' && error !== null ? (error as { message?: unknown }).message : undefined;
  return typeof text === 'string' && text.includes(INVALIDATED) ? 'teardown' : 'failed';
}

/** X22 for a click: a dead script removes itself; otherwise the button comes back by its own timer. */
export function clickAction(f: SendFailure): 'remove' | 'wait' {
  return sendFailure(f) === 'teardown' ? 'remove' : 'wait';
}

/**
 * X10 (R3): what a click's fetchly:handoff resolved with. 'shown' only for a plain object whose one own key is `shown`
 * with the boolean true (frame 0 showed a toast: the button comes back at once); anything else is 'failed' (the 5 s timer).
 */
export function clickReply(reply: unknown): 'shown' | 'failed' {
  if (!isRecord(reply) || Object.getPrototypeOf(reply) !== Object.prototype) return 'failed';
  const keys = Reflect.ownKeys(reply);
  return keys.length === 1 && keys[0] === 'shown' && reply['shown'] === true ? 'shown' : 'failed';
}

/** F2: what frame 0 did with a worker message: showed the toast, started the poll loop, or could show nothing. */
export type Handled = 'shown' | 'tracking' | 'failed';

/**
 * F2 (R3): frame 0's answer to the worker, from what handling the message did. { shown: true } only for a toast on screen or
 * a started poll loop; nothing (undefined) when the toast could not be shown, and for any other input (fails closed).
 */
export function ackFor(handled: Handled): { shown: true } | undefined {
  return handled === 'shown' || handled === 'tracking' ? { shown: true } : undefined;
}

/** X10: a clicked button comes back after this long when frame 0 shows no toast first. */
const CLICK_RELEASE_MS = 5000;

/** NB-4: one click of the button. Opaque: only the gate that made it can use it. */
export type ClickToken = symbol;

export interface ClickGateDeps {
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** true when a click starts, false when it is released. */
  onBusy(busy: boolean): void;
}

export interface ClickGate {
  begin(): ClickToken | null;
  settle(token: ClickToken, reply: unknown): void;
  expire(token: ClickToken): void;
  readonly busy: boolean;
}

/**
 * X10 (NB-4): the button's busy state belongs to one click. begin() starts a click (busy, one CLICK_RELEASE_MS timer) and
 * gives its token, or null while a click is busy. Only the current click's { shown: true } reply (clickReply), or its
 * expiry, releases it: the late reply of an earlier click, or a token from anywhere else, changes nothing.
 */
export function createClickGate(deps: ClickGateDeps): ClickGate {
  let current: { token: ClickToken; timer: unknown } | null = null;

  function release(token: ClickToken): void {
    if (current === null || current.token !== token) return;
    deps.clearTimer(current.timer);
    current = null;
    deps.onBusy(false);
  }

  return {
    begin(): ClickToken | null {
      if (current !== null) return null;
      const token: ClickToken = Symbol('click');
      const click = { token, timer: undefined as unknown };
      current = click;
      deps.onBusy(true);
      click.timer = deps.setTimer(() => release(token), CLICK_RELEASE_MS);
      return token;
    },
    settle(token: ClickToken, reply: unknown): void {
      if (current === null || current.token !== token) return;
      if (clickReply(reply) === 'shown') release(token);
    },
    expire(token: ClickToken): void {
      release(token);
    },
    get busy(): boolean {
      return current !== null;
    },
  };
}

export interface PollDeps {
  /** The raw runtime.sendMessage: it may throw synchronously or reject. */
  send(message: unknown): Promise<unknown>;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** Date.now(): only a run's start and the 120 000 ms check (N16). */
  wallNow(): number;
  /** G1: a monotonic clock in milliseconds (performance.now()): the earliest send time E is measured on it. */
  monoNow(): number;
  /** At most once per run: the run stopped with a toast. */
  onFinal(view: ToastView): void;
  /** At most once per run: the script is dead (X22); no toast. */
  onTeardown(): void;
}

export interface PollLoop {
  start(requestId: string): void;
  pagehide(): void;
  readonly running: boolean;
}

interface Run {
  readonly requestId: string;
  readonly startWall: number;
  live: boolean;
  /** R2: made while a send of an earlier run was outstanding; it polls only after that send has settled. */
  waiting: boolean;
  failures: number;
  stopTimer: { handle: unknown } | null;
  gapTimer: { handle: unknown } | null;
}

/**
 * X15 (B3). One poll in flight at most; the next goes out POLL_GAP_MS after the previous reply or failed send. A stop
 * timer armed at start ends the run at POLL_STOP_MS with stillWorking, also while a poll is outstanding; each gap tick
 * also ends it when the wall clock has moved POLL_STOP_MS or more (a backward step changes nothing). Anything that
 * arrives for a run that has stopped is ignored.
 *
 * R2: the outstanding send is kept across runs. A run started while a send of a replaced, ended or page-hidden run is
 * outstanding does not send; it has its own counter and its own POLL_STOP_MS from its start, and its first poll goes
 * out POLL_GAP_MS after that send settles (which also keeps the worker's X20 spacing). The settled send's result is
 * discarded.
 *
 * F1: the earliest send time E is kept across runs too, after a settle as well: E = the last settle + POLL_GAP_MS,
 * whichever run sent it. A new run's first poll goes out at E (at once when E has passed, or when nothing was ever sent);
 * a replacing start(), the settle that releases a waiting run, and pagehide() leave E as it is. E is a value, not a
 * timer, so pagehide() leaves no timer behind.
 *
 * G1: E is measured on monoNow(), the same kind of clock as the worker's X20 spacing, so a wall-clock step in either
 * direction never moves a send. wallNow() is read only for a run's start and the POLL_STOP_MS check at each gap tick (N16).
 *
 * AM1: { state: 'wait' }, with exactly that one key, is the worker's answer to a poll its X20 throttle refused (a fresh
 * document's loop gets it after a navigation). It settles the send like any reply, so the next poll goes out at E; it
 * neither adds to nor resets the failure counter (only pending resets it). A run that only ever gets wait ends at
 * POLL_STOP_MS with stillWorking. A wait with any other key is an unknown reply (mismatch).
 */
export function createPollLoop(deps: PollDeps): PollLoop {
  let current: Run | null = null;
  /** R2: a send of any run whose promise has not settled. */
  let outstanding = false;
  /** F1 and G1: monoNow() when the last send of any run settled; null while no send has settled. */
  let lastSettle: number | null = null;

  function clearTimers(run: Run): void {
    if (run.stopTimer !== null) deps.clearTimer(run.stopTimer.handle);
    if (run.gapTimer !== null) deps.clearTimer(run.gapTimer.handle);
    run.stopTimer = null;
    run.gapTimer = null;
  }

  /** Stops `run` silently; true when it was live. */
  function end(run: Run): boolean {
    if (!run.live) return false;
    run.live = false;
    clearTimers(run);
    if (current === run) current = null;
    return true;
  }

  function finish(run: Run, view: ToastView): void {
    if (end(run)) deps.onFinal(view);
  }

  function teardown(run: Run): void {
    if (end(run)) deps.onTeardown();
  }

  /** The run's next poll, `ms` from now (POLL_GAP_MS after a reply, a failed send or a settle). */
  function scheduleNext(run: Run, ms: number = POLL_GAP_MS): void {
    const slot = { handle: undefined as unknown };
    run.gapTimer = slot;
    slot.handle = deps.setTimer(() => {
      if (run.gapTimer === slot) run.gapTimer = null;
      tick(run);
    }, ms);
  }

  /** F1 and G1: how long until E, on the monotonic clock; 0 or less when a send may go out now. */
  function untilEarliest(): number {
    if (lastSettle === null) return 0;
    return lastSettle + POLL_GAP_MS - deps.monoNow();
  }

  function tick(run: Run): void {
    if (!run.live) return;
    // N16: a forward jump (sleep) ends polling early; a backward step is ignored.
    if (deps.wallNow() - run.startWall >= POLL_STOP_MS) {
      finish(run, STILL_WORKING);
      return;
    }
    send(run);
  }

  /** A failed poll (X15): one shared counter; the one after FAILURES_TOLERATED stops the run with its own toast. */
  function failed(run: Run, view: ToastView): void {
    run.failures += 1;
    if (run.failures > FAILURES_TOLERATED) finish(run, view);
    else scheduleNext(run);
  }

  function onReply(run: Run, reply: unknown): void {
    if (!run.live) return;
    if (reply === undefined) {
      // X22: no reply (the worker refused the poll, or stopped) is a failed send.
      if (sendFailure({ how: 'unanswered' }) === 'failed') failed(run, final('tryAgain'));
      return;
    }
    if (!isRecord(reply)) {
      finish(run, MISMATCH);
      return;
    }
    const state = reply['state'];
    if (state === 'pending') {
      run.failures = 0;
      scheduleNext(run);
    } else if (state === 'done') {
      finish(run, doneToast(reply['outcome'], reply['message']));
    } else if (state === 'wait' && Object.hasOwn(reply, 'state') && Object.keys(reply).length === 1) {
      // AM1: the worker's X20 refused this poll and made no call. Not a failure, not a reset: poll again at E.
      scheduleNext(run);
    } else if (state === 'stop' && SOFT_TOASTS.has(reply['toast'])) {
      failed(run, final(reply['toast'] as ToastKey));
    } else if (state === 'stop' && WORKER_TOASTS.has(reply['toast'])) {
      finish(run, final(reply['toast'] as ToastKey));
    } else {
      // Not a reply the worker gives: the two sides disagree.
      finish(run, MISMATCH);
    }
  }

  function onRejected(run: Run, error: unknown): void {
    if (!run.live) return;
    if (sendFailure({ how: 'rejected', error }) === 'teardown') teardown(run);
    else failed(run, final('tryAgain'));
  }

  /** R2: the outstanding send settled; a run that waited for it polls POLL_GAP_MS later. F1: that is the new E. */
  function settled(): void {
    outstanding = false;
    lastSettle = deps.monoNow();
    const run = current;
    if (run === null || !run.live || !run.waiting) return;
    run.waiting = false;
    scheduleNext(run);
  }

  function send(run: Run): void {
    let sent: Promise<unknown>;
    try {
      sent = Promise.resolve(deps.send({ type: 'fetchly:poll', requestId: run.requestId }));
    } catch (error) {
      if (sendFailure({ how: 'threw', error }) === 'teardown') teardown(run);
      return;
    }
    outstanding = true;
    // A replaced or stopped run's result is discarded: onReply and onRejected ignore a run that is not live.
    sent.then(
      (reply) => {
        onReply(run, reply);
        settled();
      },
      (error: unknown) => {
        onRejected(run, error);
        settled();
      },
    );
  }

  return {
    start(requestId: string): void {
      // A new track replaces a run that is still going.
      if (current !== null) end(current);
      const run: Run = { requestId, startWall: deps.wallNow(), live: true, waiting: outstanding, failures: 0, stopTimer: null, gapTimer: null };
      current = run;
      const slot = { handle: undefined as unknown };
      run.stopTimer = slot;
      slot.handle = deps.setTimer(() => {
        if (run.stopTimer === slot) run.stopTimer = null;
        finish(run, STILL_WORKING);
      }, POLL_STOP_MS);
      if (run.waiting) return;
      // F1: not before E, also when the previous send settled already.
      const wait = untilEarliest();
      if (wait > 0) scheduleNext(run, wait);
      else send(run);
    },
    pagehide(): void {
      if (current !== null) end(current);
    },
    get running(): boolean {
      return current !== null && current.live;
    },
  };
}

export interface ToastDeps {
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  onChange(view: ToastView | null): void;
}

export interface ToastState {
  show(view: ToastView): void;
  close(): void;
  readonly current: ToastView | null;
}

/** X16: one toast at a time; a final one hides itself FINAL_TOAST_MS after it was shown. */
export function createToastState(deps: ToastDeps): ToastState {
  let current: ToastView | null = null;
  let hide: { handle: unknown } | null = null;

  function disarm(): void {
    if (hide !== null) deps.clearTimer(hide.handle);
    hide = null;
  }

  return {
    show(view: ToastView): void {
      disarm();
      current = view;
      deps.onChange(view);
      if (!view.final) return;
      const slot = { handle: undefined as unknown };
      hide = slot;
      slot.handle = deps.setTimer(() => {
        if (hide !== slot) return;
        hide = null;
        current = null;
        deps.onChange(null);
      }, FINAL_TOAST_MS);
    },
    close(): void {
      disarm();
      if (current === null) return;
      current = null;
      deps.onChange(null);
    },
    get current(): ToastView | null {
      return current;
    },
  };
}

export interface VideoBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * X10: the index of the largest box (by area) that is at least MIN_VIDEO_WIDTH by MIN_VIDEO_HEIGHT and is in the
 * viewport, or null. A box with a size or position that is not a finite number never qualifies; a box entirely
 * outside the viewport never qualifies. A box partly in view qualifies (content.ts keeps the button in the visible
 * part). On a tie the first box wins.
 */
export function chooseVideo(boxes: readonly VideoBox[], viewport: { width: number; height: number }): number | null {
  let best: number | null = null;
  let bestArea = 0;
  for (const [index, box] of boxes.entries()) {
    const { left, top, width, height } = box;
    if (![left, top, width, height].every(Number.isFinite)) continue;
    if (width < MIN_VIDEO_WIDTH || height < MIN_VIDEO_HEIGHT) continue;
    if (left >= viewport.width || top >= viewport.height || left + width <= 0 || top + height <= 0) continue;
    const area = width * height;
    if (best === null || area > bestArea) {
      best = index;
      bestArea = area;
    }
  }
  return best;
}

/** Viewport coordinates of the button host (position: fixed). */
export interface Placement {
  left: number;
  top: number;
}

/** X10: the button's distance from the corner of the video's visible part. */
const BUTTON_INSET = 8;

export type MarkBounds = Placement & { travelX: number; travelY: number };

/** After buttonPlace has verified the fit. Share any narrow margin equally. */
export function markBounds(box: VideoBox, viewport: { width: number; height: number },
  size: { width: number; height: number }): MarkBounds {
  const x = Math.max(0, box.left), y = Math.max(0, box.top);
  const dx = Math.min(viewport.width, box.left + box.width) - x - size.width;
  const dy = Math.min(viewport.height, box.top + box.height) - y - size.height;
  const padX = Math.min(BUTTON_INSET, dx / 2), padY = Math.min(BUTTON_INSET, dy / 2);
  return { left: x + padX, top: y + padY, travelX: dx - padX * 2, travelY: dy - padY * 2 };
}

export function markFraction(bounds: MarkBounds, left: number, top: number, previous: { x: number; y: number }) {
  // A cropped player can have zero room on one axis. Retain its last choice.
  const unit = (value: number) => Math.min(1, Math.max(0, value));
  return {
    x: bounds.travelX ? unit((left - bounds.left) / bounds.travelX) : previous.x,
    y: bounds.travelY ? unit((top - bounds.top) / bounds.travelY) : previous.y,
  };
}

export function markPlace(bounds: MarkBounds, fraction: { x: number; y: number }): Placement {
  return { left: bounds.left + bounds.travelX * fraction.x, top: bounds.top + bounds.travelY * fraction.y };
}

/**
 * X10 (NB-d): the button BUTTON_INSET inside the top corner, at the inline end, of the part of `box` that is in the
 * viewport. null when the button does not fit fully inside that part (also when nothing of the box is in view), and
 * for a size or position that is not a finite number or a negative size: the button is then hidden. Not rounded.
 */
export function buttonPlace(
  box: VideoBox,
  viewport: { width: number; height: number },
  button: { width: number; height: number },
  dir: 'ltr' | 'rtl',
): Placement | null {
  const numbers = [box.left, box.top, box.width, box.height, viewport.width, viewport.height, button.width, button.height];
  if (!numbers.every(Number.isFinite)) return null;
  if ([box.width, box.height, viewport.width, viewport.height, button.width, button.height].some((n) => n < 0)) return null;
  const visibleLeft = Math.max(box.left, 0);
  const visibleRight = Math.min(box.left + box.width, viewport.width);
  const visibleTop = Math.max(box.top, 0);
  const visibleBottom = Math.min(box.top + box.height, viewport.height);
  if (visibleRight - visibleLeft < button.width + BUTTON_INSET || visibleBottom - visibleTop < button.height + BUTTON_INSET) return null;
  const left = dir === 'rtl' ? visibleLeft + BUTTON_INSET : visibleRight - BUTTON_INSET - button.width;
  return { left, top: visibleTop + BUTTON_INSET };
}

/** Leave the picture clear when the page has a free edge. Never park a control offscreen. */
export function outsidePlayer(
  box: VideoBox, viewport: { width: number; height: number },
  size: { width: number; height: number }, corner: Placement,
  occupied: readonly VideoBox[] = [],
): Placement {
  const free = (x: number, y: number) => !occupied.some(other =>
    x < other.left + other.width && x + size.width > other.left &&
    y < other.top + other.height && y + size.height > other.top);
  const above = box.top - size.height - BUTTON_INSET;
  if (above >= 0 && free(corner.left, above)) return { left: corner.left, top: above };
  const below = box.top + box.height + BUTTON_INSET;
  if (below + size.height <= viewport.height && free(corner.left, below)) return { left: corner.left, top: below };
  const right = box.left + box.width + BUTTON_INSET;
  if (right + size.width <= viewport.width && free(right, corner.top)) return { left: right, top: corner.top };
  const left = box.left - size.width - BUTTON_INSET;
  return left >= 0 && free(left, corner.top) ? { left, top: corner.top } : corner;
}
