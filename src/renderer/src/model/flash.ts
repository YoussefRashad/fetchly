import type { JobState } from '../../../shared/types';
import { FLASH_LATE_MS, flashLate, flashStart } from './laneView';

/**
 * The one-shot "just done" flash of a row (C4 4.2, amendment 1 A2 to A4, amendment 2 B1), as a pure reducer. One clock
 * and one bound: finishAt is when the row saw the finish, and a return to visible more than FLASH_LATE_MS after it is
 * late, on every return. The row reads the clock, the visibility, the reduced-motion query and whether content-visibility
 * skips it, and passes them in; this module reads no clock and no DOM, and uses no timer.
 */

export type FlashPhase = 'idle' | 'held' | 'playing';

export interface FlashState {
  phase: FlashPhase;
  /** performance.now() when the row saw the finish. Meaningful unless phase is 'idle'. */
  finishAt: number;
}

export type FlashEvent =
  /** The job's state changed while the row is mounted. */
  | { type: 'state'; prev: JobState; next: JobState; hidden: boolean; reduced: boolean; skipped: boolean }
  /** A visibilitychange, or the one check when the listener starts (FN-2). */
  | { type: 'visibility'; hidden: boolean; reduced: boolean; skipped: boolean }
  | { type: 'animationEnd' }
  | { type: 'animationCancel' }
  /** The reduced-motion query now matches, or matched when its listener started. */
  | { type: 'reduce' }
  | { type: 'motionOff' }
  /** The row's contents are now skipped by content-visibility, or were when the overlay's listener started. */
  | { type: 'skip' };

/** No flash: no overlay and no listener. Shared by every row, never written. */
export const FLASH_IDLE: FlashState = Object.freeze({ phase: 'idle', finishAt: 0 });

/** The next state. Pure; returns the same object when nothing changes, and FLASH_IDLE itself whenever it settles. */
export function flashStep(state: FlashState, event: FlashEvent, now: number): FlashState {
  switch (event.type) {
    case 'motionOff':
      return FLASH_IDLE;
    case 'state': {
      // A second finish is not reachable: the row flashes once (section 11).
      if (state.phase !== 'idle') return state;
      const start = flashStart(event.prev, event.next, event.hidden);
      if (start === 'none') return state;
      // A hidden finish is held whatever reduced and skipped say: both are read again at the return (A3 rule 1, B1 point 2).
      if (start === 'hold') return { phase: 'held', finishAt: now };
      // A visible finish under reduced motion, or in a row content-visibility skips, mounts nothing (A3 rule 1, B1 point 1).
      if (event.reduced || event.skipped) return state;
      return { phase: 'playing', finishAt: now };
    }
    case 'visibility': {
      // A change to hidden does nothing; an idle row has nothing to decide.
      if (event.hidden || state.phase === 'idle') return state;
      const late = !flashLate(now - state.finishAt, FLASH_LATE_MS);
      if (state.phase === 'held') return late || event.reduced || event.skipped ? FLASH_IDLE : { phase: 'playing', finishAt: state.finishAt };
      // Playing: a late or skipped return removes the overlay; reduced motion is the reduce event's to handle.
      return late || event.skipped ? FLASH_IDLE : state;
    }
    case 'animationEnd':
    case 'animationCancel':
    case 'reduce':
    case 'skip':
      // Only a mounted overlay ends, is cancelled, or is removed by reduced motion or a skip; a held flash decides at the return.
      return state.phase === 'playing' ? FLASH_IDLE : state;
  }
}

/** The overlay is mounted: phase is 'playing'. */
export function flashOverlay(state: FlashState): boolean {
  return state.phase === 'playing';
}

/** The row listens to visibilitychange: phase is not 'idle'. */
export function flashListening(state: FlashState): boolean {
  return state.phase !== 'idle';
}
