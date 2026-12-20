import { describe, expect, it } from 'vitest';
import { eventThumb, probeThumb } from '../../src/renderer/src/model/thumbTile';
import type { FinishedEvent } from '../../src/renderer/src/model/finished';
import type { Job, ProbeResult } from '../../src/shared/types';
import { makeJob } from '../helpers';

describe('probeThumb', () => {
  const media = (thumbnail: string | null): ProbeResult => ({ kind: 'media', title: 'Talk', heights: [], thumbnail });
  const cdn = 'https://i.ytimg.com/vi/abc/hq.jpg';
  const prefix = 'https://example.com/';
  const longest = prefix.padEnd(2048, 't');

  it.each([[cdn, cdn], ['HTTPS://EXAMPLE.com/t.jpg', 'https://example.com/t.jpg'], [longest, longest]])(
    'uses the accepted href for a media probe (%#)', (raw, src) => {
      expect(probeThumb(media(raw!))).toEqual({ src, icon: 'film' });
    },
  );

  it.each([null, '', 'no-url', 'http://example.com/t.jpg', 'https://127.0.0.1/t.jpg', 'https://[::1]/t.jpg',
    'https://localhost/t', 'https://img.localhost/t', 'https://user@example.com/t', 'https://:example@example.com/t',
    ' ' + cdn, cdn + ' ', longest + 'x'])('falls back to the film tile for a missing or refused thumbnail (%#)', (raw) => {
    expect(probeThumb(media(raw))).toEqual({ src: null, icon: 'film' });
  });

  it('uses a stack for a playlist', () => {
    expect(probeThumb({ kind: 'playlist', title: 'Course', entries: [] })).toEqual({ src: null, icon: 'stack' });
  });
  it('uses a file tile for a file probe', () => {
    expect(probeThumb({ kind: 'file', fileName: 'notes.txt', size: null, resumable: false })).toEqual({ src: null, icon: 'file' });
  });
});

describe('eventThumb', () => {
  const url = 'https://v.example/1';
  const image = 'https://i.example/1.jpg';
  const thumbs = new Map([[url, image]]);
  const job = (over: Partial<Job>): FinishedEvent => ({ kind: 'job', job: makeJob({ url, state: 'done', ...over }) });

  it('looks up a done media job by URL and shows the film icon', () => {
    expect(eventThumb(job({ quality: { kind: 'best' } }), thumbs)).toEqual({ src: image, icon: 'film' });
  });
  it('uses music for an audio job whose URL is absent', () => {
    expect(eventThumb(job({ url: url + '2', quality: { kind: 'audio', format: 'm4a' } }), thumbs)).toEqual({ src: null, icon: 'music' });
  });
  it('retains a remembered thumbnail for an audio job', () => {
    expect(eventThumb(job({ quality: { kind: 'audio', format: 'mp3' } }), thumbs)).toEqual({ src: image, icon: 'music' });
  });
  it('uses film for a height-limited job after the session map is lost', () => {
    expect(eventThumb(job({ quality: { kind: 'max', height: 720 } }), new Map())).toEqual({ src: null, icon: 'film' });
  });
  it('keeps a done file local even when the removed media job used the same URL', () => {
    const file = job({ kind: 'file', quality: null, baseName: null });
    expect(eventThumb(file, new Map())).toEqual({ src: null, icon: 'file' });
    expect(eventThumb(file, thumbs)).toEqual({ src: null, icon: 'file' });
    expect(thumbs.get(url)).toBe(image);
  });
  it('never borrows a remembered image for an individual playlist entry', () => {
    expect(eventThumb(job({ groupId: 'g1', index: 1 }), thumbs)).toEqual({ src: null, icon: 'film' });
  });
  it('ignores even a remembered playlist URL', () => {
    const group = { id: 'g1', title: 'Course', url: 'https://example.com/list', dir: 'D:\\Dl\\Course', createdAt: 1 };
    expect(eventThumb({ kind: 'group', group, done: 1, failed: 0, skipped: 0 }, new Map([[group.url, image]]))).toEqual({ src: null, icon: 'stack' });
  });
});
