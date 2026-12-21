import { useEffect, useState, type CSSProperties } from 'react';
import type { BinName } from '../../../shared/types';
import { installFill, installPercent } from '../model/install';
import { S } from '../strings';
import { LogoMark } from './LogoMark';

interface Props {
  onInstalled(): void;
}

export function InstallScreen({ onInstalled }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Partial<Record<BinName, number>>>({});

  useEffect(() => window.fetchly.onInstallProgress((name, pct) => setProgress((p) => ({ ...p, [name]: pct }))), []);

  // Setup is sequential and skips existing components. Show only the current transfer's percentage.
  const active = S.installTools.find(([name]) => progress[name] !== undefined && installPercent(progress[name]) < 100);

  async function install() {
    setBusy(true);
    setError(null);
    setProgress({});
    let res;
    try {
      res = await window.fetchly.installBinaries();
    } catch {
      setError(S.installUnconfirmed);
      return;
    } finally {
      setBusy(false);
    }
    if (res.ok) onInstalled();
    else {
      const { code } = res;
      setError(code === 'installVerification' || code === 'installSpace' || code === 'installAccess' || code === 'installEngine'
        ? S.errors[code] : S.errors.installFailed);
    }
  }

  return (
    <main className="install">
      <div className="install-card">
        <LogoMark size={52} />
        <h1>{S.installTitle}</h1>
        <p className="note">{S.installBody}</p>
        <span className="sr-only" role="status">{busy ? (active?.[1] ?? S.installing) : ''}</span>
        {busy && active && (
          <div className="install-progress" key={active[0]}>
            <span>{active[1]}</span>
            <span className="pct" dir="ltr">{installPercent(progress[active[0]])}%</span>
            <span
              className="lane-track"
              role="progressbar"
              aria-label={S.installProgress(active[1])}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={installPercent(progress[active[0]])}
            >
              <i className="lane-fill" style={{ '--f': installFill(progress[active[0]]) } as CSSProperties} />
            </span>
          </div>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="primary" disabled={busy} onClick={() => void install()}>
          {busy ? S.installing : error ? S.retryInstall : S.install}
        </button>
      </div>
    </main>
  );
}
