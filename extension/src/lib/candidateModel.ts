/**
 * The candidate model (A4b, docs/plans/2026-11-25-phase2-a4-media-fallback.md, section 3). Pure: no clock, no chrome, no
 * storage. It decides what a response is (Y1 to Y9), how one tab's record changes (Y10, Y11, Y15, Y28, Y31, Y32), which
 * entries a click sends (Y16), the age rules (section 8) and the exact stored shape (Y13). It reads no manifest, key or
 * licence: a candidate is classified by its content type, its path and its request type only.
 */
import { CANDIDATE_KINDS, excludedMediaPath, isContentType, reduceReferer, type Candidate } from '../../../src/shared/protocol';

/** Y9: the longest stored candidate URL, in UTF-16 units (the wire allows 8192). */
export const CAND_URL_MAX = 4096;
/** Y11: the most entries per tab. */
export const TAB_ENTRIES_MAX = 40;
/** Y11: the most tabs with a record. */
export const TABS_MAX = 50;
/** Y12: the most candidates a click sends (CANDIDATES_MAX on the wire). */
export const SEND_MAX = 20;
/** Y13: the most dead document ids per record. */
export const DEAD_DOCS_MAX = 32;
/** The most first addresses kept per entry; the oldest is dropped first. */
export const FIRST_URLS_MAX = 4;
/** Section 8: an entry is stale once `now - firstSeen` reaches this (ms, wall clock). */
export const STALE_MS = 1_800_000;
/** Section 8: an entry stamped more than this ahead of now (the clock stepped back) is dropped (ms). */
export const FUTURE_MS = 300_000;
/** Y15 (c): frame-0 entries first seen less than this before the new epoch move into it (ms). */
export const NAV_SLACK_MS = 3_000;
/** Y15 (c): the longest tab address that gives a page key, in UTF-16 units. */
const PAGE_KEY_MAX = 4096;
/** Y1, Y28: a document id is 1 to 64 characters. */
const DOCUMENT_ID_MAX = 64;

/** What `classify` reads of a webRequest event (onHeadersReceived). */
export interface ResponseDetails {
  type: string;
  method: string;
  url: string;
  tabId: number;
  frameId: number;
  statusCode?: number;
  documentId?: string;
  documentLifecycle?: string;
  responseHeaders?: { name: string; value?: string }[];
}

/** What the collector saw when the request was sent (Y7): its Referer, and the address it started from. */
export interface SentRequest {
  referer: string | null;
  /** A media element's request: its address before any redirect. Null for another request, or when it cannot be stored. */
  firstUrl?: string | null;
}

/**
 * One response that is a candidate, with where it came from and whether its Referer was seen (Y7). `firstUrl` is there
 * only when the request was redirected: a player's `currentSrc` keeps that address, not the one that answered.
 */
export type Observation = Candidate & { frameId: number; documentId: string; refererSeen: boolean; firstUrl?: string };
/**
 * A stored entry: an observation with its epoch and the time it was first seen (Y13). `firstUrls` holds the addresses
 * that were redirected to `url` in its document, oldest first; it is absent when there is none. They select, and are
 * never sent.
 */
export type StoredEntry = Omit<Observation, 'firstUrl'> & { epoch: number; firstSeen: number; firstUrls?: string[] };

/** One tab's stored value, exactly (Y13). */
export interface CandidateRecord {
  v: 1;
  epoch: number;
  epochAt: number;
  pageKey: string | null;
  navAt: number;
  writtenAt: number;
  deadDocs: string[];
  entries: StoredEntry[];
}

/** One change to a tab's record: a candidate, or a navigation signal (Y15). */
export type Change =
  | { type: 'add'; entry: Observation }
  | { type: 'main_frame' | 'sub_frame'; frameId: number; documentLifecycle?: string }
  | { type: 'address'; url: string };

