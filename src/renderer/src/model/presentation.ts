import type { Job } from '../../../shared/types';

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

/** Cosmetic only. A direct file can look like media without changing its engine, actions or thumbnail policy. */
export function galleryArtwork(job: Job) {
  if (job.kind === 'media') return { kind: job.quality?.kind === 'audio' ? 'music' : 'film', extension: '' } as const;
  const extension = splitName(job.fileName ?? '')[1].slice(1);
  if (/^(zip|7z|rar|tar|gz|tgz|bz2|xz|zst|tbz2|txz)$/i.test(extension)) return { kind: 'archive', extension } as const;
  if (/^(mp3|m4a|aac|wav|flac|ogg|opus|wma|weba|aiff|oga)$/i.test(extension)) return { kind: 'music', extension } as const;
  if (/^(mp4|webm|mkv|mov|m4v|avi|wmv|flv|mpg|mpeg|ogv|3gp|m2ts)$/i.test(extension)) return { kind: 'film', extension } as const;
  return { kind: 'file', extension } as const;
}

/** Keep the final suffix readable even when the stem has to shrink. */
export function splitName(name: string): [string, string] {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 && name.length - dot <= 17 && !/\s/u.test(name.slice(dot))
    ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
/** The longest ending that is never shortened: a longer one would push the rest of the name out of the row. */
const MAX_ENDING = 24;

/**
 * The name in two parts for a row that shortens only the first. In a right-to-left name the ending is everything after
 * its last right-to-left letter ("12.mp4"), because the ending is drawn left to right on its own: cut at the extension,
 * "12" and ".mp4" would swap. Marks between the two stay with the first part.
 */
export function nameParts(name: string): [string, string] {
  const split = splitName(name);
  const first = /\p{L}/u.exec(name)?.[0];
  if (split[1] === '' || first === undefined || !RTL.test(first)) return split;
  // Walk whole code points, but keep UTF-16 offsets for slice (including Arabic math letters).
  let offset = 0;
  let end = 0;
  for (const letter of name) {
    offset += letter.length;
    if (RTL.test(letter)) end = offset;
  }
  const ending = name.slice(end).replace(/^[^\p{L}\p{N}([{]+/u, '');
  return ending === '' || ending.length > MAX_ENDING ? [name, ''] : [name.slice(0, name.length - ending.length), ending];
}
