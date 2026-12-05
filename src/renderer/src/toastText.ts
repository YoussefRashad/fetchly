import type { FinishedEvent } from './model/finished';
import { S } from './strings';

/** The toast's heading: the job's or the playlist's title. */
export function toastTitle(event: FinishedEvent): string {
  return event.kind === 'job' ? event.job.title : event.group.title;
}

/** The toast's words, as main's notification: the heading, then the failed and skipped counts when not zero. */
export function toastParts(event: FinishedEvent): string[] {
  if (event.kind === 'job') return [S.toast.jobDone];
  const parts = [S.toast.groupDone];
  if (event.failed > 0) parts.push(S.toast.failed(event.failed));
  if (event.skipped > 0) parts.push(S.toast.skipped(event.skipped));
  return parts;
}
