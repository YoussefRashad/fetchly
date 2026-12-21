import { describe, expect, it } from 'vitest';
import { dueOnVisible, holdWaiting, type FinishedEvent, type HeldFinish } from '../../src/renderer/src/model/finished';
import {
  markCancel, receiveStep, toastArrive, toastDelay, toastDismiss, toastHide, toastPause, toastTick,
  TOAST_MAX, TOAST_MS, TOASTS_EMPTY, unmarkCancel, type ShownToast, type ToastPause, type ToastState,
} from '../../src/renderer/src/model/toasts';
import type { Group, Job, JobState, Snapshot } from '../../src/shared/types';
import { makeJob } from '../helpers';

const entry = (id: string, seenAt: number): HeldFinish => ({ event: { kind: 'job', job: makeJob({ id, state: 'done' }) }, seenAt });
const a = entry('a', 100);
const b = entry('b', 200);
const c = entry('c', 300);
const d = entry('d', 400);
const e = entry('e', 500);
const f = entry('f', 600);

function changed(state: ToastState, step: () => ToastState) {
  const before = structuredClone(state);
  const result = step();
  expect(result !== state).toBe(true);
  expect(state).toEqual(before);
  return result;
}
function arrive(state: ToastState, entries: HeldFinish[], now: number) {
  const before = structuredClone(entries);
  const result = changed(state, () => toastArrive(state, entries, now));
  expect(entries).toEqual(before);
  return result;
}
const tick = (state: ToastState, now: number) => changed(state, () => toastTick(state, now));
const pause = (state: ToastState, reason: ToastPause, on: boolean, now: number) => changed(state, () => toastPause(state, reason, on, now));
const dismiss = (state: ToastState, id: number, now: number) => changed(state, () => toastDismiss(state, id, now));
function hide(state: ToastState) {
  const before = structuredClone(state);
  const out = toastHide(state);
  expect(out.state !== state).toBe(true);
  expect(out.waiting).toEqual(before.waiting);
  expect(state).toEqual(before);
  return out;
}

const shown = (id: number, entry: HeldFinish, left = 6000): ShownToast => ({ id, entry, left });
const abc = (left: number) => [shown(1, a, left), shown(2, b, left), shown(3, c, left)];
function check(state: ToastState, shown: ShownToast[], since: number | null, nextId: number, waiting: HeldFinish[] = [], flags: ToastPause[] = []) {
  expect(state).toEqual({ shown, since, nextId, waiting, hover: flags.includes('hover'), focus: flags.includes('focus'), dialog: flags.includes('dialog') });
  const before = structuredClone(state);
  expect(toastDelay(state)).toBe(since === null ? null : Math.min(...shown.map((toast) => toast.left)));
  expect(state).toEqual(before);
}

// Each starting row is replayed independently, including the freshness and input checks at each transition.
const A1 = () => arrive(TOASTS_EMPTY, [a], 1000);
const A5 = () => arrive(TOASTS_EMPTY, [a, b, c, d, e], 0);
const A8 = () => arrive(A1(), [b], 4000);
const B1 = () => pause(A5(), 'hover', true, 2000);
const B2 = () => tick(B1(), 10000);
const B3 = () => pause(B2(), 'hover', false, 10000);
const dialogEmpty = () => pause(TOASTS_EMPTY, 'dialog', true, 0);
const dialogPair = () => arrive(dialogEmpty(), [a, b], 100);
const dialogFull = () => pause(A5(), 'dialog', true, 1000);
const B9 = () => tick(dialogFull(), 100000);
const B10 = () => arrive(pause(A1(), 'hover', true, 2000), [b], 3000);

