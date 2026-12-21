import { describe, expect, it } from 'vitest';
import type { PlaylistEntry } from '../../src/shared/types';
import { playlistId, syncReview, playlistStore } from '../../src/renderer/src/model/playlistSync';

const id = 'PL0123456789abcdefghij0123456789ab';
const link = 'https://www.youtube.com/playlist?list=' + id;
const watch = 'https://www.youtube.com/watch?v=';
const entry = (index: number, url: string, title = 'Episode'): PlaylistEntry =>
  ({ index, url, title, unavailable: false, reason: null });

describe('manual playlist checks', () => {
  it('requires an ordinary YouTube playlist ID, never a personal feed, mix or lookalike', () => {
    expect(playlistId(link)).toBe(id);
    expect(playlistId(link + '&si=ignored')).toBe(id);
    for (const value of [link + '&list=' + id, link.replace('www.', 'guest@'), link.replace('www.', 'other.'),
      link.replace('https:', 'http:'), link.replace(id, 'WL'), link.replace(id, 'LL'),
      link.replace('PL', 'RD'), link + 'x', link.replace('playlist?', 'watch?')]) {
      expect(playlistId(value)).toBeNull();
    }
  });

  it('keeps the original position of each new video even after renames, removals and reordering', () => {
    const entries = [
      entry(1, watch + 'Bxxxxxxxxxx', 'Renamed'), entry(2, 'https://youtu.be/Axxxxxxxxxx'),
      entry(3, watch + 'Cxxxxxxxxxx&list=ignored'), entry(4, 'https://youtube.com/shorts/Cxxxxxxxxxx'),
      entry(5, watch + 'Dxxxxxxxxxx'), entry(6, 'https://example.invalid/file'),
      { ...entry(7, watch + 'Exxxxxxxxxx'), unavailable: true, reason: 'private' as const },
      entry(8, watch + 'Fxxxxxxxxxx'),
    ];
    expect(syncReview(entries, ['Axxxxxxxxxx', 'Bxxxxxxxxxx', 'Gxxxxxxxxxx'], [
      { url: 'https://m.youtube.com/watch?v=Dxxxxxxxxxx&t=2', state: 'failed' },
      { url: watch + 'Fxxxxxxxxxx', state: 'skipped' },
    ])).toEqual([entry(3, watch + 'Cxxxxxxxxxx'), entry(8, watch + 'Fxxxxxxxxxx')]);
  });

  it('skips ambiguous, malformed and unrelated links without normalizing them into new videos', () => {
    const urls = [
      watch + 'Axxxxxxxxxx&v=Bxxxxxxxxxx', 'https://youtu.be/watch?v=Bxxxxxxxxxx',
      'https://www.youtube.com/shorts/../watch?v=Cxxxxxxxxxx',
      'https://www.youtube.com/shorts/../shorts/Dxxxxxxxxxx',
      'https://example.invalid/watch?v=Exxxxxxxxxx', 'https://guest@youtube.com/watch?v=Fxxxxxxxxxx',
    ];
    expect(syncReview(urls.map((url, i) => entry(i + 1, url)), [], [])).toEqual([]);
  });
});

function memory(initial: string | null = null) {
  return {
    raw: initial,
    getItem() { return this.raw; },
    setItem(_key: string, value: string) { this.raw = value; },
    removeItem() { this.raw = null; },
  };
}

