// Plan 2026-12-30, phase 1: the sections of the Downloads list.
import { describe, expect, it } from 'vitest';
import { ATTENTION_LIMIT, limitItems, queueSections, sectionOf, SECTIONS } from '../../src/renderer/src/model/queueSections';
import { listItems } from '../../src/renderer/src/rows';
import type { Group, JobState, Snapshot } from '../../src/shared/types';
import { makeJob } from '../helpers';

const group = (id: string): Group => ({ id, title: id, dir: 'D:\\Dl', createdAt: 1, url: 'https://example.org/' + id });
const playlist = (id: string, states: JobState[]) => states.map((state, i) => makeJob({ id: id + i, groupId: id, state }));
const one = (jobs: Snapshot['jobs'], groups: Group[] = [], filter: Parameters<typeof listItems>[1] = 'all') =>
  listItems({ jobs, groups }, filter)[0]!;

describe('queueSections', () => {
  it('puts failures first', () => expect(SECTIONS).toEqual(['attention', 'unfinished', 'finished']));

  it.each<[JobState, string]>([
    ['queued', 'unfinished'], ['probing', 'unfinished'], ['downloading', 'unfinished'], ['merging', 'unfinished'],
    ['paused', 'unfinished'], ['done', 'finished'], ['failed', 'attention'], ['skipped', 'attention'],
  ])('puts a %s download under %s', (state, section) => {
    expect(sectionOf(one([makeJob({ state })]))).toBe(section);
  });

  it('keeps a download that was cut off under unfinished', () => {
    expect(sectionOf(one([makeJob({ state: 'paused', interrupted: true })]))).toBe('unfinished');
  });

  it.each<[JobState[], string]>([
    [['done', 'done'], 'finished'],
    [['done', 'skipped'], 'finished'],
    [['skipped', 'skipped'], 'attention'],
    [['done', 'failed'], 'attention'],
    [['skipped', 'failed'], 'attention'],
    [['failed', 'queued'], 'unfinished'],
    [['failed', 'probing'], 'unfinished'],
    [['failed', 'downloading'], 'unfinished'],
    [['failed', 'merging'], 'unfinished'],
    [['failed', 'paused'], 'unfinished'],
    [['skipped', 'paused'], 'unfinished'],
  ])('puts a playlist of %j under %s', (states, section) => {
    expect(sectionOf(one(playlist('p', states), [group('p')]))).toBe(section);
  });

  it('judges a playlist by all its items, not by the ones a filter shows', () => {
    const jobs = playlist('p', ['failed', 'downloading']);
    expect(sectionOf(one(jobs, [group('p')], 'failed'))).toBe('unfinished');
  });

  it('keeps every item once, as the same object, in queue order', () => {
    const jobs = [makeJob({ state: 'done' }), makeJob({ state: 'failed' }), ...playlist('p', ['done', 'queued']),
      makeJob({ state: 'queued' }), makeJob({ state: 'skipped' }), makeJob({ state: 'done' })];
    const items = listItems({ jobs, groups: [group('p')] }, 'all');
    const sections = queueSections(items);
    expect(sections.attention).toEqual([items[1], items[4]]);
    expect(sections.unfinished).toEqual([items[2], items[3]]);
    expect(sections.finished).toEqual([items[0], items[5]]);
    expect(sections.unfinished[0]).toBe(items[2]);
    expect(queueSections([])).toEqual({ attention: [], unfinished: [], finished: [] });
  });
});

describe('limitItems', () => {
  const items = listItems({ jobs: Array.from({ length: 6 }, (_, i) => makeJob({ id: 'f' + i, state: 'failed' })), groups: [] }, 'all');
  const ids = (keep: (string | null)[]) => limitItems(items, new Set(keep)).map(item => item.kind === 'job' && item.job.id);

  it('shows three, as the owner chose', () => {
    expect(ATTENTION_LIMIT).toBe(3);
    expect(ids([null])).toEqual(['f0', 'f1', 'f2']);
  });

  it('keeps a later item that was asked for or has the focus, in its own place', () => {
    expect(ids(['f5', 'f1'])).toEqual(['f0', 'f1', 'f2', 'f5']);
    expect(ids(['f5', 'f4'])).toEqual(['f0', 'f1', 'f2', 'f4', 'f5']);
    expect(ids(['gone'])).toEqual(['f0', 'f1', 'f2']);
  });
});
