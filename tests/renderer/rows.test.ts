// C4 plan sections 6.4 to 6.8 and 4.5: listItems, laneTexts, groupStatusParts, dayStamp, sameRowProps (src/renderer/src/rows.ts)
// and the strings C4 adds (src/renderer/src/strings.ts, strings.ar.ts).
// "derived" = not a table row: it enumerates a rule (every filter, fill kind, tone, label, field) or checks a promise of a JSDoc.
// Text tests run in English and in Arabic, and the language is reset after each test.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { groupView, matchesFilter, type Filter, type GroupView } from '../../src/renderer/src/format';
import type { BarView, LaneColor, LaneLabel, LaneRow, MapView, MergeView } from '../../src/renderer/src/model/laneView';
import type { Fill, Tone } from '../../src/renderer/src/model/lanes';
import { dayStamp, groupStatusParts, laneTexts, listItems, sameGroupProps, sameRowProps, type GroupProps, type ListItem, type RowProps } from '../../src/renderer/src/rows';
import { EN, S, setLanguage } from '../../src/renderer/src/strings';
import { AR } from '../../src/renderer/src/strings.ar';
import type { ErrorInfo, Group, Job, JobLive, JobState, Snapshot } from '../../src/shared/types';
import { makeJob, makeLive } from '../helpers';

// C4 A5: matchesFilter is wrapped so that its calls can be counted. It is a pass-through: it still does what it did, for
// rows.ts and for every test in this file.
vi.mock('../../src/renderer/src/format', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/renderer/src/format')>();
  return { ...actual, matchesFilter: vi.fn(actual.matchesFilter) };
});

afterEach(() => setLanguage('en'));

const STATES: JobState[] = ['queued', 'probing', 'downloading', 'paused', 'merging', 'done', 'failed', 'skipped'];
const FILTERS: Filter[] = ['all', 'downloading', 'paused', 'done', 'failed'];
const TONES: Tone[] = ['active', 'waiting', 'paused', 'failed'];
const LANGS = ['en', 'ar'] as const;
/** Arabic-Indic and Eastern Arabic-Indic digits: the window never shows them. */
const NON_WESTERN_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/u;

/** Freezes a value and everything it holds, so a function that changes its argument throws (the modules are strict). */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key]);
  }
  return value;
}

// ---------------------------------------------------------------------------------------------------------------
// 4.5 strings

/** The table of 4.5, written out literally, EN then AR. */
const NEW_STRINGS = {
  en: {
    video: 'Video',
    audio: 'Audio',
    file: 'File',
    part: 'Current stream',
    merge: 'Merging',
    finish: 'Finishing',
    connections: (n: number) => `Connections: ${n}`,
    parts: (done: number, total: number) => `Parts complete: ${done} of ${total}`,
    waiting: 'waiting',
    complete: 'complete',
    notStarted: 'not started',
    sizeUnknown: 'size not known',
    skipped: (n: number) => `${n} skipped`,
    progress: 'Finished items',
    progressText: (done: number, total: number) => `${done} of ${total}`,
    separator: ', ',
    downloading: 'downloading',
    paused: 'paused',
    failed: 'failed',
  },
  ar: {
    video: 'فيديو',
    audio: 'صوت',
    file: 'ملف',
    part: 'المسار الحالي',
    merge: 'دمج',
    finish: 'إنهاء',
    connections: (n: number) => `الاتصالات: ${n}`,
    parts: (done: number, total: number) => `الأجزاء المكتملة: ${done} من ${total}`,
    waiting: 'في الانتظار',
    complete: 'مكتمل',
    notStarted: 'لم يبدأ',
    sizeUnknown: 'الحجم غير معروف',
    skipped: (n: number) => `تم تخطي ${n}`,
    progress: 'العناصر المكتملة',
    progressText: (done: number, total: number) => `${done} من ${total}`,
    separator: '، ',
    downloading: 'جارٍ التنزيل',
    paused: 'متوقف مؤقتًا',
    failed: 'فشل',
  },
} as const;

