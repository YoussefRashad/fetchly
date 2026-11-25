// C4 amendment 1, A4: the flash controller (src/renderer/src/model/flash.ts), sequences S1 to S21 of A4's table.
// C4 amendment 2, B1: the same controller with the `skipped` field of the state and visibility events and the `skip` event
// (a row that content-visibility is skipping), sequences S22 to S30 of B1's table; S1 to S21 keep their meaning with
// `skipped` false, and S18, S19 and S20 gain the new event and the skipped-true forms ("C4 B1 Sn").
// Every sequence asserts the phase, flashOverlay and flashListening after every step, and where the table says "the same
// object" or FLASH_IDLE it asserts the identity with toBe. Times are `now` values in ms, B is FLASH_LATE_MS, and `reduced`
// and `skipped` are false unless a step says otherwise. A case that goes beyond the literal sequence of the table (a
// variant of it, or a row of the transition table that no S-sequence reaches) carries the number of the sequence it
// belongs to.
//
// The module is read through its exports only: it reads no clock and no DOM, so it runs here under node.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FLASH_IDLE, flashListening, flashOverlay, flashStep, type FlashEvent, type FlashPhase, type FlashState } from '../../src/renderer/src/model/flash';
import { FLASH_LATE_MS } from '../../src/renderer/src/model/laneView';
import type { JobState } from '../../src/shared/types';

const B = FLASH_LATE_MS;

const STATES: JobState[] = ['queued', 'probing', 'downloading', 'paused', 'merging', 'done', 'failed', 'skipped'];
/** The five states 6.3 lists as playing or holding a flash when the job becomes done. */
const BEFORE_DONE: JobState[] = ['downloading', 'merging', 'paused', 'failed', 'queued'];

/** A job becomes done. `skipped`: the row's contents are skipped by content-visibility at that moment (B1). */
const finish = (hidden: boolean, reduced = false, prev: JobState = 'downloading', skipped = false): FlashEvent => ({ type: 'state', prev, next: 'done', hidden, reduced, skipped });
/** A visibilitychange to visible, or the starting check that finds the window visible. */
const becomeVisible = (reduced = false, skipped = false): FlashEvent => ({ type: 'visibility', hidden: false, reduced, skipped });
/** A visibilitychange to hidden. */
const becomeHidden = (reduced = false, skipped = false): FlashEvent => ({ type: 'visibility', hidden: true, reduced, skipped });
/** The row's contents are now skipped by content-visibility, or were when the overlay's listener started (B1 point 3). */
const SKIP: FlashEvent = { type: 'skip' };
const ANIMATION_END: FlashEvent = { type: 'animationEnd' };
const ANIMATION_CANCEL: FlashEvent = { type: 'animationCancel' };
const REDUCE: FlashEvent = { type: 'reduce' };

interface Step {
  event: FlashEvent;
  now: number;
  /** The phase after the step. */
  phase: FlashPhase;
  /** `same`: the state is the very object it was before the step. `idle`: it is FLASH_IDLE itself. */
  is?: 'same' | 'idle';
  /** The finishAt after the step. Never asserted for the idle phase, where it is not meaningful. */
  finishAt?: number;
}

/** The phase, the overlay and the listener of a state, all three: the overlay is mounted when playing, the listener runs unless idle. */
function expectPhase(state: FlashState, phase: FlashPhase, where: string): void {
  expect(state.phase, `${where}: phase`).toBe(phase);
  expect(flashOverlay(state), `${where}: flashOverlay`).toBe(phase === 'playing');
  expect(flashListening(state), `${where}: flashListening`).toBe(phase !== 'idle');
}

/** Runs the steps from a state; checks every step, and returns the state after each. */
function run(steps: readonly Step[], from: FlashState = FLASH_IDLE): FlashState[] {
  expectPhase(from, from.phase, 'the start');
  const states: FlashState[] = [];
  let state = from;
  steps.forEach((step, i) => {
    const where = `step ${i + 1} (${step.event.type} at ${step.now})`;
    const next = flashStep(state, step.event, step.now);
    expectPhase(next, step.phase, where);
    if (step.is === 'same') expect(next, `${where}: the same object`).toBe(state);
    if (step.is === 'idle') expect(next, `${where}: FLASH_IDLE itself`).toBe(FLASH_IDLE);
    if (step.finishAt !== undefined) expect(next.finishAt, `${where}: finishAt`).toBe(step.finishAt);
    states.push(next);
    state = next;
  });
  return states;
}

/** Freezes a value and everything it holds, so a function that writes to its argument throws (modules are strict). */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key]);
  }
  return value;
}

/** FLASH_IDLE is shared by every row: whatever a test does, it must come out as it went in. */
afterEach(() => {
  expect(FLASH_IDLE).toEqual({ phase: 'idle', finishAt: 0 });
});

describe('flash controller (C4 A4): the state', () => {
  it('(C4 A4) FLASH_IDLE is { phase: idle, finishAt: 0 }, with no overlay and no listener', () => {
    expect(FLASH_IDLE).toEqual({ phase: 'idle', finishAt: 0 });
    expectPhase(FLASH_IDLE, 'idle', 'FLASH_IDLE');
  });

  it('(C4 A4) flashOverlay is true exactly when the phase is playing, and flashListening exactly when it is not idle, whatever the finishAt', () => {
    for (const finishAt of [0, 1, 4000, B, -5]) {
      expectPhase({ phase: 'idle', finishAt }, 'idle', `idle at ${finishAt}`);
      expectPhase({ phase: 'held', finishAt }, 'held', `held at ${finishAt}`);
      expectPhase({ phase: 'playing', finishAt }, 'playing', `playing at ${finishAt}`);
    }
  });
});

