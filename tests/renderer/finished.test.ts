// C2 section 5.7: finishedEvents (src/renderer/src/model/finished.ts).
// (+) = a row the plan adds. "derived" = not a table row: it enumerates a rule (every state) or a stated promise.
// A job is written [id, state, groupId]: L = a lone job, M = a playlist member. A snapshot is built from the specs,
// so the same id in `prev` and `next` is the same job (the objects differ, as they do after an IPC push).
import { describe, expect, it } from 'vitest';
import { finishedEvents, type FinishedEvent } from '../../src/renderer/src/model/finished';
import type { Group, Job, JobState, Snapshot } from '../../src/shared/types';
import { makeJob } from '../helpers';

const G1: Group = { id: 'g1', title: 'Course', url: 'https://example.com/list', dir: 'D:\\Dl\\Course', createdAt: 1 };
const G2: Group = { id: 'g2', title: 'Other course', url: 'https://example.com/list2', dir: 'D:\\Dl\\Other', createdAt: 2 };
const G3: Group = { id: 'g3', title: 'Third course', url: 'https://example.com/list3', dir: 'D:\\Dl\\Third', createdAt: 3 };
const ALL_GROUPS: Group[] = [G1, G2, G3];

const STATES: JobState[] = ['queued', 'probing', 'downloading', 'paused', 'merging', 'done', 'failed', 'skipped'];
const UNFINISHED: JobState[] = ['queued', 'probing', 'downloading', 'paused', 'merging'];

type Spec = [id: string, state: JobState, groupId: string | null];
const L = (id: string, state: JobState): Spec => [id, state, null];
const M = (id: string, state: JobState, group = 'g1'): Spec => [id, state, group];

const jobsOf = (specs: Spec[]): Job[] => specs.map(([id, state, groupId]) => makeJob({ id, state, groupId }));
const snap = (specs: Spec[], groups: Group[] = [G1, G2]): Snapshot => ({ jobs: jobsOf(specs), groups });

type Expect = { job: string } | { group: Group; done: number; failed: number; skipped: number };

/**
 * The events a case expects, with the job objects taken from `next` (the plan: "job is the object from next").
 * A job event names a lone job, so the object is the first lone one of that id (A1: an id can also be a member).
 */
function eventsFor(next: Snapshot, expected: Expect[]): FinishedEvent[] {
  return expected.map((e): FinishedEvent => {
    if ('job' in e) return { kind: 'job', job: next.jobs.find((j) => j.id === e.job && j.groupId === null) as Job };
    return { kind: 'group', group: e.group, done: e.done, failed: e.failed, skipped: e.skipped };
  });
}

const group = (g: Group, done: number, failed: number, skipped: number): Expect => ({ group: g, done, failed, skipped });
const job = (id: string): Expect => ({ job: id });

interface Case {
  name: string;
  prev: Spec[];
  next: Spec[];
  groups?: Group[];
  out: Expect[];
}

