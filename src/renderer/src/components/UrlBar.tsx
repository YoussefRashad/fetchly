import { useState } from 'react';
import type { ProbeResult } from '../../../shared/types';
import { errorText } from '../errors';
import type { PasteToken } from '../handoffModel';
import { S } from '../strings';

interface Props {
  /**
   * The link was read; false = its dialog did not open (a browser hand-off came first, or a newer link started since),
   * so the link stays in the bar. `token` is the one onProbeStart gave this link.
   */
  onProbed(url: string, probe: ProbeResult, token: PasteToken): boolean;
  /** A link starts being read; the token names this read in its end and its result. */
  onProbeStart(): PasteToken;
  /** The read with this token is no longer running (resolved or failed). */
  onProbeEnd(token: PasteToken): void;
  onOpenSettings(): void;
}

export function UrlBar({ onProbed, onProbeStart, onProbeEnd, onOpenSettings }: Props) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: { preventDefault(): void }) {
    e.preventDefault();
    const value = url.trim();
    if (busy || value === '') return;
    setBusy(true);
    // Kept by this call: a remount (a language change) may run a newer submit() before this one resolves.
    const token = onProbeStart();
    setError(null);
    const res = await window.fetchly.probe(value);
    setBusy(false);
    onProbeEnd(token);
    if (!res.ok) return setError(errorText(res));
    // Cleared only once the dialog opened; a dropped result keeps the link.
    if (onProbed(value, res.value, token)) setUrl('');
  }

  return (
    <header className="urlbar">
      <form onSubmit={(e) => void submit(e)}>
        <input
          type="text"
          dir="ltr"
          value={url}
          placeholder={S.urlPlaceholder}
          aria-label={S.urlPlaceholder}
          onChange={(e) => {
            setUrl(e.target.value);
            setError(null);
          }}
          autoFocus
          spellCheck={false}
        />
        <button type="submit" className="primary" disabled={busy || url.trim() === ''}>
          {busy ? S.checking : S.add}
        </button>
        <button type="button" onClick={onOpenSettings} aria-label={S.settings} title={S.settings}>
          ⚙
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </header>
  );
}