describe('flash controller (C4 A4): a flash that starts visible', () => {
  it('(C4 A4 S1) downloading to done while visible at 0 plays; animationEnd at 1800 settles', () => {
    const states = run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: ANIMATION_END, now: 1800, phase: 'idle', is: 'idle' },
    ]);
    expect(states[1]).toBe(FLASH_IDLE);
  });

  it.each(BEFORE_DONE)('(C4 A4 S1) %s to done while visible plays, and finishAt is the now of the finish (not 0)', (prev) => {
    run([
      { event: finish(false, false, prev), now: 1234, phase: 'playing', finishAt: 1234 },
      { event: ANIMATION_END, now: 3034, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 A4 S1) the finish gives a new state for the row: it is not FLASH_IDLE and not the state it came from', () => {
    const [playing] = run([{ event: finish(false), now: 7, phase: 'playing', finishAt: 7 }]);
    expect(playing).not.toBe(FLASH_IDLE);
    expect(playing).toEqual({ phase: 'playing', finishAt: 7 });
  });
});

describe('flash controller (C4 A4): a flash that is held while the window is hidden, and the bound', () => {
  it.each([0, B - 1, B])('(C4 A4 S2) done while hidden at 0 is held; visible at %i plays, with finishAt 0', (at) => {
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(), now: at, phase: 'playing', finishAt: 0 },
    ]);
  });

  it.each(BEFORE_DONE)('(C4 A4 S2) %s to done while hidden is held, and finishAt is the now of the finish', (prev) => {
    run([{ event: finish(true, false, prev), now: 321, phase: 'held', finishAt: 321 }]);
  });

  it('(C4 A4 S2) the held flash became playing as a new state: the held one is not changed, and the finishAt is carried over, not read again', () => {
    const [held, playing] = run([
      { event: finish(true), now: 100, phase: 'held', finishAt: 100 },
      { event: becomeVisible(), now: 100 + B - 1, phase: 'playing', finishAt: 100 },
    ]);
    expect(held).toEqual({ phase: 'held', finishAt: 100 });
    expect(playing).not.toBe(held);
  });

  it('(C4 A4 S3) done while hidden at 0; visible at B + 1 settles to FLASH_IDLE, and the overlay was never mounted', () => {
    const states = run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(), now: B + 1, phase: 'idle', is: 'idle' },
    ]);
    for (const state of states) expect(flashOverlay(state)).toBe(false);
  });

  it('(C4 A4 S3) the bound is counted from the finish: finish at 1000, visible at 1000 + B plays, at 1000 + B + 1 settles', () => {
    run([
      { event: finish(true), now: 1000, phase: 'held', finishAt: 1000 },
      { event: becomeVisible(), now: 1000 + B, phase: 'playing', finishAt: 1000 },
    ]);
    run([
      { event: finish(true), now: 1000, phase: 'held', finishAt: 1000 },
      { event: becomeVisible(), now: 1000 + B + 1, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 A4 S4, FN-2) done while hidden at 0, then the starting check finds the window visible at 0: it plays', () => {
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(), now: 0, phase: 'playing', finishAt: 0 },
    ]);
  });

  it('(C4 A4 S4, FN-2) the starting check finds the window still hidden: the flash stays held, the same object (table: any, visibility hidden)', () => {
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeHidden(), now: 0, phase: 'held', is: 'same', finishAt: 0 },
      { event: becomeHidden(true), now: B + 1, phase: 'held', is: 'same', finishAt: 0 },
    ]);
  });
});

describe('flash controller (C4 A4): a flash that plays and is interrupted by the window (FN-1, R4, N8)', () => {
  it('(C4 A4 S5, FN-1) play at 0; hidden at 50; visible at 100: the same object, still playing', () => {
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeHidden(), now: 50, phase: 'playing', is: 'same', finishAt: 0 },
      { event: becomeVisible(), now: 100, phase: 'playing', is: 'same', finishAt: 0 },
    ]);
  });

  it('(C4 A4 S5, FN-1) a return inside the bound keeps the flash whatever reduced is (the reduce event handles it): the same object', () => {
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeHidden(true), now: 50, phase: 'playing', is: 'same' },
      { event: becomeVisible(true), now: 100, phase: 'playing', is: 'same', finishAt: 0 },
    ]);
  });

  it('(C4 A4 S6, FN-1) play at 0; hidden at 50; visible at B + 1 settles to FLASH_IDLE', () => {
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeHidden(), now: 50, phase: 'playing', is: 'same' },
      { event: becomeVisible(), now: B + 1, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 A4 S6, FN-1) the boundary still plays: visible at exactly B is the same object; with reduced true a late return settles too', () => {
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeHidden(), now: 50, phase: 'playing', is: 'same' },
      { event: becomeVisible(), now: B, phase: 'playing', is: 'same', finishAt: 0 },
    ]);
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeVisible(true), now: B + 1, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 A4 S6, FN-1) a visible window without a hide in between is also judged: visible at B + 1 settles (the event carries no memory of a hide)', () => {
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeVisible(), now: B + 1, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 A4 S7, N8) play at 0; hidden 50; visible 100; hidden 150; visible 30000: still listening after 100, FLASH_IDLE at 30000', () => {
    const states = run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeHidden(), now: 50, phase: 'playing', is: 'same' },
      { event: becomeVisible(), now: 100, phase: 'playing', is: 'same' },
      { event: becomeHidden(), now: 150, phase: 'playing', is: 'same' },
      { event: becomeVisible(), now: 30000, phase: 'idle', is: 'idle' },
    ]);
    expect(flashListening(states[2] as FlashState), 'still listening after the first return').toBe(true);
    expect(flashListening(states[3] as FlashState), 'still listening while hidden again').toBe(true);
    expect(flashListening(states[4] as FlashState), 'the listener is dropped when it settles').toBe(false);
  });

  it('(C4 A4 S7, N8) the guard is for every return, however many: three interruptions inside the bound, the fourth late', () => {
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeHidden(), now: 10, phase: 'playing', is: 'same' },
      { event: becomeVisible(), now: 20, phase: 'playing', is: 'same' },
      { event: becomeHidden(), now: 30, phase: 'playing', is: 'same' },
      { event: becomeVisible(), now: 40, phase: 'playing', is: 'same' },
      { event: becomeHidden(), now: 50, phase: 'playing', is: 'same' },
      { event: becomeVisible(), now: B, phase: 'playing', is: 'same' },
      { event: becomeHidden(), now: B + 5, phase: 'playing', is: 'same' },
      { event: becomeVisible(), now: B + 6, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 A4 S8, R4) hold at 0; visible at 9000 (playing); hidden 9100; visible 10100: FLASH_IDLE at 10100', () => {
    expect(9000, 'the sequence needs B between 9000 and 10100').toBeLessThanOrEqual(B);
    expect(10100).toBeGreaterThan(B);
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(), now: 9000, phase: 'playing', finishAt: 0 },
      { event: becomeHidden(), now: 9100, phase: 'playing', is: 'same', finishAt: 0 },
      { event: becomeVisible(), now: 10100, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 A4 S9, R4) hold at 0; visible 5000; hidden 5100; visible B: playing at B, finishAt still 0', () => {
    const states = run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(), now: 5000, phase: 'playing', finishAt: 0 },
      { event: becomeHidden(), now: 5100, phase: 'playing', is: 'same', finishAt: 0 },
      { event: becomeVisible(), now: B, phase: 'playing', is: 'same', finishAt: 0 },
    ]);
    expect(states[3]).toEqual({ phase: 'playing', finishAt: 0 });
  });

  it('(C4 A4 S9, R4) the bound is counted from the finish, never from the start of playback: playback that started at 5000 is late at B + 1', () => {
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(), now: 5000, phase: 'playing', finishAt: 0 },
      { event: becomeHidden(), now: 5100, phase: 'playing', is: 'same' },
      { event: becomeVisible(), now: B + 1, phase: 'idle', is: 'idle' },
    ]);
  });
});