const CASES: Case[] = [
  // The architecture's rows.
  { name: 'prev empty, next has A done', prev: [], next: [L('A', 'done')], out: [] },
  { name: 'lone A downloading -> done', prev: [L('A', 'downloading')], next: [L('A', 'done')], out: [job('A')] },
  { name: 'A merging -> done', prev: [L('A', 'merging')], next: [L('A', 'done')], out: [job('A')] },
  { name: 'A probing -> done', prev: [L('A', 'probing')], next: [L('A', 'done')], out: [job('A')] },
  { name: 'A queued -> done', prev: [L('A', 'queued')], next: [L('A', 'done')], out: [job('A')] },
  { name: 'A failed -> done (a retry between two snapshots)', prev: [L('A', 'failed')], next: [L('A', 'done')], out: [job('A')] },
  { name: 'A absent in prev, done in next', prev: [L('B', 'queued')], next: [L('B', 'queued'), L('A', 'done')], out: [] },
  { name: 'A done -> done', prev: [L('A', 'done')], next: [L('A', 'done')], out: [] },
  { name: 'A downloading -> failed', prev: [L('A', 'downloading')], next: [L('A', 'failed')], out: [] },
  { name: 'A downloading -> skipped', prev: [L('A', 'downloading')], next: [L('A', 'skipped')], out: [] },
  {
    name: 'lone A and lone B both -> done in one step: in next.jobs order',
    prev: [L('A', 'downloading'), L('B', 'downloading')],
    next: [L('A', 'done'), L('B', 'done')],
    out: [job('A'), job('B')],
  },
  {
    name: 'a member done while another member is still queued',
    prev: [M('m1', 'queued'), M('m2', 'queued')],
    next: [M('m1', 'done'), M('m2', 'queued')],
    out: [],
  },
  {
    name: 'last unfinished member -> done: [done, queued] -> [done, done]: one group event, no job event',
    prev: [M('m1', 'done'), M('m2', 'queued')],
    next: [M('m1', 'done'), M('m2', 'done')],
    out: [group(G1, 2, 0, 0)],
  },
  {
    name: 'last unfinished member -> failed, another done: [done, queued] -> [done, failed]',
    prev: [M('m1', 'done'), M('m2', 'queued')],
    next: [M('m1', 'done'), M('m2', 'failed')],
    out: [group(G1, 1, 1, 0)],
  },
  {
    name: 'last unfinished member -> skipped, another done: [done, queued] -> [done, skipped]',
    prev: [M('m1', 'done'), M('m2', 'queued')],
    next: [M('m1', 'done'), M('m2', 'skipped')],
    out: [group(G1, 1, 0, 1)],
  },
  { name: 'last unfinished -> failed, the rest failed: no done member', prev: [M('m1', 'failed'), M('m2', 'queued')], next: [M('m1', 'failed'), M('m2', 'failed')], out: [] },
  { name: 'last unfinished -> failed, the rest skipped: no done member', prev: [M('m1', 'skipped'), M('m2', 'queued')], next: [M('m1', 'skipped'), M('m2', 'failed')], out: [] },
  { name: 'last unfinished -> skipped, the rest failed: no done member', prev: [M('m1', 'failed'), M('m2', 'queued')], next: [M('m1', 'failed'), M('m2', 'skipped')], out: [] },
  { name: 'every member skipped (one was queued)', prev: [M('m1', 'skipped'), M('m2', 'queued')], next: [M('m1', 'skipped'), M('m2', 'skipped')], out: [] },
  { name: 'every member skipped, unchanged', prev: [M('m1', 'skipped'), M('m2', 'skipped')], next: [M('m1', 'skipped'), M('m2', 'skipped')], out: [] },
  {
    name: 'last unfinished member removed (cancel), another done: [done, queued] -> [done]',
    prev: [M('m1', 'done'), M('m2', 'queued')],
    next: [M('m1', 'done')],
    out: [group(G1, 1, 0, 0)],
  },
  { name: 'last unfinished member removed, only failed members left', prev: [M('m1', 'failed'), M('m2', 'queued')], next: [M('m1', 'failed')], out: [] },
  { name: 'last member removed, the playlist gone from next', prev: [M('m1', 'queued')], next: [], groups: [], out: [] },
  {
    name: 'all finished in prev (done 1, failed 1); the failed one is done in next',
    prev: [M('m1', 'done'), M('m2', 'failed')],
    next: [M('m1', 'done'), M('m2', 'done')],
    out: [group(G1, 2, 0, 0)],
  },
  { name: 'all finished in both, a done member removed', prev: [M('m1', 'done'), M('m2', 'done')], next: [M('m1', 'done')], out: [] },
  { name: 'playlist absent in prev, complete in next', prev: [L('X', 'queued')], next: [L('X', 'queued'), M('m1', 'done'), M('m2', 'done')], out: [] },

  // (+) rows.
  { name: '(+) lone A paused -> done', prev: [L('A', 'paused')], next: [L('A', 'done')], out: [job('A')] },
  {
    name: '(+) next.jobs = [lone A, member m1, lone B, member m2]: job A, group g1, job B',
    prev: [L('A', 'downloading'), M('m1', 'done'), L('B', 'downloading'), M('m2', 'queued')],
    next: [L('A', 'done'), M('m1', 'done'), L('B', 'done'), M('m2', 'done')],
    out: [job('A'), group(G1, 2, 0, 0), job('B')],
  },
  {
    name: '(+) next.jobs = [m1 (g1), n1 (g2), m2 (g1), n2 (g2)]: group g1, then group g2 (a playlist at its first member)',
    prev: [M('m1', 'done', 'g1'), M('n1', 'done', 'g2'), M('m2', 'queued', 'g1'), M('n2', 'queued', 'g2')],
    next: [M('m1', 'done', 'g1'), M('n1', 'done', 'g2'), M('m2', 'done', 'g1'), M('n2', 'done', 'g2')],
    out: [group(G1, 2, 0, 0), group(G2, 2, 0, 0)],
  },
  {
    name: '(+) the same two playlists with g2 first in next.jobs: group g2, then group g1',
    prev: [M('n1', 'done', 'g2'), M('m1', 'done', 'g1'), M('n2', 'queued', 'g2'), M('m2', 'queued', 'g1')],
    next: [M('n1', 'done', 'g2'), M('m1', 'done', 'g1'), M('n2', 'done', 'g2'), M('m2', 'done', 'g1')],
    out: [group(G2, 2, 0, 0), group(G1, 2, 0, 0)],
  },
  {
    name: '(+) members [done, queued] -> [done, done] but next.groups is []',
    prev: [M('m1', 'done'), M('m2', 'queued')],
    next: [M('m1', 'done'), M('m2', 'done')],
    groups: [],
    out: [],
  },
  { name: '(+) a playlist of one member, queued -> done', prev: [M('m1', 'queued')], next: [M('m1', 'done')], out: [group(G1, 1, 0, 0)] },
  {
    name: '(+) members [done, skipped, queued] -> [done, skipped, done]',
    prev: [M('m1', 'done'), M('m2', 'skipped'), M('m3', 'queued')],
    next: [M('m1', 'done'), M('m2', 'skipped'), M('m3', 'done')],
    out: [group(G1, 2, 0, 1)],
  },
  { name: '(+) members [done, queued] -> [done, paused]', prev: [M('m1', 'done'), M('m2', 'queued')], next: [M('m1', 'done'), M('m2', 'paused')], out: [] },
  { name: '(+) all finished in both, unchanged (done 1, failed 1)', prev: [M('m1', 'done'), M('m2', 'failed')], next: [M('m1', 'done'), M('m2', 'failed')], out: [] },
  { name: '(+) prev equals next: nothing happened', prev: [L('A', 'done'), M('m1', 'done'), M('m2', 'done')], next: [L('A', 'done'), M('m1', 'done'), M('m2', 'done')], out: [] },

  // (A1) duplicate playlist members. In each snapshot a job id counts towards the tallies once, at its first member
  // occurrence, in the playlist that occurrence names. The four rows of the amendment come first.
  {
    name: '(A1) prev members of g1 [A done, A queued] (the same id twice); next [A done]: none (the first occurrence was done)',
    prev: [M('A', 'done'), M('A', 'queued')],
    next: [M('A', 'done')],
    out: [],
  },
  {
    name: '(A1) prev [A done, B queued]; next [A done, A done, B done]: group g1, done 2 (A counted once)',
    prev: [M('A', 'done'), M('B', 'queued')],
    next: [M('A', 'done'), M('A', 'done'), M('B', 'done')],
    out: [group(G1, 2, 0, 0)],
  },
  {
    name: '(A1) next lists A as a member of g1, then of g2: A counts in g1 only',
    prev: [M('A', 'queued', 'g1'), M('B', 'queued', 'g2')],
    next: [M('A', 'done', 'g1'), M('A', 'done', 'g2'), M('B', 'done', 'g2')],
    out: [group(G1, 1, 0, 0), group(G2, 1, 0, 0)],
  },
  {
    name: '(A1) prev [A lone downloading, B member of g1 queued, A member of g1 done]; next [A lone done, B member done, A member done]: job A, then group g1, done 2',
    prev: [L('A', 'downloading'), M('B', 'queued'), M('A', 'done')],
    next: [L('A', 'done'), M('B', 'done'), M('A', 'done')],
    out: [job('A'), group(G1, 2, 0, 0)],
  },

  // (A1) the same rule at its edges: which occurrence counts, in prev and in next, and where an ignored one leaves a playlist.
  {
    name: '(A1) next lists A as a member of g2 first, then of g1: A counts in g2 only (the first occurrence names the playlist)',
    prev: [M('A', 'queued', 'g1'), M('Z', 'queued', 'g2')],
    next: [M('A', 'done', 'g2'), M('A', 'done', 'g1')],
    out: [group(G2, 1, 0, 0)],
  },
  {
    name: '(A1) next lists A as a member of g1, then of g2, and g2 has no other member: g2 has no member of its own, so no event for g2',
    prev: [M('A', 'queued', 'g1'), M('Z', 'queued', 'g2')],
    next: [M('A', 'done', 'g1'), M('A', 'done', 'g2')],
    out: [group(G1, 1, 0, 0)],
  },
  {
    name: '(A1) prev lists A as a member of g1, then of g2: A counts in g1 only, so g2 had no member in prev and gives no event',
    prev: [M('A', 'queued', 'g1'), M('A', 'queued', 'g2')],
    next: [M('A', 'done', 'g1'), M('B', 'done', 'g2')],
    out: [group(G1, 1, 0, 0)],
  },
  {
    name: '(A1) prev lists A as a member of g2 first, then of g1 (queued): the first occurrence counts, so g1 had no unfinished member',
    prev: [M('A', 'done', 'g2'), M('A', 'queued', 'g1'), M('B', 'done', 'g1')],
    next: [M('A', 'done', 'g2'), M('B', 'done', 'g1')],
    out: [],
  },
  {
    name: '(A1) A as a member of g1 before A lone in next: each rule has its own seen-set, so job A and group g1 (done 2), in next.jobs order',
    prev: [L('A', 'downloading'), M('A', 'done'), M('B', 'queued')],
    next: [M('A', 'done'), L('A', 'done'), M('B', 'done')],
    out: [group(G1, 2, 0, 0), job('A')],
  },
  {
    name: '(A1) A listed three times as a member of g1 in next, with B queued in prev: counted once',
    prev: [M('A', 'done'), M('B', 'queued')],
    next: [M('A', 'done'), M('A', 'done'), M('A', 'done'), M('B', 'failed'), M('B', 'failed')],
    out: [group(G1, 1, 1, 0)],
  },
  {
    name: '(A1) the repeat is not next to the first occurrence: next [A done, B done, A done] counts A once',
    prev: [M('A', 'done'), M('B', 'queued')],
    next: [M('A', 'done'), M('B', 'done'), M('A', 'done')],
    out: [group(G1, 2, 0, 0)],
  },
  {
    name: '(A1) the same in prev: [A done, B done, A queued] (the repeat not adjacent) had nothing unfinished; next [A done, B done]: none',
    prev: [M('A', 'done'), M('B', 'done'), M('A', 'queued')],
    next: [M('A', 'done'), M('B', 'done')],
    out: [],
  },
  {
    name: '(A1) A lone downloading and also a done member of g1 in prev, done in both in next: the member occurrence counts once in prev too, so g1 has nothing new: job A only',
    prev: [L('A', 'downloading'), M('A', 'done'), M('B', 'done')],
    next: [L('A', 'done'), M('A', 'done'), M('B', 'done')],
    out: [job('A')],
  },

  // (A1 order) the order of events. Orchestrator decision: frozen 5.7 "the order of next.jobs, a playlist at its first
  // member" stands. A playlist's position is its FIRST member occurrence in next.jobs, counted or not: an ignored
  // duplicate occurrence still reserves the position of its playlist. Tallies still count each id at its first member
  // occurrence only. A playlist whose only member occurrences are ignored duplicates has no counted member: no event.
  // The order is read from next.jobs alone; prev.jobs only feeds the tallies, whatever its order or duplicates.
  {
    name: '(A1 order) A queued in g1, B queued in g2, lone L downloading; next [A/g1, A/g2, L, B/g2] all done: g1, g2, then L (the ignored A/g2 reserves g2 before L)',
    prev: [M('A', 'queued', 'g1'), M('A', 'queued', 'g2'), L('L', 'downloading'), M('B', 'queued', 'g2')],
    next: [M('A', 'done', 'g1'), M('A', 'done', 'g2'), L('L', 'done'), M('B', 'done', 'g2')],
    out: [group(G1, 1, 0, 0), group(G2, 1, 0, 0), job('L')],
  },
  {
    name: '(A1 order) the same next with a prev that has no duplicate [A/g1, L, B/g2]: g1, g2, then L',
    prev: [M('A', 'queued', 'g1'), L('L', 'downloading'), M('B', 'queued', 'g2')],
    next: [M('A', 'done', 'g1'), M('A', 'done', 'g2'), L('L', 'done'), M('B', 'done', 'g2')],
    out: [group(G1, 1, 0, 0), group(G2, 1, 0, 0), job('L')],
  },
  {
    name: '(A1 order) the same next with prev.jobs in another order [L, B/g2, A/g1, A/g2]: the order is next.jobs, so g1, g2, then L',
    prev: [L('L', 'downloading'), M('B', 'queued', 'g2'), M('A', 'queued', 'g1'), M('A', 'queued', 'g2')],
    next: [M('A', 'done', 'g1'), M('A', 'done', 'g2'), L('L', 'done'), M('B', 'done', 'g2')],
    out: [group(G1, 1, 0, 0), group(G2, 1, 0, 0), job('L')],
  },
  {
    name: '(A1 order) the ignored A/g2 is queued, not done: it is not counted in g2, so g2 is complete (done 1) and still sits before L',
    prev: [M('A', 'queued', 'g1'), M('A', 'queued', 'g2'), L('L', 'downloading'), M('B', 'queued', 'g2')],
    next: [M('A', 'done', 'g1'), M('A', 'queued', 'g2'), L('L', 'done'), M('B', 'done', 'g2')],
    out: [group(G1, 1, 0, 0), group(G2, 1, 0, 0), job('L')],
  },
  {
    name: '(A1 order) the ignored A/g2 is failed, not done: g2 counts B only (done 1, failed 0), before L',
    prev: [M('A', 'queued', 'g1'), L('L', 'downloading'), M('B', 'queued', 'g2')],
    next: [M('A', 'done', 'g1'), M('A', 'failed', 'g2'), L('L', 'done'), M('B', 'done', 'g2')],
    out: [group(G1, 1, 0, 0), group(G2, 1, 0, 0), job('L')],
  },
  {
    name: '(A1 order) g2 is reserved by an ignored A/g2 but not complete (B still queued): no event for g2, the others keep their order [g1, L]',
    prev: [M('A', 'queued', 'g1'), L('L', 'downloading'), M('B', 'queued', 'g2')],
    next: [M('A', 'done', 'g1'), M('A', 'done', 'g2'), L('L', 'done'), M('B', 'queued', 'g2')],
    out: [group(G1, 1, 0, 0), job('L')],
  },
  {
    name: '(A1 order) g2 has two counted members after L, next [A/g1, A/g2, L, B/g2, C/g2]: g1, g2 (done 2), then L',
    prev: [M('A', 'queued', 'g1'), L('L', 'downloading'), M('B', 'queued', 'g2'), M('C', 'queued', 'g2')],
    next: [M('A', 'done', 'g1'), M('A', 'done', 'g2'), L('L', 'done'), M('B', 'done', 'g2'), M('C', 'done', 'g2')],
    out: [group(G1, 1, 0, 0), group(G2, 2, 0, 0), job('L')],
  },
  {
    name: '(A1 order) the ignored occurrence reserves g1 before g2, though g1\'s counted member comes after g2\'s: next [X/g3, X/g1, Y/g2, Z/g1] gives g3, g1, g2',
    groups: ALL_GROUPS,
    prev: [M('X', 'queued', 'g3'), M('Y', 'queued', 'g2'), M('Z', 'queued', 'g1')],
    next: [M('X', 'done', 'g3'), M('X', 'done', 'g1'), M('Y', 'done', 'g2'), M('Z', 'done', 'g1')],
    out: [group(G3, 1, 0, 0), group(G1, 1, 0, 0), group(G2, 1, 0, 0)],
  },
  {
    name: '(A1 order) the same with a lone job between: next [X/g3, X/g1, L, Y/g2, Z/g1] gives g3, g1, L, g2',
    groups: ALL_GROUPS,
    prev: [M('X', 'queued', 'g3'), L('L', 'downloading'), M('Y', 'queued', 'g2'), M('Z', 'queued', 'g1')],
    next: [M('X', 'done', 'g3'), M('X', 'done', 'g1'), L('L', 'done'), M('Y', 'done', 'g2'), M('Z', 'done', 'g1')],
    out: [group(G3, 1, 0, 0), group(G1, 1, 0, 0), job('L'), group(G2, 1, 0, 0)],
  },
  {
    name: '(A1 order) prev counts A in g2 (its first occurrence), next counts A in g1: g1 had no member in prev (no event), g2 gives its event before L',
    prev: [M('A', 'queued', 'g2'), M('A', 'queued', 'g1'), M('B', 'queued', 'g2'), L('L', 'downloading')],
    next: [M('A', 'done', 'g1'), M('A', 'done', 'g2'), L('L', 'done'), M('B', 'done', 'g2')],
    out: [group(G2, 1, 0, 0), job('L')],
  },
  {
    name: '(A1 order) a playlist whose only member occurrence in next is an ignored duplicate gives no event, and the others keep their order [g1, L, g3]',
    groups: ALL_GROUPS,
    prev: [M('A', 'queued', 'g1'), L('L', 'downloading'), M('Z', 'queued', 'g2'), M('B', 'queued', 'g3')],
    next: [M('A', 'done', 'g1'), M('A', 'done', 'g2'), L('L', 'done'), M('B', 'done', 'g3')],
    out: [group(G1, 1, 0, 0), job('L'), group(G3, 1, 0, 0)],
  },
  {
    name: '(A1 order) the same with the ignored duplicate last in next [A/g1, L, B/g3, A/g2]: g1, L, g3',
    groups: ALL_GROUPS,
    prev: [M('A', 'queued', 'g1'), L('L', 'downloading'), M('Z', 'queued', 'g2'), M('B', 'queued', 'g3')],
    next: [M('A', 'done', 'g1'), L('L', 'done'), M('B', 'done', 'g3'), M('A', 'done', 'g2')],
    out: [group(G1, 1, 0, 0), job('L'), group(G3, 1, 0, 0)],
  },
  {
    name: '(A1 order) g2 listed only by ignored duplicates (two of them), in the middle of next [A/g1, A/g2, A/g2, L, B/g3]: g1, L, g3',
    groups: ALL_GROUPS,
    prev: [M('A', 'queued', 'g1'), L('L', 'downloading'), M('Z', 'queued', 'g2'), M('B', 'queued', 'g3')],
    next: [M('A', 'done', 'g1'), M('A', 'done', 'g2'), M('A', 'done', 'g2'), L('L', 'done'), M('B', 'done', 'g3')],
    out: [group(G1, 1, 0, 0), job('L'), group(G3, 1, 0, 0)],
  },
  {
    name: '(A1 order) g2 had a finished member in prev and is listed in next only by an ignored duplicate: no event for g2 (nothing counted), none for the unchanged g1, and g3 gives its event',
    groups: ALL_GROUPS,
    prev: [M('A', 'done', 'g1'), M('Z', 'done', 'g2'), M('B', 'queued', 'g3')],
    next: [M('A', 'done', 'g1'), M('A', 'done', 'g2'), M('B', 'done', 'g3')],
    out: [group(G3, 1, 0, 0)],
  },
  {
    name: '(A1 order) a lone job listed twice: its position is its first occurrence, so [L, A/g1, L, B/g1] gives L, then g1',
    prev: [L('L', 'downloading'), M('A', 'queued'), M('B', 'queued')],
    next: [L('L', 'done'), M('A', 'done'), L('L', 'done'), M('B', 'done')],
    out: [job('L'), group(G1, 2, 0, 0)],
  },
  {
    name: '(A1 order) an id listed as a member and lone has a seen-set for each: next [A/g1, B/g1, L, lone A] gives g1, L, then job A',
    prev: [M('A', 'queued'), M('B', 'queued'), L('L', 'downloading'), L('A', 'downloading')],
    next: [M('A', 'done'), M('B', 'done'), L('L', 'done'), L('A', 'done')],
    out: [group(G1, 2, 0, 0), job('L'), job('A')],
  },
  {
    name: '(A1 order) g2 and g1 are each first listed by an ignored duplicate: next [A/g3, A/g2, A/g1, B/g1, C/g2] gives g3, g2, g1 (the order of the ignored occurrences, not of the counted members C and B)',
    groups: ALL_GROUPS,
    prev: [M('A', 'queued', 'g3'), M('B', 'queued', 'g1'), M('C', 'queued', 'g2')],
    next: [M('A', 'done', 'g3'), M('A', 'done', 'g2'), M('A', 'done', 'g1'), M('B', 'done', 'g1'), M('C', 'done', 'g2')],
    out: [group(G3, 1, 0, 0), group(G2, 1, 0, 0), group(G1, 1, 0, 0)],
  },

  // Derived: stated field rules.
  { name: 'derived: a job whose groupId names a playlist missing from next.groups gives no event (downloading -> done)', prev: [M('m1', 'downloading', 'gX')], next: [M('m1', 'done', 'gX')], out: [] },
  {
    name: 'derived: more done members in next than in prev, with every member finished in prev (a member joined already done)',
    prev: [M('m1', 'done')],
    next: [M('m1', 'done'), M('m2', 'done')],
    out: [group(G1, 2, 0, 0)],
  },
  { name: 'derived: fewer done members in next than in prev, all finished', prev: [M('m1', 'done'), M('m2', 'done'), M('m3', 'failed')], next: [M('m1', 'done'), M('m3', 'failed')], out: [] },
  {
    name: 'derived: two members change in one step, one done and one failed',
    prev: [M('m1', 'queued'), M('m2', 'queued')],
    next: [M('m1', 'done'), M('m2', 'failed')],
    out: [group(G1, 1, 1, 0)],
  },
  {
    name: 'derived: a finished playlist next to a lone job that did not change',
    prev: [L('A', 'done'), M('m1', 'done'), M('m2', 'downloading')],
    next: [L('A', 'done'), M('m1', 'done'), M('m2', 'done')],
    out: [group(G1, 2, 0, 0)],
  },
  {
    name: 'derived: a playlist that finishes while another one is still running',
    prev: [M('m1', 'done', 'g1'), M('m2', 'queued', 'g1'), M('n1', 'done', 'g2'), M('n2', 'queued', 'g2')],
    next: [M('m1', 'done', 'g1'), M('m2', 'done', 'g1'), M('n1', 'done', 'g2'), M('n2', 'queued', 'g2')],
    out: [group(G1, 2, 0, 0)],
  },
  {
    name: 'derived: prev.groups lists the playlist but prev.jobs holds none of its members: no event',
    prev: [L('X', 'queued')],
    next: [L('X', 'queued'), M('m1', 'done'), M('m2', 'done')],
    out: [],
  },
];

