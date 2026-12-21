import { win32 } from 'node:path';

/** The destination could not be inspected safely during name allocation. */
export class AddRefused extends Error {}

const MAX_NAME_LENGTH = 150;
const RESERVED = /^(con|prn|aux|nul|(?:com|lpt)[1-9¹²³])$/i;
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f\u007f]/gu;

function isDevice(name: string): boolean {
  return RESERVED.test((name.split('.', 1)[0] ?? name).trim());
}

/** Stored names remain loadable. Never hand a device or a rewritten leaf to a downloader. */
export function isStableLeaf(name: string): boolean {
  return name.length > 0 && name.isWellFormed() && !isDevice(name) &&
    !/[. ]$/u.test(name) && name.search(FORBIDDEN) === -1;
}

function stripTrailing(name: string): string {
  return name.replace(/[. ]+$/u, '');
}

/** Cuts to at most `max` UTF-16 units without splitting a surrogate pair. */
function truncate(name: string, max: number): string {
  if (name.length <= max) return name;
  let cut = name.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return cut;
}

/** Turns any title into a name Windows accepts for a file or folder. */
export function sanitizeName(raw: string): string {
  let name = raw.toWellFormed()
    .replace(FORBIDDEN, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  name = stripTrailing(truncate(stripTrailing(name), MAX_NAME_LENGTH));
  if (name === '') return 'untitled';
  if (isDevice(name)) name = '_' + stripTrailing(truncate(name, MAX_NAME_LENGTH - 1));
  return name;
}

/**
 * The folder name of a playlist: `sanitizeName` of its title, with the characters yt-dlp expands or strips in its `-P`
 * folder (`%`, `$`, U+0085, a leading `~`) taken out first, so the folder passes `isSpelledAsIs` (A5 final review).
 */
export function folderName(title: string): string {
  return sanitizeName(title.replace(/[%$\u0085]/gu, ' ')).replace(/^~/u, '_');
}

/** `NN - title` inside a playlist, the bare title outside one. */
export function itemBaseName(title: string, index: number | null, total: number | null): string {
  const clean = sanitizeName(title);
  if (index === null) return clean;
  const width = Math.max(2, String(total ?? index).length);
  return `${String(index).padStart(width, '0')} - ${clean}`;
}

const MAX_EXT_LENGTH = 16;

/**
 * Turns a name chosen by a server or sent by the window into one Windows file name:
 * the last path segment only, no forbidden character, an extension of at most 16
 * characters, at most 150 characters in all, no trailing dot or space, no device
 * name. Applying it twice gives the same result.
 */
export function sanitizeFileName(raw: string): string {
  const leaf = (raw.split(/[\\/]/u).pop() ?? '').toWellFormed().replaceAll('\u0085', '#');
  // Split before trimming the start, so that `???.pdf` keeps its extension.
  const cleaned = stripTrailing(leaf.replace(FORBIDDEN, ' ').replace(/\s+/gu, ' '));
  const dot = cleaned.lastIndexOf('.');
  const ext = dot <= 0 ? '' : truncate(cleaned.slice(dot + 1).replace(/\s+/gu, ''), MAX_EXT_LENGTH);
  const room = MAX_NAME_LENGTH - (ext === '' ? 0 : ext.length + 1);
  const rawStem = (dot <= 0 ? cleaned : cleaned.slice(0, dot)).trim();
  let stem = stripTrailing(truncate(stripTrailing(rawStem), room));
  if (stem === '') stem = 'download';
  if (isDevice(stem)) stem = `_${stripTrailing(truncate(stem, room - 1))}`;
  // aria2 expands ${...} in out. Removing extension whitespace can also form this sequence.
  return (ext === '' ? stem : `${stem}.${ext}`).replaceAll('${', '_{');
}

/** Reservations also cover the two lowercase forms of Greek sigma that Windows can equate. */
export function nameKey(name: string): string {
  return name.toLowerCase().replaceAll('ς', 'σ');
}

/** One key per folder however it is spelled: resolved, lower-cased like NTFS compares. */
export function dirKey(dir: string): string {
  return win32.resolve(dir).toLowerCase();
}

/**
 * Whether `candidate` would share files with a name already used in the same folder.
 * Another job's name `c` collides when it is equal, or when either name is the other
 * plus a dot and more (`Clip` and `Clip.f137`: one job's parts look like the other's).
 * A file `d` on disk collides when it is equal or starts with `candidate.`: the
 * output or a partial file of a job with that name. Case-insensitive.
 */
export function nameConflicts(candidate: string, claims: Iterable<string>, disk: Iterable<string>): boolean {
  const cand = nameKey(candidate);
  for (const claim of claims) {
    const c = nameKey(claim);
    if (c === cand || cand.startsWith(`${c}.`) || c.startsWith(`${cand}.`)) return true;
  }
  for (const file of disk) {
    const d = nameKey(file);
    if (d === cand || d.startsWith(`${cand}.`)) return true;
  }
  return false;
}

/**
 * The first free name among `base.ext`, then for n = 2, 3…: `base (n).ext` and
 * `head (n)tail.ext`, where `head` is `base` up to its first dot. The second form is
 * the one that frees a name that extends another job's name (`Clip.f137` next to
 * `Clip` becomes `Clip (2).f137`).
 */
export function freeName(base: string, ext: string, taken: (name: string) => boolean): string {
  const suffix = ext === '' ? '' : `.${ext}`;
  if (!taken(`${base}${suffix}`)) return `${base}${suffix}`;
  const dot = base.indexOf('.');
  const head = dot < 0 ? base : base.slice(0, dot) || '_';
  const tail = dot < 0 ? '' : base.slice(dot);
  for (let n = 2; ; n += 1) {
    const plain = `${base} (${n})${suffix}`;
    if (!taken(plain)) return plain;
    const split = `${head} (${n})${tail}${suffix}`;
    if (dot >= 0 && !taken(split)) return split;
  }
}
