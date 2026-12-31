// C2 sections 5.4 and 5.5: filterCounts and groupView (src/renderer/src/format.ts).
// (+) = a row the plan adds. "derived" = not a table row: it enumerates a rule (every state, every filter).
import { describe, expect, it } from 'vitest';
import { filterCounts, groupSummary, groupView, matchesFilter, type Filter, type GroupView } from '../../src/renderer/src/format';
import type { Job, JobState } from '../../src/shared/types';
import { makeJob } from '../helpers';

const STATES: JobState[] = ['queued', 'probing', 'downloading', 'paused', 'merging', 'done', 'failed', 'skipped'];
const FILTERS: Filter[] = ['all', 'downloading', 'paused', 'done', 'failed'];

const job = (state: JobState, over: Partial<Job> = {}): Job => makeJob({ state, ...over });
const member = (state: JobState, index: number, over: Partial<Job> = {}): Job => makeJob({ state, groupId: 'g1', index, ...over });

describe('filterCounts (5.4)', () => {
  it('counts the seven states: 7 / 3 / 1 / 1 / 2', () => {
    const jobs = ['queued', 'downloading', 'merging', 'paused', 'done', 'failed', 'skipped'].map((s) => job(s as JobState));
    expect(filterCounts(jobs)).toEqual({ all: 7, downloading: 3, paused: 1, done: 1, failed: 2 });
  });

  it('a probing job is a downloading one', () => {
    expect(filterCounts([job('probing')])).toEqual({ all: 1, downloading: 1, paused: 0, done: 0, failed: 0 });
  });

  it('is all zero for no jobs', () => {
    expect(filterCounts([])).toEqual({ all: 0, downloading: 0, paused: 0, done: 0, failed: 0 });
  });

  it('(+) counts jobs, not playlists: three members and one lone job', () => {
    const jobs = [member('done', 1), member('done', 2), member('queued', 3), job('paused')];
    expect(filterCounts(jobs)).toEqual({ all: 4, downloading: 1, paused: 1, done: 2, failed: 0 });
  });

  it('(+) always has exactly the five keys', () => {
    const lists: Job[][] = [
      [],
      [job('probing')],
      ['queued', 'downloading', 'merging', 'paused', 'done', 'failed', 'skipped'].map((s) => job(s as JobState)),
      [member('done', 1), member('queued', 2), job('paused')],
    ];
    for (const jobs of lists) expect(Object.keys(filterCounts(jobs)).sort()).toEqual(['all', 'done', 'downloading', 'failed', 'paused']);
  });

  it('(+) property: for each filter, the count equals the jobs matchesFilter accepts, for every subset of the eight states', () => {
    for (let mask = 0; mask < 1 << STATES.length; mask += 1) {
      const jobs = STATES.filter((_state, i) => (mask & (1 << i)) !== 0).map((state) => job(state));
      const counts = filterCounts(jobs);
      for (const f of FILTERS) expect(counts[f], `${f} for mask ${mask}`).toBe(jobs.filter((j) => matchesFilter(j, f)).length);
    }
  });

  it('(+) property, with each state repeated, so a count is not a yes/no', () => {
    const jobs = STATES.flatMap((state) => [job(state), job(state), job(state)]);
    const counts = filterCounts(jobs);
    for (const f of FILTERS) expect(counts[f]).toBe(jobs.filter((j) => matchesFilter(j, f)).length);
    expect(counts).toEqual({ all: 24, downloading: 12, paused: 3, done: 3, failed: 6 });
  });

  it.each(STATES)('derived: one %s job counts in exactly the filters matchesFilter names', (state) => {
    const counts = filterCounts([job(state)]);
    for (const f of FILTERS) expect(counts[f]).toBe(matchesFilter(job(state), f) ? 1 : 0);
  });

  it('derived: does not change the list', () => {
    const jobs = [job('queued'), job('done'), job('paused', { interrupted: true })];
    const before = structuredClone(jobs);
    filterCounts(jobs);
    expect(jobs).toEqual(before);
  });

  it('(A5) filterCounts([job, job]) counts the same listed job twice (section 9: each listed job counts)', () => {
    const one = job('downloading');
    expect(filterCounts([one, one])).toEqual({ all: 2, downloading: 2, paused: 0, done: 0, failed: 0 });
  });

  it.each(STATES)('(A5) %s listed twice (the same object) counts twice in exactly the filters that accept it', (state) => {
    const one = job(state);
    const counts = filterCounts([one, one]);
    for (const f of FILTERS) expect(counts[f]).toBe(matchesFilter(one, f) ? 2 : 0);
  });

  // C3 amendment 1, A2: one traversal. Section 11 of the C3 plan promises two passes over the jobs per render
  // (filterCounts, summary); the landed filterCounts made five (one `jobs.filter` per filter).
  describe('(C3 A2) one traversal of the jobs', () => {
    /** `jobs` behind a Proxy that counts reads of numeric indexes, in total and per index. `length`, symbols and methods are not counted, so the count does not depend on how the loop is written. */
    function indexReads(jobs: Job[]): { list: Job[]; total: () => number; perIndex: Map<number, number> } {
      const perIndex = new Map<number, number>();
      const list = new Proxy(jobs, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && /^(?:0|[1-9]\d*)$/.test(prop)) perIndex.set(Number(prop), (perIndex.get(Number(prop)) ?? 0) + 1);
          return Reflect.get(target, prop, receiver);
        },
      });
      return { list, total: () => [...perIndex.values()].reduce((sum, n) => sum + n, 0), perIndex };
    }

    /** `size` jobs that cycle through the eight states; every fifth one is a playlist member. */
    const many = (size: number): Job[] => Array.from({ length: size }, (_v, i) => (i % 5 === 0 ? member(STATES[i % STATES.length] as JobState, i) : job(STATES[i % STATES.length] as JobState)));

    /** Every job state, state number i repeated i + 1 times, so no two filters share a count by accident, and a playlist member in a state of its own. */
    const everyState = (): Job[] => [...STATES.flatMap((state, i) => Array.from({ length: i + 1 }, () => job(state))), member('done', 1), member('failed', 2)];

    const perFilter = (jobs: Job[]): Record<Filter, number> => ({
      all: jobs.filter((j) => matchesFilter(j, 'all')).length,
      downloading: jobs.filter((j) => matchesFilter(j, 'downloading')).length,
      paused: jobs.filter((j) => matchesFilter(j, 'paused')).length,
      done: jobs.filter((j) => matchesFilter(j, 'done')).length,
      failed: jobs.filter((j) => matchesFilter(j, 'failed')).length,
    });

    it.each([1000, 8, 1])('(C3 A2) reads each of %i jobs exactly once: that many indexed reads, one per index', (size) => {
      const reads = indexReads(many(size));
      filterCounts(reads.list);
      expect(reads.total()).toBe(size);
      expect([...reads.perIndex.keys()].sort((a, b) => a - b)).toEqual(Array.from({ length: size }, (_v, i) => i));
      for (const [index, n] of reads.perIndex) expect(n, `reads of index ${index}`).toBe(1);
    });

    it('(C3 A2) reads no element of no jobs: 0 indexed reads', () => {
      const reads = indexReads([]);
      filterCounts(reads.list);
      expect(reads.total()).toBe(0);
    });

    it('(C3 A2) the counter counts: five passes over 1000 jobs, one `jobs.filter` per filter, would read 5000 times', () => {
      // Guards the instrument, not filterCounts: a Proxy that counted nothing would pass the cases above on any code.
      const reads = indexReads(many(1000));
      for (const f of FILTERS) reads.list.filter((j) => matchesFilter(j, f));
      expect(reads.total()).toBe(5 * 1000);
    });

    it('(C3 A2) equals the per-filter jobs.filter(matchesFilter) counts on a fixture with every job state and a playlist member', () => {
      const jobs = everyState();
      expect(new Set(jobs.map((j) => j.state))).toEqual(new Set(STATES));
      expect(jobs.some((j) => j.groupId !== null)).toBe(true);
      expect(filterCounts(jobs)).toEqual(perFilter(jobs));
      // The five numbers differ, so a filter that counted another's jobs would show.
      expect(new Set(Object.values(perFilter(jobs))).size).toBe(FILTERS.length);
    });

    it('(C3 A2) all is the number of jobs, also for a job whose state no other filter accepts', () => {
      // matchesFilter('all') is true for every job. The eight states split between the other four filters with none left over,
      // so only a state the type does not know shows a loop that counts `all` through the other four.
      const unknownState: string = 'archived';
      const jobs = [...everyState(), job(unknownState as JobState)];
      const counts = filterCounts(jobs);
      expect(counts).toEqual(perFilter(jobs));
      expect(counts.all).toBe(jobs.length);
      expect(counts.all).toBeGreaterThan(counts.downloading + counts.paused + counts.done + counts.failed);
    });

    it('(C3 A2) gives the same counts when it reads through the counting array', () => {
      const jobs = everyState();
      expect(filterCounts(indexReads(jobs).list)).toEqual(perFilter(jobs));
      const bulk = many(1000);
      expect(filterCounts(indexReads(bulk).list)).toEqual(perFilter(bulk));
    });
  });
});