describe('the plan table (5.7)', () => {
  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const prev = snap(c.prev);
    const next = snap(c.next, c.groups);
    const prevBefore = structuredClone(prev);
    const nextBefore = structuredClone(next);
    expect(finishedEvents(prev, next)).toEqual(eventsFor(next, c.out));
    // (+) prev and next are not changed.
    expect(prev).toEqual(prevBefore);
    expect(next).toEqual(nextBefore);
  });

  it('(+) prev equals next, as one snapshot and as a clone: no event, even with a complete playlist', () => {
    const s = snap([L('A', 'done'), M('m1', 'done'), M('m2', 'done'), M('m3', 'failed')]);
    expect(finishedEvents(s, s)).toEqual([]);
    expect(finishedEvents(s, structuredClone(s))).toEqual([]);
  });

  it('two empty snapshots give no event', () => {
    expect(finishedEvents({ jobs: [], groups: [] }, { jobs: [], groups: [] })).toEqual([]);
  });

  it('the starting prev (empty) with a running list in next gives no event', () => {
    expect(finishedEvents({ jobs: [], groups: [] }, snap([L('A', 'downloading'), M('m1', 'done'), M('m2', 'queued')]))).toEqual([]);
  });

  it('lone A and lone B both done: the order is next.jobs, not prev.jobs', () => {
    const prev = snap([L('A', 'downloading'), L('B', 'downloading')]);
    const next = snap([L('B', 'done'), L('A', 'done')]);
    expect(finishedEvents(prev, next)).toEqual(eventsFor(next, [job('B'), job('A')]));
  });
});

