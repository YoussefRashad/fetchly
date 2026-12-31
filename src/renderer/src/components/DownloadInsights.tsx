import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Snapshot } from '../../../shared/types';
import { formatBytes, formatSpeed } from '../format';
import { createSpeedHistory, queueInsights } from '../model/insights';
import { S } from '../strings';
import { useDialogFocus } from './useDialogFocus';
import { Icon } from './Icon';
import '../insights.css';

export function useDownloadInsights(snapshot: Snapshot) {
  const [history] = useState(createSpeedHistory);
  const totals = useMemo(() => queueInsights(snapshot.jobs), [snapshot.jobs]);
  const speed = totals.speed;
  const moving = speed > 0;
  // Observe bursts between ticks, including downloads that finish in under a second.
  useEffect(() => { history.record(Date.now(), speed); }, [history, speed]);
  const tick = useEffectEvent(() => history.record(Date.now(), speed));
  useEffect(() => {
    if (!moving && !history.read().peak) return;
    const timer = window.setInterval(() => {
      tick();
      if (!moving && !history.read().peak) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [history, moving]);
  return { ...totals, history };
}

interface Props {
  data: ReturnType<typeof useDownloadInsights>;
  onClose(): void;
}

const rate = (speed: number) => formatSpeed(speed) || '0 B/s';

function SpeedChart({ rates, peak }: { rates: number[]; peak: number }) {
  const t = S.insights;
  const trend = Array.from({ length: 6 }, (_, i) => rate(Math.max(...rates.slice(i * 10, i * 10 + 10))));
  return (
    <figure className="insights-chart">
      {peak > 0 ? (
        <div className="insights-bars" role="img" aria-label={t.trend + ' · ' + trend.join(' · ')}>
          {rates.map((speed, index) => (
            <span key={index} style={{ height: (100 * speed / peak) + '%' }} data-active={speed > 0 || undefined} />
          ))}
        </div>
      ) : <div className="insights-empty">{t.empty}</div>}
      <figcaption><span>{t.minute}</span><span>{t.now}</span></figcaption>
    </figure>
  );
}

export function DownloadInsights({ data, onClose }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const onKeyDown = useDialogFocus(root, onClose, ['.strip [data-control=insights]', '.urlbar input']);
  const heading = useId();
  const { history, speed, transferred, unreadable, storage, unknown } = data;
  const frame = useSyncExternalStore(history.subscribe, history.read);
  const t = S.insights;
  return (
    <div ref={root} className="backdrop insights-backdrop" role="dialog" aria-modal="true"
      aria-labelledby={heading} onKeyDown={onKeyDown}>
      <section className="dialog insights-dialog">
        <header>
          <h2 id={heading} tabIndex={-1}>{t.title}</h2>
          <button type="button" className="insights-close" aria-label={S.close} title={S.close} onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </header>
        <div className="insights-body" tabIndex={0}>
          <dl className="insights-rates">
            <div><dt>{S.globalSpeed}</dt><dd className="metric insights-live" dir="ltr">{rate(speed)}</dd></div>
            <div><dt>{t.peak}</dt><dd className="metric insights-peak" dir="ltr">{rate(frame.peak)}</dd></div>
          </dl>
          <SpeedChart {...frame} />
          <div className="insights-history">
            <p>{t.history}</p>
            <button type="button" className="insights-clear" onClick={() => history.clear(Date.now(), speed)}>{t.clear}</button>
          </div>
          <h3>{t.queue}</h3>
          <dl className="insights-totals">
            <div><dt>{t.transferred}</dt><dd className="metric insights-transferred" dir={transferred === null ? 'auto' : 'ltr'}>
              {transferred === null ? S.notKnown : formatBytes(transferred)}
            </dd></div>
            <div><dt>{t.storage}</dt><dd className="metric insights-storage" dir={storage === null ? 'auto' : 'ltr'}>
              {storage === null ? S.notKnown : formatBytes(storage)}
            </dd></div>
          </dl>
          {unreadable > 0 && transferred !== null && <p className="insights-partial">{t.partial(unreadable)}</p>}
          {unknown > 0 && <p className="insights-excluded">{t.excluded(unknown)}</p>}
          <p>{t.scope}</p>
        </div>
      </section>
    </div>
  );
}
