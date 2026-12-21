import { useEffect, useRef, useState } from 'react';
import { videoId } from '../../../shared/youtube';
import type { ProbeResult, Quality, Result } from '../../../shared/types';
import { errorText } from '../errors';
import { isFocusLinkKey } from '../frame';
import type { PasteToken } from '../handoffModel';
import { editDraft, settleDraft, type UrlDraft } from '../model/urlDraft';
import { pasteKey } from '../model/smartPaste';
import { S } from '../strings';
import type { Inspection } from '../usePasteBatch';
import { ProbePreview } from './ProbePreview';
import { SavedPlaylists, SyncNotice, savedPlaylists } from './PlaylistSync';
import { Icon } from './Icon';

interface Props {
  defaultQuality: Quality;
  draft: UrlDraft;
  setDraft(update: (current: UrlDraft) => UrlDraft): void;
  /**
   * The link was read; false = its dialog did not open (a browser hand-off came first, or a newer link started since),
   * so the link stays in the bar. `token` is the one onProbeStart gave this link.
   */
  onProbed(url: string, probe: ProbeResult, token: PasteToken, quality?: Quality): boolean;
  /** A link starts being read; the token names this read in its end and its result. */
  onProbeStart(): PasteToken;
  /** End the read and report whether it still owns any failure message. */
  onProbeEnd(token: PasteToken): boolean;
  /** False while a dialog is open: Ctrl+L then does nothing. */
  shortcutEnabled: boolean;
  reviewRevision: number;
  onReview(text: string): void;
  resumeReview?: () => void;
  inspectQueue?: () => void;
  pasteIssue?: 'limit' | 'empty';
  uncertainUrl?: string;
  held: ReadonlySet<string>;
  inspection?: { state: Inspection; line: number };
  single?: {
    inspection: Inspection;
    inspect(): void;
    retry(): void;
    skip(): void;
  };
}

function InspectionNotice({ subject, state, inspect, retry, skip }: {
  subject: string;
  state: Inspection;
  inspect(): void;
  retry?: () => void;
  skip?: () => void;
}) {
  const t = S.paste;
  const checked = state === 'checked';
  const action = checked ? t.confirmRetry : state === 'reading' ? t.inspecting : t.inspect;
  return (
    <p role="alert" className="paste-warning">
      <span><strong>{subject}</strong> · {state === 'failed' ? t.inspectFailed : t.warning}</span>
      <button type="button" data-paste={checked ? 'retry' : 'inspect'} aria-label={action + ' — ' + subject}
        disabled={checked ? !retry : state === 'reading'} onClick={checked ? retry : inspect}>
        {action}
      </button>
      {skip && <button type="button" data-paste="skip" aria-label={t.skip + ' — ' + subject} onClick={skip}>{t.skip}</button>}
    </p>
  );
}