describe('identity and shape of the events', () => {
  it('(+) a job event holds next\'s object (toBe), in state done', () => {
    const prev = snap([L('A', 'downloading')]);
    const next = snap([L('A', 'done')]);
    const events = finishedEvents(prev, next);
    expect(events).toHaveLength(1);
    const first = events[0] as FinishedEvent;
    expect(first.kind).toBe('job');
    if (first.kind === 'job') {
      expect(first.job).toBe(next.jobs[0]);
      expect(first.job.state).toBe('done');
    }
  });

  it('(+) a group event holds next.groups[0] (toBe)', () => {
    const prev = snap([M('m1', 'done'), M('m2', 'queued')]);
    const next = snap([M('m1', 'done'), M('m2', 'done')]);
    const events = finishedEvents(prev, next);
    expect(events).toHaveLength(1);
    const first = events[0] as FinishedEvent;
    expect(first.kind).toBe('group');
    if (first.kind === 'group') expect(first.group).toBe(next.groups[0]);
  });

  it('derived: a job event has exactly kind and job; a group event has exactly kind, group, done, failed, skipped', () => {
    const prev = snap([L('A', 'downloading'), M('m1', 'done'), M('m2', 'queued')]);
    const next = snap([L('A', 'done'), M('m1', 'done'), M('m2', 'failed')]);
    const [jobEvent, groupEvent] = finishedEvents(prev, next);
    expect(Object.keys(jobEvent as object).sort()).toEqual(['job', 'kind']);
    expect(Object.keys(groupEvent as object).sort()).toEqual(['done', 'failed', 'group', 'kind', 'skipped']);
  });

  it('derived: a playlist member never gives a job event, whatever its state change', () => {
    for (const from of STATES) {
      for (const to of STATES) {
        const events = finishedEvents(snap([M('m1', from), M('m2', 'queued')]), snap([M('m1', to), M('m2', 'queued')]));
        expect(events.filter((e) => e.kind === 'job')).toEqual([]);
        expect(events).toEqual([]); // m2 stays queued, so the playlist is never complete either
      }
    }
  });
});

