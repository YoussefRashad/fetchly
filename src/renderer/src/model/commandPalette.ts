type Shortcut = {
  code: string; key: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean;
  metaKey: boolean; defaultPrevented: boolean; repeat: boolean; isComposing: boolean;
};

export function isCommandKey(e: Shortcut, library: boolean): boolean {
  const key = e.key.toLowerCase();
  const isK = key === 'k' || (!/^[a-z]$/.test(key) && e.code === 'KeyK');
  return e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && !e.defaultPrevented && !e.isComposing
    && (!library || e.shiftKey) && isK;
}

function fold(text: string): string {
  return text.normalize('NFKD').toLowerCase().replace(/[\p{M}\u0640]/gu, '').replace(/ى/g, 'ي').trim();
}

export function matchingCommands<T extends { label: string; aliases: string }>(items: T[], query: string): T[] {
  const phrase = fold(query);
  if (!phrase) return items;
  const terms = phrase.split(/\s+/);
  const first: T[] = [];
  const others: T[] = [];
  for (const item of items) {
    const label = fold(item.label);
    const index = label + ' ' + fold(item.aliases);
    if (label.startsWith(phrase)) first.push(item);
    else if (terms.every(term => index.includes(term))) others.push(item);
  }
  return [...first, ...others];
}

export function moveOption(index: number, delta: 1 | -1, count: number): number {
  return count ? (index + delta + count) % count : 0;
}