/** The clicking frame (Y16): its frameId, its documentId as the sender gave it, and the tab's URL. */
export interface Click {
  frameId: number;
  documentId?: unknown;
  tabUrl: string;
  /** The clicked player's address, before redirects. Never broaden this to other frames or documents. */
  mediaUrl?: string;
  /** Derived by the worker from the browser's sending frame URL, never from the message or tab. */
  httpsFrame?: boolean;
}

/**
 * What a change did, for the recent set (Y10): `append` (a new entry and nothing else removed or moved), `fill` (a
 * Referer filled once, or a first address added with none dropped), `other` (anything else that changed the record), `none` (nothing written).
 */
export type Effect = 'none' | 'append' | 'fill' | 'other';

const PRINTABLE_NO_SPACE = /^[\x21-\x7E]+$/u;
const HLS_TYPES = ['application/vnd.apple.mpegurl', 'application/x-mpegurl', 'audio/mpegurl', 'audio/x-mpegurl'];
const DASH_TYPE = 'application/dash+xml';
/** Y5: segment and page types. */
const EXCLUDED_TYPES = ['video/mp2t', 'video/iso.segment', 'text/html'];
/** Y4: plain video file paths. */
const FILE_SUFFIXES = ['.mp4', '.m4v', '.webm', '.mkv', '.mov'];
/** Y1: the request types that can be candidates. */
const CONSIDERED_TYPES = ['media', 'xmlhttprequest', 'other'];
const DIGITS = /^[0-9]+$/u;

const isNonNegativeInteger = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** Y1, Y28: a document id of 1 to 64 characters. */
export const isDocumentId = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= DOCUMENT_ID_MAX;

/** Y1: `documentLifecycle` absent or `active`. */
export const isActiveLifecycle = (v: unknown): boolean => v === undefined || v === 'active';

/** Section 8: whether an entry first seen at `firstSeen` is inside the age rules at `now`. */
export const isFresh = (firstSeen: number, now: number): boolean => now - firstSeen < STALE_MS && firstSeen - now <= FUTURE_MS;

/** Y9: the URL as received when it is a storable candidate URL; else null. */
function candidateUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length > CAND_URL_MAX || !PRINTABLE_NO_SPACE.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  return url;
}

/** Y5: the URL's path is a segment, subtitle or key path. Never throws. */
export function isExcludedPath(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  let path: string;
  try {
    path = new URL(raw).pathname;
  } catch {
    return false;
  }
  return excludedMediaPath(path);
}

/**
 * Y1 for what is known when the request is sent: a considered type, `GET`, a tab, an active document with a valid id.
 * The status is checked later, by `classify`.
 */
export function isConsideredRequest(d: { type?: unknown; method?: unknown; tabId?: unknown; documentId?: unknown; documentLifecycle?: unknown }): boolean {
  return (
    typeof d.type === 'string' &&
    CONSIDERED_TYPES.includes(d.type) &&
    d.method === 'GET' &&
    typeof d.tabId === 'number' &&
    Number.isInteger(d.tabId) &&
    d.tabId >= 0 &&
    isActiveLifecycle(d.documentLifecycle) &&
    isDocumentId(d.documentId)
  );
}

/** The first header of this name (any case), or undefined. */
function header(headers: ResponseDetails['responseHeaders'], name: string): string | undefined {
  if (!Array.isArray(headers)) return undefined;
  for (const h of headers) {
    if (typeof h?.name === 'string' && h.name.toLowerCase() === name) return typeof h.value === 'string' ? h.value : undefined;
  }
  return undefined;
}

