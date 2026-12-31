import { S } from './strings';
import { matchesFilter, type Filter, type GroupView } from './format';
import { sameRow } from './model/rowEqual';
import type { BarView, LaneRow } from './model/laneView';
import type { Group, Job, JobLive, Snapshot } from '../../shared/types';
import type { QueueError } from './errors';

/**
 * Pure rules of the list's rows, with text: what the list shows, the words of a lane, the playlist status, the day
 * stamp that re-renders rows after midnight, and the comparison that memoises a row. No DOM and no React.
 */

export type ListItem = { kind: 'job'; job: Job } | { kind: 'group'; group: Group; members: Job[]; visible: Job[] };

/**
 * The list, in snapshot.jobs order: a lone job when it passes the filter; a playlist once, at its first member, with
 * all its members and those that pass the filter, unless it is missing from groups or no member passes. Reads no
 * live entry and changes nothing; the items hold the snapshot's own objects. One walk over groups and one over jobs
 * (C4 amendment 1, A5): each job and each group record is read once, and matchesFilter runs once per job.
 */
export function listItems(snapshot: Snapshot, filter: Filter): ListItem[] {
  const { jobs, groups } = snapshot;
  // A Map, not an object, so an id such as __proto__ is an ordinary key. The first record of an id wins.
  const records = new Map<string, Group>();
  for (const group of groups) {
    if (!records.has(group.id)) records.set(group.id, group);
  }
  /** A playlist's place in the output, reserved at its first member; group is undefined when its record is missing. */
  interface Slot {
    group: Group | undefined;
    members: Job[];
    visible: Job[];
  }
  const slots = new Map<string, Slot>();
  const order: Array<{ kind: 'job'; job: Job } | Slot> = [];
  for (const job of jobs) {
    const matches = matchesFilter(job, filter);
    if (job.groupId === null) {
      if (matches) order.push({ kind: 'job', job });
      continue;
    }
    let slot = slots.get(job.groupId);
    if (slot === undefined) {
      slot = { group: records.get(job.groupId), members: [], visible: [] };
      slots.set(job.groupId, slot);
      order.push(slot);
    }
    slot.members.push(job);
    if (matches) slot.visible.push(job);
  }
  const items: ListItem[] = [];
  for (const entry of order) {
    if ('kind' in entry) items.push(entry);
    else if (entry.group !== undefined && entry.visible.length > 0) items.push({ kind: 'group', group: entry.group, members: entry.members, visible: entry.visible });
  }
  return items;
}

export interface LaneTexts {
  label: string;
  value: string;
  aria: string;
}

/** The word of a tone, as a lane's accessible text says it. */
function toneWord(tone: BarView['tone']): string {
  switch (tone) {
    case 'active':
      return S.status.downloading;
    case 'waiting':
      return S.lanes.waiting;
    case 'paused':
      return S.status.paused;
    case 'failed':
      return S.status.failed;
  }
}

/** The visible label and value of one lane and its accessible text, in the language in use. The row is not changed. */
export function laneTexts(row: LaneRow): LaneTexts {
  switch (row.kind) {
    case 'bar': {
      const label = S.lanes[row.label];
      const value = row.percent !== null ? `${row.percent}%` : row.fill === 'unknown' ? '—' : '';
      if (row.fill === 'full') return { label, value, aria: S.lanes.complete };
      const fillPart = row.fill === 'known' ? `${row.percent ?? 0}%` : row.fill === 'unknown' ? S.lanes.sizeUnknown : S.lanes.notStarted;
      return { label, value, aria: [fillPart, toneWord(row.tone)].join(S.listSeparator) };
    }
    case 'merge': {
      const word = row.strands === 2 ? S.lanes.merge : S.lanes.finish;
      return { label: word, value: '', aria: word };
    }
    case 'map': {
      const total = row.scales.length;
      const connections = row.connections !== null ? S.lanes.connections(row.connections) : null;
      const parts = [S.lanes.parts(row.complete, total), ...(connections !== null ? [connections] : []), toneWord(row.tone)];
      return { label: connections ?? S.lanes.file, value: `${row.complete}/${total}`, aria: parts.join(S.listSeparator) };
    }
  }
}

/** The parts of a playlist head's status: its percent, then the failed and skipped counts that are above 0. */
export function groupStatusParts(view: GroupView): string[] {
  const parts = [`${view.percent}%`];
  if (view.failed > 0) parts.push(S.list.failed(view.failed));
  if (view.skipped > 0) parts.push(S.group.skipped(view.skipped));
  return parts;
}

/** The local calendar day of a time, as year × 10000 + (month + 1) × 100 + day. It rejects nothing. */
export function dayStamp(ms: number): number {
  const date = new Date(ms);
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
}

export interface RowProps {
  job: Job;
  /** Undefined in Pulse, null for a local Atlas tile, or an accepted image URL. */
  thumbSrc?: string | null;
  live: JobLive | undefined;
  today: number;
  onError(info: QueueError): void;
}

/** Compare the resolved image, so changing one session entry only invalidates rows using that image. */
export function sameRowProps(a: RowProps, b: RowProps): boolean {
  return a.thumbSrc === b.thumbSrc && a.today === b.today && a.onError === b.onError && sameRow(a.job, b.job, a.live, b.live);
}

export interface GroupProps {
  group: Group;
  /** Every job of the playlist, for its head. */
  members: Job[];
  /** The members that pass the filter and the search. */
  visible: Job[];
  /** The filter and the search that picked the members, so they show at once. Empty for the whole list. */
  scope: string;
  /** Playlist members use only local type tiles. */
  gallery: boolean;
  /** The snapshot's live map, passed on unchanged; a member's entry is live?.[job.id]. */
  live: Record<string, JobLive> | undefined;
  today: number;
  onError(info: QueueError): void;
}

/** Whether a playlist would look the same. Every snapshot brings new objects, so members compare by value, as rows do. */
export function sameGroupProps(a: GroupProps, b: GroupProps): boolean {
  return a.scope === b.scope && a.gallery === b.gallery && a.today === b.today && a.onError === b.onError
    && a.group.id === b.group.id && a.group.title === b.group.title && a.group.createdAt === b.group.createdAt
    && a.members.length === b.members.length && a.visible.length === b.visible.length
    && a.visible.every((job, i) => job.id === b.visible[i]?.id)
    && a.members.every((job, i) => {
      const next = b.members[i];
      return next !== undefined && sameRow(job, next, a.live?.[job.id], b.live?.[next.id]);
    });
}
