import type { Lang } from '../shared/i18n';
import type { Snapshot } from '../shared/types';
import { ACTIVE } from './jobs/state';
import type { Finished } from './jobs/queue';
import { shellStrings } from './shellStrings';

/** The notice names a few files. The rest is a number. */
const SHOWN_PARTIALS = 3;

/** Combine recovery messages once, in the language active when the window asks. */
export function startupNotice(
  lang: () => Lang,
  jobsAside: string | null,
  pairingAside: string | null | undefined,
  downloadDir: string,
  oldPartials: Promise<readonly string[]> = Promise.resolve([]),
): () => Promise<string | null> {
  let consumed = false;
  return async () => {
    if (consumed) return null;
    consumed = true;
    const left = await oldPartials;
    const t = shellStrings(lang());
    const parts = [];
    if (jobsAside !== null) parts.push(t.corruptNotice(jobsAside));
    if (pairingAside !== undefined) parts.push(t.pairingNotice(pairingAside));
    if (left.length > 0) parts.push(t.startOverNotice(Math.max(0, left.length - SHOWN_PARTIALS), ...left.slice(0, SHOWN_PARTIALS)));
    if (!downloadDir) parts.push(t.downloadsNotice);
    return parts.length === 0 ? null : parts.join(' ');
  };
}

/** The notification shown when a download or a whole playlist has nothing left to do. */
export function finishedMessage(e: Finished, lang: Lang = 'en'): { title: string; body: string } {
  const t = shellStrings(lang);
  if (e.kind === 'job') {
    const title = e.failed > 0 ? t.jobFailed : e.skipped > 0 ? t.jobSkipped : t.jobFinished;
    return { title, body: t.subject(e.title) };
  }
  const parts = [t.subject(e.title)];
  if (e.failed > 0) parts.push(t.countFailed(e.failed));
  if (e.skipped > 0) parts.push(t.countSkipped(e.skipped));
  return { title: t.groupFinished, body: parts.join(' · ') };
}

export function trayTooltip(s: Snapshot, lang: Lang = 'en'): string {
  const t = shellStrings(lang);
  const active = s.jobs.filter((j) => ACTIVE.has(j.state)).length;
  return active === 0 ? t.tooltipIdle : t.tooltipActive(active);
}
