import { scheduleStatus } from '../shared/speedWindow';
import type { Settings } from '../shared/types';
import type { Queue } from './jobs/queue';

/** Windows wall time is authoritative, including after a sleep or time zone change. */
export function localMinute(now: Date): number {
  return now.getHours() * 60 + now.getMinutes();
}

/** Align each sample anew, never replaying elapsed minutes after a delayed callback. */
export function watchSchedule(refresh: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const arm = (): void => {
    const now = new Date();
    const delay = 60_000 - now.getSeconds() * 1000 - now.getMilliseconds();
    timer = setTimeout(() => {
      arm();
      refresh();
    }, delay);
  };
  arm();
  return () => clearTimeout(timer);
}

interface ResumeSource {
  on(event: 'resume', listener: () => void): void;
  removeListener(event: 'resume', listener: () => void): void;
}

/** The clock outlives individual queues and still drives status while tools are unavailable. */
export function createScheduleMonitor(
  settings: () => Settings,
  queue: () => Pick<Queue, 'refreshSchedule'> | null,
  pushStatus: () => void,
) {
  const status = () => {
    const current = settings();
    return {
      ...scheduleStatus(current, localMinute(new Date())),
      startMinute: current.startWindow?.startMinute ?? null,
    };
  };
  let last = status();
  const publish = (): void => {
    const next = status();
    if (next.active === last.active && next.effectiveKbps === last.effectiveKbps
      && next.startsAllowed === last.startsAllowed && next.startMinute === last.startMinute) return;
    last = next;
    try {
      pushStatus();
    } catch {
      // A disappearing window cannot turn a successful settings save into a failure.
    }
  };
  const refresh = (): void => {
    queue()?.refreshSchedule();
    publish();
  };
  return {
    status,
    publish,
    watch(power: ResumeSource): () => void {
      power.on('resume', refresh);
      const stop = watchSchedule(refresh);
      return () => {
        stop();
        power.removeListener('resume', refresh);
      };
    },
  };
}