describe('toast queue (6.2)', () => {
  it('starts from a frozen empty state and pins both limits', () => {
    expect(TOAST_MAX).toBe(3);
    expect(TOAST_MS).toBe(6000);
    expect(Object.isFrozen(TOASTS_EMPTY)).toBe(true);
    check(TOASTS_EMPTY, [], null, 1);
  });
  it('A1 shows the first arrival', () => check(A1(), [shown(1, a)], 1000, 2));
  it('A2 runs until the last millisecond', () => check(tick(A1(), 6999), [shown(1, a, 1)], 6999, 2));
  it('A3 expires at exactly six seconds', () => check(tick(A1(), 7000), [], null, 2));
  it('A4 treats an earlier clock as zero elapsed', () => check(tick(A1(), 900), [shown(1, a)], 1000, 2));
  it('A5 queues the fourth and fifth arrivals', () => check(A5(), abc(6000), 0, 4, [d, e]));
  it('A6 fills all expired slots in order', () => check(tick(A5(), 6000), [shown(4, d), shown(5, e)], 6000, 6));
  it('A7 settles on an empty arrival', () => check(arrive(A5(), [], 3000), abc(3000), 3000, 4, [d, e]));
  it('A8 runs staggered arrivals for their own full durations', () => check(A8(), [shown(1, a, 3000), shown(2, b)], 4000, 3));
  it('A9 removes only the due toast', () => check(tick(A8(), 7000), [shown(2, b, 3000)], 7000, 3));
  it('A10 promotes one waiting entry', () => check(tick(arrive(TOASTS_EMPTY, [a, b, c, d], 0), 6000), [shown(4, d)], 6000, 5));
  it('A11 splits an arrival across shown and waiting', () => check(arrive(A8(), [c, d], 5000), [shown(1, a, 2000), shown(2, b, 5000), shown(3, c)], 5000, 4, [d]));
  it('A12 returns a new state on an early timer', () => check(tick(A1(), 4000), [shown(1, a, 3000)], 4000, 2));
  it('B1 stops the clock on hover', () => check(B1(), abc(4000), null, 4, [d, e], ['hover']));
  it('B2 ignores elapsed time while hovered', () => check(B2(), abc(4000), null, 4, [d, e], ['hover']));
  it('B3 resumes from the hover leave time', () => check(B3(), abc(4000), 10000, 4, [d, e]));
  it('B4 promotes the waiting entries at resumed expiry', () => check(tick(B3(), 14000), [shown(4, d), shown(5, e)], 14000, 6));
  it('B5 waits for both hover and focus to clear', () => {
    const focused = pause(pause(A1(), 'hover', true, 2000), 'focus', true, 3000);
    const left = pause(focused, 'hover', false, 4000);
    check(left, [shown(1, a, 5000)], null, 2, [], ['focus']);
    check(pause(left, 'focus', false, 5000), [shown(1, a, 5000)], 5000, 2);
  });
  it('B6 resets hover on an empty region', () => check(pause(TOASTS_EMPTY, 'hover', true, 0), [], null, 1));
  it('B7 shows arrivals under an open dialog and starts the clock on close', () => {
    const open = dialogEmpty();
    check(open, [], null, 1, [], ['dialog']);
    const pair = arrive(open, [a, b], 100);
    check(pair, [shown(1, a), shown(2, b)], null, 3, [], ['dialog']);
    check(pause(pair, 'dialog', false, 5000), [shown(1, a), shown(2, b)], 5000, 3);
  });
  it('B8 preserves each remaining duration across a dialog', () => {
    const open = pause(A1(), 'dialog', true, 3000);
    check(open, [shown(1, a, 4000)], null, 2, [], ['dialog']);
    const pair = arrive(open, [b], 3500);
    check(pair, [shown(1, a, 4000), shown(2, b)], null, 3, [], ['dialog']);
    const closed = pause(pair, 'dialog', false, 9000);
    check(closed, [shown(1, a, 4000), shown(2, b)], 9000, 3);
    check(tick(closed, 13000), [shown(2, b, 2000)], 13000, 3);
  });
  it('B9 keeps a full queue paused for a long-open dialog', () => check(B9(), abc(5000), null, 4, [d, e], ['dialog']));
  it('B10 shows a new toast during hover', () => check(B10(), [shown(1, a, 5000), shown(2, b)], null, 3, [], ['hover']));
  it('B11 expires before hover can hold a toast at zero', () => check(pause(A1(), 'hover', true, 7000), [], null, 2));
  it('B12 keeps excess arrivals behind a full paused region', () => {
    const full = arrive(dialogFull(), [f], 2000);
    check(full, abc(5000), null, 4, [d, e, f], ['dialog']);
    check(pause(full, 'dialog', false, 3000), abc(5000), 3000, 4, [d, e, f]);
  });
  it('C1 dismisses the middle toast and promotes the oldest waiting', () => check(dismiss(A5(), 2, 1000), [shown(1, a, 5000), shown(3, c, 5000), shown(4, d)], 1000, 5, [e]));
  it('C2 clears focus after the last dismissal', () => check(dismiss(pause(A1(), 'focus', true, 2000), 1, 3000), [], null, 2));
  it('C3 settles even when the dismissed ID is absent', () => check(dismiss(A1(), 99, 2000), [shown(1, a, 5000)], 2000, 2));
  it('C4 promotes while preserving hover', () => check(dismiss(pause(A5(), 'hover', true, 1000), 1, 2000), [shown(2, b, 5000), shown(3, c, 5000), shown(4, d)], null, 5, [e], ['hover']));
  it('C5 promotes under the dialog', () => check(dismiss(dialogFull(), 2, 2000), [shown(1, a, 5000), shown(3, c, 5000), shown(4, d)], null, 5, [e], ['dialog']));
  it('D1 holds only the waiting toasts', () => check(hide(A5()).state, [], null, 4));
  it('D2 drops both shown toasts while keeping the open dialog', () => check(hide(dialogPair()).state, [], null, 3, [], ['dialog']));
  it('D3 resets hover on hide', () => check(hide(pause(A1(), 'hover', true, 2000)).state, [], null, 2));
  it('resets focus on hide and returns a new state even when hidden twice', () => {
    const first = hide(pause(A1(), 'focus', true, 2000)).state;
    check(first, [], null, 2);
    check(hide(first).state, [], null, 2);
  });
  it('D4 closing the dialog after hide shows nothing', () => check(pause(hide(dialogPair()).state, 'dialog', false, 6000), [], null, 3));
  it('D5 returns the two waiting entries with their original receipt times', () => check(hide(dialogFull()).state, [], null, 4, [], ['dialog']));
  it('E1 has no delay when empty or paused', () => {
    for (const state of [TOASTS_EMPTY, B1(), B9(), B10(), hide(dialogPair()).state]) {
      const before = structuredClone(state);
      expect(toastDelay(state)).toBeNull();
      expect(state).toEqual(before);
    }
  });
  it('releases waiting toasts at 30400 and only the newer one at 30401', () => {
    const out = hide(A5());
    const held = holdWaiting([], out.waiting);
    const both = dueOnVisible(held, 30400);
    expect(both).toEqual([d, e]);
    check(arrive(out.state, both, 30400), [shown(4, d), shown(5, e)], 30400, 6);
    const last = dueOnVisible(held, 30401);
    expect(last).toEqual([e]);
    check(arrive(out.state, last, 30401), [shown(4, e)], 30401, 5);
  });
  it('keeps fractional delays exact and handles an unchanged pause flag', () => {
    const state = tick(A1(), 6999.75);
    check(pause(state, 'hover', false, 6999.75), [shown(1, a, 0.25)], 6999.75, 2);
  });
  it('accounts for time spent rendering without increasing a delay on clock skew', () => {
    const state = tick(A1(), 6900);
    expect(toastDelay(state, 6950)).toBe(50);
    expect(toastDelay(state, 7010)).toBe(0);
    expect(toastDelay(state, 6800)).toBe(100);
    expect(toastDelay(pause(state, 'focus', true, 6910), 7050)).toBeNull();
  });

  it('bounds the delay at zero when a running state has no time left', () => {
    for (const left of [0, -0.25]) {
      const state = { ...A1(), shown: [shown(1, a, left)] };
      const before = structuredClone(state);
      expect(toastDelay(state)).toBe(0);
      expect(state).toEqual(before);
    }
  });
  it('promotes older waiting entries before a simultaneous arrival', () => {
    check(arrive(A5(), [f], 6000), [shown(4, d), shown(5, e), shown(6, f)], 6000, 7);
  });
  it('assigns distinct toast IDs on repeat finishes of the same playlist', () => {
    const first = { event: groupEvent(G, 1), seenAt: 100 };
    const second = { event: groupEvent(G, 2), seenAt: 200 };
    check(arrive(TOASTS_EMPTY, [first, second], 200), [shown(1, first), shown(2, second)], 200, 3);
  });
  it('clears focus on dismissal even when there are other shown toasts', () => {
    check(dismiss(pause(A5(), 'focus', true, 1000), 2, 3000), [shown(1, a, 5000), shown(3, c, 5000), shown(4, d)], 3000, 5, [e]);
  });
  it('never caps waiting entries while visible', () => {
    const batch = Array.from({ length: 30 }, (_, i) => entry('batch' + i, i));
    check(arrive(TOASTS_EMPTY, batch, 0), batch.slice(0, 3).map((item, i) => shown(i + 1, item)), 0, 4, batch.slice(3));
  });
});


