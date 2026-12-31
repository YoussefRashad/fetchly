// Plan 2026-12-30, phase 3: finding the download that Add has just created.
import { describe, expect, it } from 'vitest';
import { addedDownloads, knownIds } from '../../src/renderer/src/model/addedDownload';
import type { Group } from '../../src/shared/types';
import { makeJob } from '../helpers';

const url = 'https://example.org/a';
const other = 'https://example.org/b';
const list: Group = { id: 'list', title: 'List', dir: 'D:\\Dl', createdAt: 1, url };
const job = (id: string, link = url, groupId: string | null = null) => makeJob({ id, url: link, groupId });
const known = knownIds({ jobs: [job('old')], groups: [] });

describe('addedDownloads', () => {
  it('finds the one new download, and never an older one with the same link', () => {
    expect(addedDownloads({ urls: [url], known }, { jobs: [job('old')], groups: [] })).toBeNull();
    expect(addedDownloads({ urls: [url], known }, { jobs: [job('old'), job('new')], groups: [] })).toEqual([{ kind: 'job', id: 'new' }]);
  });

  it('answers a new playlist with its own row, not with its items', () => {
    const jobs = [job('old'), job('one', url, 'list'), job('two', url, 'list')];
    expect(addedDownloads({ urls: [url], known }, { jobs, groups: [list] })).toEqual([{ kind: 'group', id: 'list' }]);
  });

  it('puts a file before a playlist that was added after it, and a failed one first', () => {
    const jobs = [job('file', other), job('one', url, 'list')];
    const added = { urls: [url, other], known };
    expect(addedDownloads(added, { jobs, groups: [list] })?.map(target => target.id)).toEqual(['file', 'list']);
    const failed = [jobs[0]!, { ...jobs[1]!, state: 'failed' as const }];
    expect(addedDownloads(added, { jobs: failed, groups: [list] })?.map(target => target.id)).toEqual(['list', 'file']);
  });

  it('gives up when two new downloads have the link', () => {
    expect(addedDownloads({ urls: [url], known }, { jobs: [job('x'), job('y')], groups: [] })).toEqual([]);
    expect(addedDownloads({ urls: [url], known }, { jobs: [job('x')], groups: [list] })).toEqual([]);
  });

  it('waits for every link that was added together, and keeps the order of the list', () => {
    const added = { urls: [other, url, url], known };
    expect(addedDownloads(added, { jobs: [job('x')], groups: [] })).toBeNull();
    expect(addedDownloads(added, { jobs: [job('x'), job('z', 'https://example.org/c'), job('y', other)], groups: [] }))
      .toEqual([{ kind: 'job', id: 'x' }, { kind: 'job', id: 'y' }]);
  });
});
