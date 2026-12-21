import type { Job, JobState } from '../../../shared/types';
import type { IconName } from './icons';
import type { Fill, LaneModel, Tone } from './lanes';

/**
 * What the lanes of one row draw, from its lane model: codes and numbers only, no text (rows.ts turns them into
 * text). Also the kind icon of a row and the rule of the one-shot "just done" flash. No DOM and no React.
 */

export type LaneLabel = 'video' | 'audio' | 'file' | 'part';
export type LaneColor = 'v' | 'a';
export interface BarView {
  kind: 'bar';
  label: LaneLabel;
  color: LaneColor;
  tone: Tone;
  fill: Fill['kind'];
  /** scaleX of the fill, 0..1: the clamped fraction for known, 1 for full and unknown, 0 for empty. */
  scale: number;
  /** Whole percent: floor(scale × 100) for known, 100 for full, null for unknown and empty. */
  percent: number | null;
}
export interface MergeView {
  kind: 'merge';
  strands: 1 | 2;
  label: 'merge' | 'finish';
  color: LaneColor;
}
export interface MapView {
  kind: 'map';
  tone: Tone;
  /** One scale per cell of the model, in order, each clamped to 0..1; a non-finite cell is 0. A new array. */
  scales: number[];
  /** The number of cells whose scale is 1. */
  complete: number;
  connections: number | null;
}
export type LaneRow = BarView | MergeView | MapView;
export interface LaneView {
  form: LaneModel['form'];
  rows: LaneRow[];
  /** The row's one perpetual animation, if any. */
  motion: 'none' | 'zip' | 'sheen';
}

/** A fraction for drawing: a non-finite value (NaN, +Infinity, -Infinity) is 0, tested before the clamp; any other is clamped to 0..1. */
function clampScale(fraction: number): number {
  if (!Number.isFinite(fraction)) return 0;
  return Math.min(1, Math.max(0, fraction));
}

function bar(label: LaneLabel, color: LaneColor, fill: Fill, tone: Tone): BarView {
  switch (fill.kind) {
    case 'known': {
      const scale = clampScale(fill.fraction);
      return { kind: 'bar', label, color, tone, fill: 'known', scale, percent: Math.floor(scale * 100) };
    }
    case 'full':
      return { kind: 'bar', label, color, tone, fill: 'full', scale: 1, percent: 100 };
    case 'unknown':
      return { kind: 'bar', label, color, tone, fill: 'unknown', scale: 1, percent: null };
    case 'empty':
      return { kind: 'bar', label, color, tone, fill: 'empty', scale: 0, percent: null };
  }
}

/** The lanes of one row. Neither argument is changed. */
export function laneView(model: LaneModel, job: Job): LaneView {
  switch (model.form) {
    case 'none':
      return { form: 'none', rows: [], motion: 'none' };
    case 'single': {
      const [label, color]: [LaneLabel, LaneColor] = job.kind === 'file' ? ['file', 'v'] : job.quality?.kind === 'audio' ? ['audio', 'a'] : ['part', 'v'];
      return { form: 'single', rows: [bar(label, color, model.fill, model.tone)], motion: 'none' };
    }
    case 'pair':
      return {
        form: 'pair',
        rows: [bar('video', 'v', model.video.fill, model.video.tone), bar('audio', 'a', model.audio.fill, model.audio.tone)],
        motion: 'none',
      };
    case 'merge': {
      const row: MergeView =
        model.strands === 2 ? { kind: 'merge', strands: 2, label: 'merge', color: 'v' } : { kind: 'merge', strands: 1, label: 'finish', color: job.kind === 'file' ? 'v' : 'a' };
      return { form: 'merge', rows: [row], motion: 'zip' };
    }
    case 'segments': {
      const scales = model.cells.map(clampScale);
      const complete = scales.filter((scale) => scale === 1).length;
      return {
        form: 'segments',
        rows: [{ kind: 'map', tone: model.tone, scales, complete, connections: model.connections }],
        motion: model.tone === 'active' ? 'sheen' : 'none',
      };
    }
  }
}

/** The kind icon of a row; first match wins: done, a file, an audio-only quality, else a video. */
export function kindIcon(job: Job): IconName {
  if (job.state === 'done') return 'check';
  if (job.kind === 'file') return 'file';
  if (job.quality?.kind === 'audio') return 'music';
  return 'film';
}

/**
 * How long after a finish that happened while the window was hidden the flash may still play, in ms.
 * The owner's value (Q-C4-2).
 */
export const FLASH_LATE_MS = 10000; // the owner's value (Q-C4-2, 2026-11-24): 10 s

export type FlashStart = 'none' | 'play' | 'hold';

/** What a mounted row does when its job's state changes from prev to next. */
export function flashStart(prev: JobState, next: JobState, hidden: boolean): FlashStart {
  if (prev === 'done' || next !== 'done') return 'none';
  return hidden ? 'hold' : 'play';
}

/** True exactly when elapsedMs is not NaN and elapsedMs <= boundMs. The bound itself still plays. */
export function flashLate(elapsedMs: number, boundMs: number): boolean {
  return !Number.isNaN(elapsedMs) && elapsedMs <= boundMs;
}