it('preserves the queue invariants for 500 sequences of 30 steps (seed 198)', () => {
  let x = 198;
  let c = 0;
  const next = () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0);
  const rand = (n: number) => next() % n;
  for (let seq = 0; seq < 500; seq++) {
    let state = TOASTS_EMPTY;
    let now = 0;
    for (let i = 0; i < 30; i++) {
      now += rand(4001);
      const k = rand(20);
      const before = state;
      for (const toast of before.shown) Object.freeze(toast);
      Object.freeze(before.shown);
      Object.freeze(before.waiting);
      Object.freeze(before);
      if (k < 6) {
        const entries = Array.from({ length: rand(4) }, () => entry('p' + c++, now));
        state = toastArrive(before, entries, now);
      } else if (k < 10) state = toastTick(before, now);
      else if (k < 16) state = toastPause(before, k < 12 ? 'hover' : k < 14 ? 'focus' : 'dialog', rand(2) === 1, now);
      else if (k < 19) state = toastDismiss(before, rand(before.nextId + 1), now);
      else {
        const out = toastHide(before);
        expect(out.waiting).toEqual(before.waiting);
        state = out.state;
      }

      const ids = state.shown.map((toast: ShownToast) => toast.id);
      const lefts = state.shown.map((toast: ShownToast) => toast.left);
      const running = ids.length > 0 && !state.hover && !state.focus && !state.dialog;
      const context = 'sequence ' + seq + ', step ' + i + ', k=' + k;
      expect({
        fresh: state !== before,
        withinLimit: ids.length <= 3,
        waitingOnlyWhenFull: !state.waiting.length || ids.length === 3,
        clockSet: state.since !== null,
        validDurations: lefts.every((left: number) => left > 0 && left <= 6000),
        distinctIds: new Set(ids).size === ids.length,
        assignedIds: ids.every((id: number) => id < state.nextId),
        monotonicIds: state.nextId >= before.nextId,
        delay: toastDelay(state),
        emptyFlagsCleared: ids.length > 0 || (!state.hover && !state.focus),
      }, context).toEqual({
        fresh: true, withinLimit: true, waitingOnlyWhenFull: true, clockSet: running, validDurations: true,
        distinctIds: true, assignedIds: true, monotonicIds: true, delay: running ? Math.min(...lefts) : null, emptyFlagsCleared: true,
      });
    }
  }
});

