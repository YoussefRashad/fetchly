import { expect, vi } from 'vitest';
import type { Engine } from '../../src/main/engines/engine';
import { composeExtras, noSignIn } from '../../src/main/extras';
import { Queue, type QueueDeps } from '../../src/main/jobs/queue';
import { Store } from '../../src/main/jobs/store';
import type { Job } from '../../src/shared/types';
import { makeSettings } from '../helpers';

/** Runs a stored job through the real queue, with an in-memory save and the engine under test. */
export function engineQueue(dir: string, job: Job, engines: Partial<Pick<QueueDeps, 'media' | 'file'>>) {
  const store = new Store(dir, dir);
  const saveSnapshot = vi.spyOn(store, 'saveSnapshot').mockImplementation(() => undefined);
  const unused = {
    on: vi.fn(), start: vi.fn(), stop: vi.fn(), discard: vi.fn(), setRateLimit: vi.fn(),
  };
  const mark = vi.fn();
  const queue = new Queue({
    store, media: unused, file: unused, ...engines, initial: { jobs: [job], groups: [] },
    straysCleared: true, settings: makeSettings(), extrasFor: composeExtras(noSignIn), markDownloaded: mark,
  });
  return { queue, mark, saveSnapshot };
}

/** The first unconfirmed stop keeps the row. A later confirmed stop may remove it without touching its folder. */
export async function cancelUnfixed(dir: string, job: Job, engine: Engine, engines: Partial<Pick<QueueDeps, 'media' | 'file'>>) {
  const { queue } = engineQueue(dir, job, engines);
  const folder = job.dir;
  const read = vi.fn(() => folder);
  Object.defineProperty(job, 'dir', { configurable: true, get: read });
  const stop = vi.spyOn(engine, 'stop').mockRejectedValueOnce(new Error('unconfirmed'));
  expect(await queue.job(job.id, 'cancel')).toMatchObject({ ok: false, code: 'cancelNotConfirmed' });
  expect(queue.snapshot().jobs.map(j => j.id)).toEqual([job.id]);
  expect(read).not.toHaveBeenCalled();

  let confirm!: () => void;
  const pending = new Promise<void>(resolve => { confirm = resolve; });
  stop.mockReturnValueOnce(pending);
  const cancelled = queue.job(job.id, 'cancel');
  await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(2));
  expect(read).not.toHaveBeenCalled();
  confirm();
  expect(await cancelled).toEqual({ ok: true, value: null });
  expect(queue.snapshot().jobs).toEqual([]);
}