export function UrlBar({ defaultQuality, draft, setDraft, onProbed, onProbeStart, onProbeEnd, shortcutEnabled,
  reviewRevision, onReview, resumeReview, inspectQueue, pasteIssue, uncertainUrl, held, inspection, single }: Props) {
  const { text: url, revision, failure } = draft;
  const error = failure === null ? null : failure === 'rejected' ? S.commandFailed : errorText(failure);
  type Check = { token: PasteToken; revision: number; video: boolean };
  const running = useRef<Check | null>(null);
  const preference = useRef<Quality | undefined>(undefined);
  const [started, setStarted] = useState<Check | null>(null);
  const busy = started?.revision === reviewRevision;
  function isBlocked(value: string) {
    const key = pasteKey(value);
    return held.has(key) || (uncertainUrl !== undefined && pasteKey(uncertainUrl) === key);
  }
  const blocked = isBlocked(url.trim());
  const [syncFailed, setSyncFailed] = useState(false);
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

  async function submit(saved?: string) {
    const value = saved ?? url.trim();
    if (!shortcutEnabled || busy || isBlocked(value) || running.current?.revision === reviewRevision || value === '') return;
    setSyncFailed(false);
    // A cancelled probe can still settle after a newer submit.
    const token = onProbeStart();
    const owner = { token, revision: reviewRevision, video: videoId(value) !== null };
    preference.current = undefined;
    running.current = owner;
    setStarted(owner);
    if (!saved && failure !== null) setDraft((current) => ({ ...current, failure: null }));
    let res: Result<ProbeResult> | null;
    let relevant: boolean;
    try {
      res = await window.fetchly.probe(value, token);
    } catch {
      res = null;
    } finally {
      const current = running.current === owner;
      if (current) {
        running.current = null;
        setStarted(null);
      }
      relevant = current && onProbeEnd(token);
    }
    if (!relevant) return;
    if (saved && (!res?.ok || res.value.kind !== 'playlist')) {
      setSyncFailed(true);
      return;
    }
    if (res === null || !res.ok) {
      setDraft((current) => settleDraft(current, revision, res ?? 'rejected'));
      return;
    }
    if (saved) savedPlaylists.check(saved, res.value);
    // A newer edit protects the text, but only App can decide whether to open the dialog.
    if (onProbed(value, res.value, token, res.value.kind === 'media' ? preference.current : undefined)) setDraft((current) => saved ? current : settleDraft(current, revision, 'accepted'));
  }

  function cancel() {
    if (!started || running.current !== started) return;
    running.current = null;
    setStarted(null);
    onProbeEnd(started.token);
    void window.fetchly.cancelProbe(started.token).catch(() => undefined);
    input.current?.focus();
  }

  return (
    <header className="urlbar">
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Icon name="link" size={19} />
        <input
          ref={input}
          type="text"
          dir="ltr"
          value={url}
          placeholder={S.urlPlaceholder}
          aria-label={S.urlPlaceholder}
          onPaste={event => {
            const text = event.clipboardData.getData('text/plain');
            if (!shortcutEnabled || !/[\r\n]/u.test(text)) return;
            // A trailing newline on a single copied link still belongs to the normal input path.
            if (text.length <= 65536 && text.split(/\r\n?|\n/u).filter(line => line.trim()).length === 1
              && new TextEncoder().encode(text).length <= 65536) return;
            event.preventDefault();
            onReview(text);
          }}
          onChange={(e) => {
            const text = e.target.value;
            setSyncFailed(false);
            setDraft((current) => editDraft(current, text));
          }}
          aria-keyshortcuts="Control+L"
          autoFocus
          spellCheck={false}
        />
        {/* A key name, the same in both languages, so not a dictionary entry. */}
        <kbd aria-hidden="true">Ctrl+L</kbd>
        <SavedPlaylists disabled={busy || !shortcutEnabled} blocked={isBlocked} check={value => void submit(value)} />
        {resumeReview && <button type="button" className="paste-resume" onClick={resumeReview}>
          <Icon name="stack" />{S.paste.resume}
        </button>}
        <button type="submit" className="primary" aria-busy={busy} disabled={busy || blocked || url.trim() === ''}>
          {!busy && <Icon name="plus" size={18} />}{busy ? S.checking : S.add}
        </button>
      </form>
      <SyncNotice />
      {syncFailed && <p className="error" role="alert">{S.playlistSync.unavailable}</p>}
      {started && busy && (
        <ProbePreview key={started.token} token={started.token} cancel={cancel} active={shortcutEnabled}
          defaultQuality={started.video ? defaultQuality : null}
          choose={value => { if (running.current === started) preference.current = value; }} />
      )}
      {pasteIssue && <p role="alert" className="error">{S.paste[pasteIssue]}</p>}
      {single && <InspectionNotice subject={S.paste.singleSubject(held.size)} state={single.inspection}
        inspect={single.inspect} retry={busy || !shortcutEnabled ? undefined : single.retry} skip={single.skip} />}
      {inspection && inspection.state !== 'checked' && inspectQueue &&
        <InspectionNotice subject={S.paste.title + ' · ' + S.paste.line(inspection.line)}
          state={inspection.state} inspect={inspectQueue} />}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </header>
  );
}
