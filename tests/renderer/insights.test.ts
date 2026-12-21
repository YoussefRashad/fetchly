import { describe, expect, it, vi } from 'vitest';
import { createSpeedHistory, queueInsights } from '../../src/renderer/src/model/insights';
import { makeJob } from '../helpers';

describe('queue insights', () => {
  it('counts each queue meter once, even across a group, without mixing finished sizes and stream progress', () => {
    const rows = [
      makeJob({ state: 'downloading', groupId: 'a', speed: 16, bytesDone: 40 }),
      makeJob({ state: 'downloading', groupId: 'a', speed: 8, bytesDone: 10 }),
      makeJob({ state: 'paused', speed: 48, bytesDone: 5 }),
      makeJob({ state: 'failed', bytesDone: 3 }),
      makeJob({ state: 'done', bytesDone: 2, bytesTotal: 2, finalBytes: 25 }),
      makeJob({ state: 'done', kind: 'file', bytesDone: 12, bytesTotal: 12 }),
      makeJob({ state: 'skipped', bytesDone: 888, speed: 122 }),
    ];
    expect(queueInsights(rows)).toEqual({
      speed: 24, transferred: 72, unreadable: 0, storage: 37, finished: 2, unknown: 0,
    });
  });

  it('excludes unknown output sizes, including unmeasured media and partial direct-file progress', () => {
    expect(queueInsights([
      makeJob({ state: 'done', bytesDone: 7, bytesTotal: 7 }),
      makeJob({ state: 'done', kind: 'file', bytesDone: 10, bytesTotal: null }),
      makeJob({ state: 'done', finalBytes: 0 }),
      makeJob({ state: 'paused', kind: 'file', bytesDone: 5, bytesTotal: 100 }),
    ])).toMatchObject({ transferred: 22, storage: null, finished: 3, unknown: 3 });
  });

  it('retains valid sizes when one size is missing and rejects corrupt readings', () => {
    expect(queueInsights([
      makeJob({ state: 'downloading', bytesDone: -4, speed: Infinity }),
      makeJob({ state: 'done', finalBytes: 12, bytesDone: NaN }),
      makeJob({ state: 'done', finalBytes: Number.MAX_SAFE_INTEGER + 1, bytesDone: Infinity }),
    ])).toEqual({ speed: 0, transferred: null, unreadable: 3, storage: 12, finished: 2, unknown: 1 });
  });

  it('distinguishes unreadable persisted meters from valid zero, skipped and mixed progress', () => {
    const unreadable = makeJob({ state: 'paused', bytesDone: Number.MAX_SAFE_INTEGER + 1 });
    const skipped = makeJob({ state: 'skipped', bytesDone: 123 });
    const zero = makeJob({ state: 'queued', bytesDone: 0 });
    expect(queueInsights([skipped])).toMatchObject({ transferred: 0, unreadable: 0 });
    expect(queueInsights([unreadable, skipped])).toMatchObject({ transferred: null, unreadable: 1 });
    expect(queueInsights([unreadable, zero])).toMatchObject({ transferred: 0, unreadable: 1 });
    expect(queueInsights([unreadable, makeJob({ bytesDone: 37 }), makeJob({ bytesDone: 1.5 })]))
      .toMatchObject({ transferred: 37, unreadable: 2 });
  });

  it('rejects unsafe sums independently while keeping the largest safe byte count', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const first = makeJob({ state: 'done', kind: 'file', bytesDone: max, bytesTotal: max });
    const second = makeJob({ state: 'done', bytesDone: 0, finalBytes: 1 });
    expect(queueInsights([first, second])).toMatchObject({ transferred: max, storage: null });
    expect(queueInsights([makeJob({ bytesDone: 1 }), first])).toMatchObject({ transferred: null, storage: max });
  });

  it('starts empty without a previous queue leaking into the next snapshot', () => {
    expect(queueInsights([])).toEqual({ speed: 0, transferred: 0, unreadable: 0, storage: 0, finished: 0, unknown: 0 });
  });
});

describe('local speed history', () => {
  it('keeps the per-second high even when a download pauses, without interpolating unobserved seconds', () => {
    const history = createSpeedHistory();
    history.record(1000, 32);
    history.record(1200, 40);
    history.record(1400, 0);
    history.record(4000, 22);
    expect(history.read().rates.slice(-4)).toEqual([40, 0, 0, 22]);
    expect(history.read().peak).toBe(40);
  });

  it('bounds retention to the latest 60 one-second buckets even during bursts and long suspensions', () => {
    const history = createSpeedHistory();
    for (let ms = 0; ms < 70_000; ms += 100) history.record(ms, 70_000 - ms);
    expect(history.read().rates).toHaveLength(60);
    expect(history.read().peak).toBe(60_000);
    history.record(129_000, 0);
    expect(history.read().peak).toBe(0);
    expect(history.read().rates.every(n => n === 0)).toBe(true);
  });

  it('drops future readings when the clock moves backwards', () => {
    const history = createSpeedHistory();
    history.record(5000, 500);
    history.record(4000, 90);
    expect(history.read().peak).toBe(90);
  });

  it('can restart at the live speed without keeping a higher peak from the same second', () => {
    const history = createSpeedHistory();
    history.record(1250, 55);
    history.clear(1270, 15);
    expect(history.read().peak).toBe(15);
    expect(history.read().rates.slice(-2)).toEqual([0, 15]);
  });

  it('notifies only attached views and clears old readings without stopping future collection', () => {
    const history = createSpeedHistory();
    const refresh = vi.fn();
    const unsubscribe = history.subscribe(refresh);
    history.record(1000, 100);
    history.clear(1050, 0);
    expect(history.read().peak).toBe(0);
    expect(refresh).toHaveBeenCalledTimes(2);
    unsubscribe();
    history.record(1100, 20);
    expect(history.read().peak).toBe(20);
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
