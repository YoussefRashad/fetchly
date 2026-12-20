import { useEffect, useRef, useState } from 'react';
import type { ProbeResult, Result } from '../../../shared/types';
import { errorText } from '../errors';
import { isFocusLinkKey } from '../frame';
import type { PasteToken } from '../handoffModel';
import { editDraft, settleDraft, type UrlDraft } from '../model/urlDraft';
import { S } from '../strings';
import { Icon } from './Icon';

interface Props {
  draft: UrlDraft;
  setDraft(update: (current: UrlDraft) => UrlDraft): void;
  /**
   * The link was read; false = its dialog did not open (a browser hand-off came first, or a newer link started since),
   * so the link stays in the bar. `token` is the one onProbeStart gave this link.
   */
  onProbed(url: string, probe: ProbeResult, token: PasteToken): boolean;
  /** A link starts being read; the token names this read in its end and its result. */
  onProbeStart(): PasteToken;
  /** End the read and report whether it still owns any failure message. */
  onProbeEnd(token: PasteToken): boolean;
  /** False while a dialog is open: Ctrl+L then does nothing. */
  shortcutEnabled: boolean;
}

export function UrlBar({ draft, setDraft, onProbed, onProbeStart, onProbeEnd, shortcutEnabled }: Props) {
  const { text: url, revision, failure } = draft;
  const error = failure === null ? null : failure === 'rejected' ? S.commandFailed : errorText(failure);
  const [busy, setBusy] = useState(false);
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
    if (failure !== null) setDraft((current) => ({ ...current, failure: null }));
    let res: Result<ProbeResult> | null;
    let relevant: boolean;
    try {
      res = await window.fetchly.probe(value);
    } catch {
      res = null;
    } finally {
      setBusy(false);
      relevant = onProbeEnd(token);
    }
    if (res === null || !res.ok) {
      if (relevant) setDraft((current) => settleDraft(current, revision, res ?? 'rejected'));
      return;
    }
    // A newer edit protects the text, but only App can decide whether to open the dialog.
    if (onProbed(value, res.value, token)) setDraft((current) => settleDraft(current, revision, 'accepted'));
  }

  return (
    <header className="urlbar">
      <form onSubmit={(e) => void submit(e)}>
        <Icon name="link" size={19} />
        <input
          ref={input}
          type="text"
          dir="ltr"
          value={url}
          placeholder={S.urlPlaceholder}
          aria-label={S.urlPlaceholder}
          onChange={(e) => {
            const text = e.target.value;
            setDraft((current) => editDraft(current, text));
          }}
          aria-keyshortcuts="Control+L"
          autoFocus
          spellCheck={false}
        />
        {/* A key name, the same in both languages, so not a dictionary entry. */}
        <kbd aria-hidden="true">Ctrl+L</kbd>
        <button type="submit" className="primary" disabled={busy || url.trim() === ''}>
          <Icon name="plus" size={18} />{busy ? S.checking : S.add}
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
