import type { Job, JobLive } from '../../../shared/types';
import { streamFraction } from '../../../shared/progress';

export type Fill = { kind: 'known'; fraction: number } | { kind: 'unknown' } | { kind: 'empty' } | { kind: 'full' };
export type Tone = 'active' | 'waiting' | 'paused' | 'failed';
export interface Lane {
  fill: Fill;
  tone: Tone;
}
export type LaneModel =
  | { form: 'none' }
  | { form: 'single'; fill: Fill; tone: Tone }
  | { form: 'pair'; video: Lane; audio: Lane }
  | { form: 'merge'; strands: 1 | 2 }
  | { form: 'segments'; cells: number[]; connections: number | null; tone: Tone };

/** The lane form of one row. A live entry that is missing, or whose field is missing or null, means "not known". */
export function laneModel(job: Job, live: JobLive | undefined): LaneModel {
  const state = job.state;
  if (state === 'done' || state === 'skipped') return { form: 'none' };
  if (state === 'merging') return { form: 'merge', strands: job.kind === 'media' && job.quality?.kind !== 'audio' ? 2 : 1 };

  const tone: Tone = state === 'downloading' ? 'active' : state === 'paused' ? 'paused' : state === 'failed' ? 'failed' : 'waiting';

  const cells = live?.segments ?? null;
  if (Array.isArray(cells) && cells.length >= 1) {
    return { form: 'segments', cells, connections: state === 'downloading' ? (live?.connections ?? null) : null, tone };
  }

  const f = streamFraction(job);
  const current: Fill = f !== null ? { kind: 'known', fraction: f } : state === 'downloading' ? { kind: 'unknown' } : { kind: 'empty' };

  const stream = live?.stream ?? null;
  if (job.kind === 'media' && job.quality?.kind !== 'audio') {
    if (stream === 'video') {
      return { form: 'pair', video: { fill: current, tone }, audio: { fill: { kind: 'empty' }, tone: tone === 'active' ? 'waiting' : tone } };
    }
    if (stream === 'audio') return { form: 'pair', video: { fill: { kind: 'full' }, tone }, audio: { fill: current, tone } };
  }
  // One empty lane says nothing that the row does not say already. A pair keeps both, to show which stream is next.
  if (current.kind === 'empty' || (state === 'queued' && f === 0)) return { form: 'none' };
  return { form: 'single', fill: current, tone };
}