describe('flash controller (C4 A4): reduced motion (A3)', () => {
  it('(C4 A4 S10, A3 rule 1) done while visible with reduced true: FLASH_IDLE, the same object as before', () => {
    const [state] = run([{ event: finish(false, true), now: 0, phase: 'idle', is: 'idle' }]);
    expect(state).toBe(FLASH_IDLE);
  });

  it.each(BEFORE_DONE)('(C4 A4 S10, A3 rule 1) %s to done while visible with reduced true: no overlay and no listener, at any now', (prev) => {
    for (const now of [0, 1234, B, B + 1]) {
      const next = flashStep(FLASH_IDLE, finish(false, true, prev), now);
      expect(next).toBe(FLASH_IDLE);
      expectPhase(next, 'idle', `at ${now}`);
    }
  });

  it('(C4 A4 S11, A3 rule 3) play at 0; reduce at 500: FLASH_IDLE', () => {
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: REDUCE, now: 500, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 A4 S11, A3 rule 3) the starting check of the media listener is the same event: reduce at the very moment of the mount settles', () => {
    run([
      { event: finish(false), now: 3000, phase: 'playing', finishAt: 3000 },
      { event: REDUCE, now: 3000, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 A4 S12) after S11: visible, animationEnd, animationCancel and reduce at 60000 each give FLASH_IDLE, and the overlay never returns', () => {
    const settled = run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: REDUCE, now: 500, phase: 'idle', is: 'idle' },
    ])[1] as FlashState;
    for (const [name, event] of [
      ['visibility visible', becomeVisible()],
      ['visibility visible, reduced', becomeVisible(true)],
      ['visibility hidden', becomeHidden()],
      ['animationEnd', ANIMATION_END],
      ['animationCancel', ANIMATION_CANCEL],
      ['reduce', REDUCE],
    ] as const) {
      const next = flashStep(settled, event, 60000);
      expect(next, name).toBe(FLASH_IDLE);
      expectPhase(next, 'idle', name);
    }
    // And in a row, one after the other, from the same settled state.
    run(
      [
        { event: becomeVisible(), now: 60000, phase: 'idle', is: 'idle' },
        { event: ANIMATION_END, now: 60001, phase: 'idle', is: 'idle' },
        { event: ANIMATION_CANCEL, now: 60002, phase: 'idle', is: 'idle' },
        { event: REDUCE, now: 60003, phase: 'idle', is: 'idle' },
      ],
      settled,
    );
  });

  it('(C4 A4 S13) hold at 0; visible at 1000 with reduced true: FLASH_IDLE, the overlay never mounted', () => {
    const states = run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(true), now: 1000, phase: 'idle', is: 'idle' },
    ]);
    for (const state of states) expect(flashOverlay(state)).toBe(false);
  });

  it('(C4 A4 S13) late and reduced together settle too, and reduced at the very first moment of the return (now 0) settles', () => {
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(true), now: B + 1, phase: 'idle', is: 'idle' },
    ]);
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(true), now: 0, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 A4 S14) done while hidden with reduced true at 0 is held; reduce at 10 stays held; visible at 1000 with reduced false plays', () => {
    run([
      { event: finish(true, true), now: 0, phase: 'held', finishAt: 0 },
      { event: REDUCE, now: 10, phase: 'held', is: 'same', finishAt: 0 },
      { event: becomeVisible(false), now: 1000, phase: 'playing', finishAt: 0 },
    ]);
  });

  it('(C4 A4 S14) a held flash ignores animationEnd, animationCancel and reduce: the same object, whenever they come', () => {
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: ANIMATION_END, now: 5, phase: 'held', is: 'same', finishAt: 0 },
      { event: ANIMATION_CANCEL, now: 6, phase: 'held', is: 'same', finishAt: 0 },
      { event: REDUCE, now: 7, phase: 'held', is: 'same', finishAt: 0 },
      { event: ANIMATION_END, now: B + 100, phase: 'held', is: 'same', finishAt: 0 },
    ]);
  });

  it('(C4 A4 S14) done while hidden is held whatever reduced is at the finish (table: hold, any reduced)', () => {
    for (const reduced of [false, true]) {
      run([{ event: finish(true, reduced), now: 55, phase: 'held', finishAt: 55 }]);
    }
  });
});