describe('local saved playlist history', () => {
  it('only filters an explicit check and its retry, never another paste of the same link', () => {
    const store = playlistStore(() => memory());
    store.save(id, [entry(1, watch + 'Axxxxxxxxxx')]);
    const probe = { kind: 'playlist' as const, title: 'List', entries: [entry(1, watch + 'Bxxxxxxxxxx')] };
    store.check(link, probe);
    expect(store.review(probe)?.id).toBe(id);
    expect(store.review({ ...probe })).toBeUndefined();
    expect(JSON.parse(JSON.stringify(probe))).toEqual(probe);
    const retry = { ...probe };
    store.check(link, retry);
    expect(store.review(retry)?.id).toBe(id);
    store.forget(id);
    store.save(id, []);
    expect(store.review(retry)).toBeUndefined();
  });

  it('retains only IDs, including accepted additions, and forgets a list without touching the queue', () => {
    const data = memory();
    const store = playlistStore(() => data);
    store.save(id, [entry(1, watch + 'Axxxxxxxxxx&t=2'), entry(2, 'https://youtu.be/Axxxxxxxxxx'),
      { ...entry(3, watch + 'Cxxxxxxxxxx'), unavailable: true }]);
    const first = store.read().lists[0]!;
    store.record(first, [entry(5, watch + 'Bxxxxxxxxxx'), entry(6, watch + 'Cxxxxxxxxxx')], new Set([5]));
    expect(JSON.parse(data.raw!)).toEqual([{ id, seen: ['Axxxxxxxxxx', 'Bxxxxxxxxxx'] }]);
    const reloaded = playlistStore(() => data);
    expect(reloaded.read().lists[0]?.seen).toEqual(['Axxxxxxxxxx', 'Bxxxxxxxxxx']);
    reloaded.forget(id);
    expect(data.raw).toBeNull();
    reloaded.record(first, [entry(8, watch + 'Fxxxxxxxxxx')], new Set([8]));
    expect(data.raw).toBeNull();
  });

  it('refuses invalid, overlong, duplicate or corrupt state and supports explicit reset', () => {
    for (const raw of ['{', '{}', 'x'.repeat(600000), JSON.stringify([{ id, seen: [link] }]),
      JSON.stringify([{ id, seen: [], url: link }]), JSON.stringify([{ id, seen: [] }, { id, seen: [] }]),
      JSON.stringify([{ id: 'WL', seen: [] }])]) {
      const data = memory(raw);
      const store = playlistStore(() => data);
      expect(store.read()).toMatchObject({ lists: [], issue: 'corrupt' });
      store.save(id, []);
      expect(data.raw).toBe(raw);
      store.reset();
      expect(data.raw).toBeNull();
    }
  });

  it('keeps the prior history if the ID or subscription count would overflow', () => {
    const store = playlistStore(() => memory());
    const many = Array.from({ length: 2001 }, (_, i) => entry(i + 1, watch + String(i).padStart(11, '0')));
    store.save(id, many);
    expect(store.read()).toMatchObject({ lists: [], issue: 'tooMany' });
    for (let n = 0; n < 17; n++) store.save('PL' + String(n).padStart(32, '0'), []);
    expect(store.read().lists).toHaveLength(16);
    expect(store.read().issue).toBe('full');
    expect(store.read().lists.some(list => list.id === 'PL' + '0'.repeat(32))).toBe(true);
  });

  it('never treats a failed save as durable and keeps accepted downloads safe after a write failure', () => {
    const data = memory();
    const store = playlistStore(() => data);
    store.save(id, []);
    const write = data.setItem;
    data.setItem = () => { throw new Error('quota'); };
    store.record(store.read().lists[0]!, [entry(4, watch + 'Axxxxxxxxxx')], new Set([4]));
    expect(store.read()).toMatchObject({ issue: 'unsaved', lists: [{ id, seen: ['Axxxxxxxxxx'] }] });
    const more = Array.from({ length: 2001 }, (_, i) => entry(i + 1, watch + String(i).padStart(11, '0')));
    store.save('PL' + '0'.repeat(32), more);
    expect(store.read().issue).toBe('unsaved');
    data.setItem = write;
    store.retry();
    expect(store.read().issue).toBeUndefined();
    expect(JSON.parse(data.raw!)).toEqual([{ id, seen: ['Axxxxxxxxxx'] }]);
    expect(playlistStore(() => { throw new Error('blocked'); }).read().issue).toBe('blocked');
  });
});
