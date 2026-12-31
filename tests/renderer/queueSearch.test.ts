// Plan 2026-12-30, phase 1: one search over the title, the file name and the playlist title.
import { describe, expect, it } from 'vitest';
import { searchItems } from '../../src/renderer/src/model/queueSearch';
import { listItems, type ListItem } from '../../src/renderer/src/rows';
import type { Group } from '../../src/shared/types';
import { makeJob } from '../helpers';

const group: Group = { id: 'p', title: 'Databases course', dir: 'D:\\Private', createdAt: 1, url: 'https://example.org/listtoken' };
const jobs = [
  makeJob({ id: 'sky', title: 'Night sky', fileName: 'Egypt [4k].mp4', url: 'https://media.example/?token=abc', dir: 'D:\\Private',
    referer: 'https://ref.example/', userAgent: 'agent-x' }),
  makeJob({ id: 'l1', groupId: 'p', title: 'Lecture 1', fileName: 'intro.mp4', state: 'done' }),
  makeJob({ id: 'oud', title: 'دَرْسُ العُود الأوّل' }),
  makeJob({ id: 'talk', title: 'محا\u200fضرة علی ٱلرحمن الحلقة ٥ و۶' }),
  makeJob({ id: 'l2', groupId: 'p', title: 'Lecture 2', state: 'failed' }),
];
const items = listItems({ jobs, groups: [group] }, 'all');
const shown = (found: ListItem[]) => found.map(item =>
  item.kind === 'job' ? item.job.id : [item.group.id, ...item.visible.map(job => job.id)]);

describe('searchItems', () => {
  it('returns the same list when there is nothing to search for', () => {
    expect(searchItems(items, '')).toBe(items);
    expect(searchItems(items, ' \u0640 ')).toBe(items);
  });

  it.each<[string, unknown[]]>([
    ['night', ['sky']], ['EGYPT', ['sky']], ['sky egypt', ['sky']], ['[4k]', ['sky']], ['.*', []], ['sky lecture', []],
    ['درس العود', ['oud']], ['الاول', ['oud']], ['الأوّل', ['oud']], ['محاضره', ['talk']], ['محاضرة الحلقه 5', ['talk']], ['الحلقة ٥', ['talk']], ['6', ['talk']],
    ['على', ['talk']], ['علي الرحمن', ['talk']], ['\ufecb\ufee0\ufef2', ['talk']],
    ['lecture', [['p', 'l1', 'l2']]], ['lecture 2', [['p', 'l2']]],
    ['databases', [['p', 'l1', 'l2']]], ['databases 2', [['p', 'l2']]], ['intro', [['p', 'l1']]],
  ])('finds %j', (query, expected) => {
    expect(shown(searchItems(items, query))).toEqual(expected);
  });

  it('keeps the queue order, all items of a playlist and unchanged objects', () => {
    const found = searchItems(items, 'e');
    expect(shown(found)).toEqual(['sky', ['p', 'l1', 'l2']]);
    const [part] = searchItems(items, 'lecture 1');
    expect(part).toMatchObject({ kind: 'group', members: [jobs[1], jobs[4]], visible: [jobs[1]] });
    expect(searchItems(items, 'lecture')[0]).toBe(items[1]);
    expect(shown(items)).toEqual(['sky', ['p', 'l1', 'l2'], 'oud', 'talk']);
  });

  it('searches only what the filter left', () => {
    const failed = listItems({ jobs, groups: [group] }, 'failed');
    expect(shown(searchItems(failed, 'lecture'))).toEqual([['p', 'l2']]);
    expect(searchItems(failed, 'lecture 1')).toEqual([]);
  });

  it.each(['abc', 'media.example', 'private', 'listtoken', 'ref.example', 'agent-x'])('never searches links, folders or login data: %s', query => {
    expect(searchItems(items, query)).toEqual([]);
  });
});
