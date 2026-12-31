import type { ListItem } from '../rows';
import { fold } from './commandPalette';

/**
 * The items whose title, file name or playlist title holds every word of the query, in the order they came in.
 * A playlist keeps its place and shows only the items that match. Links, folders and login data are never searched.
 */
export function searchItems(items: ListItem[], query: string): ListItem[] {
  const phrase = fold(query);
  if (!phrase) return items;
  const words = phrase.split(/\s+/u);
  const matches = (...names: (string | null)[]) => {
    const text = fold(names.join('\n'));
    return words.every(word => text.includes(word));
  };
  const found: ListItem[] = [];
  for (const item of items) {
    if (item.kind === 'job') {
      if (matches(item.job.title, item.job.fileName)) found.push(item);
      continue;
    }
    const visible = item.visible.filter(job => matches(item.group.title, job.title, job.fileName));
    if (visible.length === item.visible.length) found.push(item);
    else if (visible.length) found.push({ ...item, visible });
  }
  return found;
}
