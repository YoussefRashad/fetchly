import { useEffect, useRef, useState } from 'react';
import type { ProbeResult } from '../../../shared/types';
import { isFocusLinkKey } from '../frame';
import { S } from '../strings';

interface Props {
  onProbed(url: string, probe: ProbeResult): void;
  /** False while a dialog is open: Ctrl+L then does nothing. */
  shortcutEnabled: boolean;
}

export function UrlBar({ onProbed, shortcutEnabled }: Props) {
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
    setError(null);
    const res = await window.fetchly.probe(value);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setUrl('');
    onProbed(value, res.value);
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
