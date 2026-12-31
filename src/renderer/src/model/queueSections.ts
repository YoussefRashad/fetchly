import type { Job } from '../../../shared/types';
import type { ListItem } from '../rows';

/** The parts of the Downloads list, in the order they are shown. */
export const SECTIONS = ['attention', 'unfinished', 'finished'] as const;
export type Section = typeof SECTIONS[number];

const ended = (job: Job) => job.state === 'done' || job.state === 'failed' || job.state === 'skipped';

/**
 * A download that failed or was skipped needs attention, as in the Failed filter. A playlist is judged by all its
 * items, never only by those a filter shows: it stays unfinished until each one has ended, then one failure or
 * nothing but skipped items needs attention.
 */
export function sectionOf(item: ListItem): Section {
  const jobs = item.kind === 'job' ? [item.job] : item.members;
  if (!jobs.every(ended)) return 'unfinished';
  if (jobs.some(job => job.state === 'failed') || jobs.every(job => job.state === 'skipped')) return 'attention';
  return 'finished';
}

/** The items of each section, in the order they came in. */
export function queueSections(items: readonly ListItem[]): Record<Section, ListItem[]> {
  const sections: Record<Section, ListItem[]> = { attention: [], unfinished: [], finished: [] };
  for (const item of items) sections[sectionOf(item)].push(item);
  return sections;
}

/** How many items that need attention show before the button that opens the Failed filter. */
export const ATTENTION_LIMIT = 3;

export const itemId = (item: ListItem) => item.kind === 'job' ? item.job.id : item.group.id;

/** The first items of a long section, and any later one that was asked for or has the focus, in their own order. */
export function limitItems(items: ListItem[], keep: ReadonlySet<string | null>): ListItem[] {
  return items.filter((item, i) => i < ATTENTION_LIMIT || keep.has(itemId(item)));
}