/** A string of digits as a safe integer; anything else null. */
function digits(v: string | undefined): number | null {
  if (v === undefined || !DIGITS.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
}

/** Y8: for 206 the total after `/` in Content-Range, for 200 Content-Length; digits and a safe integer, else null. */
function sizeOf(status: number, headers: ResponseDetails['responseHeaders']): number | null {
  if (status === 206) {
    const range = header(headers, 'content-range')?.trim();
    if (range === undefined) return null;
    const slash = range.lastIndexOf('/');
    return slash === -1 ? null : digits(range.slice(slash + 1));
  }
  return digits(header(headers, 'content-length')?.trim());
}

/**
 * Y1 to Y9: the candidate a response is, or null. `seen` is the Referer map's answer for this request (Y7): null when
 * the request was not seen; else the reduced Referer the browser sent, null when it sent none, and its first address.
 */
export function classify(details: ResponseDetails, seen: SentRequest | null): Observation | null {
  if (!isConsideredRequest(details)) return null;
  const status = details.statusCode;
  if (status !== 200 && status !== 206) return null;
  const frameId = details.frameId;
  if (typeof frameId !== 'number' || !Number.isSafeInteger(frameId) || frameId < 0) return null;
  const url = candidateUrl(details.url);
  if (url === null) return null;
  const path = url.pathname;
  const rawType = header(details.responseHeaders, 'content-type');
  const mime = rawType === undefined ? '' : (rawType.split(';')[0] ?? '').trim().toLowerCase();

  // Y5 first: segments, subtitles, keys, HTML, audio and MSE traffic are never candidates.
  if (excludedMediaPath(path)) return null;
  if (EXCLUDED_TYPES.includes(mime)) return null;
  if (mime.startsWith('audio/') && !HLS_TYPES.includes(mime)) return null;
  if (mime.startsWith('video/') && details.type !== 'media') return null;

  let kind: Candidate['kind'];
  if (HLS_TYPES.includes(mime) || path.endsWith('.m3u8')) kind = 'hls';
  else if (mime === DASH_TYPE || path.endsWith('.mpd')) kind = 'dash';
  else if (details.type === 'media' && (mime.startsWith('video/') || ((mime === '' || mime === 'application/octet-stream') && FILE_SUFFIXES.some((s) => path.endsWith(s)))))
    kind = 'file';
  else return null;

  const trimmed = rawType?.trim();
  const firstUrl = seen?.firstUrl;
  return {
    url: details.url,
    kind,
    referer: seen === null ? null : seen.referer,
    refererSeen: seen !== null,
    contentType: isContentType(trimmed) ? trimmed : null,
    size: sizeOf(status, details.responseHeaders),
    frameId,
    documentId: details.documentId as string,
    ...(typeof firstUrl === 'string' && firstUrl !== details.url && candidateUrl(firstUrl) !== null ? { firstUrl } : {}),
  };
}

/** Origin and path of a URL, for Y31; null when it does not parse. */
function originPath(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.origin + url.pathname;
  } catch {
    return null;
  }
}

/** Y15 (c): origin + path + query of an http(s) address of at most 4096 units; else null. */
function pageKeyOf(raw: string): string | null {
  if (typeof raw !== 'string' || raw.length > PAGE_KEY_MAX) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const key = url.origin + url.pathname + url.search;
  return key.length <= PAGE_KEY_MAX ? key : null;
}

/** The index of the entry with the smallest firstSeen among those `pick` accepts (ties: the first); -1 for none. */
function oldest(entries: readonly StoredEntry[], pick: (e: StoredEntry) => boolean): number {
  let found = -1;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i] as StoredEntry;
    if (pick(e) && (found === -1 || e.firstSeen < (entries[found] as StoredEntry).firstSeen)) found = i;
  }
  return found;
}

/** Adds document ids to `deadDocs`, oldest dropped first past DEAD_DOCS_MAX. */
function withDead(deadDocs: readonly string[], ids: readonly string[]): string[] {
  const next = [...deadDocs];
  for (const id of ids) if (!next.includes(id)) next.push(id);
  return next.slice(Math.max(0, next.length - DEAD_DOCS_MAX));
}

