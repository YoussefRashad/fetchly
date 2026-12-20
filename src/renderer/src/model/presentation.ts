export const views = ['pulse', 'atlas'] as const;
export type View = typeof views[number];
export interface Presentation {
  view: View;
  motion: boolean;
  sound: boolean;
}

export const defaults: Readonly<Presentation> = { view: 'pulse', motion: true, sound: false };

export function effectiveReduced(motion: boolean, osReduced: boolean): boolean {
  return osReduced || !motion;
}

/** Keep the final suffix readable even when the stem has to shrink. */
export function splitName(name: string): [string, string] {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 && name.length - dot <= 17 && !/\s/u.test(name.slice(dot))
    ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}
