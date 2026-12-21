import { describe, expect, it } from 'vitest';
import { dueOnVisible, holdHidden, holdWaiting, LATE_TOAST_MS, type FinishedEvent, type HeldFinish } from '../../src/renderer/src/model/finished';
import { makeJob } from '../helpers';

const event = (id: string): FinishedEvent => ({ kind: 'job', job: makeJob({ id, state: 'done' }) });
const entry = (id: string, seenAt: number): HeldFinish => ({ event: event(id), seenAt });
const a = entry('a', 100);
const b = entry('b', 200);
const x = entry('x', 50);
const h21 = Array.from({ length: 21 }, (_, i) => entry('h' + i, i + 1));
const h20 = h21.slice(0, 20);
const invalidCaps = [0, -1, 1.5, NaN, Infinity, -Infinity];

// Compare values before checking freshness: the functions may share unmodified entries.
function check(inputs: unknown[][], expected: HeldFinish[], call: () => HeldFinish[]) {
  const before = structuredClone(inputs);
  const wanted = structuredClone(expected);
  const result = call();
  expect(inputs).toEqual(before);
  expect(result).toEqual(wanted);
  for (const input of inputs) expect(result === input).toBe(false);
}

describe('holdHidden', () => {
  function hidden(held: HeldFinish[], events: FinishedEvent[], seenAt: number, cap: number | undefined, expected: HeldFinish[]) {
    check([held, events], expected, () => holdHidden(held, events, seenAt, cap));
  }

  it('stamps every new event with the receipt time in arrival order', () => {
    hidden([], [a.event, b.event], 700, undefined, [{ event: a.event, seenAt: 700 }, { event: b.event, seenAt: 700 }]);
  });

  it.each([undefined, 20, ...invalidCaps])('keeps the newest twenty with cap %s', (cap) => {
    hidden(h20, [a.event], 700, cap, [...h20.slice(1), { event: a.event, seenAt: 700 }]);
    hidden(h21, [], 5, cap, h21.slice(1));
  });

  it('keeps the newest entry even when a batch alone exceeds a custom cap of one', () => {
    hidden([x], [a.event, b.event], 700, 1, [{ event: b.event, seenAt: 700 }]);
  });

  it.each([0, 1, 19, 20, 21])('still applies the cap when adding nothing to %i entries', (size) => {
    const held = h21.slice(0, size);
    hidden(held, [], 5, 20, held.slice(-20));
  });
});

describe('holdWaiting', () => {
  function waiting(held: HeldFinish[], added: HeldFinish[], cap: number | undefined, expected: HeldFinish[]) {
    check([held, added], expected, () => holdWaiting(held, added, cap));
  }

  it('preserves each queued receipt time', () => waiting([], [a, b], 20, [a, b]));
  it('appends after already held entries', () => waiting([x], [a], 20, [x, a]));
  it('evicts from the start at cap two', () => waiting([x], [a, b], 2, [a, b]));
  it('keeps the last arrival at cap one', () => waiting([x], [a, b], 1, [b]));
  it('copies an unchanged held list', () => waiting([x], [], 20, [x]));
  it('retains exactly twenty when adding nothing', () => waiting(h20, [], 20, h20));
  it('evicts the oldest of twenty-one even when adding nothing', () => waiting(h21, [], 20, h21.slice(1)));

  it.each([undefined, ...invalidCaps])('uses twenty for cap %s', (cap) => {
    waiting([x], [a, b], cap, [x, a, b]);
    waiting(h20, [a], cap, [...h20.slice(1), a]);
    waiting(h21, [], cap, h21.slice(1));
  });
});

describe('dueOnVisible', () => {
  const original = entry('original', 1000);
  function due(held: HeldFinish[], now: number, expected: HeldFinish[], windowMs?: number) {
    check([held], expected, () => dueOnVisible(held, now, windowMs));
  }

  it('defaults to a 30 second window', () => expect(LATE_TOAST_MS).toBe(30_000));
  it.each([999, 1000, 30_000, 31_000])('releases the original entry at %i', (now) => due([original], now, [original]));
  it.each([31_001, 32_000])('drops the expired entry at %i', (now) => due([original], now, []));
  it('filters individual entries in their original order', () => {
    const older = entry('old', 0);
    const recent = entry('recent', 5000);
    due([older, recent], 32_000, [recent]);
    due([recent, older, original], 31_000, [recent, original]);
  });
  it('copies an empty list', () => due([], 1234, []));
  it('honors the supplied window including an exact zero window', () => {
    due([original], 1010, [original], 10);
    due([original], 1011, [], 10);
    due([original], 1000, [original], 0);
    due([original], 1001, [], 0);
  });
  it('preserves the original expiry through a second hide', () => {
    const released = dueOnVisible([original], 30_000);
    expect(released).toEqual([original]);
    const heldAgain = holdWaiting([], released);
    expect(heldAgain).toEqual([original]);
    due(heldAgain, 31_001, []);
  });
  it('preserves a playlist finish and its counts alongside a job across hide and release', () => {
    const group = { id: 'g1', title: 'Course', url: 'https://example.com/list', dir: 'D:\\Dl\\Course', createdAt: 1 };
    const finish: FinishedEvent = { kind: 'group', group, done: 2, failed: 1, skipped: 3 };
    const held = holdHidden([a], [finish], 500);
    expect(held).toEqual([a, { event: finish, seenAt: 500 }]);
    const waiting = holdWaiting([], held);
    due(waiting, 30_100, [a, { event: finish, seenAt: 500 }]);
  });
});