/** Only an update to a live entry in the same document and epoch may supply earlier addresses. */
function firstUrlsOf(o: Observation, known: readonly string[] = []): { firstUrls?: string[] } {
  const all = o.firstUrl === undefined || known.includes(o.firstUrl) ? known : [...known, o.firstUrl];
  const kept = all.filter((u) => u !== o.url).slice(-FIRST_URLS_MAX);
  return kept.length === 0 ? {} : { firstUrls: kept };
}

const entryOf = (o: Observation, epoch: number, firstSeen: number): StoredEntry => ({
  url: o.url,
  kind: o.kind,
  referer: o.referer,
  refererSeen: o.refererSeen,
  contentType: o.contentType,
  size: o.size,
  frameId: o.frameId,
  documentId: o.documentId,
  epoch,
  firstSeen,
  ...firstUrlsOf(o),
});

/** Y10, Y11, Y28, Y31, Y32: a candidate. */
function addEntry(record: CandidateRecord | null, o: Observation, now: number): { record: CandidateRecord | null; effect: Effect } {
  if (record === null) {
    // Y13: a new record is made only by a candidate.
    return {
      record: { v: 1, epoch: 0, epochAt: now, pageKey: null, navAt: 0, writtenAt: now, deadDocs: [], entries: [entryOf(o, 0, now)] },
      effect: 'append',
    };
  }
  const none = { record, effect: 'none' as const };
  // Y28: a late request of a dead document.
  if (record.deadDocs.includes(o.documentId)) return none;
  const entries = record.entries;
  // Y32: a live manifest of the observation's document in the current epoch (the epoch a new or refreshed entry gets).
  const liveManifest = (): boolean =>
    entries.some((e) => e.kind !== 'file' && e.documentId === o.documentId && e.epoch === record.epoch && isFresh(e.firstSeen, now));
  const at = entries.findIndex((e) => e.url === o.url);
  if (at !== -1) {
    const stored = entries[at] as StoredEntry;
    if (stored.documentId === o.documentId && stored.epoch === record.epoch && isFresh(stored.firstSeen, now)) {
      // Y10 (a): nothing is written, except a Referer filled once and a new first address.
      const fillReferer = !stored.refererSeen && o.refererSeen;
      const known = stored.firstUrls ?? [];
      const addFirstUrl = o.firstUrl !== undefined && !known.includes(o.firstUrl);
      if (!fillReferer && !addFirstUrl) return none;
      const next = [...entries];
      next[at] = { ...stored, ...(fillReferer ? { referer: o.referer, refererSeen: true } : {}), ...firstUrlsOf(o, known) };
      // A dropped first address may be in the recent set: that is not a plain fill.
      return { record: { ...record, writtenAt: now, entries: next }, effect: addFirstUrl && known.length >= FIRST_URLS_MAX ? 'other' : 'fill' };
    }
    // Y32 applies to a refresh too: a file is not moved into a document and epoch with a live manifest; the stored entry
    // stays as it was.
    if (o.kind === 'file' && liveManifest()) return none;
    // Y10 (b): another document, an older epoch, or outside the age rules: rebuilt from the observation (its kind too)
    // in the current epoch.
    const next = [...entries];
    next[at] = entryOf(o, record.epoch, now);
    return { record: { ...record, writtenAt: now, entries: next }, effect: 'other' };
  }
  if (o.kind !== 'file') {
    // Y31: the same origin and path with another query replaces the stored address in place.
    const key = originPath(o.url);
    const same = entries.findIndex(
      (e) => e.kind === o.kind && e.documentId === o.documentId && e.epoch === record.epoch && key !== null && originPath(e.url) === key,
    );
    if (same !== -1) {
      const stored = entries[same] as StoredEntry;
      const next = [...entries];
      // The frame stays the stored one. The first addresses do not: another query can be another video, and a player
      // must not select an address its own request did not lead to.
      next[same] = {
        ...entryOf(o, record.epoch, isFresh(stored.firstSeen, now) ? stored.firstSeen : now),
        frameId: stored.frameId,
      };
      return { record: { ...record, writtenAt: now, entries: next }, effect: 'other' };
    }
  } else if (liveManifest()) {
    // Y32: a file after a live manifest of the same document and epoch is not stored.
    return none;
  }
  let kept = entries;
  let effect: Effect = 'append';
  if (entries.length >= TAB_ENTRIES_MAX) {
    // Y11: an entry of an older epoch, else a departed top document's, else the new entry is dropped.
    let victim = oldest(entries, (e) => e.epoch < record.epoch);
    if (victim === -1) victim = oldest(entries, (e) => e.frameId === 0 && e.firstSeen < record.navAt && e.documentId !== o.documentId);
    if (victim === -1) return none;
    kept = entries.filter((_, i) => i !== victim);
    effect = 'other';
  }
  return { record: { ...record, writtenAt: now, entries: [...kept, entryOf(o, record.epoch, now)] }, effect };
}

