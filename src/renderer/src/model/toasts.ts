import type { Snapshot } from '../../../shared/types';
import { finishedEvents, type FinishedEvent, type HeldFinish } from './finished';

/** Running time each toast is shown for, in ms. */
export const TOAST_MS = 6000;
/** At most this many toasts are shown; more wait in arrival order. */
export const TOAST_MAX = 3;

/** What can stop the countdown: the pointer over a toast, focus inside the region, or an open dialog. */
export type ToastPause = 'hover' | 'focus' | 'dialog';
export type ToastAction = 'show' | 'openFile' | 'openFolder';

export interface ShownToast {
  id: number;
  entry: HeldFinish;
  /** Running time left, ms. */
  left: number;
}

export interface ToastState {
  shown: readonly ShownToast[];
  waiting: readonly HeldFinish[];
  hover: boolean;
  focus: boolean;
  dialog: boolean;
  /** The clock reading the shown toasts' `left` was settled at, while running; null while not running. */
  since: number | null;
  nextId: number;
}

export const TOASTS_EMPTY: ToastState = Object.freeze({
  shown: Object.freeze([]) as readonly ShownToast[],
  waiting: Object.freeze([]) as readonly HeldFinish[],
  hover: false,
  focus: false,
  dialog: false,
  since: null,
  nextId: 1,
});

/** At least one toast shown and no pause holding. */
const running = (shown: readonly ShownToast[], hover: boolean, focus: boolean, dialog: boolean): boolean =>
  shown.length > 0 && !hover && !focus && !dialog;

/** The working copy of one step: fresh arrays, so the input state and its arrays are never changed. */
interface Draft {
  shown: ShownToast[];
  waiting: HeldFinish[];
  hover: boolean;
  focus: boolean;
  dialog: boolean;
  nextId: number;
}

/**
 * One step of the queue (6.2): settle the elapsed time, apply the step's own change, expire, reset the pointer and
 * focus flags when nothing is shown, promote waiting entries, place new arrivals, then set `since`. Always returns a
 * new state object.
 */
function step(state: ToastState, now: number, change: (draft: Draft) => void, arrivals: readonly HeldFinish[] = []): ToastState {
  // 1. Settle: a reading at or before `since` counts as 0 elapsed.
  let settled = state.since;
  let shown: ShownToast[];
  if (state.since !== null && now > state.since) {
    const elapsed = now - state.since;
    shown = state.shown.map((toast) => ({ ...toast, left: toast.left - elapsed }));
    settled = now;
  } else {
    shown = [...state.shown];
  }
  const draft: Draft = {
    shown,
    waiting: [...state.waiting],
    hover: state.hover,
    focus: state.focus,
    dialog: state.dialog,
    nextId: state.nextId,
  };

  // 2. The step's own change.
  change(draft);

  // 3. Expire.
  draft.shown = draft.shown.filter((toast) => toast.left > 0);

  // 4. Reset: the element that held hover or focus is gone.
  if (draft.shown.length === 0) {
    draft.hover = false;
    draft.focus = false;
  }

  // 5. Promote waiting entries into free slots; no pause blocks this.
  while (draft.shown.length < TOAST_MAX && draft.waiting.length > 0) {
    const entry = draft.waiting.shift() as HeldFinish;
    draft.shown.push({ id: draft.nextId++, entry, left: TOAST_MS });
  }

  // 6. New arrivals: shown while a slot is free, else appended to the waiting list; no pause blocks this.
  for (const entry of arrivals) {
    if (draft.shown.length < TOAST_MAX) draft.shown.push({ id: draft.nextId++, entry, left: TOAST_MS });
    else draft.waiting.push(entry);
  }

  // 7. The clock reading the lefts hold at, while running.
  const since = running(draft.shown, draft.hover, draft.focus, draft.dialog) ? (settled ?? now) : null;
  return {
    shown: draft.shown,
    waiting: draft.waiting,
    hover: draft.hover,
    focus: draft.focus,
    dialog: draft.dialog,
    since,
    nextId: draft.nextId,
  };
}

/** New finishes, each shown at once while fewer than 3 are shown, else waiting in order. */
export function toastArrive(state: ToastState, entries: readonly HeldFinish[], now: number): ToastState {
  return step(state, now, () => undefined, entries);
}

/** The clock moved: expire what is due and promote waiting entries. */
export function toastTick(state: ToastState, now: number): ToastState {
  return step(state, now, () => undefined);
}

/** Sets one pause flag; every shown toast stops or resumes at once. */
export function toastPause(state: ToastState, reason: ToastPause, on: boolean, now: number): ToastState {
  return step(state, now, (draft) => {
    draft[reason] = on;
  });
}

/** Removes the toast with this id (if any) and clears `focus` (its Dismiss button had it). */
export function toastDismiss(state: ToastState, id: number, now: number): ToastState {
  return step(state, now, (draft) => {
    draft.shown = draft.shown.filter((toast) => toast.id !== id);
    draft.focus = false;
  });
}

/**
 * The window was hidden: shown toasts are removed and not held (R10); the waiting entries are returned unchanged so the
 * caller can hold them (R11). `dialog` and `nextId` are kept.
 */
export function toastHide(state: ToastState): { state: ToastState; waiting: HeldFinish[] } {
  return {
    state: { shown: [], waiting: [], hover: false, focus: false, dialog: state.dialog, since: null, nextId: state.nextId },
    waiting: [...state.waiting],
  };
}

/** While running, the smallest running time left (at least 0, exact); otherwise null. */
export function toastDelay(state: ToastState, now = state.since): number | null {
  if (!running(state.shown, state.hover, state.focus, state.dialog)) return null;
  const elapsed = now === null || state.since === null ? 0 : Math.max(0, now - state.since);
  return Math.max(0, Math.min(...state.shown.map((toast) => toast.left)) - elapsed);
}

/** A new set with `groupId` added. */
export function markCancel(marks: ReadonlySet<string>, groupId: string): ReadonlySet<string> {
  const next = new Set(marks);
  next.add(groupId);
  return next;
}

/** A new set without `groupId`. */
export function unmarkCancel(marks: ReadonlySet<string>, groupId: string): ReadonlySet<string> {
  const next = new Set(marks);
  next.delete(groupId);
  return next;
}

/**
 * The finishes between two snapshots, without the playlist finishes of playlists this window is cancelling (C6 4.4),
 * and the marks still naming a playlist of `next`.
 */
export function receiveStep(prev: Snapshot, next: Snapshot, marks: ReadonlySet<string>): { events: FinishedEvent[]; marks: ReadonlySet<string> } {
  const events = finishedEvents(prev, next).filter((event) => event.kind === 'job' || !marks.has(event.group.id));
  const present = new Set(next.groups.map((group) => group.id));
  const kept = new Set<string>();
  for (const id of marks) if (present.has(id)) kept.add(id);
  return { events, marks: kept };
}
