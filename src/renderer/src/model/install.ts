/** The install card's lanes (C5 6.2): a tool's download percent as a lane fill and as a progressbar value. */

/** The lane's fill, 0 to 1, from the percent as sent; 0 for a missing or non-finite value. */
export function installFill(pct: number | undefined): number {
  if (pct === undefined || !Number.isFinite(pct)) return 0;
  return Math.min(1, Math.max(0, pct / 100));
}

/** The lane's aria-valuenow: the percent clamped to 0..100 and floored; 0 for a missing or non-finite value. */
export function installPercent(pct: number | undefined): number {
  if (pct === undefined || !Number.isFinite(pct)) return 0;
  return Math.floor(Math.min(100, Math.max(0, pct)));
}