describe('lone jobs, every state (derived)', () => {
  it.each(STATES.filter((s) => s !== 'done'))('%s -> done gives one job event', (from) => {
    const next = snap([L('A', 'done')]);
    expect(finishedEvents(snap([L('A', from)]), next)).toEqual(eventsFor(next, [job('A')]));
  });

  it.each(STATES.filter((s) => s !== 'done'))('downloading -> %s gives no event (only done counts)', (to) => {
    expect(finishedEvents(snap([L('A', 'downloading')]), snap([L('A', to)]))).toEqual([]);
  });

  it.each(STATES.filter((s) => s !== 'done'))('queued -> %s gives no event', (to) => {
    expect(finishedEvents(snap([L('A', 'queued')]), snap([L('A', to)]))).toEqual([]);
  });
});

describe('playlists, every state (derived)', () => {
  it.each(UNFINISHED)('a member that was %s in prev, finishing as done with the other member done: one group event', (from) => {
    const next = snap([M('m1', 'done'), M('m2', 'done')]);
    expect(finishedEvents(snap([M('m1', 'done'), M('m2', from)]), next)).toEqual(eventsFor(next, [group(G1, 2, 0, 0)]));
  });

  it.each(UNFINISHED)('a member that was %s in prev and ends failed or skipped next to a done member: one group event, though the done count did not grow', (from) => {
    const failed = snap([M('m1', 'done'), M('m2', 'failed')]);
    expect(finishedEvents(snap([M('m1', 'done'), M('m2', from)]), failed)).toEqual(eventsFor(failed, [group(G1, 1, 1, 0)]));
    const skipped = snap([M('m1', 'done'), M('m2', 'skipped')]);
    expect(finishedEvents(snap([M('m1', 'done'), M('m2', from)]), skipped)).toEqual(eventsFor(skipped, [group(G1, 1, 0, 1)]));
    // The unfinished member may also come first in jobs order.
    const first = snap([M('m1', 'failed'), M('m2', 'done')]);
    expect(finishedEvents(snap([M('m1', from), M('m2', 'done')]), first)).toEqual(eventsFor(first, [group(G1, 1, 1, 0)]));
  });

  it.each(UNFINISHED)('a member that is still %s in next: no event, even if the other member just finished', (still) => {
    expect(finishedEvents(snap([M('m1', 'queued'), M('m2', still)]), snap([M('m1', 'done'), M('m2', still)]))).toEqual([]);
    expect(finishedEvents(snap([M('m1', 'done'), M('m2', 'queued')]), snap([M('m1', 'done'), M('m2', still)]))).toEqual([]);
  });

  it.each(['done', 'failed', 'skipped'] as const)('the last member ends as %s next to a done member: the counts follow next', (end) => {
    const next = snap([M('m1', 'done'), M('m2', end)]);
    const counts = { done: end === 'done' ? 2 : 1, failed: end === 'failed' ? 1 : 0, skipped: end === 'skipped' ? 1 : 0 };
    expect(finishedEvents(snap([M('m1', 'done'), M('m2', 'queued')]), next)).toEqual(eventsFor(next, [group(G1, counts.done, counts.failed, counts.skipped)]));
  });

  it('counts every member of next: three done, two failed, one skipped', () => {
    const prev = snap([M('m1', 'done'), M('m2', 'done'), M('m3', 'done'), M('m4', 'failed'), M('m5', 'queued'), M('m6', 'queued')]);
    const next = snap([M('m1', 'done'), M('m2', 'done'), M('m3', 'done'), M('m4', 'failed'), M('m5', 'failed'), M('m6', 'skipped')]);
    expect(finishedEvents(prev, next)).toEqual(eventsFor(next, [group(G1, 3, 2, 1)]));
  });
});

