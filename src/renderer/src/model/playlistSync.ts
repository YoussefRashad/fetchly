import type { Job, PlaylistEntry, ProbeResult } from '../../../shared/types';
import { videoId } from '../../../shared/youtube';

const listPattern = /^PL[\w-]{32}$/u;

export function playlistId(url: string): string | null {
  if (!/^https:\/\/(?:(?:www|m)\.)?youtube\.com\/playlist\?/u.test(url) || /[\s\\\p{Cc}]/u.test(url)) return null;
  const ids = new URL(url).searchParams.getAll('list');
  return ids.length === 1 && ids[0] && listPattern.test(ids[0]) ? ids[0] : null;
}

export const playlistLink = (id: string) => 'https://www.youtube.com/playlist?list=' + id;

// Only carry the YouTube video identity across checks, never query parameters or redirects.
function identity(url: string) {
  if (!url.startsWith('https://') || /[\s\\\p{Cc}]/u.test(url)) return null;
  if (/^https:\/\/(?:(?:www|m)\.)?youtube\.com\/watch\?/u.test(url)) {
    const ids = new URL(url).searchParams.getAll('v');
    return ids.length === 1 && ids[0] && /^[\w-]{11}$/u.test(ids[0]) ? ids[0] : null;
  }
  return videoId(url.split(/[?#]/u, 1)[0] ?? '');
}

export function syncReview(entries: readonly PlaylistEntry[], seen: readonly string[],
  jobs: readonly Pick<Job, 'url' | 'state'>[]): PlaylistEntry[] {
  const known = new Set(seen);
  for (const job of jobs) {
    const id = job.state === 'skipped' ? null : identity(job.url);
    if (id) known.add(id);
  }
  const review = [];
  for (const entry of entries) {
    const id = entry.unavailable ? null : identity(entry.url);
    if (!id || known.has(id)) continue;
    known.add(id);
    review.push({ ...entry, url: 'https://www.youtube.com/watch?v=' + id });
  }
  return review;
}

type StoredList = { id: string; seen: string[] };
type Issue = 'blocked' | 'corrupt' | 'full' | 'tooMany' | 'unsaved' | 'failed';
type History = { lists: StoredList[]; issue?: Issue };
type StorageAccess = () => {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};
const storageKey = 'fetchly.playlists.v1';
const maxLists = 16;
export const maxVideos = 2000;

function readHistory(storage: StorageAccess): History {
  let raw: string | null;
  try {
    raw = storage().getItem(storageKey);
  } catch {
    return { lists: [], issue: 'blocked' };
  }
  if (raw === null) return { lists: [] };
  const corrupt: History = { lists: [], issue: 'corrupt' };
  if (raw.length > 460000) return corrupt;
  try {
    const lists: unknown = JSON.parse(raw);
    if (!Array.isArray(lists) || lists.length > maxLists) return corrupt;
    const ids = new Set<string>();
    for (const list of lists) {
      if (!list || Object.keys(list).length !== 2 || typeof list.id !== 'string' || !listPattern.test(list.id)
        || ids.has(list.id) || !Array.isArray(list.seen) || list.seen.length > maxVideos
        || !list.seen.every((item: unknown) => typeof item === 'string' && /^[\w-]{11}$/u.test(item))
        || new Set(list.seen).size !== list.seen.length) return corrupt;
      ids.add(list.id);
    }
    return { lists };
  } catch {
    return corrupt;
  }
}

// One renderer owns this local opt-in list. The key is versioned independently of jobs and settings.
export function playlistStore(storage: StorageAccess) {
  let history = readHistory(storage);
  // Identity is local to this renderer. Never add a mode field to the probe sent over IPC.
  const checks = new WeakMap<ProbeResult, StoredList>();
  const subscribers = new Set<() => void>();
  function publish(next: History) {
    history = next;
    for (const update of subscribers) update();
  }
  function commit(lists: StoredList[], accepted = false) {
    try {
      if (lists.length) storage().setItem(storageKey, JSON.stringify(lists));
      else storage().removeItem(storageKey);
    } catch {
      // An Add that succeeded must never be retried to recover a failed history write.
      if (history.issue === 'corrupt') return;
      if (accepted) publish({ lists, issue: 'unsaved' });
      else if (history.issue !== 'unsaved') publish({ ...history, issue: 'failed' });
      return;
    }
    publish({ lists });
  }
  return {
    read: () => history,
    check(link: string, probe: ProbeResult) {
      const id = playlistId(link);
      const list = history.lists.find(item => item.id === id);
      if (list && probe.kind === 'playlist') checks.set(probe, list);
    },
    review(probe: ProbeResult) {
      const list = checks.get(probe);
      return list && history.lists.includes(list) ? list : undefined;
    },
    subscribe(update: () => void) {
      subscribers.add(update);
      return () => { subscribers.delete(update); };
    },
    reset: () => commit([]),
    retry: () => commit(history.lists),
    forget: (id: string) => commit(history.lists.filter(list => list.id !== id)),
    save(id: string, entries: readonly PlaylistEntry[]) {
      if (!listPattern.test(id) || history.issue === 'blocked' || history.issue === 'corrupt' || history.issue === 'unsaved' ||
        history.lists.some(list => list.id === id)) return;
      if (history.lists.length >= maxLists) return publish({ ...history, issue: 'full' });
      const seen = syncReview(entries, [], []).map(entry => videoId(entry.url)!);
      if (seen.length > maxVideos) return publish({ ...history, issue: 'tooMany' });
      commit([...history.lists, { id, seen }]);
    },
    record(original: StoredList, entries: readonly PlaylistEntry[], selected: ReadonlySet<number>) {
      if (!history.lists.includes(original)) return;
      const additions = syncReview(entries.filter(entry => selected.has(entry.index)), original.seen, []);
      const seen = [...original.seen, ...additions.map(entry => videoId(entry.url)!)];
      if (seen.length > maxVideos) return publish({ ...history, issue: 'tooMany' });
      commit(history.lists.map(list => list === original ? { id: original.id, seen } : list), true);
    },
  };
}
