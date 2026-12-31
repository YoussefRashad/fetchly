import type { Job } from '../../../shared/types';
import type { ListItem } from '../rows';
import { matchingCommands } from './commandPalette';
import type { IconName } from './icons';
import type { Intent } from './omnibox';
import { nameMatcher, searchItems } from './queueSearch';

/**
 * Something a result can open. It only navigates or opens a window that asks first, and never changes a transfer.
 */
export interface Command {
  id: string;
  label: string;
  aliases: string;
  icon: IconName;
  /** It leaves this screen or opens a window, so it waits while a link is being checked. */
  leaves?: boolean;
  /** Offered when nothing is typed. */
  suggested?: boolean;
  /** For a switch: whether it is on now. */
  on?: boolean;
  run(): void;
}

export type Choice =
  | { kind: 'check'; url: string; host: string | null; held: boolean }
  | { kind: 'review'; text: string }
  | { kind: 'back'; host: string | null }
  | { kind: 'job'; job: Job }
  | { kind: 'group'; id: string; title: string }
  | { kind: 'all'; query: string; count: number }
  | { kind: 'command'; command: Command };

export interface ResultSection {
  name: 'link' | 'suggested' | 'downloads' | 'actions';
  choices: Choice[];
}

interface Input {
  intent: Intent;
  items: ListItem[];
  commands: Command[];
  /** The link that a search was typed over. */
  kept: { host: string | null } | null;
  /** A link whose last Add is still unconfirmed. */
  held: boolean;
  checking: boolean;
}

const shownDownloads = 5;
const shownCommands = 6;

/** The downloads a query finds. A playlist found by its own name is one result, not one for each of its items. */
function downloads(items: ListItem[], query: string): Choice[] {
  const matches = nameMatcher(query);
  const found: Choice[] = [];
  let count = 0;
  for (const item of searchItems(items, query)) {
    const jobs = item.kind === 'job' ? [item.job] : item.visible;
    count += jobs.length;
    if (found.length >= shownDownloads) continue;
    if (item.kind === 'group' && matches(item.group.title)) found.push({ kind: 'group', id: item.group.id, title: item.group.title });
    else found.push(...jobs.slice(0, shownDownloads - found.length).map((job): Choice => ({ kind: 'job', job })));
  }
  return count > 1 ? [...found, { kind: 'all', query, count }] : found;
}

/** What the field offers for its text, in the order it is shown. The first choice is what Enter does. */
export function fieldResults({ intent, items, commands, kept, held, checking }: Input): ResultSection[] {
  const usable = commands.filter(command => !checking || !command.leaves);
  const asChoices = (list: Command[]) => list.map((command): Choice => ({ kind: 'command', command }));
  const sections: ResultSection[] = [];
  if (!checking && intent.kind === 'link') {
    sections.push({ name: 'link', choices: [{ kind: 'check', url: intent.url, host: intent.host, held }] });
  } else if (!checking && intent.kind === 'links') {
    sections.push({ name: 'link', choices: [{ kind: 'review', text: intent.text }] });
  } else if (intent.kind === 'empty') {
    sections.push({ name: 'suggested', choices: asChoices(usable.filter(command => command.suggested)) });
  } else if (intent.kind === 'search') {
    sections.push(
      { name: 'downloads', choices: downloads(items, intent.query) },
      { name: 'actions', choices: asChoices(matchingCommands(usable, intent.query).slice(0, shownCommands)) },
    );
    if (kept) sections.push({ name: 'link', choices: [{ kind: 'back', host: kept.host }] });
  }
  return sections.filter(section => section.choices.length > 0);
}