describe('flash controller (C4 A4): cancel, several rows, odd inputs', () => {
  it('(C4 A4 S15) play at 0; animationCancel at 300: FLASH_IDLE', () => {
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: ANIMATION_CANCEL, now: 300, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 A4 S16) three rows held at 0, 4000 and 9500; one visible event at 12000 applied to each: FLASH_IDLE, playing, playing', () => {
    const held = [0, 4000, 9500].map((at) => run([{ event: finish(true), now: at, phase: 'held', finishAt: at }])[0] as FlashState);
    const [a, b, c] = held.map((state) => flashStep(state, becomeVisible(), 12000));
    expectPhase(a as FlashState, 'idle', 'the row held at 0');
    expect(a).toBe(FLASH_IDLE);
    expectPhase(b as FlashState, 'playing', 'the row held at 4000');
    expect(b?.finishAt).toBe(4000);
    expectPhase(c as FlashState, 'playing', 'the row held at 9500');
    expect(c?.finishAt).toBe(9500);
    // Each row decides alone: the three held states were not changed by the one event.
    expect(held.map((state) => state.finishAt)).toEqual([0, 4000, 9500]);
    expect(held.every((state) => state.phase === 'held')).toBe(true);
  });

  it('(C4 A4 S16) several rows, each from FLASH_IDLE with its own clock: the offset boundary of each row (finish 1000 plays at 1000 + B)', () => {
    const row = (at: number) => run([{ event: finish(true), now: at, phase: 'held', finishAt: at }])[0] as FlashState;
    expect(flashStep(row(1000), becomeVisible(), 1000 + B).phase).toBe('playing');
    expect(flashStep(row(1000), becomeVisible(), 1000 + B + 1)).toBe(FLASH_IDLE);
    expect(flashStep(row(2500), becomeVisible(), 1000 + B + 1).phase, 'a later finish has more time').toBe('playing');
  });

  it('(C4 A4 S17) no finish: the five pairs of 6.3 that give none, hidden and visible, reduced or not: the same object', () => {
    const pairs: Array<[JobState, JobState]> = [
      ['done', 'done'],
      ['done', 'failed'],
      ['downloading', 'failed'],
      ['queued', 'queued'],
      ['downloading', 'skipped'],
    ];
    for (const [prev, next] of pairs) {
      for (const hidden of [false, true]) {
        for (const reduced of [false, true]) {
          const event: FlashEvent = { type: 'state', prev, next, hidden, reduced, skipped: false };
          const steps: Step[] = [{ event, now: 10, phase: 'idle', is: 'same' }];
          run(steps);
          expect(flashStep(FLASH_IDLE, event, 10), `${prev} to ${next}`).toBe(FLASH_IDLE);
        }
      }
    }
  });

  it('(C4 A4 S17) no finish: every prev and next pair of the eight states, unless prev is not done and next is done, gives the same object', () => {
    let none = 0;
    for (const prev of STATES) {
      for (const next of STATES) {
        if (prev !== 'done' && next === 'done') continue;
        none += 1;
        for (const hidden of [false, true]) {
          for (const reduced of [false, true]) {
            const event: FlashEvent = { type: 'state', prev, next, hidden, reduced, skipped: false };
            expect(flashStep(FLASH_IDLE, event, 99), `${prev} to ${next}, hidden ${hidden}, reduced ${reduced}`).toBe(FLASH_IDLE);
          }
        }
      }
    }
    expect(none, 'the rule leaves 64 - 7 pairs').toBe(57);
  });

  it('(C4 A4 S17) a pair that gives no finish keeps the very idle object it was given, not FLASH_IDLE, when that is another object', () => {
    const idle: FlashState = { phase: 'idle', finishAt: 0 };
    const next = flashStep(idle, { type: 'state', prev: 'done', next: 'done', hidden: false, reduced: false, skipped: false }, 5);
    expect(next).toBe(idle);
  });

  it('(C4 A4 S18) a second finish, failed to done at 5000, from held and from playing: the same object, finishAt unchanged', () => {
    const second: FlashEvent = { type: 'state', prev: 'failed', next: 'done', hidden: false, reduced: false, skipped: false };
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: second, now: 5000, phase: 'held', is: 'same', finishAt: 0 },
    ]);
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: second, now: 5000, phase: 'playing', is: 'same', finishAt: 0 },
    ]);
  });

  it('(C4 A4 S18, C4 B1) from held and from playing, every state event is ignored, whatever the pair, hidden, reduced and skipped', () => {
    const held = run([{ event: finish(true), now: 100, phase: 'held', finishAt: 100 }])[0] as FlashState;
    const playing = run([{ event: finish(false), now: 100, phase: 'playing', finishAt: 100 }])[0] as FlashState;
    for (const from of [held, playing]) {
      for (const prev of STATES) {
        for (const next of STATES) {
          for (const hidden of [false, true]) {
            for (const reduced of [false, true]) {
              for (const skipped of [false, true]) {
                const event: FlashEvent = { type: 'state', prev, next, hidden, reduced, skipped };
                const after = flashStep(from, event, 5000);
                expect(after, `${from.phase}: ${prev} to ${next}, hidden ${hidden}, reduced ${reduced}, skipped ${skipped}`).toBe(from);
              }
            }
          }
        }
      }
    }
  });

  it('(C4 B1 S18) a second finish with skipped true, failed to done at 5000, from held and from playing: the same object, finishAt unchanged', () => {
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: finish(false, false, 'failed', true), now: 5000, phase: 'held', is: 'same', finishAt: 0 },
    ]);
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: finish(false, false, 'failed', true), now: 5000, phase: 'playing', is: 'same', finishAt: 0 },
    ]);
  });

  it('(C4 A4 S19, C4 B1) every event on FLASH_IDLE except a starting state gives FLASH_IDLE itself, at any now (skip and the skipped-true forms included)', () => {
    const events: Array<[string, FlashEvent]> = [
      ['visibility visible', becomeVisible()],
      ['visibility visible, reduced', becomeVisible(true)],
      ['visibility visible, skipped', becomeVisible(false, true)],
      ['visibility visible, reduced and skipped', becomeVisible(true, true)],
      ['visibility hidden', becomeHidden()],
      ['visibility hidden, reduced', becomeHidden(true)],
      ['visibility hidden, skipped', becomeHidden(false, true)],
      ['visibility hidden, reduced and skipped', becomeHidden(true, true)],
      ['state, no finish, skipped', { type: 'state', prev: 'done', next: 'failed', hidden: false, reduced: false, skipped: true }],
      ['state, no finish, hidden and skipped', { type: 'state', prev: 'downloading', next: 'failed', hidden: true, reduced: true, skipped: true }],
      ['state, a visible finish, skipped', finish(false, false, 'downloading', true)],
      ['state, a visible finish, reduced and skipped', finish(false, true, 'merging', true)],
      ['skip', SKIP],
      ['animationEnd', ANIMATION_END],
      ['animationCancel', ANIMATION_CANCEL],
      ['reduce', REDUCE],
    ];
    for (const now of [0, 50, B, B + 1, 60000, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      for (const [name, event] of events) {
        const next = flashStep(FLASH_IDLE, event, now);
        expect(next, `${name} at ${now}`).toBe(FLASH_IDLE);
        expectPhase(next, 'idle', `${name} at ${now}`);
      }
    }
  });

  it('(C4 A4 S19, C4 B1) the same events on a held and on a playing state do not touch FLASH_IDLE: it still equals its definition after all of them', () => {
    const states = [{ phase: 'held', finishAt: 0 } as const, { phase: 'playing', finishAt: 0 } as const];
    for (const state of states) {
      for (const event of [becomeVisible(), becomeVisible(false, true), becomeVisible(true, true), becomeHidden(), becomeHidden(false, true), SKIP, ANIMATION_END, ANIMATION_CANCEL, REDUCE]) {
        for (const now of [0, B + 1]) flashStep(state, event, now);
      }
    }
    expect(FLASH_IDLE).toEqual({ phase: 'idle', finishAt: 0 });
  });

  it('(C4 A4 S21) hold at 0; visible with now NaN: FLASH_IDLE (flashLate rejects NaN, so the return is late)', () => {
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(), now: Number.NaN, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 A4 S21) hold at 0; visible with now -5: playing (flashLate does not reject a negative elapsed time, 6.3)', () => {
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(), now: -5, phase: 'playing', finishAt: 0 },
    ]);
  });

  it('(C4 A4 S21) the same odd clocks on a playing flash: NaN and Infinity settle, -5 keeps it (the same object)', () => {
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeVisible(), now: Number.NaN, phase: 'idle', is: 'idle' },
    ]);
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeVisible(), now: Number.POSITIVE_INFINITY, phase: 'idle', is: 'idle' },
    ]);
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeVisible(), now: -5, phase: 'playing', is: 'same', finishAt: 0 },
    ]);
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(), now: Number.POSITIVE_INFINITY, phase: 'idle', is: 'idle' },
    ]);
  });
});

