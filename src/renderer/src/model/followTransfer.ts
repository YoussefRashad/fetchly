import type { Job, JobState, JobVerb, Snapshot, StreamRole } from '../../../shared/types';
import { streamFraction } from '../../../shared/progress';
import { canRun } from './dock';

const eligible = {
  queued: true, probing: true, downloading: true, merging: true, paused: true,
  done: false, failed: false, skipped: false,
} satisfies Record<JobState, boolean>;

export function canFollow(job: Job): boolean {
  return eligible[job.state];
}

export type FollowView = { kind: 'missing' } | {
  kind: 'selected';
  id: string;
  state: JobState;
  interrupted: boolean;
  speed: number | null;
  percent: number | null;
  role: StreamRole | null;
  verb: 'pause' | 'resume' | null;
};

export function followTransfer(snapshot: Snapshot, id: string, allowedVerbs: (job: Job) => JobVerb[]): FollowView {
  const job = snapshot.jobs.find(item => item.id === id);
  if (!job || job.state === 'skipped') return { kind: 'missing' };
  const { state, interrupted } = job;
  const tracking = !interrupted && (state === 'paused' || state === 'downloading');
  const fraction = tracking ? streamFraction(job) : null;
  const action = state === 'paused' ? 'resume' : 'pause';
  return {
    kind: 'selected', id, state, interrupted,
    speed: state === 'downloading' && Number.isFinite(job.speed) ? Math.max(0, job.speed) : null,
    percent: fraction === null ? null : Math.floor(fraction * 100),
    role: tracking && job.kind === 'media' ? snapshot.live?.[id]?.stream ?? null : null,
    verb: canRun([job], id, action, allowedVerbs) ? action : null,
  };
}

export function safeDockName(job: Job): string | null {
  const name = (job.fileName || (job.index !== null && job.baseName) || job.title).trim();
  return !name || /[\\/:?@#\p{Cc}\p{Cf}]|\bwww\./iu.test(name) ? null : name;
}
