import { useEffect, useRef, useState } from 'react';
import { installPercent } from './model/install';
import { applyUpdates, type UpdateOutcome, type UpdatePhase } from './model/updateFlow';

export type Updates = ReturnType<typeof useUpdates>;

/** Keep results through a drawer close and language preview, never through an app restart. */
export function useUpdates() {
  const running = useRef(false);
  const [busy, setBusy] = useState<UpdatePhase | null>(null);
  const [result, setResult] = useState<UpdateOutcome>();

  const [progress, setProgress] = useState<number>();
  useEffect(() => {
    if (busy !== 'updating') return;
    return window.fetchly.onInstallProgress((_, pct) => setProgress(installPercent(pct)));
  }, [busy]);

  async function run() {
    if (running.current) return;
    running.current = true;
    setProgress(undefined);
    try {
      setResult(await applyUpdates(window.fetchly, setBusy));
    } catch {
      setResult({ available: false, messages: ['unknown'] });
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  return { busy, result, progress, available: !!result?.available, run };
}
