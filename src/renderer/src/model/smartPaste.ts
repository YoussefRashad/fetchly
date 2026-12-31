import type { PriorFolder } from './folderChoice';
import type { PlaylistEntry } from '../../../shared/types';
import { playlistId, playlistLink } from './playlistSync';

export interface PlaylistChoices {
  entries: Pick<PlaylistEntry, 'index' | 'url' | 'unavailable'>[];
  selected: Set<number>;
  changed: boolean;
}

export interface PasteRow {
  line: number;
  url: string;
  host: string | null;
  status: 'ready' | 'known' | 'invalid' | 'repeat' | 'added' | 'skipped' | 'failed' | 'uncertain';
  selected: boolean;
  playlist?: PlaylistChoices;
  retryDir?: PriorFolder;
  addedJobId?: string;
  repeatedLine?: number;
  // A skipped row can be restored without bypassing queue inspection or explicit duplicate opt-in.
  skippedFrom?: 'known' | 'uncertain' | 'failed';
}

export interface Links {
  jobs: readonly { url: string }[];
  groups: readonly { url: string }[];
}
export type ParsedPaste = { ok: true; text: string; rows: PasteRow[] } | { ok: false; reason: 'limit' | 'empty' };

// Only recognized playlist pages have a stable identity across sharing parameters.
// Keep the original URL on each row for probing. Other links can depend on the entire query.
export function pasteKey(url: string) {
  const id = playlistId(url);
  return id ? playlistLink(id) : url;
}

export function knownUrls({ jobs, groups }: Links) {
  return new Set([...jobs, ...groups].map(entry => pasteKey(entry.url)));
}

/** Browser offers may contain signed media URLs. Show only a host or a recognizable watch ID. */
export function browserSource(url: string): string | null {
  const host = safeHost(url);
  if (host !== 'www.youtube.com' && host !== 'youtube.com' && host !== 'm.youtube.com') return host;
  const parsed = new URL(url);
  const id = parsed.searchParams.get('v');
  return parsed.pathname === '/watch' && id && /^[a-zA-Z0-9_-]{11}$/u.test(id)
    ? host + '/watch?v=' + id : host;
}

/** The host of a web link as it is written, or null when it hides a login or needs repair. */
export function safeHost(url: string) {
  // Inspect the literal authority before URL can repair missing slashes or strip empty userinfo.
  const authority = /^https?:\/\/([^/?#]+)/iu.exec(url)?.[1];
  if (!authority || authority.includes('@') || /[\\\s\p{Cc}\p{Cf}]/u.test(url)) return null;
  try {
    const parsed = new URL(url);
    return parsed.hostname || null;
  } catch {
    return null;
  }
}

// An extension is a hint, not a verified media type. Never display path or query text.
const formats = new Set(['MP4', 'MKV', 'WEBM', 'MOV', 'AVI', 'MP3', 'M4A', 'WAV', 'FLAC', 'OGG',
  'ZIP', '7Z', 'RAR', 'TAR', 'GZ', 'PDF', 'JPG', 'JPEG', 'PNG', 'WEBP', 'GIF', 'EXE', 'MSI']);

export function formatHint(row: PasteRow): string {
  if (!row.host) return '';
  const extension = /\.([a-zA-Z0-9]{2,4})$/u.exec(new URL(row.url).pathname)?.[1]?.toUpperCase();
  return extension && formats.has(extension) ? extension : '';
}

// Only the displayed host and original line references are needed. Count every distinct
// link, including unselected and skipped links, so checking a box never renumbers its peers.
export function hostPositions(rows: readonly PasteRow[]) {
  const hosts = new Map<string, { count: number; total: number }>();
  for (const { host, repeatedLine } of rows) {
    if (!host || repeatedLine) continue;
    const group = hosts.get(host);
    if (group) group.total++;
    else hosts.set(host, { count: 0, total: 1 });
  }
  const positions = new Map<number, { index: number; total: number }>();
  for (const { host, line, repeatedLine } of rows) {
    const group = host && hosts.get(host);
    if (!group || group.total < 2) continue;
    const position = repeatedLine ? positions.get(repeatedLine) : { index: ++group.count, total: group.total };
    if (position) positions.set(line, position);
  }
  return positions;
}

export function eligible(row: PasteRow) {
  return row.status === 'ready' || row.status === 'failed';
}

export function canSelect(row: PasteRow) {
  return eligible(row) || (row.status === 'skipped' && row.skippedFrom !== 'uncertain' && row.skippedFrom !== 'known');
}

export function skipRow(row: PasteRow): PasteRow {
  const { status } = row;
  const skippedFrom = status === 'known' || status === 'uncertain' || status === 'failed' ? status : undefined;
  return { ...row, status: 'skipped', selected: false, skippedFrom };
}

export function canToggle(row: PasteRow) {
  return canSelect(row) || row.status === 'known' || (row.status === 'skipped' && row.skippedFrom === 'known');
}

export function toggleRow(row: PasteRow): PasteRow {
  if (!canToggle(row)) return row;
  if (row.status === 'skipped') return { ...restoreRow(row), selected: true };
  return { ...row, selected: !row.selected };
}

function restoreRow(row: PasteRow): PasteRow {
  return { ...row, status: row.skippedFrom ?? 'ready', selected: canSelect(row), skippedFrom: undefined };
}

export function restoreSkipped(rows: PasteRow[], held: ReadonlySet<string>): PasteRow[] {
  return rows.map(row => row.status === 'skipped' && !held.has(pasteKey(row.url)) ? restoreRow(row) : row);
}

export function selectRows(rows: PasteRow[], select: boolean, held?: ReadonlySet<string>): PasteRow[] {
  return rows.map(row => {
    if (!select || held?.has(pasteKey(row.url))) return { ...row, selected: false };
    if (!canSelect(row)) return row;
    return row.status === 'skipped' ? restoreRow(row) : { ...row, selected: true };
  });
}

export function parsePaste(text: string, snapshot: Links, previous: PasteRow[] = [], uriList = false): ParsedPaste {
  const limit = 65536;
  if (text.length > limit || new TextEncoder().encode(text).length > limit) return { ok: false, reason: 'limit' };
  const lines = text.split(/\r\n?|\n/u);
  const input: { url: string; line: number }[] = [];
  for (const [index, raw] of lines.entries()) {
    const url = raw.trim();
    if (uriList && url.startsWith('#')) lines[index] = '';
    else if (url) input.push({ url, line: index + 1 });
    if (input.length > 50) return { ok: false, reason: 'limit' };
  }
  if (!input.length) return { ok: false, reason: 'empty' };

  const seen = new Map<string, number>();
  const known = knownUrls(snapshot);
  const prior = new Map(previous.filter((row) => row.status !== 'repeat').map((row) => [pasteKey(row.url), row]));
  const rows = input.map(({ url, line }): PasteRow => {
    const host = safeHost(url);
    const base = { line, url, host, selected: false };
    if (!host) return { ...base, status: 'invalid' };
    const key = pasteKey(url);
    const repeatedLine = seen.get(key);
    if (repeatedLine) return { ...base, status: 'repeat', repeatedLine };
    seen.set(key, line);
    const old = prior.get(key);
    if (known.has(key) && (!old || eligible(old))) return { ...base, status: 'known', playlist: old?.playlist, ...(old?.retryDir && { retryDir: old.retryDir }) };
    return old ? { ...old, line, url, host } : { ...base, status: 'ready', selected: true };
  });
  return { ok: true, text: uriList ? lines.join('\n') : text, rows };
}
