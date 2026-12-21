import { useEffect, useState, type CSSProperties } from 'react';
import type { BinName } from '../../../shared/types';
import { errorText } from '../errors';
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

  async function install() {
    setBusy(true);
    setError(null);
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
    else setError(errorText(res));
  }

  return (
    <main className="install">
      <div className="install-card">
        <LogoMark size={40} />
        <h1>{S.installTitle}</h1>
        <p>{S.installBody}</p>
        <ul>
          {S.installTools.map(([name, what]) => (
            <li key={name}>
              <span>
                <strong>{name}</strong> — {what}
              </span>
              {/* Drawn once this tool has reported progress, so no indeterminate bar shows before Install. */}
              {progress[name] !== undefined && (
                <>
                  <span
                    className="lane-track"
                    role="progressbar"
                    aria-label={S.installProgress(name)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={installPercent(progress[name])}
                  >
                    <i className="lane-fill" style={{ '--f': installFill(progress[name]) } as CSSProperties} />
                  </span>
                  <span className="pct"> {progress[name]}%</span>
                </>
              )}
            </li>
          ))}
        </ul>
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
