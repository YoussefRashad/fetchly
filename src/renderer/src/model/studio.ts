const key = 'fetchly.studio.v1';
export const choices = {
  accent: ['blue', 'teal', 'plum'],
  background: ['plain', 'dots', 'grid'],
  scene: ['original', 'ember', 'mono'],
  pack: ['classic', 'glass', 'wood'],
} as const;
export type Studio = { [K in keyof typeof choices]: typeof choices[K][number] };
export const defaults: Studio = { accent: 'blue', background: 'plain', scene: 'original', pack: 'classic' };

function valid(value: unknown): value is Studio {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const fields = Object.keys(choices) as (keyof Studio)[];
  return Object.keys(value).length === fields.length && fields.every(field =>
    Object.hasOwn(value, field) && choices[field].some(item => item === (value as Record<string, unknown>)[field]));
}

export function loadStudio(read: (key: string) => string | null): Studio {
  try {
    const raw = read(key);
    if (raw && raw.length <= 256) {
      const value: unknown = JSON.parse(raw);
      if (valid(value)) return value;
    }
  } catch { /* Storage may be unavailable in this profile. */ }
  return defaults;
}

export function saveStudio({ accent, background, scene, pack }: Studio, write: (key: string, value: string) => void): boolean {
  const value = { accent, background, scene, pack };
  if (!valid(value)) return false;
  try {
    write(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