/** Y15 (a), (b): a navigation request. None creates a record. */
function navigate(record: CandidateRecord, event: { type: 'main_frame' | 'sub_frame'; frameId: number; documentLifecycle?: string }, now: number): CandidateRecord | null {
  if (!isActiveLifecycle(event.documentLifecycle)) return null;
  const leaving = event.type === 'main_frame' ? (e: StoredEntry) => e.frameId !== 0 : (e: StoredEntry) => e.frameId === event.frameId;
  const gone = record.entries.filter(leaving);
  if (event.type === 'sub_frame' && gone.length === 0) return null;
  const entries = record.entries.filter((e) => !leaving(e));
  return {
    ...record,
    navAt: event.type === 'main_frame' ? now : record.navAt,
    writtenAt: now,
    deadDocs: withDead(
      record.deadDocs,
      gone.map((e) => e.documentId),
    ),
    // The tab address is kept only while the record holds a stream (section 6); deadDocs stay for Y28.
    pageKey: entries.length === 0 ? null : record.pageKey,
    entries,
  };
}

/**
 * Y15 (c): the tab's address changed. A new epoch unless both keys are equal and not null. A record with no entries
 * keeps `pageKey` null (section 6), so each such event starts a new epoch.
 */
function readdress(record: CandidateRecord, url: string, now: number): CandidateRecord | null {
  const key = pageKeyOf(url);
  if (key !== null && record.pageKey !== null && key === record.pageKey) return null;
  const epoch = record.epoch + 1;
  return {
    ...record,
    epoch,
    epochAt: now,
    pageKey: record.entries.length === 0 ? null : key,
    writtenAt: now,
    // Only frame-0 entries first seen in the NAV_SLACK_MS before the new epoch (never after it) move into it.
    // The grace period applies to the response itself. Each new page must observe its own redirects.
    entries: record.entries.map((e) => {
      const next = { ...e };
      delete next.firstUrls;
      if (e.frameId === 0 && now - e.firstSeen >= 0 && now - e.firstSeen < NAV_SLACK_MS) next.epoch = epoch;
      return next;
    }),
  };
}

/** `change` with what it did (Y10's recent set needs to tell an append or a fill from anything else). */
export function changeWithEffect(record: CandidateRecord | null, event: Change, now: number): { record: CandidateRecord | null; effect: Effect } {
  if (event.type === 'add') return addEntry(record, event.entry, now);
  // Y15: with no record, nothing happens.
  if (record === null) return { record: null, effect: 'none' };
  const next = event.type === 'address' ? readdress(record, event.url, now) : navigate(record, event, now);
  return next === null ? { record, effect: 'none' } : { record: next, effect: 'other' };
}

/** The record after `event` at `now`; the same object when nothing changes; null only for "no record". Never mutates. */
export function change(record: CandidateRecord | null, event: Change, now: number): CandidateRecord | null {
  return changeWithEffect(record, event, now).record;
}

