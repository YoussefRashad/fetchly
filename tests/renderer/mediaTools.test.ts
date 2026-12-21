import { describe, expect, it } from 'vitest';
import { initialClipEnd, copyChange, videoLabels, clock, parseClock, rangeIssue, libraryJobs } from '../../src/renderer/src/model/mediaTools';
import { mediaAR, mediaEN, mediaFailureText } from '../../src/renderer/src/mediaStrings';
import type { Job } from '../../src/shared/types';

describe('media editor', () => {
  it('binds copy size labels to output heights in either language', () => {
    expect(mediaEN.presets[480]).toBe('Smaller');
    expect(mediaAR.presets[720]).toBe('متوازنة');
    expect(mediaAR.presets[360]).toBe('الأصغر');
  });

  it.each([mediaEN, mediaAR])('localizes failures even when IPC returns an unexpected code', t => {
    for (const code of [undefined, 'badRequest', 'constructor', '__proto__', ['busy']]) {
      expect(mediaFailureText(t, code)).toBe(t.errors.failed);
    }
    expect(mediaFailureText(t, 'sourceChanged')).toBe(t.errors.sourceChanged);
    expect(mediaFailureText(t, 'capacity')).toMatch(/download slot|تنزيلات المتزامنة/u);
    expect(mediaFailureText(t, 'capacity')).not.toBe(t.errors.busy);
  });
  it.each([0, 1, 600000, 1080000, 3661123, 86400000])('round trips %i', ms => {
    expect(parseClock(clock(ms))).toBe(ms);
  });
  it.each(['10:60', '-1:00', '00:03:60', '0:00.0001', '1:2', '', '1e2:22', '99999999999999:01'])('rejects invalid time %s', raw => expect(parseClock(raw)).toBeNull());
  it('starts short clips with a valid selection or signals no possible selection', () => {
    expect(initialClipEnd(999, false)).toBeNull();
    expect(initialClipEnd(1000, false)).toBe(1000);
    expect(initialClipEnd(1000, true)).toBeNull();
    for (const ms of [1001, 1500, 2000, 40000, 90000]) {
      const end = initialClipEnd(ms, true);
      expect(rangeIssue(0, end, ms, true)).toBeNull();
      expect(end).toBeLessThanOrEqual(30000);
    }
  });

  it('allows 10 to 18 minutes from a link and applies the separate local limit', () => {
    expect(rangeIssue(600000, 1080000, 1200000, true)).toBeNull();
    expect(rangeIssue(600000, 1080000, 1200000, false)).toBe('localLimit');
    expect(rangeIssue(0, 2000, 2000, true)).toBe('whole');
    expect(rangeIssue(0, 999, 2000, true)).toBe('badRange');
    expect(rangeIssue(1000, 2000, 2000, true)).toBeNull();
    expect(rangeIssue(2000, 3000, 2000, true)).toBe('badRange');
    expect(rangeIssue(2000, 1000, 2000, true)).toBe('badRange');
  });
  it('reports measured changes without rounding a nonempty file down to zero', () => {
    expect(copyChange(1000, 300)).toEqual({ direction: 'smaller', percent: 70 });
    expect(copyChange(1000, 1120)).toEqual({ direction: 'larger', percent: 12 });
    expect(copyChange(1000, 1000)).toBeNull();
    expect(copyChange(1000, 999)).toEqual({ direction: 'smaller', percent: null });
    expect(copyChange(10000, 1)).toEqual({ direction: 'smaller', percent: null });
    expect(copyChange(undefined, 500)).toBeNull();
  });
  it('distinguishes repeated filenames in the conversion picker without exposing URLs', () => {
    const a = { fileName: 'سماء.mp4', dir: 'C:\\Clips', url: 'https://media.site/?private' } as Job;
    const b = { ...a, fileName: 'سماء.MP4', dir: 'D:\\Other' };
    expect(videoLabels([a])[0]).toBe('سماء.mp4');
    expect(videoLabels([a, b])[0]).toContain('C:\\Clips');
    expect(videoLabels([a, b])[1]).toContain('D:\\Other');
    expect(videoLabels([a, b])[0]).not.toContain('private');
  });
  it('searches title and file name without leaking query tokens', () => {
    const jobs = [{ title: 'Sky', fileName: 'Egypt.mp4', url: 'https://media.example/?token=abc' }] as Job[];
    expect(libraryJobs(jobs, 'EGYPT')).toEqual(jobs);
    expect(libraryJobs(jobs, 'sky')).toEqual(jobs);
    expect(libraryJobs(jobs, 'abc')).toEqual([]);
  });
});