// C4 amendment 2, B1: a row whose contents content-visibility is skipping gets no overlay, and an overlay in a row that
// becomes skipped is removed. `skipped` is read by JobRow at the moment of the event and travels in the event, so the
// reducer stays pure; `skip` is the event of the overlay's contentvisibilityautostatechange listener (and of its one starting read).
describe('flash controller (C4 B1): a row that content-visibility is skipping (S22 to S30)', () => {
  /** The clocks a skip or a return can be seen at: inside the bound, at it, past it, and the odd ones (6.3's flashLate rule). */
  const CLOCKS = [0, 1, 4000, B - 1, B, B + 1, 60000, -5, Number.NaN, Number.POSITIVE_INFINITY];

  it.each(BEFORE_DONE)('(C4 B1 S22, point 1) %s to done while visible with skipped true: FLASH_IDLE itself, no overlay and no listener, whatever reduced and now', (prev) => {
    for (const reduced of [false, true]) {
      for (const now of [0, 1234, B, B + 1]) {
        const [state] = run([{ event: finish(false, reduced, prev, true), now, phase: 'idle', is: 'idle' }]);
        expect(state, `reduced ${reduced} at ${now}`).toBe(FLASH_IDLE);
      }
    }
  });

  it.each(BEFORE_DONE)('(C4 B1 S22) the same finish with skipped false plays: the field alone decides (%s to done)', (prev) => {
    run([{ event: finish(false, false, prev, false), now: 1234, phase: 'playing', finishAt: 1234 }]);
  });

  it.each(BEFORE_DONE)('(C4 B1 S23, point 2) %s to done while hidden with skipped true at 0 is held with finishAt 0; visible at 1000 with skipped false plays', (prev) => {
    run([
      { event: finish(true, false, prev, true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(false, false), now: 1000, phase: 'playing', finishAt: 0 },
    ]);
  });

  it('(C4 B1 S23) a hold is a hold whatever skipped and reduced are at the finish (idle, hold, any skipped): held, finishAt the now of the finish', () => {
    for (const skipped of [false, true]) {
      for (const reduced of [false, true]) {
        const [held] = run([{ event: finish(true, reduced, 'downloading', skipped), now: 55, phase: 'held', finishAt: 55 }]);
        expect(held, `skipped ${skipped}, reduced ${reduced}`).toEqual({ phase: 'held', finishAt: 55 });
      }
    }
  });

  it('(C4 B1 S23) skipped is read at the return, not at the finish: a finish with skipped true then a return with skipped false is judged by the bound alone (plays at B, settles at B + 1)', () => {
    run([
      { event: finish(true, false, 'downloading', true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(false, false), now: B, phase: 'playing', finishAt: 0 },
    ]);
    run([
      { event: finish(true, false, 'downloading', true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(false, false), now: B + 1, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 B1 S24, point 1 held) hold at 0; visible at 1000 with skipped true: FLASH_IDLE, the overlay never mounts; then visible with skipped false, skip and animationEnd keep FLASH_IDLE itself', () => {
    const states = run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(false, true), now: 1000, phase: 'idle', is: 'idle' },
      { event: becomeVisible(false, false), now: 1500, phase: 'idle', is: 'idle' },
      { event: SKIP, now: 1800, phase: 'idle', is: 'idle' },
      { event: ANIMATION_END, now: 2000, phase: 'idle', is: 'idle' },
    ]);
    for (const state of states) expect(flashOverlay(state), 'the overlay never mounts').toBe(false);
  });

  it.each(CLOCKS)('(C4 B1 S24) hold at 0; visible with skipped true at %s settles whether or not it is late, with reduced false and true: FLASH_IDLE itself, never mounted', (now) => {
    for (const reduced of [false, true]) {
      const states = run([
        { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
        { event: becomeVisible(reduced, true), now, phase: 'idle', is: 'idle' },
      ]);
      for (const state of states) expect(flashOverlay(state), `reduced ${reduced}`).toBe(false);
    }
  });

  it('(C4 B1 S25, point 3) play at 0; skip at 100: FLASH_IDLE itself, no overlay and no listener', () => {
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: SKIP, now: 100, phase: 'idle', is: 'idle' },
    ]);
  });

  it.each(CLOCKS)('(C4 B1 S25) play at 0; skip at %s: FLASH_IDLE itself (skip carries no clock, so any now settles)', (now) => {
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: SKIP, now, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 B1 S25) a flash that started on a return from hold is removed by skip too', () => {
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(), now: 1000, phase: 'playing', finishAt: 0 },
      { event: SKIP, now: 1100, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 B1 S26, point 3, the starting read) play at 0; skip at 0: FLASH_IDLE', () => {
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: SKIP, now: 0, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 B1 S26) the starting read at the very moment of the mount, at a later clock: finish at 3000, skip at 3000', () => {
    run([
      { event: finish(false, false, 'merging'), now: 3000, phase: 'playing', finishAt: 3000 },
      { event: SKIP, now: 3000, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 B1 S27, point 4) play at 0; hidden at 50; visible at 100 with skipped true: FLASH_IDLE itself, though inside the bound', () => {
    expect(100, 'the return is inside the bound').toBeLessThanOrEqual(B);
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeHidden(), now: 50, phase: 'playing', is: 'same', finishAt: 0 },
      { event: becomeVisible(false, true), now: 100, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 B1 S27) a hide that was itself skipped changes nothing; the return with skipped true settles at the bound too, with reduced true and with no hide in between', () => {
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeHidden(false, true), now: 50, phase: 'playing', is: 'same', finishAt: 0 },
      { event: becomeVisible(true, true), now: B, phase: 'idle', is: 'idle' },
    ]);
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeVisible(false, true), now: 1, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 B1 S27) a flash that started on a return from hold, hidden again and shown with skipped true inside the bound: FLASH_IDLE', () => {
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: becomeVisible(), now: 5000, phase: 'playing', finishAt: 0 },
      { event: becomeHidden(), now: 5100, phase: 'playing', is: 'same', finishAt: 0 },
      { event: becomeVisible(false, true), now: 5200, phase: 'idle', is: 'idle' },
    ]);
  });

  it('(C4 B1 S27) an interruption inside the bound shown with skipped false still keeps the flash: the same object (skipped alone removes it)', () => {
    run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: becomeHidden(), now: 50, phase: 'playing', is: 'same', finishAt: 0 },
      { event: becomeVisible(false, false), now: 100, phase: 'playing', is: 'same', finishAt: 0 },
    ]);
  });

  it.each(CLOCKS)('(C4 B1 S28) skip at %s on a held flash: the same object, finishAt unchanged, however often it comes', (now) => {
    for (const at of [0, 700]) {
      run([
        { event: finish(true), now: at, phase: 'held', finishAt: at },
        { event: SKIP, now, phase: 'held', is: 'same', finishAt: at },
        { event: SKIP, now, phase: 'held', is: 'same', finishAt: at },
      ]);
    }
  });

  it('(C4 B1 S28) a held flash that was skipped is decided at the return: hold at 0; skip at 100; visible with skipped false at 1000 plays; with skipped true it settles', () => {
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: SKIP, now: 100, phase: 'held', is: 'same', finishAt: 0 },
      { event: becomeVisible(false, false), now: 1000, phase: 'playing', finishAt: 0 },
    ]);
    run([
      { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
      { event: SKIP, now: 100, phase: 'held', is: 'same', finishAt: 0 },
      { event: becomeVisible(false, true), now: 1000, phase: 'idle', is: 'idle' },
    ]);
  });

  it.each(CLOCKS)('(C4 B1 S28) skip at %s on an idle state: FLASH_IDLE itself', (now) => {
    run([{ event: SKIP, now, phase: 'idle', is: 'idle' }]);
  });

  it('(C4 B1 S28) skip on an idle state that is not FLASH_IDLE gives that very object (idle, skip: the same object)', () => {
    const idle: FlashState = { phase: 'idle', finishAt: 7 };
    expect(flashStep(idle, SKIP, 100)).toBe(idle);
    expect(idle).toEqual({ phase: 'idle', finishAt: 7 });
  });

  it('(C4 B1 S29) skipped with reduced true at a visible finish: FLASH_IDLE', () => {
    run([{ event: finish(false, true, 'downloading', true), now: 0, phase: 'idle', is: 'idle' }]);
  });

  it('(C4 B1 S29) skipped on a late held return: FLASH_IDLE (with reduced false and true)', () => {
    for (const reduced of [false, true]) {
      run([
        { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
        { event: becomeVisible(reduced, true), now: B + 1, phase: 'idle', is: 'idle' },
      ]);
    }
  });

  it('(C4 B1 S29) skipped on a late playing return: FLASH_IDLE (with reduced false and true)', () => {
    for (const reduced of [false, true]) {
      run([
        { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
        { event: becomeVisible(reduced, true), now: B + 1, phase: 'idle', is: 'idle' },
      ]);
    }
  });

  it('(C4 B1 S29) visibility hidden with skipped true on a held flash: the same object', () => {
    for (const reduced of [false, true]) {
      run([
        { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
        { event: becomeHidden(reduced, true), now: 50, phase: 'held', is: 'same', finishAt: 0 },
        { event: becomeHidden(reduced, true), now: B + 1, phase: 'held', is: 'same', finishAt: 0 },
      ]);
    }
  });

  it('(C4 B1 S29) visibility hidden with skipped true on a playing flash: the same object', () => {
    for (const reduced of [false, true]) {
      run([
        { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
        { event: becomeHidden(reduced, true), now: 50, phase: 'playing', is: 'same', finishAt: 0 },
        { event: becomeHidden(reduced, true), now: B + 1, phase: 'playing', is: 'same', finishAt: 0 },
      ]);
    }
  });

  it('(C4 B1 S29) the visibility rows with skipped true over every clock and both phases: visible gives FLASH_IDLE itself, hidden gives the same object, reduced either way', () => {
    for (const phase of ['held', 'playing'] as const) {
      for (const finishAt of [0, 700]) {
        const from: FlashState = { phase, finishAt };
        for (const now of CLOCKS) {
          for (const reduced of [false, true]) {
            const where = `${phase} at ${finishAt}, now ${now}, reduced ${reduced}`;
            expect(flashStep(from, becomeVisible(reduced, true), now), `${where}: visible, skipped`).toBe(FLASH_IDLE);
            expect(flashStep(from, becomeHidden(reduced, true), now), `${where}: hidden, skipped`).toBe(from);
            expect(flashStep(from, becomeHidden(reduced, false), now), `${where}: hidden, not skipped`).toBe(from);
          }
        }
      }
    }
  });

  it('(C4 B1 S30) after S25: visibility visible, skip, animationEnd, animationCancel and reduce at 60000 each give FLASH_IDLE, and the overlay never returns', () => {
    const settled = run([
      { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
      { event: SKIP, now: 100, phase: 'idle', is: 'idle' },
    ])[1] as FlashState;
    for (const [name, event] of [
      ['visibility visible', becomeVisible()],
      ['visibility visible, reduced', becomeVisible(true)],
      ['visibility visible, skipped', becomeVisible(false, true)],
      ['visibility hidden', becomeHidden()],
      ['skip', SKIP],
      ['animationEnd', ANIMATION_END],
      ['animationCancel', ANIMATION_CANCEL],
      ['reduce', REDUCE],
    ] as const) {
      const next = flashStep(settled, event, 60000);
      expect(next, name).toBe(FLASH_IDLE);
      expectPhase(next, 'idle', name);
    }
    run(
      [
        { event: becomeVisible(), now: 60000, phase: 'idle', is: 'idle' },
        { event: SKIP, now: 60001, phase: 'idle', is: 'idle' },
        { event: ANIMATION_END, now: 60002, phase: 'idle', is: 'idle' },
        { event: ANIMATION_CANCEL, now: 60003, phase: 'idle', is: 'idle' },
        { event: REDUCE, now: 60004, phase: 'idle', is: 'idle' },
      ],
      settled,
    );
  });

  it('(C4 B1 S30) the same after every other way a skip settles a flash: S26, S27, S24 and S22', () => {
    const settledStates: Array<[string, FlashState]> = [
      [
        'S26',
        run([
          { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
          { event: SKIP, now: 0, phase: 'idle', is: 'idle' },
        ])[1] as FlashState,
      ],
      [
        'S27',
        run([
          { event: finish(false), now: 0, phase: 'playing', finishAt: 0 },
          { event: becomeHidden(), now: 50, phase: 'playing', is: 'same' },
          { event: becomeVisible(false, true), now: 100, phase: 'idle', is: 'idle' },
        ])[2] as FlashState,
      ],
      [
        'S24',
        run([
          { event: finish(true), now: 0, phase: 'held', finishAt: 0 },
          { event: becomeVisible(false, true), now: 1000, phase: 'idle', is: 'idle' },
        ])[1] as FlashState,
      ],
      ['S22', run([{ event: finish(false, false, 'downloading', true), now: 0, phase: 'idle', is: 'idle' }])[0] as FlashState],
    ];
    for (const [name, settled] of settledStates) {
      for (const [eventName, event] of [
        ['visibility visible', becomeVisible()],
        ['visibility visible, skipped', becomeVisible(false, true)],
        ['skip', SKIP],
        ['animationEnd', ANIMATION_END],
        ['animationCancel', ANIMATION_CANCEL],
        ['reduce', REDUCE],
      ] as const) {
        const next = flashStep(settled, event, 60000);
        expect(next, `${name}: ${eventName}`).toBe(FLASH_IDLE);
        expectPhase(next, 'idle', `${name}: ${eventName}`);
      }
    }
  });
});

describe('flash controller (C4 A4): purity (S20)', () => {
  const held: FlashState = { phase: 'held', finishAt: 100 };
  const playing: FlashState = { phase: 'playing', finishAt: 100 };
  const starts: Array<[string, FlashState]> = [
    ['idle', { phase: 'idle', finishAt: 0 }],
    ['held', held],
    ['playing', playing],
  ];
  const events: Array<[string, FlashEvent]> = [
    ['state, a finish while visible', finish(false)],
    ['state, a finish while visible, reduced', finish(false, true)],
    ['state, a finish while hidden', finish(true)],
    ['state, a finish while hidden, reduced', finish(true, true)],
    ['state, no finish', { type: 'state', prev: 'done', next: 'failed', hidden: false, reduced: false, skipped: false }],
    ['state, a finish while visible, skipped', finish(false, false, 'downloading', true)],
    ['state, a finish while visible, reduced and skipped', finish(false, true, 'downloading', true)],
    ['state, a finish while hidden, skipped', finish(true, false, 'downloading', true)],
    ['state, no finish, skipped', { type: 'state', prev: 'done', next: 'failed', hidden: false, reduced: false, skipped: true }],
    ['visibility visible', becomeVisible()],
    ['visibility visible, reduced', becomeVisible(true)],
    ['visibility visible, skipped', becomeVisible(false, true)],
    ['visibility visible, reduced and skipped', becomeVisible(true, true)],
    ['visibility hidden', becomeHidden()],
    ['visibility hidden, skipped', becomeHidden(false, true)],
    ['skip', SKIP],
    ['animationEnd', ANIMATION_END],
    ['animationCancel', ANIMATION_CANCEL],
    ['reduce', REDUCE],
  ];
  const clocks = [0, 100, 50, B + 100, B + 101, Number.NaN];

  it('(C4 A4 S20, C4 B1) flashStep on a deep-frozen state and event does not throw, and neither input is changed, for every phase, event (skip and the skipped-true forms included) and clock', () => {
    for (const [startName, start] of starts) {
      for (const [eventName, event] of events) {
        for (const now of clocks) {
          const state = deepFreeze(structuredClone(start));
          const frozen = deepFreeze(structuredClone(event));
          expect(() => flashStep(state, frozen, now), `${startName} + ${eventName} at ${now}`).not.toThrow();
          expect(state, `${startName} + ${eventName} at ${now}: the state`).toEqual(start);
          expect(frozen, `${startName} + ${eventName} at ${now}: the event`).toEqual(event);
        }
      }
    }
  });

  it('(C4 A4 S20, C4 B1) a re-run gives the same result: the same arguments give an equal state, and the same object where nothing changes', () => {
    for (const [, start] of starts) {
      for (const [eventName, event] of events) {
        for (const now of clocks) {
          const first = flashStep(start, event, now);
          const second = flashStep(start, event, now);
          expect(second, eventName).toEqual(first);
          if (first === start) expect(second, `${eventName}: the same object again`).toBe(start);
          if (first === FLASH_IDLE) expect(second, `${eventName}: FLASH_IDLE again`).toBe(FLASH_IDLE);
        }
      }
    }
  });

  it('(C4 A4 S20, C4 B1) the doc promise of flashStep, over every phase, event and clock: a result equal to the input is the input object, and a settle is FLASH_IDLE itself', () => {
    const inputs: FlashState[] = [FLASH_IDLE, { phase: 'held', finishAt: 0 }, { phase: 'held', finishAt: 100 }, { phase: 'playing', finishAt: 0 }, { phase: 'playing', finishAt: 100 }];
    const everyClock = [...clocks, -5, Number.POSITIVE_INFINITY, B, B + 1];
    for (const input of inputs) {
      for (const [eventName, event] of events) {
        for (const now of everyClock) {
          const output = flashStep(input, event, now);
          const where = `${input.phase} at ${input.finishAt} + ${eventName} at ${now}`;
          if (Object.is(output.finishAt, input.finishAt) && output.phase === input.phase) expect(output, `${where}: nothing changed, so the same object`).toBe(input);
          if (output.phase === 'idle') expect(output, `${where}: idle is FLASH_IDLE itself`).toBe(FLASH_IDLE);
          if (input.phase !== 'idle' && output.phase === 'idle') expect(output, `${where}: a settle is FLASH_IDLE`).toBe(FLASH_IDLE);
        }
      }
    }
  });

  it('(C4 A4 S20, C4 B1) flashStep reads no clock: neither performance.now nor Date.now is called, whatever the event', () => {
    const performanceNow = vi.spyOn(performance, 'now');
    const dateNow = vi.spyOn(Date, 'now');
    try {
      for (const [, start] of starts) {
        for (const [, event] of events) flashStep(start, event, B + 1);
      }
      expect(performanceNow).not.toHaveBeenCalled();
      expect(dateNow).not.toHaveBeenCalled();
    } finally {
      performanceNow.mockRestore();
      dateNow.mockRestore();
    }
  });

  it('(C4 A4 S20) the state it returns for a new phase is a new object: the input is not reused and not shared between calls', () => {
    const first = flashStep(FLASH_IDLE, finish(false), 5);
    const second = flashStep(FLASH_IDLE, finish(false), 5);
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    const promoted = flashStep(held, becomeVisible(), 100 + B);
    expect(promoted).toEqual({ phase: 'playing', finishAt: 100 });
    expect(promoted).not.toBe(held);
    expect(held).toEqual({ phase: 'held', finishAt: 100 });
  });
});
