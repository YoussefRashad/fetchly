import { defaults, views, type Presentation } from './presentation';

/** Not part of the Studio choices: their reader refuses a value with any other field and would reset them all. */
const key = 'fetchly.layout.v1';

/** What the window remembers between sessions. Sound is left out, because it always starts muted. */
export type LayoutChoice = Pick<Presentation, 'view' | 'motion'>;

export function loadLayout(read: (key: string) => string | null): LayoutChoice {
  const { view, motion } = defaults;
  try {
    const raw = read(key);
    if (!raw || raw.length > 256) return { view, motion };
    const value = JSON.parse(raw) as Partial<Record<keyof LayoutChoice, unknown>> | null;
    return {
      view: views.find(name => name === value?.view) ?? view,
      motion: typeof value?.motion === 'boolean' ? value.motion : motion,
    };
  } catch {
    return { view, motion };
  }
}

/** A choice that cannot be stored still holds until the window closes. */
export function saveLayout({ view, motion }: LayoutChoice, write: (key: string, value: string) => void) {
  try {
    write(key, JSON.stringify({ view, motion }));
  } catch { /* Storage may be unavailable in this profile. */ }
}
