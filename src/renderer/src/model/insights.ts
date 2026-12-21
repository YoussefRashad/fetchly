import type { Job } from '../../../shared/types';
import { summary } from './summary';

// Every addition is nonnegative, so an unsafe sum can never become safe again.
function byteTotal(sum: number, count: number, missing: number): number | null {
  if (count > 0 && missing === count) return null;
  return Number.isSafeInteger(sum) ? sum : null;
}

/** Current queue meters only. Finished media's last stream is never its disk size. */
export function queueInsights(jobs: Job[]) {
  let transferred = 0, meters = 0, unreadable = 0;
  let storage = 0, finished = 0, unknown = 0;
  for (const job of jobs) {
    if (job.state === 'skipped') continue;
    meters++;
    if (Number.isSafeInteger(job.bytesDone) && job.bytesDone >= 0) transferred += job.bytesDone;
    else unreadable++;
    if (job.state !== 'done') continue;
    finished++;
    const bytes = job.kind === 'media' ? job.finalBytes : job.bytesTotal;
    if (bytes != null && Number.isSafeInteger(bytes) && bytes > 0) storage += bytes;
    else unknown++;
  }
  return {
    speed: summary(jobs).speed, unreadable, finished, unknown,
    transferred: byteTotal(transferred, meters, unreadable),
    storage: byteTotal(storage, finished, unknown),
  };
}

const seconds = 60;

/** Per-second peaks, oldest first. Only the open dialog subscribes to clock ticks. */
export function createSpeedHistory() {
  const listeners = new Set<() => void>();
  const empty = () => Array<number>(seconds).fill(0);
  let frame = { rates: empty(), peak: 0 };
  let last: number | null = null;
  function publish(rates: number[]) {
    frame = { rates, peak: Math.max(...rates) };
    for (const refresh of listeners) refresh();
  }
  return {
    read: () => frame,
    subscribe(refresh: () => void) {
      listeners.add(refresh);
      return () => { listeners.delete(refresh); };
    },
    record(now: number, speed: number) {
      const second = Math.floor(now / 1000);
      const elapsed = last === null || second < last ? seconds : Math.min(seconds, second - last);
      last = second;
      if (elapsed === 0 && speed <= (frame.rates.at(-1) ?? 0)) return;
      const rates = frame.rates.slice(elapsed).concat(Array<number>(elapsed).fill(0));
      rates[seconds - 1] = speed;
      publish(rates);
    },
    clear(now: number, speed: number) {
      last = Math.floor(now / 1000);
      const rates = empty();
      rates[seconds - 1] = speed;
      publish(rates);
    },
  };
}