describe('the strings C4 adds (4.5)', () => {
  it.each(LANGS)('%s: every key of the table, with the exact text', (lang) => {
    setLanguage(lang);
    const t = NEW_STRINGS[lang];
    expect(S.lanes.video).toBe(t.video);
    expect(S.lanes.audio).toBe(t.audio);
    expect(S.lanes.file).toBe(t.file);
    expect(S.lanes.part).toBe(t.part);
    expect(S.lanes.merge).toBe(t.merge);
    expect(S.lanes.finish).toBe(t.finish);
    expect(S.lanes.waiting).toBe(t.waiting);
    expect(S.lanes.complete).toBe(t.complete);
    expect(S.lanes.notStarted).toBe(t.notStarted);
    expect(S.lanes.sizeUnknown).toBe(t.sizeUnknown);
    expect(S.group.progress).toBe(t.progress);
    expect(S.listSeparator).toBe(t.separator);
  });

  it.each(LANGS)('%s: the four functions give the exact text for a few numbers', (lang) => {
    setLanguage(lang);
    const t = NEW_STRINGS[lang];
    for (const n of [0, 1, 8, 24]) {
      expect(S.lanes.connections(n)).toBe(t.connections(n));
      expect(S.group.skipped(n)).toBe(t.skipped(n));
    }
    for (const [done, total] of [
      [0, 0],
      [2, 4],
      [13, 24],
    ] as const) {
      expect(S.lanes.parts(done, total)).toBe(t.parts(done, total));
      expect(S.group.progressText(done, total)).toBe(t.progressText(done, total));
    }
  });

  it('the English text is the English dictionary and the Arabic text the Arabic one', () => {
    expect(EN.lanes.video).toBe('Video');
    expect(AR.lanes.video).toBe('فيديو');
    expect(EN.listSeparator).toBe(', ');
    expect(AR.listSeparator).toBe('\u060C ');
    expect(AR.listSeparator.charCodeAt(0)).toBe(0x060c);
    expect(AR.listSeparator.charCodeAt(1)).toBe(0x20);
  });

  it('has exactly the lanes keys of the table, in both languages', () => {
    const keys = ['audio', 'complete', 'connections', 'file', 'finish', 'merge', 'notStarted', 'parts', 'part', 'sizeUnknown', 'video', 'waiting'].sort();
    expect(Object.keys(EN.lanes).sort()).toEqual(keys);
    expect(Object.keys(AR.lanes).sort()).toEqual(keys);
    expect(Object.keys(EN.group).sort()).toEqual(['progress', 'progressText', 'skipped']);
    expect(Object.keys(AR.group).sort()).toEqual(['progress', 'progressText', 'skipped']);
  });

  it('removes columns.status from both dictionaries (DV-2), and keeps the other six headings', () => {
    expect(Object.keys(EN.columns)).toEqual(['name', 'quality', 'size', 'speed', 'timeLeft', 'added']);
    expect(Object.keys(AR.columns)).toEqual(['name', 'quality', 'size', 'speed', 'timeLeft', 'added']);
    expect('status' in EN.columns).toBe(false);
    expect('status' in AR.columns).toBe(false);
  });

  it('no Arabic text of the new keys says تحميل or holds an Eastern digit, for the sample arguments 7 and 8 and for 0', () => {
    const texts = [
      ...Object.entries(AR.lanes).map(([, v]) => (typeof v === 'function' ? (v as (...a: number[]) => string)(7, 8) + (v as (...a: number[]) => string)(0, 0) : v)),
      ...Object.entries(AR.group).map(([, v]) => (typeof v === 'function' ? (v as (...a: number[]) => string)(7, 8) : v)),
      AR.listSeparator,
    ];
    for (const text of texts) {
      expect(String(text)).not.toContain('تحميل');
      expect(String(text)).not.toMatch(NON_WESTERN_DIGITS);
    }
  });

  it('the new English and Arabic texts differ, leaf for leaf (so SAME_IN_BOTH does not change)', () => {
    expect(EN.lanes.video).not.toBe(AR.lanes.video);
    expect(EN.group.progress).not.toBe(AR.group.progress);
    expect(EN.listSeparator).not.toBe(AR.listSeparator);
    expect(EN.group.progressText(7, 8)).not.toBe(AR.group.progressText(7, 8));
    expect(EN.lanes.connections(7)).not.toBe(AR.lanes.connections(7));
  });

  it('no existing text changed: the verbs, the group verbs, open, items and the three status words laneTexts reuses', () => {
    expect(EN.verbs.remove).toBe('Remove from list');
    expect(EN.groupVerbs).toEqual({ pause: 'Pause all', resume: 'Resume all', cancel: 'Cancel all', retry: 'Retry all failed' });
    expect(EN.openFile).toBe('Open');
    expect(EN.openFolder).toBe('Open folder');
    expect(EN.items(2, 3)).toBe('2 / 3');
    expect(EN.status.downloading).toBe('downloading');
    expect(EN.status.paused).toBe('paused');
    expect(EN.status.failed).toBe('failed');
    expect(AR.status.downloading).toBe(NEW_STRINGS.ar.downloading);
    expect(AR.status.paused).toBe(NEW_STRINGS.ar.paused);
    expect(AR.status.failed).toBe(NEW_STRINGS.ar.failed);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.4 listItems

const G1: Group = { id: 'g1', title: 'Course', url: 'https://example.com/list', dir: 'D:\\Dl\\Course', createdAt: 1 };
const G2: Group = { id: 'g2', title: 'Other', url: 'https://example.com/other', dir: 'D:\\Dl\\Other', createdAt: 2 };

const lone = (state: JobState, over: Partial<Job> = {}): Job => makeJob({ state, ...over });
const member = (groupId: string, state: JobState, index: number, over: Partial<Job> = {}): Job => makeJob({ state, groupId, index, ...over });
const snapshotOf = (jobs: Job[], groups: Group[], live?: Record<string, JobLive>): Snapshot => (live === undefined ? { jobs, groups } : { jobs, groups, live });

const jobItem = (job: Job): ListItem => ({ kind: 'job', job });
const groupItem = (group: Group, members: Job[], visible: Job[]): ListItem => ({ kind: 'group', group, members, visible });

describe('listItems (6.4)', () => {
  /** The fourth row's snapshot: m1 (g1) done, lone A downloading, m2 (g1) queued; groups [g1]. */
  function fourth() {
    const m1 = member('g1', 'done', 1);
    const a = lone('downloading');
    const m2 = member('g1', 'queued', 2);
    const snapshot = snapshotOf([m1, a, m2], [{ ...G1 }]);
    return { m1, a, m2, snapshot };
  }

  it('row 1: no jobs give no items, for every filter', () => {
    for (const filter of FILTERS) expect(listItems(snapshotOf([], []), filter)).toEqual([]);
  });

  it('row 2: two lone jobs, filter all: both, in order', () => {
    const a = lone('queued');
    const b = lone('done');
    expect(listItems(snapshotOf([a, b], []), 'all')).toEqual([jobItem(a), jobItem(b)]);
  });

  it('row 3: the same, filter done: only B', () => {
    const a = lone('queued');
    const b = lone('done');
    expect(listItems(snapshotOf([a, b], []), 'done')).toEqual([jobItem(b)]);
  });

  it('row 4: m1 (g1) done, lone A downloading, m2 (g1) queued, filter all: the playlist at its first member, then A', () => {
    const { m1, a, m2, snapshot } = fourth();
    expect(listItems(snapshot, 'all')).toEqual([groupItem(snapshot.groups[0] as Group, [m1, m2], [m1, m2]), jobItem(a)]);
  });

  it('row 5: the same, filter done: the playlist with only m1 visible, and no A', () => {
    const { m1, m2, snapshot } = fourth();
    expect(listItems(snapshot, 'done')).toEqual([groupItem(snapshot.groups[0] as Group, [m1, m2], [m1])]);
  });

  it('row 6: the same, filter paused: nothing', () => {
    expect(listItems(fourth().snapshot, 'paused')).toEqual([]);
  });

  it('row 7: the same members with no group in the snapshot: only A (a playlist that is not in groups is not listed)', () => {
    const { a, snapshot } = fourth();
    expect(listItems({ ...snapshot, groups: [] }, 'all')).toEqual([jobItem(a)]);
  });

  it('row 8: m1 (g1), n1 (g2), m2 (g1), n2 (g2): one item per playlist, in the order of its first member, each with its two members', () => {
    const m1 = member('g1', 'done', 1);
    const n1 = member('g2', 'queued', 1);
    const m2 = member('g1', 'queued', 2);
    const n2 = member('g2', 'paused', 2);
    const snapshot = snapshotOf([m1, n1, m2, n2], [G1, G2]);
    expect(listItems(snapshot, 'all')).toEqual([groupItem(G1, [m1, m2], [m1, m2]), groupItem(G2, [n1, n2], [n1, n2])]);
  });

  it('row 9: m1 and m2 both skipped, filter failed: the playlist with both visible (skipped passes the failed filter)', () => {
    const m1 = member('g1', 'skipped', 1);
    const m2 = member('g1', 'skipped', 2);
    expect(listItems(snapshotOf([m1, m2], [G1]), 'failed')).toEqual([groupItem(G1, [m1, m2], [m1, m2])]);
  });

  it('row 10: a live map in the snapshot changes nothing: equal to the fourth row\'s result', () => {
    const { m1, snapshot } = fourth();
    const withLive = { ...snapshot, live: { [m1.id]: makeLive({ stream: 'video' }) } };
    expect(listItems(withLive, 'all')).toEqual(listItems(snapshot, 'all'));
  });

  it('row 11: the items hold the snapshot\'s own objects (toBe), and the snapshot is unchanged', () => {
    const { m1, a, m2, snapshot } = fourth();
    const before = structuredClone(snapshot);
    const items = listItems(snapshot, 'all');
    const first = items[0];
    const second = items[1];
    expect(first?.kind).toBe('group');
    expect(second?.kind).toBe('job');
    if (first?.kind === 'group') {
      expect(first.group).toBe(snapshot.groups[0]);
      expect(first.members[0]).toBe(m1);
      expect(first.members[1]).toBe(m2);
      expect(first.visible[0]).toBe(m1);
      expect(first.visible[1]).toBe(m2);
    }
    if (second?.kind === 'job') expect(second.job).toBe(a);
    expect(snapshot).toEqual(before);
  });

  it('derived: a frozen snapshot is read without a write (nothing is changed)', () => {
    const { snapshot } = fourth();
    expect(() => listItems(deepFreeze(snapshot), 'all')).not.toThrow();
  });

  it('derived: snapshot.live is not read at all (a getter that throws is never called)', () => {
    const { snapshot } = fourth();
    const trapped = { jobs: snapshot.jobs, groups: snapshot.groups } as Snapshot;
    Object.defineProperty(trapped, 'live', {
      get() {
        throw new Error('listItems read snapshot.live');
      },
      enumerable: true,
    });
    for (const filter of FILTERS) expect(() => listItems(trapped, filter)).not.toThrow();
  });

  it('derived: a playlist appears once, at its first member, even when that member does not pass the filter', () => {
    const a = lone('downloading');
    const m1 = member('g1', 'queued', 1);
    const b = lone('done');
    const m2 = member('g1', 'done', 2);
    expect(listItems(snapshotOf([a, m1, b, m2], [G1]), 'done')).toEqual([groupItem(G1, [m1, m2], [m2]), jobItem(b)]);
  });

  it('derived: a playlist whose members are not next to each other keeps the order of the jobs, and its members their own order', () => {
    const m1 = member('g1', 'queued', 1);
    const a = lone('queued');
    const m2 = member('g1', 'queued', 2);
    const b = lone('queued');
    const m3 = member('g1', 'queued', 3);
    expect(listItems(snapshotOf([m1, a, m2, b, m3], [G1]), 'all')).toEqual([groupItem(G1, [m1, m2, m3], [m1, m2, m3]), jobItem(a), jobItem(b)]);
  });

  it('derived: a playlist with no member that passes the filter is not listed, though its jobs exist', () => {
    const m1 = member('g1', 'done', 1);
    const m2 = member('g1', 'done', 2);
    const a = lone('queued');
    expect(listItems(snapshotOf([m1, m2, a], [G1]), 'paused')).toEqual([]);
    expect(listItems(snapshotOf([m1, m2, a], [G1]), 'downloading')).toEqual([jobItem(a)]);
  });

  it('derived: a playlist in groups that no job belongs to gives no item', () => {
    const a = lone('queued');
    expect(listItems(snapshotOf([a], [G1, G2]), 'all')).toEqual([jobItem(a)]);
  });

  it('derived: a member of a missing playlist is dropped while a member of a known one stays, in the same snapshot', () => {
    const ghost = member('g9', 'queued', 1);
    const m1 = member('g1', 'queued', 1);
    expect(listItems(snapshotOf([ghost, m1], [G1]), 'all')).toEqual([groupItem(G1, [m1], [m1])]);
  });

  it('derived: with two groups of the same id the first one is used (the lookup of JobList.tsx is a find)', () => {
    const m1 = member('g1', 'queued', 1);
    const first: Group = { ...G1, title: 'First' };
    const second: Group = { ...G1, title: 'Second' };
    const items = listItems(snapshotOf([m1], [first, second]), 'all');
    expect(items).toHaveLength(1);
    expect(items[0]?.kind === 'group' ? items[0].group : null).toBe(first);
  });

  it('derived: a lone job whose filter does not match is dropped, and one that matches stays, for every filter and every state', () => {
    for (const filter of FILTERS) {
      const jobs = STATES.map((state) => lone(state));
      const items = listItems(snapshotOf(jobs, []), filter);
      expect(items).toEqual(jobs.filter((j) => matchesFilter(j, filter)).map(jobItem));
    }
  });

  it('derived: every filter over a mix of all eight states, as lone jobs and as two playlists, equals the rule written out', () => {
    const loneJobs = STATES.map((state) => lone(state));
    const g1Members = STATES.map((state, i) => member('g1', state, i + 1));
    const g2Members = ['done', 'done', 'paused'].map((state, i) => member('g2', state as JobState, i + 1));
    // g1's members and g2's are interleaved with the lone jobs.
    const jobs: Job[] = [];
    for (let i = 0; i < STATES.length; i += 1) {
      jobs.push(loneJobs[i] as Job, g1Members[i] as Job);
      if (i < g2Members.length) jobs.push(g2Members[i] as Job);
    }
    const snapshot = snapshotOf(jobs, [G1, G2]);
    for (const filter of FILTERS) {
      const expected: ListItem[] = [];
      const seen = new Set<string>();
      for (const job of jobs) {
        if (job.groupId === null) {
          if (matchesFilter(job, filter)) expected.push(jobItem(job));
          continue;
        }
        if (seen.has(job.groupId)) continue;
        seen.add(job.groupId);
        const group = job.groupId === 'g1' ? G1 : G2;
        const members = jobs.filter((j) => j.groupId === job.groupId);
        const visible = members.filter((j) => matchesFilter(j, filter));
        if (visible.length > 0) expected.push(groupItem(group, members, visible));
      }
      expect(listItems(snapshot, filter), `filter ${filter}`).toEqual(expected);
    }
  });

  it('derived: members are every job of the playlist, whatever the filter, and visible only those that pass', () => {
    const m1 = member('g1', 'done', 1);
    const m2 = member('g1', 'failed', 2);
    const m3 = member('g1', 'paused', 3);
    const items = listItems(snapshotOf([m1, m2, m3], [G1]), 'failed');
    expect(items).toEqual([groupItem(G1, [m1, m2, m3], [m2])]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// C4 A5: listItems in one walk (R2). Beside the 6.4 tests, which stay as they are.

/** A playlist record. */
const record = (id: string, title: string): Group => ({ id, title, url: `https://example.com/${title}`, dir: 'D:\\Dl', createdAt: 1 });

/**
 * An array that counts every read of an element by its numeric index, so the loop style (for-of, for, find, filter, map,
 * spread) does not matter. Reads of length, of the iterator and of methods are not counted.
 */
function counting<T>(items: readonly T[]): { array: T[]; reads: number[] } {
  const reads = new Array<number>(items.length).fill(0);
  const array = new Proxy([...items], {
    get(target, property, receiver) {
      if (typeof property === 'string' && /^(?:0|[1-9]\d*)$/.test(property)) {
        const index = Number(property);
        if (index < reads.length) reads[index] = (reads[index] ?? 0) + 1;
      }
      return Reflect.get(target, property, receiver);
    },
  });
  return { array, reads };
}

const total = (reads: readonly number[]): number => reads.reduce((sum, count) => sum + count, 0);
/** The first few indexes that were not read exactly once, with their counts: empty when each was read exactly once. */
const notReadOnce = (reads: readonly number[]): Array<[number, number]> => reads.map((count, index): [number, number] => [index, count]).filter(([, count]) => count !== 1).slice(0, 5);
/** The first few indexes that were read more than once, with their counts: empty when each was read at most once. */
const readTwice = (reads: readonly number[]): Array<[number, number]> => reads.map((count, index): [number, number] => [index, count]).filter(([, count]) => count > 1).slice(0, 5);

/** The rule of 6.4 as the frozen plan reads it, and as the landed code did: a find and a filter per playlist. */
function referenceItems(snapshot: Snapshot, filter: Filter): ListItem[] {
  const seen = new Set<string>();
  const items: ListItem[] = [];
  for (const job of snapshot.jobs) {
    if (job.groupId === null) {
      if (matchesFilter(job, filter)) items.push(jobItem(job));
      continue;
    }
    if (seen.has(job.groupId)) continue;
    seen.add(job.groupId);
    const group = snapshot.groups.find((g) => g.id === job.groupId);
    const members = snapshot.jobs.filter((j) => j.groupId === job.groupId);
    const visible = members.filter((j) => matchesFilter(j, filter));
    if (!group || visible.length === 0) continue;
    items.push(groupItem(group, members, visible));
  }
  return items;
}

/** Equal items, and the very same objects in them: `toBe` for every job, every group record and every entry of members and visible. */
function expectSameItems(actual: readonly ListItem[], expected: readonly ListItem[], where: string): void {
  expect(actual, where).toEqual(expected);
  expect(actual.length, `${where}: the number of items`).toBe(expected.length);
  expected.forEach((want, i) => {
    const got = actual[i] as ListItem;
    expect(got.kind, `${where}: item ${i}`).toBe(want.kind);
    if (got.kind === 'job' && want.kind === 'job') expect(got.job, `${where}: item ${i}'s job`).toBe(want.job);
    if (got.kind === 'group' && want.kind === 'group') {
      expect(got.group, `${where}: item ${i}'s group record`).toBe(want.group);
      expect(got.members.length, `${where}: item ${i}'s members`).toBe(want.members.length);
      expect(got.visible.length, `${where}: item ${i}'s visible`).toBe(want.visible.length);
      want.members.forEach((job, k) => expect(got.members[k], `${where}: item ${i}'s member ${k}`).toBe(job));
      want.visible.forEach((job, k) => expect(got.visible[k], `${where}: item ${i}'s visible ${k}`).toBe(job));
    }
  });
}

/** 1,000 one-member playlists, each with its record, and 1,000 lone jobs; states differ, so every filter keeps some and drops some. */
function scaleFixture(): { jobs: Job[]; groups: Group[] } {
  const jobs: Job[] = [];
  const groups: Group[] = [];
  for (let i = 0; i < 1000; i += 1) {
    groups.push(record(`p${i}`, `Playlist ${i}`));
    jobs.push(member(`p${i}`, STATES[i % STATES.length] as JobState, 1));
    jobs.push(lone(STATES[(i * 3 + 1) % STATES.length] as JobState));
  }
  return { jobs, groups };
}

/**
 * Awkward input, at the same scale (1,750 jobs, 750 records): per block, two jobs with the same id in one playlist, two lone
 * jobs with the same id, a lone job with the id of a member, duplicate records for one playlist id, a record no job uses, and two
 * members of a playlist with no record. After the blocks: a playlist whose id is __proto__ and members of ids that an object
 * lookup would find on its prototype.
 */
function awkwardFixture(): { jobs: Job[]; groups: Group[] } {
  const jobs: Job[] = [];
  const groups: Group[] = [];
  for (let b = 0; b < 250; b += 1) {
    const kept = `a${b}`;
    const missing = `x${b}`;
    groups.push(record(kept, `First ${b}`), record(kept, `Second ${b}`), record(`unused${b}`, `Unused ${b}`));
    const first = member(kept, STATES[b % STATES.length] as JobState, 1);
    const twin = member(kept, STATES[(b + 3) % STATES.length] as JobState, 2, { id: first.id });
    const loneA = lone(STATES[(b + 1) % STATES.length] as JobState, { id: `same-${b}` });
    const loneB = lone(STATES[(b + 5) % STATES.length] as JobState, { id: `same-${b}` });
    const loneC = lone(STATES[(b + 2) % STATES.length] as JobState, { id: first.id });
    jobs.push(first, loneA, member(missing, 'queued', 1), twin, loneB, member(missing, 'done', 2), loneC);
  }
  groups.push(record('__proto__', 'Proto'));
  jobs.push(member('__proto__', 'done', 1), member('constructor', 'queued', 1), member('__proto__', 'queued', 2), member('hasOwnProperty', 'paused', 1));
  return { jobs, groups };
}

/** The hand-made fixture of the same-result case: every kind of awkward input that A5 lists, in a small snapshot. */
function resultFixture(): { snapshot: Snapshot; firstG1: Group; firstProto: Group } {
  const firstG1 = record('g1', 'g1 first');
  const firstProto = record('__proto__', 'proto first');
  const groups: Group[] = [
    record('g5', 'g5'),
    record('g2', 'g2'),
    firstG1,
    record('g3', 'g3'),
    record('g1', 'g1 second'), // a duplicate record: the first wins
    record('g4', 'g4'),
    firstProto,
    record('g9', 'g9, a playlist no job belongs to'),
    record('__proto__', 'proto second'),
  ];
  const jobs: Job[] = [
    member('g1', 'done', 1), // the first member of g1 fails every filter but done
    member('g3', 'done', 1), // g3 holds only finished jobs: no visible member for downloading, paused and failed
    lone('queued'), // a lone job after a playlist that may have no visible member
    member('g2', 'queued', 1), // g2 and g1 are interleaved
    member('g1', 'queued', 2),
    member('g4', 'queued', 1), // g4 has no visible member for done, paused and failed
    lone('done'),
    member('g5', 'paused', 1), // g5 has no visible member for downloading, done and failed
    lone('paused'),
    member('g2', 'done', 2), // g2's first member fails the done filter
    member('g1', 'paused', 3),
    lone('failed', { id: 'twin' }), // job ids that repeat: two lone jobs and a member
    member('g3', 'done', 2),
    member('gone', 'queued', 1), // a playlist with no record
    member('g1', 'failed', 4),
    lone('skipped'),
    lone('probing'),
    lone('merging'),
    lone('downloading'),
    lone('failed', { id: 'twin' }),
    member('g4', 'queued', 2, { id: 'twin' }),
    member('g5', 'paused', 2),
    member('__proto__', 'done', 1), // an id that is __proto__, with a record
    member('constructor', 'queued', 1), // ids an object lookup would find on its prototype, with no record
    member('__proto__', 'queued', 2),
    member('toString', 'paused', 1),
    lone('done'),
  ];
  return { snapshot: deepFreeze({ jobs, groups }), firstG1, firstProto };
}

describe('listItems (6.4, C4 A5): one walk, as many reads as there are jobs and groups', () => {
  it.each(FILTERS)('(C4 A5) 1,000 one-member playlists and 1,000 lone jobs, filter %s: each jobs index is read exactly once (2,000 reads), each groups index at most once (at most 1,000)', (filter) => {
    const { jobs, groups } = scaleFixture();
    const countedJobs = counting(jobs);
    const countedGroups = counting(groups);
    expect(jobs).toHaveLength(2000);
    expect(groups).toHaveLength(1000);
    const items = listItems({ jobs: countedJobs.array, groups: countedGroups.array }, filter);
    expect(notReadOnce(countedJobs.reads), 'every jobs index is read exactly once').toEqual([]);
    expect(total(countedJobs.reads), 'the jobs reads').toBe(2000);
    expect(readTwice(countedGroups.reads), 'no groups index is read twice').toEqual([]);
    expect(total(countedGroups.reads), 'the groups reads').toBeLessThanOrEqual(1000);
    expectSameItems(items, referenceItems({ jobs, groups }, filter), `filter ${filter}`);
  });

  it.each(FILTERS)('(C4 A5) awkward input (repeated ids, duplicate records, an unused record, members without a record, __proto__), filter %s: the same bounds hold', (filter) => {
    const { jobs, groups } = awkwardFixture();
    expect(jobs.length, 'the fixture is at the scale where passes per playlist would show').toBeGreaterThanOrEqual(1000);
    const countedJobs = counting(jobs);
    const countedGroups = counting(groups);
    const items = listItems({ jobs: countedJobs.array, groups: countedGroups.array }, filter);
    expect(notReadOnce(countedJobs.reads), 'every jobs index is read exactly once').toEqual([]);
    expect(total(countedJobs.reads), 'the jobs reads').toBe(jobs.length);
    expect(readTwice(countedGroups.reads), 'no groups index is read twice').toEqual([]);
    expect(total(countedGroups.reads), 'the groups reads').toBeLessThanOrEqual(groups.length);
    expect(total(countedGroups.reads), 'and at most 1,000').toBeLessThanOrEqual(1000);
    expectSameItems(items, referenceItems({ jobs, groups }, filter), `filter ${filter}`);
  });

  it('(C4 A5) the read counter sees what a pass per playlist costs: the rule written as find and filter per playlist reads far more than once (so the bounds above can fail)', () => {
    const { jobs, groups } = scaleFixture();
    const countedJobs = counting(jobs);
    const countedGroups = counting(groups);
    referenceItems({ jobs: countedJobs.array, groups: countedGroups.array }, 'all');
    expect(total(countedJobs.reads)).toBeGreaterThan(100000);
    expect(total(countedGroups.reads)).toBeGreaterThan(100000);
  });
});

describe('listItems (6.4, C4 A5): the result is that of the frozen rule', () => {
  const { snapshot, firstG1, firstProto } = resultFixture();

  it.each(FILTERS)('(C4 A5) filter %s: equal to find and filter per playlist, with the snapshot\'s own objects (toBe), on the awkward fixture', (filter) => {
    expectSameItems(listItems(snapshot, filter), referenceItems(snapshot, filter), `filter ${filter}`);
  });

  it('(C4 A5) the fixture holds what A5 lists, for every filter, so the case above is not empty', () => {
    for (const filter of FILTERS) {
      const items = referenceItems(snapshot, filter);
      const groupItems = items.filter((item): item is Extract<ListItem, { kind: 'group' }> => item.kind === 'group');
      expect(groupItems.length, `${filter}: a playlist is listed`).toBeGreaterThanOrEqual(1);
      expect(items.some((item) => item.kind === 'job'), `${filter}: a lone job is listed`).toBe(true);
      if (filter === 'all') continue;
      expect(groupItems.some((item) => item.members[0] !== undefined && !item.visible.includes(item.members[0])), `${filter}: a listed playlist whose first member fails the filter`).toBe(true);
      // A playlist with a record and no visible member, whose first member comes before a lone job that is listed.
      const listedGroups = new Set(groupItems.map((item) => item.group.id));
      const dropped = snapshot.jobs.findIndex((job) => job.groupId !== null && snapshot.groups.some((g) => g.id === job.groupId) && !listedGroups.has(job.groupId));
      expect(dropped, `${filter}: a playlist with a record is dropped`).toBeGreaterThanOrEqual(0);
      const listedLone = items.flatMap((item) => (item.kind === 'job' ? [snapshot.jobs.indexOf(item.job)] : []));
      expect(
        listedLone.some((at) => at > dropped),
        `${filter}: a lone job is listed after it`,
      ).toBe(true);
    }
    // The other kinds of awkward input are in the fixture by construction.
    expect(snapshot.groups.filter((g) => g.id === 'g1')).toHaveLength(2);
    expect(snapshot.groups.filter((g) => g.id === '__proto__')).toHaveLength(2);
    expect(snapshot.jobs.some((job) => job.groupId === 'gone')).toBe(true);
    expect(new Set(snapshot.jobs.map((job) => job.id)).size, 'job ids repeat').toBeLessThan(snapshot.jobs.length);
  });

  it('(C4 A5) a duplicate record: the first one is used, toBe, for g1 and for __proto__', () => {
    for (const filter of FILTERS) {
      const items = listItems(snapshot, filter);
      for (const item of items) {
        if (item.kind !== 'group') continue;
        if (item.group.id === 'g1') expect(item.group, `${filter}: g1`).toBe(firstG1);
        if (item.group.id === '__proto__') expect(item.group, `${filter}: __proto__`).toBe(firstProto);
      }
    }
    const all = listItems(snapshot, 'all');
    expect(all.some((item) => item.kind === 'group' && item.group === firstG1)).toBe(true);
    expect(all.some((item) => item.kind === 'group' && item.group === firstProto)).toBe(true);
  });

  it('(C4 A5) an id of __proto__ is an ordinary playlist id; an id an object lookup would find on its prototype, with no record, gives nothing', () => {
    const all = listItems(snapshot, 'all');
    const proto = all.find((item) => item.kind === 'group' && item.group.id === '__proto__');
    expect(proto?.kind === 'group' ? proto.members.map((job) => job.state) : null).toEqual(['done', 'queued']);
    const listedIds = all.flatMap((item) => (item.kind === 'group' ? [item.group.id] : []));
    for (const id of ['constructor', 'toString', 'gone']) expect(listedIds, id).not.toContain(id);
  });

  it('(C4 A5) a playlist is at its first member even when that member fails the filter, and a playlist without a visible member does not move the ones after it', () => {
    const items = listItems(snapshot, 'done');
    const order = items.map((item) => (item.kind === 'job' ? `job:${item.job.state}` : `group:${item.group.id}`));
    expect(order).toEqual(referenceItems(snapshot, 'done').map((item) => (item.kind === 'job' ? `job:${item.job.state}` : `group:${item.group.id}`)));
    // g2's first member is queued and fails the done filter: g2 is still placed at it, before the lone done job after g4.
    expect(order.indexOf('group:g2')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('group:g2')).toBeLessThan(order.indexOf('job:done'));
  });

  it('(C4 A5) matchesFilter is called exactly once per job, with the filter, whichever filter and even for members of a playlist that is dropped', () => {
    const spy = vi.mocked(matchesFilter);
    const hand = resultFixture().snapshot;
    const awkward = awkwardFixture();
    for (const snapshotOfInput of [hand, { jobs: awkward.jobs, groups: awkward.groups }]) {
      for (const filter of FILTERS) {
        spy.mockClear();
        listItems(snapshotOfInput, filter);
        const calls = new Map<Job, number>();
        for (const [job, asked] of spy.mock.calls) {
          calls.set(job, (calls.get(job) ?? 0) + 1);
          expect(asked, 'the filter it was given').toBe(filter);
        }
        expect(spy.mock.calls.length, `filter ${filter}: the number of calls`).toBe(snapshotOfInput.jobs.length);
        expect(snapshotOfInput.jobs.filter((job) => calls.get(job) !== 1).length, `filter ${filter}: jobs not asked exactly once`).toBe(0);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.5 laneTexts

const barRow = (label: LaneLabel, tone: Tone, fill: Fill['kind'], pct: number | null, color: LaneColor = label === 'audio' ? 'a' : 'v'): BarView => ({
  kind: 'bar',
  label,
  color,
  tone,
  fill,
  scale: pct === null ? (fill === 'unknown' ? 1 : 0) : pct / 100,
  percent: pct,
});
const mergeOf = (strands: 1 | 2): MergeView => ({ kind: 'merge', strands, label: strands === 2 ? 'merge' : 'finish', color: strands === 2 ? 'v' : 'a' });
const mapOf = (tone: Tone, scales: number[], complete: number, connections: number | null): MapView => ({ kind: 'map', tone, scales, complete, connections });

/** The table of 6.5: [row, EN label, value, aria, AR label, value, aria]. */
const TEXT_TABLE: Array<[string, LaneRow, [string, string, string], [string, string, string]]> = [
  ['bar video, active, known, 25', barRow('video', 'active', 'known', 25), ['Video', '25%', '25%, downloading'], ['فيديو', '25%', '25%، جارٍ التنزيل']],
  ['bar audio, waiting, empty', barRow('audio', 'waiting', 'empty', null), ['Audio', '', 'not started, waiting'], ['صوت', '', 'لم يبدأ، في الانتظار']],
  ['bar video, active, full, 100', barRow('video', 'active', 'full', 100), ['Video', '100%', 'complete'], ['فيديو', '100%', 'مكتمل']],
  ['bar file, active, unknown', barRow('file', 'active', 'unknown', null), ['File', '\u2014', 'size not known, downloading'], ['ملف', '\u2014', 'الحجم غير معروف، جارٍ التنزيل']],
  ['bar part, paused, known, 40', barRow('part', 'paused', 'known', 40), ['Current stream', '40%', '40%, paused'], ['المسار الحالي', '40%', '40%، متوقف مؤقتًا']],
  ['bar file, failed, known, 25', barRow('file', 'failed', 'known', 25), ['File', '25%', '25%, failed'], ['ملف', '25%', '25%، فشل']],
  ['bar part, failed, empty', barRow('part', 'failed', 'empty', null), ['Current stream', '', 'not started, failed'], ['المسار الحالي', '', 'لم يبدأ، فشل']],
  ['bar video, paused, full', barRow('video', 'paused', 'full', 100), ['Video', '100%', 'complete'], ['فيديو', '100%', 'مكتمل']],
  ['merge, 2 strands', mergeOf(2), ['Merging', '', 'Merging'], ['دمج', '', 'دمج']],
  ['merge, 1 strand', mergeOf(1), ['Finishing', '', 'Finishing'], ['إنهاء', '', 'إنهاء']],
  [
    'map, 4 cells, complete 2, connections 8, active',
    mapOf('active', [1, 1, 0.5, 0], 2, 8),
    ['Connections: 8', '2/4', 'Parts complete: 2 of 4, Connections: 8, downloading'],
    ['الاتصالات: 8', '2/4', 'الأجزاء المكتملة: 2 من 4، الاتصالات: 8، جارٍ التنزيل'],
  ],
  [
    'map, 4 cells, complete 1, connections null, paused',
    mapOf('paused', [1, 0.5, 0, 0], 1, null),
    ['File', '1/4', 'Parts complete: 1 of 4, paused'],
    ['ملف', '1/4', 'الأجزاء المكتملة: 1 من 4، متوقف مؤقتًا'],
  ],
];

describe('laneTexts (6.5): the table, in both languages', () => {
  it.each(TEXT_TABLE)('%s, English', (_name, row, en) => {
    setLanguage('en');
    expect(laneTexts(row)).toEqual({ label: en[0], value: en[1], aria: en[2] });
  });

  it.each(TEXT_TABLE)('%s, Arabic', (_name, row, _en, ar) => {
    setLanguage('ar');
    expect(laneTexts(row)).toEqual({ label: ar[0], value: ar[1], aria: ar[2] });
  });

  it('the U+2014 in the value of an unknown bar is an em dash, not a hyphen or an en dash', () => {
    expect(laneTexts(barRow('file', 'active', 'unknown', null)).value.charCodeAt(0)).toBe(0x2014);
    expect(laneTexts(barRow('file', 'active', 'unknown', null)).value).toHaveLength(1);
  });
});

describe.each(LANGS)('laneTexts (6.5), derived enumeration, %s', (lang) => {
  const t = NEW_STRINGS[lang];
  const words: Record<Tone, string> = { active: t.downloading, waiting: t.waiting, paused: t.paused, failed: t.failed };
  const LABELS: LaneLabel[] = ['video', 'audio', 'file', 'part'];
  const FILL_KINDS: Array<Fill['kind']> = ['known', 'unknown', 'empty', 'full'];

  it('every label x tone x fill kind: label from the dictionary, value by the percent, aria by the fill and the tone', () => {
    setLanguage(lang);
    for (const label of LABELS) {
      for (const tone of TONES) {
        for (const fill of FILL_KINDS) {
          for (const pct of fill === 'known' ? [0, 1, 25, 99, 100] : fill === 'full' ? [100] : [null]) {
            const row = barRow(label, tone, fill, pct);
            const where = `${label} ${tone} ${fill} ${String(pct)}`;
            const fillPart = fill === 'known' ? `${String(pct)}%` : fill === 'unknown' ? t.sizeUnknown : t.notStarted;
            const value = pct !== null ? `${pct}%` : fill === 'unknown' ? '\u2014' : '';
            const aria = fill === 'full' ? t.complete : `${fillPart}${t.separator}${words[tone]}`;
            expect(laneTexts(row), where).toEqual({ label: t[label], value, aria });
          }
        }
      }
    }
  });

  it('a known bar at 100% is not "complete": only the fill kind full is (aria "100%, downloading")', () => {
    setLanguage(lang);
    expect(laneTexts(barRow('video', 'active', 'known', 100)).aria).toBe(`100%${t.separator}${t.downloading}`);
    expect(laneTexts(barRow('video', 'active', 'full', 100)).aria).toBe(t.complete);
  });

  it('a full bar says complete in every tone', () => {
    setLanguage(lang);
    for (const tone of TONES) expect(laneTexts(barRow('audio', tone, 'full', 100)).aria, tone).toBe(t.complete);
  });

  it('the value of a bar is its percent field, not a number worked out from the scale', () => {
    setLanguage(lang);
    const row: BarView = { ...barRow('video', 'active', 'known', 40), scale: 0.5 };
    expect(laneTexts(row).value).toBe('40%');
    expect(laneTexts(row).aria).toBe(`40%${t.separator}${t.downloading}`);
  });

  it('merge: label and aria are the merge word (2 strands) or the finish word (1 strand), the value is empty, whatever the colour', () => {
    setLanguage(lang);
    for (const color of ['v', 'a'] as const) {
      expect(laneTexts({ ...mergeOf(2), color })).toEqual({ label: t.merge, value: '', aria: t.merge });
      expect(laneTexts({ ...mergeOf(1), color })).toEqual({ label: t.finish, value: '', aria: t.finish });
    }
  });

  it('map: the label is the connections text when the count is not null (0 included), else File; the value is complete/length; the aria joins parts, connections and the tone', () => {
    setLanguage(lang);
    for (const tone of TONES) {
      for (const connections of [null, 0, 1, 8, 24]) {
        const row = mapOf(tone, [1, 1, 0.5, 0, 0], 2, connections);
        const label = connections === null ? t.file : t.connections(connections);
        const parts = [t.parts(2, 5), ...(connections === null ? [] : [t.connections(connections)]), words[tone]];
        expect(laneTexts(row), `${tone} ${String(connections)}`).toEqual({ label, value: '2/5', aria: parts.join(t.separator) });
      }
    }
  });

  it('map: the value uses the complete field and the number of cells (a field that disagrees with the cells is not recomputed)', () => {
    setLanguage(lang);
    expect(laneTexts(mapOf('active', [1, 0, 0, 0], 3, null)).value).toBe('3/4');
    expect(laneTexts(mapOf('active', [1, 1, 1], 0, null)).value).toBe('0/3');
    expect(laneTexts(mapOf('active', [], 0, null)).value).toBe('0/0');
    expect(laneTexts(mapOf('active', Array.from({ length: 24 }, () => 1), 24, 8)).value).toBe('24/24');
  });

  it('no text of any row holds an Eastern digit', () => {
    setLanguage(lang);
    const rows: LaneRow[] = [
      ...LABELS.flatMap((label) => TONES.flatMap((tone) => [barRow(label, tone, 'known', 25), barRow(label, tone, 'unknown', null), barRow(label, tone, 'empty', null), barRow(label, tone, 'full', 100)])),
      mergeOf(1),
      mergeOf(2),
      ...TONES.flatMap((tone) => [mapOf(tone, [1, 0.5, 0], 1, null), mapOf(tone, [1, 0.5, 0], 1, 8)]),
    ];
    for (const row of rows) {
      const texts = laneTexts(row);
      for (const text of [texts.label, texts.value, texts.aria]) expect(text).not.toMatch(NON_WESTERN_DIGITS);
    }
  });

  it('does not change its argument', () => {
    setLanguage(lang);
    for (const [, row] of TEXT_TABLE) {
      const frozen = deepFreeze(structuredClone(row));
      expect(() => laneTexts(frozen)).not.toThrow();
    }
  });
});

describe('laneTexts (6.5): the language in use decides (it is read at the call, not stored)', () => {
  it('gives English, then Arabic, then English again for the same row', () => {
    const row = barRow('video', 'active', 'known', 25);
    expect(laneTexts(row).aria).toBe('25%, downloading');
    setLanguage('ar');
    expect(laneTexts(row).aria).toBe('25%، جارٍ التنزيل');
    setLanguage('en');
    expect(laneTexts(row).aria).toBe('25%, downloading');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.6 groupStatusParts

describe('groupStatusParts (6.6)', () => {
  /** A GroupView with the percent and the skipped count of the row; the other fields as groupView gives them for an empty list. */
  const viewOf = (pct: number, skipped: number): GroupView => ({ ...groupView([]), percent: pct, skipped });

  const TABLE: Array<[string, number, number, string[], string[]]> = [
    ['percent 67, skipped 1', 67, 1, ['67%', '1 skipped'], ['67%', 'تم تخطي 1']],
    ['percent 0, skipped 2 (every member skipped)', 0, 2, ['0%', '2 skipped'], ['0%', 'تم تخطي 2']],
    ['percent 100, skipped 0', 100, 0, ['100%'], ['100%']],
    ['percent 0, skipped 0', 0, 0, ['0%'], ['0%']],
  ];

  it.each(TABLE)('%s, English', (_name, pct, skipped, en) => {
    setLanguage('en');
    expect(groupStatusParts(viewOf(pct, skipped))).toEqual(en);
  });

  it.each(TABLE)('%s, Arabic', (_name, pct, skipped, _en, ar) => {
    setLanguage('ar');
    expect(groupStatusParts(viewOf(pct, skipped))).toEqual(ar);
  });

  it.each(LANGS)('tie to C2, %s: groupStatusParts(groupView([done, done, downloading, skipped])) is the 67% row', (lang) => {
    setLanguage(lang);
    const members = [member('g1', 'done', 1), member('g1', 'done', 2), member('g1', 'downloading', 3), member('g1', 'skipped', 4)];
    expect(groupStatusParts(groupView(members))).toEqual(lang === 'en' ? ['67%', '1 skipped'] : ['67%', 'تم تخطي 1']);
  });

  it.each(LANGS)('%s: the skipped part appears exactly when skipped > 0: 0, -1 and NaN give none; 1, 2, 24 give one', (lang) => {
    setLanguage(lang);
    for (const skipped of [0, -1, Number.NaN]) expect(groupStatusParts(viewOf(50, skipped)), String(skipped)).toEqual(['50%']);
    for (const skipped of [1, 2, 24]) expect(groupStatusParts(viewOf(50, skipped)), String(skipped)).toEqual(['50%', NEW_STRINGS[lang].skipped(skipped)]);
  });

  it.each(LANGS)('%s: every percent from 0 to 100 is written as itself followed by %%, first', (lang) => {
    setLanguage(lang);
    for (let pct = 0; pct <= 100; pct += 1) expect(groupStatusParts(viewOf(pct, 0))).toEqual([`${pct}%`]);
  });

  it.each(LANGS)('%s: only the percent and the skipped count count (done, total, speed and the three flags change nothing)', (lang) => {
    setLanguage(lang);
    const plain = viewOf(40, 3);
    const other: GroupView = { ...plain, done: 7, total: 9, speed: 12345, canPause: true, canResume: true, unfinished: true };
    expect(groupStatusParts(other)).toEqual(groupStatusParts(plain));
  });

  it('no part holds an Eastern digit, and the skipped part is the second and last (it is never in the quality cell)', () => {
    for (const lang of LANGS) {
      setLanguage(lang);
      const parts = groupStatusParts(viewOf(67, 12));
      expect(parts).toHaveLength(2);
      for (const part of parts) expect(part).not.toMatch(NON_WESTERN_DIGITS);
    }
  });

  it('does not change its argument', () => {
    const frozen = deepFreeze(viewOf(10, 1));
    expect(() => groupStatusParts(frozen)).not.toThrow();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.7 dayStamp

describe('dayStamp (6.7)', () => {
  it.each([
    ['new Date(2026, 10, 23, 23, 59, 59)', new Date(2026, 10, 23, 23, 59, 59).getTime(), 20261123],
    ['new Date(2026, 10, 24, 0, 0, 0)', new Date(2026, 10, 24, 0, 0, 0).getTime(), 20261124],
    ['new Date(2026, 0, 1, 12)', new Date(2026, 0, 1, 12).getTime(), 20260101],
  ])('%s is %d', (_name, ms, expected) => {
    expect(dayStamp(ms)).toBe(expected);
  });

  it('two times on the same local day are equal, from the first millisecond to the last', () => {
    expect(dayStamp(new Date(2026, 10, 23, 0, 0, 0, 0).getTime())).toBe(dayStamp(new Date(2026, 10, 23, 23, 59, 59, 999).getTime()));
    expect(dayStamp(new Date(2026, 10, 23, 8, 15).getTime())).toBe(dayStamp(new Date(2026, 10, 23, 17, 45).getTime()));
  });

  it('derived: the next millisecond after local midnight is another day, and the day before it is the day before', () => {
    const before = new Date(2026, 10, 23, 23, 59, 59, 999).getTime();
    expect(dayStamp(before + 1)).toBe(20261124);
    expect(dayStamp(before + 1)).not.toBe(dayStamp(before));
    expect(dayStamp(before)).toBe(20261123);
  });

  it('derived: the month is month + 1 in two digits and the day is the day of the month: every month, the first and the last day', () => {
    for (let month = 0; month < 12; month += 1) {
      const lastDay = new Date(2026, month + 1, 0).getDate();
      expect(dayStamp(new Date(2026, month, 1, 12).getTime()), `1st of month ${month + 1}`).toBe(2026 * 10000 + (month + 1) * 100 + 1);
      expect(dayStamp(new Date(2026, month, lastDay, 12).getTime()), `last day of month ${month + 1}`).toBe(2026 * 10000 + (month + 1) * 100 + lastDay);
    }
  });

  it('derived: the year changes at the new year, and a leap day is a day', () => {
    expect(dayStamp(new Date(2026, 11, 31, 23, 59, 59).getTime())).toBe(20261231);
    expect(dayStamp(new Date(2027, 0, 1, 0, 0, 0).getTime())).toBe(20270101);
    expect(dayStamp(new Date(2028, 1, 29, 12).getTime())).toBe(20280229);
    expect(dayStamp(new Date(2028, 2, 1, 0, 0).getTime())).toBe(20280301);
  });

  it('derived: the stamps of later days are larger (so a new day is a different number), and the same day is the same number, over 400 days', () => {
    let previous = dayStamp(new Date(2026, 0, 1, 12).getTime());
    for (let day = 1; day < 400; day += 1) {
      const stamp = dayStamp(new Date(2026, 0, 1 + day, 12).getTime());
      expect(stamp, `day ${day}`).toBeGreaterThan(previous);
      expect(dayStamp(new Date(2026, 0, 1 + day, 3).getTime()), `day ${day}, 03:00`).toBe(stamp);
      previous = stamp;
    }
  });

  it('derived: the local day, not the UTC day: a time within an hour of local midnight on either side reads its local date', () => {
    // These two times fall on another UTC day than their local day in any zone more than an hour from UTC; in UTC itself they cannot tell the two apart.
    expect(dayStamp(new Date(2026, 5, 15, 0, 30).getTime())).toBe(20260615);
    expect(dayStamp(new Date(2026, 5, 15, 23, 30).getTime())).toBe(20260615);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.8 sameRowProps

describe('sameRowProps (6.8)', () => {
  const onError = (info: ErrorInfo): void => void info;

  /** One props object; each case changes one thing, so only the stated field differs. */
  function props(): RowProps {
    return {
      job: makeJob({ state: 'downloading', bytesDone: 50, bytesTotal: 200, speed: 10, eta: 15, quality: { kind: 'max', height: 720 }, subtitleLangs: ['en'] }),
      live: makeLive({ stream: 'video', segments: [1, 0.5], connections: 4 }),
      today: 20261124,
      onError,
    };
  }
  /** `b` is `a` with job and live replaced by structuredClones. */
  const clone = (a: RowProps): RowProps => ({ ...a, job: structuredClone(a.job), live: a.live === undefined ? undefined : structuredClone(a.live) });

  function expectEqual(a: RowProps, b: RowProps): void {
    expect(sameRowProps(a, b)).toBe(true);
    expect(sameRowProps(b, a)).toBe(true);
  }
  function expectDifferent(a: RowProps, b: RowProps): void {
    expect(sameRowProps(a, b)).toBe(false);
    expect(sameRowProps(b, a)).toBe(false);
  }

  it('table 1: b is a with job and live replaced by structuredClones: true', () => {
    const a = props();
    expectEqual(a, clone(a));
  });

  it('table 2: today differs by 1: false (either way)', () => {
    const a = props();
    expectDifferent(a, { ...clone(a), today: a.today + 1 });
    expectDifferent(a, { ...clone(a), today: a.today - 1 });
  });

  it('table 3: onError is another function with the same body: false', () => {
    const a = props();
    const other = (info: ErrorInfo): void => void info;
    expect(other).not.toBe(onError);
    expectDifferent(a, { ...clone(a), onError: other });
  });

  it('table 4: job.bytesDone differs: false', () => {
    const a = props();
    const b = clone(a);
    b.job.bytesDone += 1;
    expectDifferent(a, b);
  });

  it('table 5: live is an entry on one side and undefined on the other: false (either way)', () => {
    const a = props();
    expectDifferent(a, { ...clone(a), live: undefined });
    expectDifferent({ ...a, live: undefined }, clone(a));
  });

  it('table 6: live.segments [1, 0] against [1, 0.5]: false', () => {
    const a: RowProps = { ...props(), live: makeLive({ segments: [1, 0] }) };
    const b: RowProps = { ...clone(a), live: makeLive({ segments: [1, 0.5] }) };
    expectDifferent(a, b);
  });

  it('derived: the same props object, and the same job and live objects, are equal', () => {
    const a = props();
    expect(sameRowProps(a, a)).toBe(true);
    expect(sameRowProps(a, { ...a })).toBe(true);
  });

  it('derived: no live entry on either side is equal when the jobs are, and different when the jobs are not', () => {
    const a: RowProps = { ...props(), live: undefined };
    expectEqual(a, clone(a));
    const b = clone(a);
    b.job.title = 'Other';
    expectDifferent(a, b);
  });

  it('derived: onError is compared by identity, so the same function is equal and today the same number is equal', () => {
    const a = props();
    expect(a.onError).toBe(clone(a).onError);
    expect(a.today).toBe(clone(a).today);
    expectEqual(a, clone(a));
  });

  // Every field of a Job: the value each is changed to, as in C2's sameRow table. The key list is checked against makeJob().
  const JOB_CHANGED: Record<string, (current: unknown) => unknown> = {
    id: () => 'other',
    groupId: () => 'g1',
    kind: () => 'file',
    url: () => 'https://example.com/other',
    title: () => 'Other',
    state: () => 'paused',
    reason: () => 'disk full',
    quality: () => ({ kind: 'audio', format: 'mp3' }),
    subtitleLangs: () => ['ar'],
    dir: () => 'D:\\Other',
    baseName: () => 'Other',
    fileName: () => 'a.mp4',
    index: () => 3,
    bytesDone: (v) => (v as number) + 1,
    bytesTotal: () => 10,
    speed: (v) => (v as number) + 1,
    eta: () => 5,
    actualHeight: () => 720,
    resumable: () => false,
    attempts: () => 1,
    createdAt: (v) => (v as number) + 1,
    interrupted: () => true,
    sourceHeight: () => 1080,
    referer: () => 'https://example.com/page',
    userAgent: () => 'Agent/1',
    oneShotLogin: (v) => !(v as boolean),
  };

  it('the table has a changed value for every key of makeJob() and nothing else, so a new Job field cannot go untested', () => {
    expect(Object.keys(JOB_CHANGED).sort()).toEqual(Object.keys(makeJob()).sort());
  });

  it.each(Object.keys(JOB_CHANGED))('job.%s differs: false, either way', (key) => {
    const a = props();
    const b = clone(a);
    (b.job as unknown as Record<string, unknown>)[key] = (JOB_CHANGED[key] as (v: unknown) => unknown)((a.job as unknown as Record<string, unknown>)[key]);
    expectDifferent(a, b);
  });

  it.each(Object.keys(JOB_CHANGED))('job.%s differs while live is undefined on both sides: false', (key) => {
    const a: RowProps = { ...props(), live: undefined };
    const b = clone(a);
    (b.job as unknown as Record<string, unknown>)[key] = (JOB_CHANGED[key] as (v: unknown) => unknown)((a.job as unknown as Record<string, unknown>)[key]);
    expectDifferent(a, b);
  });

  const LIVE_CHANGED: Record<keyof JobLive, unknown> = { stream: 'audio', segments: [0, 0], connections: 2 };

  it('the live table has every key of JobLive and nothing else', () => {
    expect(Object.keys(LIVE_CHANGED).sort()).toEqual(Object.keys(makeLive()).sort());
  });

  it.each(Object.keys(LIVE_CHANGED))('live.%s differs: false, either way', (key) => {
    const a = props();
    const b = clone(a);
    (b.live as unknown as Record<string, unknown>)[key] = LIVE_CHANGED[key as keyof JobLive];
    expectDifferent(a, b);
  });

  it.each(Object.keys(LIVE_CHANGED))('live.%s changed from null: false, either way', (key) => {
    const a: RowProps = { ...props(), live: makeLive() };
    const b = clone(a);
    (b.live as unknown as Record<string, unknown>)[key] = LIVE_CHANGED[key as keyof JobLive];
    expectDifferent(a, b);
  });

  it('live.segments: one cell, one cell more or fewer, or the same cells in another order, is false; equal cells in a clone are true', () => {
    // One job for every variant (a fresh props() would differ in the job too, and the cases would say nothing about the cells).
    const shared = props();
    const base = (cells: number[]): RowProps => ({ ...clone(shared), live: makeLive({ segments: cells }) });
    expectEqual(base([1, 0.5, 0]), clone(base([1, 0.5, 0])));
    expectDifferent(base([1, 0.5, 0]), base([1, 0.5]));
    expectDifferent(base([1, 0.5, 0]), base([1, 0.5, 0, 0]));
    expectDifferent(base([1, 0.5, 0]), base([0, 0.5, 1]));
    expectDifferent(base([1, 0.5, 0]), base([1, 0.5, 0.0001]));
  });

  it('compares the job and the live entry by value, not identity: equal clones are true, however many times it is asked', () => {
    const a = props();
    for (let i = 0; i < 3; i += 1) expectEqual(a, clone(a));
  });

  it('the job and the live entry are not swapped: a change in the job is seen with an equal live, and a change in live with an equal job', () => {
    const a = props();
    const jobOnly = clone(a);
    jobOnly.job.bytesDone += 1;
    const liveOnly = clone(a);
    (liveOnly.live as JobLive).connections = 99;
    expectDifferent(a, jobOnly);
    expectDifferent(a, liveOnly);
    expectDifferent(jobOnly, liveOnly);
  });

  it('does not change its arguments', () => {
    const a = deepFreeze(props());
    const b = deepFreeze(clone(props()));
    expect(() => sameRowProps(a, b)).not.toThrow();
  });
});

describe('sameGroupProps (plan 2026-12-30, phase 3)', () => {
  const onError = () => undefined;
  const props = (more: Partial<GroupProps> = {}, state: JobState = 'queued'): GroupProps => {
    const members = [makeJob({ id: 'a', groupId: 'g', createdAt: 1, state: 'done' }), makeJob({ id: 'b', groupId: 'g', createdAt: 2, state })];
    return { group: { id: 'g', title: 'List', dir: 'D:\\Dl', createdAt: 1, url: 'https://example.org/g' }, members, visible: members,
      matching: false, gallery: false, live: undefined, today: 1, onError, ...more };
  };

  it('is equal for a new snapshot that says the same, so an unchanged playlist does not render again', () => {
    expect(sameGroupProps(props(), props())).toBe(true);
    expect(sameGroupProps(props(), props({ live: { other: makeLive() } }))).toBe(true);
  });

  it('sees every change a playlist shows', () => {
    const base = props();
    expect(sameGroupProps(base, props({}, 'failed'))).toBe(false);
    expect(sameGroupProps(base, props({ visible: base.members.slice(1) }))).toBe(false);
    expect(sameGroupProps(base, props({ members: base.members.slice(1) }))).toBe(false);
    expect(sameGroupProps(base, props({ group: { ...base.group, title: 'New' } }))).toBe(false);
    expect(sameGroupProps(base, props({ live: { b: makeLive() } }))).toBe(false);
    for (const change of [{ matching: true }, { gallery: true }, { today: 2 }, { onError: () => undefined }]) {
      expect(sameGroupProps(base, props(change)), Object.keys(change)[0]).toBe(false);
    }
  });
});