describe('ids and groups that main never sends (Q10)', () => {
  it('(+) a job whose groupId names a playlist missing from next.groups gives no event of either kind', () => {
    const prev = snap([M('m1', 'queued', 'gX'), M('m2', 'queued', 'gX')]);
    const next = snap([M('m1', 'done', 'gX'), M('m2', 'done', 'gX')]);
    expect(finishedEvents(prev, next)).toEqual([]);
  });

  it('(+) prev.jobs lists A twice (downloading, then done); next has A done: job A (the first occurrence counts)', () => {
    const prev: Snapshot = { jobs: [makeJob({ id: 'A', state: 'downloading' }), makeJob({ id: 'A', state: 'done' })], groups: [] };
    const next = snap([L('A', 'done')]);
    expect(finishedEvents(prev, next)).toEqual(eventsFor(next, [job('A')]));
  });

  it('derived: prev.jobs lists A twice (done, then downloading): the first occurrence is done, so no event', () => {
    const prev: Snapshot = { jobs: [makeJob({ id: 'A', state: 'done' }), makeJob({ id: 'A', state: 'downloading' })], groups: [] };
    expect(finishedEvents(prev, snap([L('A', 'done')]))).toEqual([]);
  });

  it('(+) next.jobs lists lone A twice, done; prev has A downloading: one job event, the first object', () => {
    const prev = snap([L('A', 'downloading')]);
    const first = makeJob({ id: 'A', state: 'done' });
    const second = makeJob({ id: 'A', state: 'done' });
    const events = finishedEvents(prev, { jobs: [first, second], groups: [] });
    expect(events).toHaveLength(1);
    const only = events[0] as FinishedEvent;
    expect(only.kind).toBe('job');
    if (only.kind === 'job') expect(only.job).toBe(first);
  });

  it('derived: next.jobs lists lone A twice, the first not done: only the first occurrence can give an event', () => {
    const prev = snap([L('A', 'downloading')]);
    const next: Snapshot = { jobs: [makeJob({ id: 'A', state: 'downloading' }), makeJob({ id: 'A', state: 'done' })], groups: [] };
    expect(finishedEvents(prev, next)).toEqual([]);
  });

  it('derived: next.groups lists a playlist id twice: one event, with the first entry', () => {
    const prev = snap([M('m1', 'done'), M('m2', 'queued')]);
    const duplicate: Group = { ...G1, title: 'Duplicate entry' };
    const next: Snapshot = { jobs: jobsOf([M('m1', 'done'), M('m2', 'done')]), groups: [G1, duplicate] };
    const events = finishedEvents(prev, next);
    expect(events).toHaveLength(1);
    const only = events[0] as FinishedEvent;
    expect(only.kind).toBe('group');
    if (only.kind === 'group') expect(only.group).toBe(G1);
  });
});

