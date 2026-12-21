import { afterEach, describe, expect, it, vi } from 'vitest';
import { noticeText, type Notice } from '../../src/renderer/src/errors';
import { observeQueueCommands, runQueueCommand, type CommandEvent } from '../../src/renderer/src/queueCommand';
import { S, setLanguage } from '../../src/renderer/src/strings';
import { focusOrder } from '../../src/renderer/src/model/queueFocus';

const command = { kind: 'group', id: 'playlist', jobIds: ['a', 'b'], verb: 'cancel' } as const;

describe('queue commands', () => {
  afterEach(() => setLanguage('en'));

  it('pairs each response with its own dispatch even on out of order settlement', async () => {
    const events: CommandEvent[] = [];
    const stop = observeQueueCommands(event => events.push(event));
    const onError = vi.fn();
    const request = Promise.withResolvers<{ ok: true; value: null }>();
    const delayed = runQueueCommand(command, () => request.promise, onError);
    await runQueueCommand(command, async () => ({ ok: false, error: 'stop refused', code: 'cancelNotConfirmed' }), onError);
    request.resolve({ ok: true, value: null });
    await delayed;
    stop();
    await runQueueCommand(command, () => request.promise, onError);
    expect(events.map(e => e.phase)).toEqual(['sent', 'sent', 'failed', 'accepted']);
    expect(events[0]?.command).toEqual(command);
    expect(events[1]?.command).not.toBe(events[0]?.command);
    expect(events[2]?.command).toBe(events[1]?.command);
    expect(events[3]?.command).toBe(events[0]?.command);
    expect(onError).toHaveBeenCalledExactlyOnceWith({ ok: false, error: 'stop refused', code: 'cancelNotConfirmed' });
  });

  it.each(['en', 'ar'] as const)('rejects safely and drops the pending command in %s', async lang => {
    setLanguage(lang);
    const events: CommandEvent[] = [];
    const stop = observeQueueCommands(event => events.push(event));
    const onError = vi.fn<(notice: Notice) => void>();
    await runQueueCommand(command, async () => { throw new Error('private rejection'); }, onError);
    stop();
    expect(events.map(e => e.phase)).toEqual(['sent', 'failed']);
    expect(onError).toHaveBeenCalledExactlyOnceWith({ local: 'commandFailed' });
    const [notice] = onError.mock.calls[0]!;
    const before = noticeText(notice);
    expect(before).toBe(S.commandFailed);
    setLanguage(lang === 'ar' ? 'en' : 'ar');
    expect(noticeText(notice)).toBe(S.commandFailed);
    expect(noticeText(notice)).not.toBe(before);
    expect(JSON.stringify(events)).not.toContain('private rejection');
  });
});

describe('queue focus order', () => {
  it('tries the same item first, then surviving successors before predecessors', () => {
    expect(focusOrder(['job:x', 'group:x', 'job:a', 'job:b'], 'group:x')).toEqual(['group:x', 'job:a', 'job:b', 'job:x']);
    expect(focusOrder(['job:x', 'job:y', 'job:z'], 'job:z')).toEqual(['job:z', 'job:y', 'job:x']);
    expect(focusOrder([], 'job:z')).toEqual([]);
  });
});
