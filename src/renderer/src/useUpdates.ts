import { useRef, useState } from 'react';
import type { ErrorInfo, MaintenanceResult, PortableResult, UpdateReport } from '../../shared/types';

export type Updates = ReturnType<typeof useUpdates>;

/** Keep results through a drawer close and language preview, never through an app restart. */
export function useUpdates() {
  const running = useRef(false);
  const [busy, setBusy] = useState<'check' | 'save' | 'maintenance' | 'video' | null>(null);
  const [report, setReport] = useState<UpdateReport>();
  const [failure, setFailure] = useState(false);
  const [saved, setSaved] = useState<PortableResult>();
  const [maintenance, setMaintenance] = useState<MaintenanceResult>();
  const [video, setVideo] = useState<'updated' | 'unknown' | ErrorInfo>();
  const offered = report?.portable.state === 'available' && saved !== 'saved';
  const available = offered || report?.video === 'available';

  function videoStatus(status: UpdateReport['video']) {
    setReport(previous => previous && { ...previous, video: status });
  }

  async function run(action: NonNullable<typeof busy>) {
    if (running.current) return;
    running.current = true;
    setBusy(action);
    try {
      if (action !== 'save') {
        setMaintenance(undefined);
        setVideo(undefined);
      }
      if (action === 'check') {
        setFailure(false);
        setReport(undefined);
        setSaved(undefined);
        const result = await window.fetchly.checkUpdates();
        if (result.ok) setReport(result.value);
        else setFailure(true);
      } else if (action === 'save') {
        setSaved(undefined);
        const result = await window.fetchly.downloadPortable();
        setSaved(result.ok ? result.value : 'failed');
      } else if (action === 'video') {
        const result = await window.fetchly.updateYtDlp();
        if (!result.ok) setVideo(result);
        else if (result.value === 'unknown') {
          setVideo('unknown');
          videoStatus('unknown');
        } else {
          setVideo('updated');
          videoStatus('current');
        }
      } else {
        const result = await window.fetchly.updateComponents();
        const outcome = result.ok ? result.value : 'failed';
        setMaintenance(outcome);
        // One component may have been replaced before a later one failed.
        videoStatus(outcome === 'updated' ? 'current' : 'unknown');
      }
    } catch {
      if (action === 'check') setFailure(true);
      else if (action === 'save') setSaved('failed');
      else {
        if (action === 'video') setVideo('unknown');
        else setMaintenance('failed');
        videoStatus('unknown');
      }
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  return { busy, report, failure, saved, maintenance, video, offered, available, run };
}