describe('prev.groups is not read (+)', () => {
  it('prev.groups is [] but prev.jobs holds the members: [done, queued] -> [done, done] gives the group event', () => {
    const prev: Snapshot = { jobs: jobsOf([M('m1', 'done'), M('m2', 'queued')]), groups: [] };
    const next = snap([M('m1', 'done'), M('m2', 'done')]);
    expect(finishedEvents(prev, next)).toEqual(eventsFor(next, [group(G1, 2, 0, 0)]));
  });

  it('prev.groups lists the playlist but prev.jobs has no member of it: the playlist had no member in prev, so no event', () => {
    const prev: Snapshot = { jobs: jobsOf([L('X', 'queued')]), groups: [G1] };
    const next = snap([L('X', 'queued'), M('m1', 'done'), M('m2', 'done')]);
    expect(finishedEvents(prev, next)).toEqual([]);
  });
});

describe('a group cancel (A2: an over-report handed to C6)', () => {
  // The renderer cannot tell a group cancel from a member cancel: main announces nothing for a group cancel
  // (queue.ts:334), but the snapshots look the same as a member cancel, so the renderer reports a finish main does not.
  // The plan's row "last unfinished member removed (cancel), another member done" stays; C6 handles the over-report.
  it('(A2) members [done, paused] -> [done]: one group event (done 1, failed 0, skipped 0); then [done] -> []: none', () => {
    const before = snap([M('m1', 'done'), M('m2', 'paused')]);
    const afterCancel = snap([M('m1', 'done')]);
    const gone: Snapshot = { jobs: [], groups: [] };

    expect(finishedEvents(before, afterCancel)).toEqual(eventsFor(afterCancel, [group(G1, 1, 0, 0)]));
    expect(finishedEvents(afterCancel, gone)).toEqual([]);
  });

  it('(A2) the second step gives none whether main still lists the playlist or has pruned it with its last member', () => {
    const afterCancel = snap([M('m1', 'done')]);
    expect(finishedEvents(afterCancel, { jobs: [], groups: [G1] })).toEqual([]);
    expect(finishedEvents(afterCancel, { jobs: [], groups: [] })).toEqual([]);
  });
});

