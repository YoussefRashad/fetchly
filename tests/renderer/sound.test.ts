import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canApply } from '../../src/main/jobs/state';
import { SoundSession, type SoundSink } from '../../src/renderer/src/model/sound';
import { receiveStep } from '../../src/renderer/src/model/toasts';
import type { CommandEvent } from '../../src/renderer/src/queueCommand';
import type { JobState, Snapshot } from '../../src/shared/types';
import { makeJob } from '../helpers';

const group = { id: 'g', title: 'Playlist', dir: '', url: '', createdAt: 1 };
const list = (...states: JobState[]): Snapshot => ({
  groups: [group],
  jobs: states.map((state, i) => makeJob({ state, id: String(i), groupId: group.id })),
});
const lone = (state: JobState, id = '0'): Snapshot => ({ groups: [], jobs: [makeJob({ id, state, groupId: null })] });
const running = lone('downloading');
const done = lone('done');
const paused = lone('paused');
const pause = { id: '0', kind: 'job', verb: 'pause', jobIds: ['0'] } as const;
const resume = { ...pause, verb: 'resume' } as const;
const groupPause = { kind: 'group', id: 'g', jobIds: ['0', '1'], verb: 'pause' } as const;
// A snapshot may skip queued or probing after Resume. Keep this policy separate from Pause.
const resumeTargets = {
  queued: true, probing: true, downloading: true, paused: false,
  merging: false, done: false, failed: false, skipped: false,
} satisfies Record<JobState, boolean>;
const states = Object.keys(resumeTargets) as JobState[];
const tick = (ms = 500) => vi.advanceTimersByTimeAsync(ms);

