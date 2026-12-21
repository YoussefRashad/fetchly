import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createScheduleMonitor, localMinute, watchSchedule } from '../src/main/schedule';
import { effectiveCap, inWindow, scheduleStatus } from '../src/shared/speedWindow';
import { makeSettings } from './helpers';

const hours = { startMinute: 540, endMinute: 1020, capKbps: 2048 };

describe('local minute clock', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('fires at the next minute, samples a new local zone, and disposes its one timer', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 12, 8, 59, 59, 900));
    const samples: number[] = [];
    const stop = watchSchedule(() => samples.push(localMinute(new Date())));
    vi.advanceTimersByTime(99);
    expect(samples).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(samples).toEqual([540]);
    const instant = new Date();
    vi.spyOn(Date.prototype, 'getHours').mockReturnValue(10);
    expect(localMinute(instant)).toBe(600);
    vi.advanceTimersByTime(60_000);
    expect(samples).toEqual([540, 601]);
    expect(vi.getTimerCount()).toBe(1);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the current engine on wake, publishes only policy changes, and stops on quit', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 12, 8, 59));
    const power = new EventEmitter();
    const first = { refreshSchedule: vi.fn() };
    const replacement = { refreshSchedule: vi.fn() };
    let queue: typeof first | null = null;
    let settings = makeSettings({ speedWindow: hours });
    const push = vi.fn();
    const monitor = createScheduleMonitor(() => settings, () => queue, push);
    const stop = monitor.watch(power);
    power.emit('resume');
    queue = first;
    vi.setSystemTime(new Date(2026, 0, 12, 9, 1));
    power.emit('resume');
    power.emit('resume');
    expect(first.refreshSchedule).toHaveBeenCalledTimes(2);
    expect(push).toHaveBeenCalledTimes(1);
    expect(monitor.status()).toEqual({ active: true, effectiveKbps: 2048, startsAllowed: true, startMinute: null });
    queue = replacement;
    settings = makeSettings({ speedLimitKbps: 512, startWindow: { startMinute: 1320, endMinute: 360 } });
    monitor.publish();
    expect(push).toHaveBeenCalledTimes(2);
    expect(monitor.status()).toEqual({ active: false, effectiveKbps: 512, startsAllowed: false, startMinute: 1320 });
    settings = { ...settings, startWindow: { startMinute: 1380, endMinute: 360 } };
    monitor.publish();
    expect(push).toHaveBeenCalledTimes(3);
    expect(monitor.status().startMinute).toBe(1380);
    settings = { ...settings, startWindow: { startMinute: 1380, endMinute: 300 } };
    monitor.publish();
    expect(push).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(60000);
    expect(replacement.refreshSchedule).toHaveBeenCalledTimes(1);
    expect(first.refreshSchedule).toHaveBeenCalledTimes(2);
    stop();
    power.emit('resume');
    vi.advanceTimersByTime(60000);
    expect(replacement.refreshSchedule).toHaveBeenCalledTimes(1);
    expect(power.listenerCount('resume')).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('daily local time windows', () => {
  it('reports starts independently of the active speed policy, including a repeated hour', () => {
    const settings = { speedLimitKbps: 0, speedWindow: hours, startWindow: { startMinute: 60, endMinute: 90 } };
    expect([60, 119, 60, 90, 540].map(m => scheduleStatus(settings, m).startsAllowed))
      .toEqual([true, false, true, false, false]);
  });

  it('includes the start and excludes the end for daytime and overnight limits', () => {
    expect([539, 540, 1019, 1020].map(m => effectiveCap(0, hours, m))).toEqual([0, 2048, 2048, 0]);
    const night = { startMinute: 1320, endMinute: 360 };
    expect([1319, 1320, 1439, 0, 359, 360].map(m => inWindow(night, m)))
      .toEqual([false, true, true, true, true, false]);
  });

  it('keeps a tighter base limit, and reports the active policy separately', () => {
    expect(effectiveCap(512, hours, 600)).toBe(512);
    expect(effectiveCap(4096, null, 600)).toBe(4096);
    const settings = { speedLimitKbps: 512, speedWindow: hours, startWindow: null };
    expect(scheduleStatus(settings, 600)).toEqual({ active: true, effectiveKbps: 512, startsAllowed: true });
    expect(scheduleStatus(settings, 1020)).toEqual({ active: false, effectiveKbps: 512, startsAllowed: true });
  });
});