describe('one pass over each list (derived from the plan\'s cost rule)', () => {
  /** Counts every property read on the jobs it wraps. */
  function counting(jobs: Job[], counter: { reads: number }): Job[] {
    return jobs.map(
      (j) =>
        new Proxy(j, {
          get(target, prop, receiver) {
            counter.reads += 1;
            return Reflect.get(target, prop, receiver);
          },
        }),
    );
  }

  it('reads each job a bounded number of times: 1500 jobs, 100 playlists, no per-job or per-playlist scan of the other list', () => {
    const LONE = 500;
    const GROUPS = 100;
    const PER_GROUP = 10;
    const groups: Group[] = Array.from({ length: GROUPS }, (_v, g) => ({ ...G1, id: `g${g}`, title: `Course ${g}` }));
    const build = (loneState: JobState, memberState: JobState): Job[] => [
      ...Array.from({ length: LONE }, (_v, i) => makeJob({ id: `lone-${i}`, state: loneState })),
      ...groups.flatMap((g, gi) => Array.from({ length: PER_GROUP }, (_w, m) => makeJob({ id: `m-${gi}-${m}`, groupId: g.id, state: memberState }))),
    ];
    const counter = { reads: 0 };
    const prev: Snapshot = { jobs: counting(build('downloading', 'queued'), counter), groups: [] };
    const next: Snapshot = { jobs: counting(build('done', 'done'), counter), groups };

    const events = finishedEvents(prev, next);

    expect(events.filter((e) => e.kind === 'job')).toHaveLength(LONE);
    expect(events.filter((e) => e.kind === 'group')).toHaveLength(GROUPS);
    const jobCount = 2 * (LONE + GROUPS * PER_GROUP);
    // A one-pass implementation reads a handful of fields per job per list. A scan of one list for every job,
    // or of the jobs for every playlist, reads on the order of 100 times the jobs, far above this bound.
    expect(counter.reads).toBeLessThanOrEqual(20 * jobCount);
  });
});