function setup(now = () => performance.now()) {
  const sink = {
    resume: vi.fn<SoundSink['resume']>(async () => {}),
    play: vi.fn<SoundSink['play']>(),
    stop: vi.fn(),
    dispose: vi.fn(),
  };
  const active = vi.fn(() => true);
  const status = vi.fn();
  const sound = new SoundSession(sink, active, (delay, run) => {
    const id = setTimeout(run, delay);
    return () => clearTimeout(id);
  }, status, now);
  function receive(prev = running, next = done, marks = new Set<string>()) {
    const { events } = receiveStep(prev, next, marks);
    sound.receive(prev, next, events);
    return events;
  }
  function command(command: CommandEvent['command'], phase: CommandEvent['phase'] = 'sent') {
    sound.command({ command, phase });
  }
  return { sound, sink, active, status, receive, command };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('completion cues use the already filtered visual events', () => {
  it('starts silent, never sounds existing jobs, coalesces 20 finishes and ignores repeated snapshots', async () => {
    const { sound, sink, receive } = setup();
    receive();
    await tick();
    expect(sink.resume).not.toHaveBeenCalled();
    await sound.toggle();
    receive(list(), done);
    await tick();
    expect(sink.play).not.toHaveBeenCalled();
    for (let i = 0; i < 20; i++) {
      receive(lone('merging', String(i)), lone('done', String(i)));
      await tick(20);
    }
    expect(sink.play).not.toHaveBeenCalled();
    await tick(100);
    expect(sink.play.mock.calls).toEqual([['finish']]);
    receive(done, done);
    await tick();
    expect(sink.play).toHaveBeenCalledTimes(1);
  });

  it.each([
    { before: list('done', 'paused'), after: list('done'), count: 0 },
    { before: list('done', 'downloading'), after: list('done', 'skipped'), count: 0 },
    { before: list('done', 'downloading'), after: list('done', 'failed'), count: 0 },
    { before: list('failed', 'downloading'), after: list('failed', 'done'), count: 0 },
    { before: list('skipped', 'downloading'), after: list('skipped', 'done'), count: 1 },
  ])('requires a fresh done member and no failures, case %#', async ({ before, after, count }) => {
    const { sound, receive, sink } = setup();
    await sound.toggle();
    expect(receive(before, after)).toHaveLength(1);
    await tick();
    expect(sink.play).toHaveBeenCalledTimes(count);
  });

  it('ignores suppressed groups, replaced members and jobs moving between groups', async () => {
    const { sound, receive, sink } = setup();
    await sound.toggle();
    const prev = list('done', 'downloading');
    const next = list('done', 'done');
    expect(receive(prev, next, new Set(['g']))).toHaveLength(0);
    next.jobs[1]!.id = 'other';
    expect(receive(prev, next)).toHaveLength(1);
    prev.jobs.push(makeJob({ id: 'other', groupId: 'other-group', state: 'downloading' }));
    expect(receive(prev, next)).toHaveLength(1);
    await tick();
    expect(sink.play).not.toHaveBeenCalled();
  });
});

describe('local commands', () => {
  it.each(states)('matches queue Pause eligibility from %s', async state => {
    const { sound, command, receive, sink } = setup();
    await sound.toggle();
    const before = lone(state);
    command(pause);
    command(pause, 'accepted');
    receive(before, paused);
    await tick();
    expect(sink.play.mock.calls).toEqual(canApply(before.jobs[0]!, 'pause') ? [['pause']] : []);
  });

  it.each(states)('accepts only expected Resume targets from paused to %s', async state => {
    const { sound, command, receive, sink } = setup();
    await sound.toggle();
    command(resume);
    command(resume, 'accepted');
    receive(paused, lone(state));
    await tick(0);
    expect(sink.play.mock.calls).toEqual(resumeTargets[state] ? [['resume']] : []);
  });

  it('keeps a playlist Pause while another failed member retries before the stop settles', async () => {
    const { sound, command, receive, sink } = setup();
    await sound.toggle();
    const retry = { ...pause, id: '1', jobIds: ['1'], verb: 'retry' } as const;
    command(groupPause);
    command(retry);
    command(retry, 'accepted');
    receive(list('downloading', 'failed'), list('downloading', 'queued'));
    receive(list('downloading', 'queued'), list('paused', 'queued'));
    command(groupPause, 'accepted');
    await tick();
    expect(sink.play.mock.calls).toEqual([['pause']]);
  });

  it('withdraws only the superseded observation while audio resumes', async () => {
    const { sound, command, receive, sink } = setup();
    await sound.toggle();
    command(groupPause);
    command(groupPause, 'accepted');
    receive(list('downloading', 'downloading'), list('paused', 'downloading'));
    command(resume);
    await tick();
    expect(sink.play).not.toHaveBeenCalled();
    receive(list('paused', 'downloading'), list('paused', 'paused'));
    await tick();
    expect(sink.play.mock.calls).toEqual([['pause']]);
  });

  it.each(['openFile', 'openFolder'] as const)('does not supersede a pending cue on %s', async verb => {
    const { sound, command, receive, sink } = setup();
    await sound.toggle();
    command(pause);
    receive(running, paused);
    command({ ...pause, verb });
    command(pause, 'accepted');
    await tick();
    expect(sink.play.mock.calls).toEqual([['pause']]);
  });

  it.each([4000, 10_000])('counts %i ms spent preparing a playlist against the cue deadline', async elapsed => {
    let now = 100;
    const { sound, command, receive, sink } = setup(() => now);
    await sound.toggle();
    const slow = {
      ...groupPause,
      get jobIds() {
        now = 100 + elapsed;
        return groupPause.jobIds;
      },
    };
    command(slow);
    now = 10_100;
    command(slow, 'accepted');
    receive(list('downloading', 'downloading'), list('paused', 'paused'));
    await tick(0);
    expect(sink.play).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('releases an unconfirmed intent when the remaining preparation budget runs out', async () => {
    let now = 0;
    const { sound, command } = setup(() => now);
    await sound.toggle();
    command({
      ...groupPause,
      get jobIds() {
        now = 4000;
        return groupPause.jobIds;
      },
    });
    await tick(5999);
    expect(vi.getTimerCount()).toBe(1);
    await tick(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['IPC', 'snapshot', 'audio'])('expires before late %s even if the timer is delayed', async late => {
    let now = 123;
    const { sound, command, receive, sink } = setup(() => now);
    await sound.toggle();
    command(pause);
    if (late !== 'IPC') command(pause, 'accepted');
    if (late !== 'snapshot') receive(running, paused);
    now += 10_000;
    if (late === 'IPC') command(pause, 'accepted');
    if (late === 'snapshot') receive(running, paused);
    await tick(0);
    expect(sink.play).not.toHaveBeenCalled();
    expect(sink.resume).toHaveBeenCalledTimes(late === 'audio' ? 2 : 1);
  });

  it.each([true, false])('waits for both sources and plays once, IPC first = %s', async first => {
    const { sound, receive, command, sink } = setup();
    await sound.toggle();
    command(pause);
    if (first) command(pause, 'accepted');
    else receive(running, paused);
    await tick();
    expect(sink.play).not.toHaveBeenCalled();
    if (first) receive(running, paused);
    else command(pause, 'accepted');
    receive(paused, paused);
    await tick();
    command(pause, 'accepted');
    receive(running, paused);
    await tick();
    expect(sink.play.mock.calls).toEqual([['pause']]);
  });

  it.each(['queued', 'probing', 'downloading'] as const)('hears resume to %s for an eligible group member', async state => {
    const { sound, command, receive, sink } = setup();
    const mixed = { kind: 'group', id: 'g', jobIds: ['0', '1', '2'], verb: 'resume' } as const;
    const before = list('paused', 'paused', 'paused');
    const after = list('paused', state, state);
    before.jobs[0]!.interrupted = after.jobs[0]!.interrupted = true;
    await sound.toggle();
    command(mixed);
    command(mixed, 'accepted');
    receive(before, after);
    await tick();
    expect(sink.play.mock.calls).toEqual([['resume']]);
  });

  it.each(['failed', 'unchanged', 'interrupted', 'other id', 'removed', 'superseded', 'expired', 'IPC failure'])(
    'drops resume on %s', async reason => {
      const { sound, command, receive, sink } = setup();
      await sound.toggle();
      command(resume);
      if (reason === 'expired') await tick(30_000);
      if (reason === 'removed') receive(paused, list());
      if (reason === 'superseded') command({ ...resume });
      if (reason === 'failed') receive(paused, lone('failed'));
      const before = lone('paused', reason === 'other id' ? '1' : '0');
      if (reason === 'interrupted') before.jobs[0]!.interrupted = true;
      receive(before, lone(reason === 'unchanged' ? 'paused' : 'downloading', before.jobs[0]!.id));
      command(resume, reason === 'IPC failure' ? 'failed' : 'accepted');
      await tick();
      expect(sink.play).not.toHaveBeenCalled();
    },
  );

  it('drops blocked pause, remote actions and immediate startup failures before acceptance', async () => {
    const { sound, command, receive, sink } = setup();
    await sound.toggle();
    command(pause);
    receive(running, paused);
    command(pause, 'failed');
    receive(paused, running);
    command(resume);
    receive(paused, lone('queued'));
    receive(lone('queued'), lone('failed'));
    command(resume, 'accepted');
    await tick();
    expect(sink.play).not.toHaveBeenCalled();
  });

  it('withdraws a mixed-group cue when the only resumed member fails during async audio resume', async () => {
    const { command, sound, receive, sink } = setup();
    const mixed = { kind: 'group', id: 'g', jobIds: ['0', '1'], verb: 'resume' } as const;
    await sound.toggle();
    command(mixed);
    command(mixed, 'accepted');
    receive(list('paused', 'paused'), list('queued', 'paused'));
    receive(list('queued', 'paused'), list('failed', 'paused'));
    await tick();
    expect(sink.play).not.toHaveBeenCalled();
    receive(list('failed', 'paused'), list('failed', 'downloading'));
    await tick();
    expect(sink.play.mock.calls).toEqual([['resume']]);
  });
});

describe('foreground, gesture and lifetime', () => {
  it('invalidates pending gesture unlock on blur, even when a new unlock succeeds first', async () => {
    const { sound, status, sink, receive } = setup();
    let reject!: () => void;
    sink.resume.mockReturnValueOnce(new Promise<void>((_, r) => { reject = r; }));
    const pending = sound.toggle();
    sound.background();
    expect(status).toHaveBeenLastCalledWith(false, false);
    await sound.toggle();
    reject();
    await pending;
    expect(status).toHaveBeenLastCalledWith(true, false);
    receive();
    await tick();
    expect(sink.play.mock.calls).toEqual([['finish']]);
  });

  it('rejects a failed unlock, with a retry on a fresh gesture', async () => {
    const { sound, sink, status, receive } = setup();
    sink.resume.mockRejectedValueOnce(new Error());
    await sound.toggle();
    expect(status).toHaveBeenLastCalledWith(false, true);
    receive();
    await tick();
    expect(sink.play).not.toHaveBeenCalled();
    await sound.toggle();
    expect(status).toHaveBeenLastCalledWith(true, false);
    receive();
    await tick();
    expect(sink.play).toHaveBeenCalledTimes(1);
  });

  it('ignores background receipt, pending bursts on blur and focus lost just before playback', async () => {
    const { sound, sink, active, receive } = setup();
    await sound.toggle();
    active.mockReturnValue(false);
    receive();
    active.mockReturnValue(true);
    await tick();
    receive();
    sound.background();
    await tick();
    receive();
    active.mockReturnValue(false);
    await tick();
    active.mockReturnValue(true);
    receive(done, done);
    await tick();
    expect(sink.play).not.toHaveBeenCalled();
    receive();
    await tick();
    expect(sink.play).toHaveBeenCalledTimes(1);
  });

  it.each(['blur', 'mute', 'dispose', 'lost focus'])('discards an asynchronous resume on %s', async reason => {
    const { sound, sink, active, receive } = setup();
    await sound.toggle();
    let resolve!: () => void;
    sink.resume.mockReturnValueOnce(new Promise<void>(r => { resolve = r; }));
    receive();
    await tick();
    expect(sink.resume).toHaveBeenCalledTimes(2);
    if (reason === 'blur') sound.background();
    if (reason === 'mute') await sound.toggle();
    if (reason === 'dispose') sound.dispose();
    if (reason === 'lost focus') active.mockReturnValue(false);
    resolve();
    await tick();
    expect(sink.play).not.toHaveBeenCalled();
    if (reason === 'dispose') expect(sink.dispose).toHaveBeenCalledOnce();
  });

  it('stops active nodes and abandons command intents and pending finishes on mute', async () => {
    const { sound, sink, command, receive } = setup();
    await sound.toggle();
    receive();
    await tick();
    command(pause);
    command(pause, 'accepted');
    receive();
    await sound.toggle();
    expect(sink.stop).toHaveBeenCalledOnce();
    await sound.toggle();
    receive(running, paused);
    await tick();
    expect(sink.play).toHaveBeenCalledTimes(1);
  });

  it.each(['throw', 'reject'])('preserves one visual finish without replay on sink %s', async mode => {
    const { sound, receive, sink, status } = setup();
    await sound.toggle();
    sink.play.mockImplementationOnce(() => {
      if (mode === 'reject') return Promise.reject(new Error());
      throw new Error();
    });
    expect(receive()).toHaveLength(1);
    expect(sink.play).not.toHaveBeenCalled();
    await tick();
    expect(status).toHaveBeenLastCalledWith(false, true);
    await sound.toggle();
    expect(receive(done, done)).toHaveLength(0);
    await tick();
    expect(sink.play).toHaveBeenCalledTimes(1);
  });
});