const G: Group = { id: 'g1', title: 'Course', url: 'https://example.com/list', dir: 'D:\\Dl\\Course', createdAt: 1 };
const G2 = { ...G, id: 'g2', title: 'Other' };
const lone = (id: string, state: JobState) => makeJob({ id, state });
const member = (id: string, state: JobState, index: number, group = G) => makeJob({ id, state, index, groupId: group.id });
const snap = (jobs: Job[], groups: Group[] = [G]): Snapshot => ({ jobs, groups });
const groupEvent = (group: Group, done: number): FinishedEvent => ({ kind: 'group', group, done, failed: 0, skipped: 0 });
const jobEvent = (job: Job): FinishedEvent => ({ kind: 'job', job });
const A = member('A', 'done', 1);
const queued = member('B', 'queued', 2);
const active = member('B', 'downloading', 2);
const done = member('B', 'done', 2);
const X = lone('X', 'done');
const Y = lone('Y', 'done');
const cancelBefore = snap([A, member('B', 'paused', 2)]);
const cancelAfter = snap([A]);
const empty = snap([], []);

function receive(prev: Snapshot, next: Snapshot, marked: string[], events: FinishedEvent[], kept: string[]) {
  const marks = new Set(marked);
  const before = structuredClone({ prev, next, marks, events });
  const result = receiveStep(prev, next, marks);
  expect({ prev, next, marks, events }).toEqual(before);
  expect(result.events).toEqual(events);
  expect(result.marks).toEqual(new Set(kept));
  expect(result.marks !== marks).toBe(true);
}

