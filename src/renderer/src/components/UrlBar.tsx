import { useEffect, useRef, useState } from 'react';
import type { ProbeResult } from '../../../shared/types';
import { errorText } from '../errors';
import { isFocusLinkKey } from '../frame';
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
  /** False while a dialog is open: Ctrl+L then does nothing. */
  shortcutEnabled: boolean;
}

export function UrlBar({ onProbed, onProbeStart, onProbeEnd, shortcutEnabled }: Props) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  // Ctrl+L focuses and selects the link field from anywhere in the window.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!shortcutEnabled || e.defaultPrevented || !isFocusLinkKey(e)) return;
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcutEnabled]);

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
          ref={input}
          type="text"
          dir="ltr"
          value={url}
          placeholder={S.urlPlaceholder}
          aria-label={S.urlPlaceholder}
          onChange={(e) => {
            setUrl(e.target.value);
            setError(null);
          }}
          aria-keyshortcuts="Control+L"
          autoFocus
          spellCheck={false}
        />
        {/* A key name, the same in both languages, so not a dictionary entry. */}
        <kbd aria-hidden="true">Ctrl+L</kbd>
        <button type="submit" className="primary" disabled={busy || url.trim() === ''}>
          {busy ? S.checking : S.add}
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
