import { describe, expect, it } from 'vitest';
import { galleryArtwork } from '../../src/renderer/src/model/presentation';
import { gallerySource } from '../../src/renderer/src/model/thumbTile';
import { rememberThumb } from '../../src/renderer/src/model/thumbnail';
import { listItems } from '../../src/renderer/src/rows';
import { makeJob } from '../helpers';

const image = 'https://images.example/cover.jpg';

describe('Atlas session images', () => {
  it('keeps a file and a playlist entry local when the removed media row left its URL in the map', () => {
    const media = makeJob();
    const thumbs = new Map<string, string>();
    rememberThumb(thumbs, media.url, image);
    const file = makeJob({ url: media.url, kind: 'file', quality: null, fileName: 'Example.zip' });
    const member = makeJob({ url: media.url, groupId: 'g', index: 1 });
    expect(gallerySource(thumbs, file)).toBeNull();
    expect(gallerySource(thumbs, member)).toBeNull();
    expect(gallerySource(thumbs, media)).toBe(image);
    expect(gallerySource(null, media)).toBeUndefined();
  });

  it('resolves a changed image and eviction without mutating earlier snapshots', () => {
    const job = makeJob();
    const session = new Map<string, string>();
    rememberThumb(session, job.url, 'http://images.example/rejected.jpg');
    expect(gallerySource(session, job)).toBeNull();
    rememberThumb(session, job.url, image);
    const first = new Map(session);
    rememberThumb(session, job.url, 'https://images.example/new.jpg');
    const second = new Map(session);
    rememberThumb(session, 'other', image, 1);
    expect(gallerySource(first, job)).toBe(image);
    expect(gallerySource(second, job)).toBe('https://images.example/new.jpg');
    expect(gallerySource(session, job)).toBeNull();
  });
});

describe('Atlas file artwork', () => {
  it.each([
    ['تجربة.ZiP', 'archive'], ['recordings.tar.gz', 'archive'], ['Work.7z', 'archive'],
    ['مشاهد من القاهرة.MP4', 'film'], ['Drone.Show.webm', 'film'],
    ['Nightfall • Studio Mix.WAV', 'music'], ['صوت.m4a', 'music'],
    ['clip.mp4.exe', 'file'], ['report.pdf', 'file'], ['.zip', 'file'], ['no suffix', 'file'],
  ])('uses the last real suffix of %s for a direct file', (fileName, kind) => {
    const file = makeJob({ kind: 'file', quality: null, fileName, title: 'Title.zip' });
    expect(galleryArtwork(file).kind).toBe(kind);
  });

  it('preserves the original extension for the badge and does not infer an extension from a URL', () => {
    const file = makeJob({ kind: 'file', quality: null, fileName: 'backup.ZiP' });
    expect(galleryArtwork(file).extension).toBe('ZiP');
    expect(galleryArtwork({ ...file, fileName: null, url: 'https://example.com/movie.mp4' }))
      .toEqual({ kind: 'file', extension: '' });
  });

  it('uses media quality for a pending job or playlist member, independent of title suffixes', () => {
    const media = makeJob({ title: 'An album.zip', fileName: null, groupId: 'group', index: 1 });
    expect(galleryArtwork(media)).toEqual({ kind: 'film', extension: '' });
    expect(galleryArtwork({ ...media, quality: { kind: 'audio', format: 'mp3' } }))
      .toEqual({ kind: 'music', extension: '' });
  });
});

describe('shared queue order', () => {
  it.each([0, 1, 2, 3, 200])('retains %i jobs in snapshot order', count => {
    const jobs = Array.from({ length: count }, (_, n) => makeJob({ id: 'item-' + n }));
    expect(listItems({ jobs, groups: [] }, 'all')).toEqual(jobs.map(job => ({ kind: 'job', job })));
  });

  it('retains all members and reserves the first member’s place even when filtered out', () => {
    const group = { id: 'same', title: 'List', dir: 'D:\\Dl', url: 'https://example.com/list', createdAt: 0 };
    const first = makeJob({ groupId: group.id, state: 'paused' });
    const single = makeJob({ id: group.id, state: 'done' });
    const last = makeJob({ groupId: group.id, state: 'done' });
    expect(listItems({ jobs: [first, single, last], groups: [group] }, 'done')).toEqual([
      { kind: 'group', group, members: [first, last], visible: [last] },
      { kind: 'job', job: single },
    ]);
  });
});