describe('receiveStep (6.3)', () => {
  it('R1 reports a group with a remaining done member', () => receive(cancelBefore, cancelAfter, [], [groupEvent(G, 1)], []));
  it('R2 suppresses the group while its cancel is marked', () => receive(cancelBefore, cancelAfter, ['g1'], [], ['g1']));
  it('R3 drops the mark when the playlist leaves', () => receive(cancelAfter, empty, ['g1'], [], []));
  it('R4 reports a lone finish alongside a marked playlist', () => receive(snap([lone('X', 'downloading'), A, queued]), snap([X, A, queued]), ['g1'], [jobEvent(X)], ['g1']));
  it('R5 suppresses an independent member finish during cancel', () => receive(snap([A, active]), snap([A, done]), ['g1'], [], ['g1']));
  it('R6 reports both done members without a mark', () => receive(snap([A, active]), snap([A, done]), [], [groupEvent(G, 2)], []));
  it('R7 suppresses only the marked one of two finishing groups', () => {
    receive(snap([A, queued, member('C', 'downloading', 1, G2)], [G, G2]), snap([A, done, member('C', 'done', 1, G2)], [G, G2]), ['g1'], [groupEvent(G2, 1)], ['g1']);
  });
  it('R8 prunes an unknown mark even for empty snapshots', () => receive(empty, empty, ['gone'], [], []));
  it('preserves interleaved event order and keeps jobs even when their ID matches a mark', () => {
    const prev = snap([lone('Y', 'queued'), A, queued, member('C', 'queued', 1, G2), lone('X', 'queued')], [G, G2]);
    const next = snap([Y, A, done, member('C', 'done', 1, G2), X], [G, G2]);
    receive(prev, next, ['g1', 'X'], [jobEvent(Y), groupEvent(G2, 1), jobEvent(X)], ['g1']);
  });
  it('retains marks by group presence even without members, and prunes an orphan member mark', () => {
    receive(empty, snap([member('C', 'queued', 1, G2)], [G]), ['g1', 'g2'], [], ['g1']);
  });
});

describe('group cancel marks', () => {
  it.each([
    { name: 'add', change: markCancel, ids: [], expected: ['g1'] },
    { name: 'duplicate add', change: markCancel, ids: ['g1'], expected: ['g1'] },
    { name: 'add alongside another mark', change: markCancel, ids: ['g2'], expected: ['g2', 'g1'] },
    { name: 'remove', change: unmarkCancel, ids: ['g1', 'g2'], expected: ['g2'] },
    { name: 'absent remove', change: unmarkCancel, ids: [], expected: [] },
  ])('$name returns a new set and preserves the input', ({ change, ids, expected }) => {
    const marks = new Set(ids);
    const result = change(marks, 'g1');
    expect(result !== marks).toBe(true);
    expect(result).toEqual(new Set(expected));
    expect(marks).toEqual(new Set(ids));
  });
});
