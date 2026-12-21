import { describe, expect, it } from 'vitest';
import { groupImpact } from '../../src/renderer/src/model/queueInteraction';
import { makeJob } from '../helpers';

describe('playlist actions use every member in the current snapshot', () => {
  const done = makeJob({ state: 'done' });
  const failed = makeJob({ state: 'failed' });
  const skipped = makeJob({ state: 'skipped' });
  const paused = makeJob({ state: 'paused' });
  const members = [done, failed, skipped, paused];

  it.each([
    { expanded: true, displayed: 1 },
    { expanded: false, displayed: 0 },
  ])('Done filter, expanded=$expanded: hidden cleanup includes the failed member', ({ expanded, displayed }) => {
    expect(groupImpact(members, [done], expanded)).toEqual({
      total: 4,
      matched: 1,
      displayed,
      hiddenUnfinished: 1,
      cleanupCandidates: 2,
      hiddenCleanupCandidates: 2,
      skipped: 1,
      completed: 1,
      eligible: 1,
      interrupted: 0,
    });
  });

  it('collapsing All hides every candidate while keeping the same match count', () => {
    expect(groupImpact(members, members, false)).toMatchObject({
      matched: 4, displayed: 0, hiddenUnfinished: 1, hiddenCleanupCandidates: 2,
    });
    expect(groupImpact(members, members, true)).toMatchObject({
      matched: 4, displayed: 4, hiddenUnfinished: 0, hiddenCleanupCandidates: 0,
    });
  });

  it('compares displayed rows by ID even when members share a name and state', () => {
    const second = makeJob({ state: 'paused', title: paused.title });
    expect(groupImpact([paused, failed, second], [{ ...second }], true)).toMatchObject({
      displayed: 1, hiddenUnfinished: 1, hiddenCleanupCandidates: 2,
    });
  });

  it.each(['queued', 'probing', 'downloading', 'merging', 'paused'] as const)(
    'counts hidden %s as both unfinished and a potential partial to clean up',
    (state) => {
      expect(groupImpact([makeJob({ state })], [], true)).toMatchObject({
        hiddenUnfinished: 1, cleanupCandidates: 1, hiddenCleanupCandidates: 1,
      });
    },
  );

  it('does not assume a future state is unfinished or eligible for cleanup', () => {
    const future = { ...paused, state: 'future' } as unknown as typeof paused;
    expect(groupImpact([future], [], true)).toMatchObject({
      hiddenUnfinished: 0, cleanupCandidates: 0, hiddenCleanupCandidates: 0,
      completed: 0, skipped: 0, eligible: 0, interrupted: 0,
    });
  });

  it('failed-only cancellation may clean partials even though individual Remove keeps them', () => {
    expect(groupImpact([failed], [failed], false)).toMatchObject({
      hiddenUnfinished: 0, cleanupCandidates: 1, hiddenCleanupCandidates: 1, completed: 0, skipped: 0,
    });
  });

  it('skipped-only cancellation removes the row without claiming a file or counting a completion', () => {
    expect(groupImpact([skipped], [skipped], false)).toMatchObject({
      total: 1, hiddenUnfinished: 0, cleanupCandidates: 0, hiddenCleanupCandidates: 0, completed: 0, skipped: 1,
    });
  });

  it('Resume all includes eligible paused members hidden by a filter and skips interrupted members', () => {
    const blocked = makeJob({ state: 'paused', interrupted: true });
    const restart = makeJob({ state: 'paused', resumable: false });
    expect(groupImpact([...members, blocked, restart], [done], true)).toMatchObject({ eligible: 2, interrupted: 1 });
  });

  it('Resume all has no eligible members when every paused member is interrupted', () => {
    const first = makeJob({ state: 'paused', interrupted: true });
    const second = makeJob({ state: 'paused', interrupted: true });
    expect(groupImpact([first, second, done], [first, second], false)).toMatchObject({ eligible: 0, interrupted: 2 });
  });
});
