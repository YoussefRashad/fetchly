import type { Job, JobVerb } from '../../shared/types';
import type { LaneView } from './model/laneView';
import type { Summary } from './model/summary';
import { S, type Strings } from './strings';

const UNITS = ['B', 'KB', 'MB', 'GB'] as const;

export function formatBytes(n: number | null): string {
  if (n === null) return '—';
  let value = n;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return unit === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${UNITS[unit]}`;
}

export function formatSpeed(bytesPerSec: number): string {
  return bytesPerSec > 0 ? `${formatBytes(bytesPerSec)}/s` : '';
}

export function formatEta(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '';
  const total = Math.max(0, Math.round(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Share downloaded, 0..100, or null when the size is not known. */
export function percent(job: Job): number | null {
  if (job.state === 'done') return 100;
  if (job.bytesTotal === null || job.bytesTotal <= 0) return null;
  return Math.min(100, Math.floor((job.bytesDone / job.bytesTotal) * 100));
}

const RETRYING = /^retrying \((\d+)\/(\d+)\)$/u;

/** A reason from the main process in the language in use: its table entry, else a retry count in words, else null. */
export function knownReason(reason: string): string | null {
  if (Object.hasOwn(S.reasons, reason)) return S.reasons[reason as keyof Strings['reasons']];
  const retry = RETRYING.exec(reason);
  if (retry) return S.status.retrying(Number(retry[1]), Number(retry[2]));
  return null;
}

/** A reason from the main process in the language in use; one without a translation is kept as it came. */
export function reasonText(reason: string): string {
  return knownReason(reason) ?? reason;
}

/** The speed column: only while the job downloads, and only once a speed is known. */
export function speedText(job: Job): string {
  return job.state === 'downloading' ? formatSpeed(job.speed) : '';
}

/** The time-left column: only while the job downloads, and only once the tool gives an estimate. */
export function etaText(job: Job): string {
  return job.state === 'downloading' ? formatEta(job.eta) : '';
}

/**
 * The date-added column, short: the time for today, the day and month for this year, else the full date.
 * Digits stay Western in both languages (the locale comes from the strings in use).
 */
export function addedText(createdAt: number, now: number = Date.now()): string {
  const at = new Date(createdAt);
  const today = new Date(now);
  const sameYear = at.getFullYear() === today.getFullYear();
  const sameDay = sameYear && at.getMonth() === today.getMonth() && at.getDate() === today.getDate();
  const options: Intl.DateTimeFormatOptions = sameDay
    ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : sameYear
      ? { day: 'numeric', month: 'short' }
      : { day: 'numeric', month: 'short', year: 'numeric' };
  return new Intl.DateTimeFormat(S.dateLocale, options).format(at);
}

/** The date added in full, for the cell's tooltip. */
export function addedTitle(createdAt: number): string {
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  return new Intl.DateTimeFormat(S.dateLocale, options).format(new Date(createdAt));
}

/**
 * The parts of a job's status, shown joined by " · ". The downloaded bytes, the speed and the time
 * left are not among them: their own columns show those.
 */
export function statusParts(job: Job): string[] {
  const pct = percent(job);
  const t = S.status;
  switch (job.state) {
    case 'queued':
      return [job.reason === null ? t.queued : reasonText(job.reason)];
    case 'probing':
      return [t.starting];
    case 'downloading': {
      const parts = [pct === null ? t.downloading : `${pct}%`];
      if (!job.resumable) parts.push(t.cannotResume);
      return parts;
    }
    case 'paused': {
      const parts = [pct === null ? t.paused : t.pausedAt(pct)];
      // A cut-off job cannot resume until its old processes are known to be gone.
      if (job.interrupted) parts.push(t.waitingForCheck);
      if (!job.resumable) parts.push(t.cannotResume);
      return parts;
    }
    case 'merging':
      return [t.finishing];
    case 'done':
      // The file is there; the reason says what could not be saved with it.
      return job.reason ? [t.done, reasonText(job.reason)] : [t.done];
    case 'failed':
      return [job.reason ? t.failedWith(reasonText(job.reason)) : t.failed];
    case 'skipped':
      return [job.reason ? t.skippedWith(reasonText(job.reason)) : t.skipped];
  }
}

/** Segment maps have no numeric percentage. Keep it in the status for those rows. */
export function rowStatus(job: Job, view: LaneView): string[] {
  const parts = statusParts(job);
  const pct = percent(job);
  if (pct !== null && view.rows.some(row => row.kind === 'bar' && row.percent === pct)) {
    if (job.state === 'downloading') parts[0] = S.status.downloading;
    if (job.state === 'paused') parts[0] = S.status.paused;
  }
  return parts;
}

export function statusText(job: Job): string {
  return statusParts(job).join(' · ');
}

export interface SizeParts {
  /** Downloaded so far, in `unit`; null when only the total is shown. */
  done: string | null;
  /** The size, in `unit`; null when it is not known. */
  total: string | null;
  unit: string;
  /** True exactly for a media job with a total: that total is the current stream's size only. */
  approx: boolean;
}

type Unit = 0 | 1 | 2 | 3;
/** Decimals per unit: B 0, KB 0, MB 1, GB 2. */
const DECIMALS = [0, 0, 1, 2] as const;

const inUnit = (n: number, unit: Unit): string => (n / 1024 ** unit).toFixed(DECIMALS[unit]);

/** A total in `unit`: fixed decimals, but none when the rounded value is a whole number ("310", not "310.0"). */
function totalInUnit(n: number, unit: Unit): string {
  const text = inUnit(n, unit);
  return /^\d+\.0+$/u.test(text) ? text.slice(0, text.indexOf('.')) : text;
}

/** The unit of `n` (base 1024), moved up when rounding would show 1024 of it. */
function unitOf(n: number): Unit {
  let unit: Unit = 0;
  while (unit < 3 && Number(inUnit(n, unit)) >= 1024) unit = (unit + 1) as Unit;
  return unit;
}

/**
 * The size column: what was downloaded and the size, both in the size's unit (the done figure's
 * own unit while the size is unknown). null = an empty cell. A size of 0 counts as unknown, as
 * in percent(). The done figure is never clamped to the size, and keeps the unit's fixed decimals
 * (it changes every second and must not change width); a size that rounds to a whole number drops them.
 */
export function sizeParts(job: Job): SizeParts | null {
  const total = job.bytesTotal !== null && job.bytesTotal > 0 ? job.bytesTotal : null;
  const media = job.kind === 'media';
  const totalOnly = (): SizeParts | null => {
    if (media || total === null) return null;
    const unit = unitOf(total);
    return { done: null, total: totalInUnit(total, unit), unit: UNITS[unit], approx: false };
  };
  const progress = (): SizeParts => {
    const unit = unitOf(total ?? job.bytesDone);
    return {
      done: inUnit(job.bytesDone, unit),
      total: total === null ? null : totalInUnit(total, unit),
      unit: UNITS[unit],
      approx: media && total !== null,
    };
  };
  switch (job.state) {
    case 'downloading':
    case 'paused':
      return progress();
    case 'failed':
      return job.bytesDone > 0 ? progress() : null;
    case 'queued':
    case 'probing':
      return totalOnly();
    case 'done': {
      if (!media) return totalOnly();
      const bytes = job.finalBytes;
      if (bytes === undefined || !Number.isSafeInteger(bytes) || bytes <= 0) return null;
      const unit = unitOf(bytes);
      return { done: null, total: totalInUnit(bytes, unit), unit: UNITS[unit], approx: false };
    }
    case 'merging':
    case 'skipped':
      return null;
  }
}

export type Filter = 'all' | 'downloading' | 'paused' | 'done' | 'failed';

export function matchesFilter(job: Job, f: Filter): boolean {
  switch (f) {
    case 'all':
      return true;
    case 'downloading':
      return job.state === 'queued' || job.state === 'probing' || job.state === 'downloading' || job.state === 'merging';
    case 'paused':
      return job.state === 'paused';
    case 'done':
      return job.state === 'done';
    case 'failed':
      return job.state === 'failed' || job.state === 'skipped';
  }
}

/** The number of jobs each filter shows, by matchesFilter, counted in one traversal of the jobs; a playlist member counts once. */
export function filterCounts(jobs: Job[]): Record<Filter, number> {
  const counts: Record<Filter, number> = { all: 0, downloading: 0, paused: 0, done: 0, failed: 0 };
  for (const job of jobs) {
    counts.all += 1;
    if (matchesFilter(job, 'downloading')) counts.downloading += 1;
    if (matchesFilter(job, 'paused')) counts.paused += 1;
    if (matchesFilter(job, 'done')) counts.done += 1;
    if (matchesFilter(job, 'failed')) counts.failed += 1;
  }
  return counts;
}

/** The actions offered for a job, in the order the buttons are shown. */
export function allowedVerbs(job: Job): JobVerb[] {
  switch (job.state) {
    case 'queued':
    case 'probing':
    case 'downloading':
      return ['pause', 'cancel'];
    case 'merging':
      return ['cancel'];
    case 'paused':
      // An old process might still be writing. Neither resume nor discard is safe yet.
      return job.interrupted ? [] : ['resume', 'cancel'];
    case 'failed':
      return ['retry', 'remove'];
    case 'skipped':
      return ['remove'];
    case 'done':
      return job.fileName === null ? ['remove'] : ['remove', 'removeWithFile'];
  }
}

/** Progress of a playlist: skipped items cannot be downloaded, so they do not count. */
export function groupSummary(jobs: Job[]): { done: number; total: number; percent: number } {
  const countable = jobs.filter((j) => j.state !== 'skipped');
  const done = countable.filter((j) => j.state === 'done').length;
  const total = countable.length;
  return { done, total, percent: total === 0 ? 0 : done === total ? 100 : Math.min(99, Math.round((done / total) * 100)) };
}

export interface GroupView {
  /** done, total and percent are groupSummary's. */
  done: number;
  total: number;
  skipped: number;
  failed: number;
  percent: number;
  /** Sum over downloading members of a speed that is finite and in 0..Number.MAX_SAFE_INTEGER. */
  speed: number;
  /** A member is queued, probing or downloading. */
  canPause: boolean;
  /** A member is paused. */
  canResume: boolean;
  /** A member failed. */
  canRetry: boolean;
  /** A member is not done, skipped or failed. */
  unfinished: boolean;
}

/** What a playlist row shows and offers, from its members; a speed above Number.MAX_SAFE_INTEGER adds 0. */
export function groupView(members: Job[]): GroupView {
  const { done, total, percent } = groupSummary(members);
  let skipped = 0;
  let failed = 0;
  let speed = 0;
  let canPause = false;
  let canResume = false;
  let unfinished = false;
  for (const job of members) {
    const state = job.state;
    if (state === 'skipped') skipped += 1;
    const jobSpeed = job.speed;
    if (state === 'downloading' && Number.isFinite(jobSpeed) && jobSpeed >= 0 && jobSpeed <= Number.MAX_SAFE_INTEGER) speed += jobSpeed;
    if (state === 'queued' || state === 'probing' || state === 'downloading') canPause = true;
    if (state === 'paused') canResume = true;
    if (state === 'failed') failed += 1;
    if (state !== 'done' && state !== 'skipped' && state !== 'failed') unfinished = true;
  }
  return { done, total, skipped, failed, percent, speed, canPause, canResume, canRetry: failed > 0, unfinished };
}

export interface StripFigure {
  /** The figure without its marker; null when it is not known. */
  value: string | null;
  /** True when the figure is an estimate. Always false when value is null. */
  approx: boolean;
  /** What the strip shows: "~" before an estimate, "—" when not known. */
  text: string;
}

export interface StripFigures {
  speed: StripFigure;
  active: StripFigure;
  remaining: StripFigure;
  eta: StripFigure;
}

function stripFigure(value: string | null, approx: boolean): StripFigure {
  const estimate = value !== null && approx;
  return { value, approx: estimate, text: (estimate ? '~' : '') + (value ?? '—') };
}

/**
 * The four figures of the summary strip. The speed is never an estimate; at 0 it reads "0 B/s" while something is
 * active (a stall shows) and is not known otherwise. The figures are the same in every language.
 */
export function stripFigures(s: Summary): StripFigures {
  const speed = s.speed > 0 ? formatSpeed(s.speed) : s.active > 0 ? '0 B/s' : null;
  return {
    speed: stripFigure(speed, false),
    active: stripFigure(String(s.active), false),
    remaining: s.remaining === null ? stripFigure(null, false) : stripFigure(formatBytes(s.remaining.bytes), s.remaining.approx),
    eta: s.eta === null ? stripFigure(null, false) : stripFigure(formatEta(s.eta.seconds), s.eta.approx),
  };
}

/** The quality column; empty for a file, whose size has its own column. */
export function qualityLabel(job: Job): string {
  if (job.kind === 'file') return '';
  if (job.actualHeight !== null) return `${job.actualHeight}p`;
  const q = job.quality;
  if (q === null) return '';
  if (q.kind === 'best') return S.qualityBestShort;
  if (q.kind === 'max') return `≤${q.height}p`;
  return q.format;
}
