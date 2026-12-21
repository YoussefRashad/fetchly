import type { Group, Job, Snapshot } from '../../../shared/types';

export type FinishedEvent =
  | { kind: 'job'; job: Job }
  | { kind: 'group'; group: Group; done: number; failed: number; skipped: number };

/** The members of one playlist in one snapshot. */
interface Tally {
  members: number;
  unfinished: number;
  done: number;
  failed: number;
  skipped: number;
}

const newTally = (): Tally => ({ members: 0, unfinished: 0, done: 0, failed: 0, skipped: 0 });

function count(tallies: Map<string, Tally>, groupId: string, state: Job['state']): void {
  let tally = tallies.get(groupId);
  if (tally === undefined) {
    tally = newTally();
    tallies.set(groupId, tally);
  }
  tally.members += 1;
  if (state === 'done') tally.done += 1;
  else if (state === 'failed') tally.failed += 1;
  else if (state === 'skipped') tally.skipped += 1;
  else tally.unfinished += 1;
}

/**
 * The finishes between two snapshots, in the order of `next.jobs`: a lone job that became done, and a playlist listed
 * in `next.groups` whose members are all finished with at least one done, that had members in `prev`, and had an
 * unfinished member there or now has more done members. In each snapshot a job id counts as a member only at its
 * first occurrence as a member, in the playlist that occurrence names. A playlist takes the position of its first
 * member occurrence in `next.jobs`, counted or not: an ignored duplicate occurrence still reserves its playlist's
 * position. A playlist whose only member occurrences in `next.jobs` are ignored duplicates has no members there and
 * gives no event.
 */
export function finishedEvents(prev: Snapshot, next: Snapshot): FinishedEvent[] {
  // prev: the state of the first occurrence of each id, and the members of each playlist (each id once).
  const prevState = new Map<string, Job['state']>();
  const prevTallies = new Map<string, Tally>();
  const prevMembers = new Set<string>();
  for (const job of prev.jobs) {
    const id = job.id;
    const state = job.state;
    const groupId = job.groupId;
    if (!prevState.has(id)) prevState.set(id, state);
    if (groupId !== null && !prevMembers.has(id)) {
      prevMembers.add(id);
      count(prevTallies, groupId, state);
    }
  }

  // next.groups: the first entry of each id.
  const groups = new Map<string, Group>();
  for (const group of next.groups) if (!groups.has(group.id)) groups.set(group.id, group);

  // next.jobs, one pass: job events as they come, a slot for each playlist at its first member occurrence, counted or
  // not (an ignored duplicate occurrence still reserves its playlist's slot). Tallies count only first occurrences.
  const slots: Array<{ job: Job } | { groupId: string }> = [];
  const reserved = new Set<string>();
  const nextTallies = new Map<string, Tally>();
  const seenLone = new Set<string>();
  const nextMembers = new Set<string>();
  for (const job of next.jobs) {
    const id = job.id;
    const state = job.state;
    const groupId = job.groupId;
    if (groupId === null) {
      if (seenLone.has(id)) continue;
      seenLone.add(id);
      const before = prevState.get(id);
      if (state === 'done' && before !== undefined && before !== 'done') slots.push({ job });
    } else {
      if (!reserved.has(groupId)) {
        reserved.add(groupId);
        slots.push({ groupId });
      }
      if (nextMembers.has(id)) continue;
      nextMembers.add(id);
      count(nextTallies, groupId, state);
    }
  }

  const events: FinishedEvent[] = [];
  for (const slot of slots) {
    if ('job' in slot) {
      events.push({ kind: 'job', job: slot.job });
      continue;
    }
    const group = groups.get(slot.groupId);
    const now = nextTallies.get(slot.groupId);
    const before = prevTallies.get(slot.groupId);
    if (group === undefined || now === undefined || before === undefined) continue;
    const complete = now.members >= 1 && now.unfinished === 0 && now.done >= 1;
    const changed = before.unfinished > 0 || now.done > before.done;
    if (complete && before.members >= 1 && changed) {
      events.push({ kind: 'group', group, done: now.done, failed: now.failed, skipped: now.skipped });
    }
  }
  return events;
}

/** How long after the window saw a finish its toast may still show on return, in ms (owner's B6). */
export const LATE_TOAST_MS = 30_000;

/** A finish and the clock reading at which the window received the snapshot that showed it. */
export interface HeldFinish {
  event: FinishedEvent;
  seenAt: number;
}

const DEFAULT_HELD_CAP = 20;

/** The newest `cap` entries of `list`, in order (20 when `cap` is not an integer >= 1). Always a new array. */
function newest(list: HeldFinish[], cap: number): HeldFinish[] {
  const limit = Number.isInteger(cap) && cap >= 1 ? cap : DEFAULT_HELD_CAP;
  return list.slice(-limit);
}

/**
 * The held list followed by `events`, each stamped `seenAt`, keeping only the newest `cap` (20 when `cap` is not an
 * integer >= 1), also when nothing is added (C6 amendment 1). Returns a new array; the inputs are not changed.
 */
export function holdHidden(held: HeldFinish[], events: FinishedEvent[], seenAt: number, cap = DEFAULT_HELD_CAP): HeldFinish[] {
  return newest([...held, ...events.map((event) => ({ event, seenAt }))], cap);
}

/**
 * The held list followed by the `waiting` entries (queued, never shown), each with its own `seenAt`, keeping only the
 * newest `cap` (20 when `cap` is not an integer >= 1), also when nothing is added (C6 amendment 1). Returns a new
 * array; the inputs are not changed.
 */
export function holdWaiting(held: HeldFinish[], waiting: HeldFinish[], cap = DEFAULT_HELD_CAP): HeldFinish[] {
  return newest([...held, ...waiting], cap);
}

/**
 * The entries with `now - seenAt <= windowMs`, in order, each with its `seenAt` unchanged. A negative difference counts
 * as 0, so the entry is returned. Returns a new array; the caller then clears the held list.
 */
export function dueOnVisible(held: HeldFinish[], now: number, windowMs = LATE_TOAST_MS): HeldFinish[] {
  return held.filter((entry) => now - entry.seenAt <= windowMs);
}