/**
 * Y10: the recent-set answer after a change for `o`: the stored entry with that URL when it has that document, the
 * record's current epoch, `refererSeen: true` and `o`'s first address (if any), its firstSeen; else null.
 */
export function recentFor(record: CandidateRecord | null, o: Observation): number | null {
  if (record === null) return null;
  const e = record.entries.find((x) => x.url === o.url);
  if (e === undefined || e.documentId !== o.documentId || e.epoch !== record.epoch || !e.refererSeen) return null;
  return o.firstUrl === undefined || e.firstUrls?.includes(o.firstUrl) === true ? e.firstSeen : null;
}

/**
 * The one entry a player's address selects, among its own frame and document's: the entry with that URL, else, of
 * those that address was redirected to, the one first seen last. In an HTTPS frame the browser can
 * upgrade an HTTP request before sending it while the player continues to report the HTTP address.
 */
function forPlayer(own: readonly StoredEntry[], mediaUrl: string, httpsFrame: boolean): StoredEntry[] {
  const addresses = httpsFrame && mediaUrl.startsWith('http://') ? [mediaUrl, 'https://' + mediaUrl.slice('http://'.length)] : [mediaUrl];
  for (const address of addresses) {
    const exact = own.find((e) => e.url === address);
    if (exact !== undefined) return [exact];
    let latest: StoredEntry | undefined;
    for (const e of own) {
      if (e.firstUrls?.includes(address) === true && (latest === undefined || e.firstSeen >= latest.firstSeen)) latest = e;
    }
    if (latest !== undefined) return [latest];
  }
  return [];
}

/** Y16: the candidates a click sends, in selection order, at most SEND_MAX, as the five wire fields. */
export function select(record: CandidateRecord | null, click: Click, now: number): Candidate[] {
  if (record === null || !isDocumentId(click.documentId)) return [];
  const doc = click.documentId;
  const live = record.entries.filter((e) => isFresh(e.firstSeen, now) && e.epoch === record.epoch);
  const byFirstSeen = (list: StoredEntry[]): StoredEntry[] => list.toSorted((a, b) => a.firstSeen - b.firstSeen);
  const chosen = click.mediaUrl !== undefined
    ? forPlayer(live.filter(e => e.frameId === click.frameId && e.documentId === doc), click.mediaUrl, click.httpsFrame === true)
    : click.frameId !== 0
      ? byFirstSeen(live.filter((e) => e.documentId === doc))
      : [...byFirstSeen(live.filter((e) => e.frameId === 0 && e.documentId === doc)), ...byFirstSeen(live.filter((e) => e.frameId !== 0))];
  const fallback = reduceReferer(click.tabUrl);
  return chosen.slice(0, SEND_MAX).map((e) => ({
    url: e.url,
    kind: e.kind,
    referer: e.refererSeen ? e.referer : fallback,
    contentType: e.contentType,
    size: e.size,
  }));
}

const RECORD_KEYS = ['deadDocs', 'entries', 'epoch', 'epochAt', 'navAt', 'pageKey', 'v', 'writtenAt'];
const ENTRY_KEYS = ['contentType', 'documentId', 'epoch', 'firstSeen', 'frameId', 'kind', 'referer', 'refererSeen', 'size', 'url'];
/** The same with `firstUrls`, which only a redirected request's entry has. */
const REDIRECTED_ENTRY_KEYS = [...ENTRY_KEYS, 'firstUrls'].sort();

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const exactKeys = (v: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(v).sort();
  return own.length === keys.length && own.every((k, i) => k === keys[i]);
};

/** IndexedDB can preserve holes, which Array.every skips. */
function everySlot(list: readonly unknown[], valid: (v: unknown) => boolean): boolean {
  for (let i = 0; i < list.length; i++) if (!Object.hasOwn(list, i) || !valid(list[i])) return false;
  return true;
}