describe('groupView (5.5)', () => {
  const FLAG_KEYS = ['canPause', 'canResume', 'canRetry', 'done', 'failed', 'percent', 'skipped', 'speed', 'total', 'unfinished'];

  it('row 1: done, done, downloading at 1000, skipped', () => {
    const members = [member('done', 1), member('done', 2), member('downloading', 3, { speed: 1000, bytesDone: 50, bytesTotal: 100 }), member('skipped', 4)];
    expect(groupView(members)).toEqual({ done: 2, total: 3, skipped: 1, failed: 0, percent: 67, speed: 1000, canPause: true, canResume: false, canRetry: false, unfinished: true });
  });

  it('row 2: skipped, skipped: nothing to download, nothing offered', () => {
    expect(groupView([member('skipped', 1), member('skipped', 2)])).toEqual({
      done: 0,
      total: 0,
      skipped: 2,
      failed: 0,
      percent: 0,
      speed: 0,
      canPause: false,
      canResume: false,
      canRetry: false,
      unfinished: false,
    });
  });

  it('row 3: paused, done', () => {
    expect(groupView([member('paused', 1), member('done', 2)])).toMatchObject({ canResume: true, canPause: false, unfinished: true });
  });

  it('row 4: merging only, with speed 500 left over', () => {
    expect(groupView([member('merging', 1, { speed: 500 })])).toMatchObject({ speed: 0, canPause: false, canResume: false, unfinished: true });
  });

  it('row 5: done, failed', () => {
    expect(groupView([member('done', 1), member('failed', 2)])).toMatchObject({ failed: 1, canPause: false, canResume: false, canRetry: true, unfinished: false });
  });

  it('(+) no members: everything is 0 or false', () => {
    expect(groupView([])).toEqual({ done: 0, total: 0, skipped: 0, failed: 0, percent: 0, speed: 0, canPause: false, canResume: false, canRetry: false, unfinished: false });
  });

  it('(+) paused (speed 300 left over), downloading at 1000, downloading at 500', () => {
    const members = [member('paused', 1, { speed: 300 }), member('downloading', 2, { speed: 1000 }), member('downloading', 3, { speed: 500 })];
    expect(groupView(members)).toMatchObject({ speed: 1500, canPause: true, canResume: true, unfinished: true });
  });

  it.each(['queued', 'probing'] as const)('(+) %s only: can pause, cannot resume, unfinished, speed 0', (state) => {
    expect(groupView([member(state, 1, { speed: 700 })])).toMatchObject({ canPause: true, canResume: false, unfinished: true, speed: 0 });
  });

  it('(+) done, done: 2 of 2, 100%, not unfinished', () => {
    expect(groupView([member('done', 1), member('done', 2)])).toMatchObject({ done: 2, total: 2, percent: 100, unfinished: false });
  });

  it('(+) a paused member that is cut off (interrupted) can still be resumed: the flag mirrors today\'s rule', () => {
    expect(groupView([member('paused', 1, { interrupted: true })]).canResume).toBe(true);
  });

  it('(+) downloading at 1000, downloading at NaN, downloading at -5: only the good speed counts (OD-2)', () => {
    const members = [member('downloading', 1, { speed: 1000 }), member('downloading', 2, { speed: Number.NaN }), member('downloading', 3, { speed: -5 })];
    expect(groupView(members).speed).toBe(1000);
  });

  it('derived: Infinity and -Infinity speeds add 0 too, and a speed of 0 is a good speed', () => {
    const members = [
      member('downloading', 1, { speed: 1000 }),
      member('downloading', 2, { speed: Number.POSITIVE_INFINITY }),
      member('downloading', 3, { speed: Number.NEGATIVE_INFINITY }),
      member('downloading', 4, { speed: 0 }),
    ];
    expect(groupView(members).speed).toBe(1000);
    expect(Number.isFinite(groupView(members).speed)).toBe(true);
  });

  /** The members of every row above, for the property. */
  const ROW_MEMBERS: Array<[string, Job[]]> = [
    ['row 1', [member('done', 1), member('done', 2), member('downloading', 3, { speed: 1000 }), member('skipped', 4)]],
    ['row 2', [member('skipped', 1), member('skipped', 2)]],
    ['row 3', [member('paused', 1), member('done', 2)]],
    ['row 4', [member('merging', 1, { speed: 500 })]],
    ['row 5', [member('done', 1), member('failed', 2)]],
    ['empty', []],
    ['mixed', [member('paused', 1, { speed: 300 }), member('downloading', 2, { speed: 1000 }), member('downloading', 3, { speed: 500 })]],
    ['queued', [member('queued', 1)]],
    ['probing', [member('probing', 1)]],
    ['all done', [member('done', 1), member('done', 2)]],
    ['paused interrupted', [member('paused', 1, { interrupted: true })]],
    ['bad speeds', [member('downloading', 1, { speed: 1000 }), member('downloading', 2, { speed: Number.NaN }), member('downloading', 3, { speed: -5 })]],
  ];

  it.each(ROW_MEMBERS)('(+) property: done, total and percent are groupSummary(members): %s', (_label, members) => {
    const view = groupView(members);
    const summary = groupSummary(members);
    expect({ done: view.done, total: view.total, percent: view.percent }).toEqual(summary);
  });

  it('has exactly its fields of GroupView', () => {
    expect(Object.keys(groupView([])).sort()).toEqual(FLAG_KEYS);
    expect(Object.keys(groupView([member('downloading', 1)])).sort()).toEqual(FLAG_KEYS);
  });

  describe('derived: every state, one member each', () => {
    it.each<[JobState, boolean, boolean, boolean]>([
      // state, canPause, canResume, unfinished
      ['queued', true, false, true],
      ['probing', true, false, true],
      ['downloading', true, false, true],
      ['paused', false, true, true],
      ['merging', false, false, true],
      ['done', false, false, false],
      ['failed', false, false, false],
      ['skipped', false, false, false],
    ])('%s -> canPause %s, canResume %s, unfinished %s', (state, canPause, canResume, unfinished) => {
      const view: GroupView = groupView([member(state, 1)]);
      expect({ canPause: view.canPause, canResume: view.canResume, unfinished: view.unfinished }).toEqual({ canPause, canResume, unfinished });
    });

    it.each<[JobState, number]>([
      ['queued', 0],
      ['probing', 0],
      ['downloading', 700],
      ['paused', 0],
      ['merging', 0],
      ['done', 0],
      ['failed', 0],
      ['skipped', 0],
    ])('%s with speed 700 adds %i', (state, speed) => {
      expect(groupView([member(state, 1, { speed: 700 })]).speed).toBe(speed);
    });

    it.each(STATES)('%s: skipped counts only skipped members', (state) => {
      expect(groupView([member(state, 1)]).skipped).toBe(state === 'skipped' ? 1 : 0);
    });

    it('skipped counts every skipped member, whatever the others are', () => {
      const members = [member('skipped', 1), member('done', 2), member('skipped', 3), member('failed', 4), member('skipped', 5)];
      expect(groupView(members).skipped).toBe(3);
    });
  });

  it('derived: one flag from one member among many, and the flags do not depend on the order', () => {
    const states: JobState[] = ['done', 'failed', 'skipped', 'paused'];
    expect(groupView(states.map((s, i) => member(s, i + 1)))).toMatchObject({ canResume: true, canPause: false, unfinished: true });
    expect(groupView([...states].reverse().map((s, i) => member(s, i + 1)))).toMatchObject({ canResume: true, canPause: false, unfinished: true });
    const finished: JobState[] = ['done', 'failed', 'skipped'];
    expect(groupView(finished.map((s, i) => member(s, i + 1)))).toMatchObject({ canResume: false, canPause: false, unfinished: false });
  });

  it('derived: does not change the members', () => {
    const members = [member('downloading', 1, { speed: 5 }), member('paused', 2)];
    const before = structuredClone(members);
    groupView(members);
    expect(members).toEqual(before);
  });

  describe('OD-2b: a speed that would overflow the sum (A3)', () => {
    // A speed above Number.MAX_SAFE_INTEGER adds 0, as a non-finite or negative one does. groupView has no byte count of its own:
    // the size rule of summary has nothing to act on here. Every speed below is finite and >= 0.
    const MAX = Number.MAX_SAFE_INTEGER;
    const PAST = 2 ** 53;
    const HUGE = Number.MAX_VALUE;
    const running = (speed: number, index = 1): Job => member('downloading', index, { speed });

    it('(A3) a speed of exactly MAX_SAFE_INTEGER is used', () => {
      expect(groupView([running(MAX)]).speed).toBe(MAX);
    });

    it('(A3) a speed of 2 ** 53 adds 0: next to a speed of 1000 the sum is 1000', () => {
      expect(groupView([running(1000, 1), running(PAST, 2)]).speed).toBe(1000);
      expect(groupView([running(PAST)]).speed).toBe(0);
    });

    it('(A3) two members at Number.MAX_VALUE give a finite speed: 0', () => {
      const view = groupView([running(HUGE, 1), running(HUGE, 2)]);
      expect(view.speed).toBe(0);
      expect(view).toEqual({ done: 0, total: 2, skipped: 0, failed: 0, percent: 0, speed: 0, canPause: true, canResume: false, canRetry: false, unfinished: true });
    });

    it('(A3) -Number.MAX_VALUE adds 0 too, and a mix of good and too-fast speeds keeps only the good ones', () => {
      expect(groupView([running(-HUGE, 1), running(-HUGE, 2)]).speed).toBe(0);
      expect(groupView([running(HUGE, 1), running(250, 2), running(PAST, 3), running(0, 4), running(750, 5)]).speed).toBe(1000);
    });

    it('(A3) a speed of 1e-300 is finite and >= 0, so it is counted', () => {
      expect(groupView([running(1e-300)]).speed).toBe(1e-300);
      expect(groupView([running(1e-300, 1), running(HUGE, 2)]).speed).toBe(1e-300);
    });

    it('(A3) the byte counts of the members, of any size, change nothing in the view', () => {
      const plain = [member('downloading', 1, { speed: 10 }), member('queued', 2), member('done', 3)];
      const huge = [
        member('downloading', 1, { speed: 10, bytesDone: -HUGE, bytesTotal: HUGE }),
        member('queued', 2, { bytesDone: HUGE, bytesTotal: PAST }),
        member('done', 3, { bytesDone: PAST, bytesTotal: HUGE }),
      ];
      expect(groupView(huge)).toEqual(groupView(plain));
    });

    it('(A3) the speed is finite and >= 0 for every mix of boundary speeds, and equals the sum of the speeds in 0..MAX_SAFE_INTEGER', () => {
      const speeds = [0, 1, 0.5, 1e-300, MAX, PAST, HUGE, -1, -HUGE, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
      const counted = (list: number[]): number => list.reduce((sum, s) => (Number.isFinite(s) && s >= 0 && s <= MAX ? sum + s : sum), 0);
      const bad: string[] = [];
      for (const a of speeds) {
        for (const b of speeds) {
          for (const c of speeds) {
            const list = [a, b, c];
            const view = groupView(list.map((s, i) => running(s, i + 1)));
            if (!Number.isFinite(view.speed) || view.speed < 0) bad.push(`speeds ${list.join(', ')}: ${view.speed}`);
            else if (view.speed !== counted(list)) bad.push(`speeds ${list.join(', ')}: ${view.speed}, expected ${counted(list)}`);
          }
        }
      }
      expect(bad).toEqual([]);
    });
  });
});
