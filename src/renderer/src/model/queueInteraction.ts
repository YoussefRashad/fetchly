import type { Job } from '../../../shared/types';

export interface GroupImpact {
  total: number;
  matched: number;
  displayed: number;
  hiddenUnfinished: number;
  cleanupCandidates: number;
  hiddenCleanupCandidates: number;
  skipped: number;
  completed: number;
  eligible: number;
  interrupted: number;
}

/** Filter and collapse change what is displayed, never the scope of a playlist command. */
export function groupImpact(members: Job[], matches: Job[], expanded: boolean): GroupImpact {
  const displayed = new Set(expanded ? matches.map((job) => job.id) : []);
  const impact: GroupImpact = {
    total: members.length,
    matched: matches.length,
    displayed: displayed.size,
    hiddenUnfinished: 0,
    cleanupCandidates: 0,
    hiddenCleanupCandidates: 0,
    skipped: 0,
    completed: 0,
    eligible: 0,
    interrupted: 0,
  };
  for (const job of members) {
    // Group cancel removes these rows without asking the engine to discard a partial.
    if (job.state === 'done') {
      impact.completed += 1;
      continue;
    }
    if (job.state === 'skipped') {
      impact.skipped += 1;
      continue;
    }

    impact.cleanupCandidates += 1;
    if (!displayed.has(job.id)) {
      impact.hiddenCleanupCandidates += 1;
      if (job.state !== 'failed') impact.hiddenUnfinished += 1;
    }
    if (job.state === 'paused') {
      if (job.interrupted) impact.interrupted += 1;
      else impact.eligible += 1;
    }
  }
  return impact;
}