/** A stored `firstUrls`: 1 to FIRST_URLS_MAX distinct storable addresses, none of them the entry's own. */
const isFirstUrls = (v: unknown, url: unknown): v is string[] =>
  Array.isArray(v) &&
  v.length >= 1 &&
  v.length <= FIRST_URLS_MAX &&
  new Set(v).size === v.length &&
  everySlot(v, (u) => u !== url && candidateUrl(u) !== null);

function parseEntry(raw: unknown, recordEpoch: number): StoredEntry | null {
  if (!isPlainObject(raw) || !(exactKeys(raw, ENTRY_KEYS) || exactKeys(raw, REDIRECTED_ENTRY_KEYS))) return null;
  const { firstUrls, url, kind, referer, refererSeen, contentType, size, frameId, documentId, epoch, firstSeen } = raw;
  if (candidateUrl(url) === null) return null;
  if ('firstUrls' in raw && !isFirstUrls(firstUrls, url)) return null;
  if (!(CANDIDATE_KINDS as readonly unknown[]).includes(kind)) return null;
  if (typeof refererSeen !== 'boolean') return null;
  if (referer !== null && (typeof referer !== 'string' || reduceReferer(referer) !== referer)) return null;
  if (!refererSeen && referer !== null) return null;
  if (contentType !== null && !isContentType(contentType)) return null;
  if (size !== null && !isNonNegativeInteger(size)) return null;
  if (!isNonNegativeInteger(frameId) || !isDocumentId(documentId)) return null;
  if (!isNonNegativeInteger(epoch) || epoch > recordEpoch || !isNonNegativeInteger(firstSeen)) return null;
  return {
    url: url as string,
    kind: kind as Candidate['kind'],
    referer: referer as string | null,
    refererSeen,
    contentType: contentType as string | null,
    size: size as number | null,
    frameId,
    documentId,
    epoch,
    firstSeen,
    ...('firstUrls' in raw ? { firstUrls: [...(firstUrls as string[])] } : {}),
  };
}

/** Y13: the stored value when it has exactly the record shape, every field valid; else null (a wrong shape). */
export function parseRecord(raw: unknown): CandidateRecord | null {
  if (!isPlainObject(raw) || !exactKeys(raw, RECORD_KEYS)) return null;
  const { v, epoch, epochAt, pageKey, navAt, writtenAt, deadDocs, entries } = raw;
  if (v !== 1 || !isNonNegativeInteger(epoch) || !isNonNegativeInteger(epochAt) || !isNonNegativeInteger(navAt) || !isNonNegativeInteger(writtenAt)) return null;
  // A stored page key is its own reduction (origin + path + query, review-1 #13).
  if (pageKey !== null && (typeof pageKey !== 'string' || pageKey.length < 1 || pageKey.length > PAGE_KEY_MAX || pageKeyOf(pageKey) !== pageKey)) return null;
  if (!Array.isArray(deadDocs) || deadDocs.length > DEAD_DOCS_MAX || !everySlot(deadDocs, isDocumentId)) return null;
  if (!Array.isArray(entries) || entries.length > TAB_ENTRIES_MAX) return null;
  const parsed: StoredEntry[] = [];
  for (const e of entries) {
    const entry = parseEntry(e, epoch);
    if (entry === null) return null;
    parsed.push(entry);
  }
  return { v: 1, epoch, epochAt, pageKey, navAt, writtenAt, deadDocs: [...deadDocs], entries: parsed };
}

/** Y29: what the sweep does with one stored value: keep it, put it without its aged entries, or delete it. */
export function sweepRecord(raw: unknown, now: number): { kind: 'keep' } | { kind: 'put'; record: CandidateRecord } | { kind: 'delete' } {
  const record = parseRecord(raw);
  if (record === null) return { kind: 'delete' };
  const entries = record.entries.filter((e) => isFresh(e.firstSeen, now));
  if (entries.length === 0) return { kind: 'delete' };
  if (entries.length === record.entries.length) return { kind: 'keep' };
  return { kind: 'put', record: { ...record, entries } };
}
