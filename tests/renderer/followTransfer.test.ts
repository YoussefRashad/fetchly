import { describe, expect, it } from 'vitest';
import { makeJob, makeLive } from '../helpers';
import { canFollow, followTransfer, safeDockName } from '../../src/renderer/src/model/followTransfer';
import { allowedVerbs } from '../../src/renderer/src/format';
import type { Job, JobState } from '../../src/shared/types';

const target = makeJob({ id: 'b', state: 'downloading', speed: 512, bytesDone: 55, bytesTotal: 100 });
const view = (jobs: Job[]) => followTransfer({ jobs, groups: [], live: { b: makeLive({ stream: 'video' }) } }, 'b', allowedVerbs);

describe('Follow in Dock', () => {
  it('tracks one ID outside the first three, independent of order and sibling completion', () => {
    const others = Array.from({ length: 3 }, () => makeJob({ state: 'downloading', speed: 4000 }));
    const result = view([...others, target]);
    expect(result).toEqual({ kind: 'selected', id: 'b', state: 'downloading', interrupted: false,
      speed: 512, percent: 55, role: 'video', verb: 'pause' });
    expect(view([target, makeJob({ state: 'done' }), ...others])).toEqual(result);
    expect(view(others)).toEqual({ kind: 'missing' });
  });
  it.each([
    ['queued', true, null], ['probing', true, 'pause'], ['downloading', true, 'pause'],
    ['merging', true, null], ['paused', true, 'resume'], ['done', false, null],
    ['failed', false, null], ['skipped', false, null],
  ] as const)('selects and controls %s safely', (state: JobState, eligible, verb) => {
    const job = { ...target, state };
    expect(canFollow(job)).toBe(eligible);
    const result = view([job]);
    if (state === 'skipped') expect(result).toEqual({ kind: 'missing' });
    else expect(result).toMatchObject({ state, verb, speed: state === 'downloading' ? 512 : null,
      percent: ['downloading', 'paused'].includes(state) ? 55 : null });
  });
  it('drops interrupted data and follows the current stream only', () => {
    expect(view([{ ...target, state: 'paused', interrupted: true }])).toMatchObject({ verb: null, percent: null, speed: null });
    expect(view([{ ...target, bytesTotal: null }])).toMatchObject({ percent: null });
    expect(followTransfer({ jobs: [{ ...target, bytesDone: 4, bytesTotal: 30 }], groups: [],
      live: { b: makeLive({ stream: 'audio' }) } }, 'b', allowedVerbs)).toMatchObject({ role: 'audio', percent: 13 });
  });
  it.each(['https://example.org/a','C:\\work\\a','/docs/video','file:secret','www.example.com','a\u202Etxt','example.org?a=b'])('omits unsafe name %s', title => {
    expect(safeDockName(makeJob({ title }))).toBeNull();
  });
  it('uses a safe mixed-language file name', () => {
    expect(safeDockName(makeJob({ fileName: 'رحلة Cairo 2026.mp4' }))).toBe('رحلة Cairo 2026.mp4');
  });
});
