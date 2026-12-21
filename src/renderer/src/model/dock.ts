import { DOCK_SPEEDS, type Job, type JobVerb, type Snapshot } from '../../../shared/types';
import { streamFraction } from '../../../shared/progress';
import { parsePaste } from './smartPaste';
import { summary } from './summary';

export const presets = DOCK_SPEEDS;

export function speedChange(current: number, next: number) {
  return next !== current && presets.includes(next);
}

type Action = 'pause' | 'resume';
type Allowed = (job: Job) => JobVerb[];

function active(job: Job) {
  return job.state === 'probing' || job.state === 'downloading' || job.state === 'merging';
}

function action(job: Job, allowedVerbs: Allowed): Action | null {
  if (!active(job) && job.state !== 'paused') return null;
  const verb = job.state === 'paused' ? 'resume' : 'pause';
  return allowedVerbs(job).includes(verb) ? verb : null;
}

export function canRun(jobs: Job[], id: string, verb: Action, allowedVerbs: Allowed) {
  const job = jobs.find(item => item.id === id);
  return !!job && action(job, allowedVerbs) === verb;
}

export function dockRows({ jobs, live }: Pick<Snapshot, 'jobs' | 'live'>, allowedVerbs: Allowed) {
  const totals = summary(jobs);
  const visible = jobs.filter(active).slice(0, 3);
  let count = totals.active;
  for (const job of jobs) {
    if (job.state !== 'paused') continue;
    count++;
    if (visible.length < 3) visible.push(job);
  }
  return {
    active: totals.active, speed: totals.speed, more: count - visible.length,
    rows: visible.map(job => {
      const fraction = streamFraction(job);
      const progress = fraction === null ? null : Math.floor(fraction * 100);
      return { job, progress, role: live?.[job.id]?.stream ?? null, verb: action(job, allowedVerbs) };
    }),
  };
}

interface Interaction {
  hover: boolean;
  pinned: boolean;
  focused: boolean;
  dragging: boolean;
  pending: boolean;
  error: boolean;
}

export function dockDelay(expanded: boolean, state: Interaction) {
  if (state.pending || state.dragging || state.error) return null;
  if (!expanded) return state.hover ? 250 : null;
  return state.hover || state.focused || state.pinned ? null : 1500;
}

export function dockDrop(files: boolean, uris: string, plain: string) {
  if (files) return 'empty';
  const empty = { jobs: [], groups: [] };
  if (uris) {
    const list = parsePaste(uris, empty, [], true);
    if (list.ok) return { text: uris, uriList: true };
    if (list.reason === 'limit') return list.reason;
  }
  const parsed = parsePaste(plain, empty);
  return parsed.ok ? { text: plain, uriList: false } : parsed.reason;
}
