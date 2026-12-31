import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent as InputKeyEvent } from 'react';
import { videoId } from '../../../shared/youtube';
import type { ProbeResult, Quality, Result, Snapshot } from '../../../shared/types';
import { errorText } from '../errors';
import { isFocusLinkKey } from '../frame';
import type { PasteToken } from '../handoffModel';
import { moveOption } from '../model/commandPalette';
import { readOmnibox } from '../model/omnibox';
import { fieldResults, type Choice, type Command } from '../model/omniboxResults';
import { searchItems } from '../model/queueSearch';
import { pasteKey } from '../model/smartPaste';
import { checkDraft, editDraft, editKind, endSearch, settleDraft, typeDraft, type UrlDraft } from '../model/urlDraft';
import type { Destination } from '../useQueueReveal';
import { listItems } from '../rows';
import { S } from '../strings';
import type { Inspection } from '../usePasteBatch';
import { FileMenu } from './FileMenu';
import { Icon } from './Icon';
import { OmniboxResults, choiceKey } from './OmniboxResults';
import { SavedPlaylists, SyncNotice, savedPlaylists } from './PlaylistSync';
import { ProbePreview } from './ProbePreview';
import '../omnibox.css';

/** What a shortcut or a command asks of the field, also when it has to come back from Library first. */
export type FieldRequest = 'results' | 'saved';

const toolIds = ['review', 'saved', 'find', 'remote', 'convert'];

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
  /** Ends a check that is running, whoever started it. Undefined when there is none. */
  stopCheck?: () => void;
  /** False while a dialog is open: Ctrl+L then does nothing. */
  shortcutEnabled: boolean;
  snapshot: Snapshot;
  /**
   * Read when the results or the Tools menu open, so a command always acts on the window as it is.
   * `link` is what a tool may start with, empty for none.
   */
  commands(link: string): Command[];
  request: FieldRequest | null;
  onRequestDone(): void;
  onReveal(target: Destination): void;
  /** Filter the list itself. The text of the field stays its own. */
  onSearch(query: string): void;
  reviewRevision: number;
  /** False when another review is in the way. */
  onReview(text: string): boolean;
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

export function Omnibox({ defaultQuality, draft, setDraft, onProbed, onProbeStart, onProbeEnd, stopCheck, shortcutEnabled,
  snapshot, commands, request, onRequestDone, onReveal, onSearch,
  reviewRevision, onReview, resumeReview, inspectQueue, pasteIssue, uncertainUrl, held, inspection, single }: Props) {
  const { text, revision, failure, kept } = draft;
  const error = failure === null ? null : failure === 'rejected' ? S.commandFailed : failure === 'badLink' ? S.omnibox.badLink : errorText(failure);
  type Check = { token: PasteToken; revision: number; video: boolean; saved: boolean };
  const running = useRef<Check | null>(null);
  const preference = useRef<Quality | undefined>(undefined);
  const [started, setStarted] = useState<Check | null>(null);
  const busy = started?.revision === reviewRevision;
  function isBlocked(value: string) {
    const key = pasteKey(value);
    return held.has(key) || (uncertainUrl !== undefined && pasteKey(uncertainUrl) === key);
  }
  const [syncFailed, setSyncFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const toolsButton = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState(false);
  const [toolsAt, setToolsAt] = useState<HTMLButtonElement | null>(null);
  const [savedOpen, setSavedOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);

  const items = listItems(snapshot, 'all');
  const read = (value: string) => readOmnibox(value, name => searchItems(items, name).length > 0);
  const isLink = (value: string) => read(value).kind === 'link';
  const intent = read(text);
  // The label, the block, the check and the Add window all use this one value.
  const url = intent.kind === 'link' ? intent.url : null;
  const blocked = url !== null && isBlocked(url);
  // A link that is being checked has its own strip below the field, and nothing else to offer.
  const open = opened && shortcutEnabled && !(busy && (intent.kind === 'link' || intent.kind === 'links'));
  const keptLink = kept === undefined ? null : read(kept.text);
  // A tool starts with a link that this field would check, and never with the name of a download.
  // A tool found by name gets the link that its name was typed over.
  const sections = open ? fieldResults({
    intent, items, commands: commands(url ?? (keptLink?.kind === 'link' ? keptLink.url : '')), held: blocked, checking: busy,
    kept: kept !== undefined && keptLink?.kind === 'link' ? { host: keptLink.host } : null,
  }) : [];
  const choices = sections.flatMap(section => section.choices);
  // Enter runs what was marked when the user last looked. The first result is marked once, for this text, and a change in
  // the queue never moves the mark: not when another result comes first, and not when the marked one goes.
  const chosen = active === null ? choices[0] : choices.find(choice => choiceKey(choice) === active);
  if (active === null && chosen) setActive(choiceKey(chosen));

  function close() {
    setOpened(false);
    setActive(null);
  }

  // A window or a browser offer closes the results. Focus that comes back must not open them again.
  const [wasEnabled, setWasEnabled] = useState(shortcutEnabled);
  if (wasEnabled !== shortcutEnabled) {
    setWasEnabled(shortcutEnabled);
    if (!shortcutEnabled) {
      close();
      setSavedOpen(false);
      setToolsAt(null);
    }
  }

  useEffect(() => {
    if (!request || !shortcutEnabled) return;
    onRequestDone();
    if (request === 'saved') setSavedOpen(true);
    else {
      input.current?.focus();
      input.current?.select();
      setOpened(true);
    }
  }, [request, shortcutEnabled, onRequestDone]);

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

  // Escape stops a check first, then closes the results, then clears the text.
  // An effect event, so an Escape right after the results open sees them open.
  const onEscape = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
    // One press does one step, so holding the key cannot stop a check and then clear its link.
    if (e.repeat) return;
    if (busy) stop();
    else if (opened) close();
    else if (document.activeElement === input.current && text !== '') clear();
    else return;
    e.preventDefault();
  });
  useEffect(() => {
    if (!shortcutEnabled) return;
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [shortcutEnabled]);

  async function submit(value: string, saved = false) {
    if (!shortcutEnabled || busy || isBlocked(value) || running.current?.revision === reviewRevision) return;
    setSyncFailed(false);
    close();
    // A cancelled probe can still settle after a newer submit.
    const token = onProbeStart();
    const owner = { token, revision: reviewRevision, video: videoId(value) !== null, saved };
    preference.current = undefined;
    running.current = owner;
    setStarted(owner);
    if (!saved) setDraft(checkDraft);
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
    if (saved) savedPlaylists.check(value, res.value);
    // A newer edit protects the text, but only App can decide whether to open the dialog.
    if (onProbed(value, res.value, token, res.value.kind === 'media' ? preference.current : undefined)) setDraft((current) => saved ? current : settleDraft(current, revision, 'accepted'));
  }

  function cancel() {
    if (!started || running.current !== started) return;
    running.current = null;
    setStarted(null);
    onProbeEnd(started.token);
    void window.fetchly.cancelProbe(started.token).catch(() => undefined);
  }

  function stop() {
    cancel();
    input.current?.focus();
  }

  function change(next: string, edit: InputEvent) {
    // The check belongs to the link that was typed. A saved playlist's check has nothing to do with the text.
    // `stopCheck` covers a check that another copy of the field started.
    if (!busy) stopCheck?.();
    else if (!started.saved) cancel();
    setSyncFailed(false);
    setDraft((current) => typeDraft(current, next, editKind(current.text, next, edit), isLink));
    setActive(null);
    setOpened(true);
  }

  function clear() {
    if (busy && !started.saved) cancel();
    close();
    setDraft((current) => editDraft(current, ''));
    input.current?.focus();
  }

  /** What Add does, and Enter when no result is open. */
  function submitText() {
    if (!shortcutEnabled) return;
    if (intent.kind === 'link') void submit(intent.url);
    else if (intent.kind === 'links') review(intent.text);
    else if (intent.kind === 'badLink') {
      close();
      setDraft((current) => ({ ...current, failure: 'badLink' }));
    } else if (intent.kind === 'search') setOpened(true);
  }

  function review(links: string) {
    close();
    if (onReview(links)) setDraft((current) => editDraft(current, ''));
  }

  /** A search ends with its result. A link it was typed over comes back. */
  function finishSearch() {
    close();
    if (intent.kind === 'search') setDraft(endSearch);
  }

  function choose(choice: Choice) {
    switch (choice.kind) {
      case 'check': return void submit(choice.url);
      case 'review': return review(choice.text);
      case 'back':
        setActive(null);
        return setDraft(endSearch);
      case 'job': finishSearch(); return onReveal({ kind: 'job', id: choice.job.id, groupId: choice.job.groupId });
      case 'group': finishSearch(); return onReveal({ kind: 'group', id: choice.id });
      case 'all': close(); return onSearch(choice.query);
      case 'command': finishSearch(); return choice.command.run();
    }
  }

  function onInputKey(e: InputKeyEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) {
      // This Enter accepts a word from an input method. It must not start anything.
      if (e.key === 'Enter') e.preventDefault();
      return;
    }
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return setOpened(true);
      const next = choices[moveOption(chosen ? choices.indexOf(chosen) : e.key === 'ArrowDown' ? -1 : 0, e.key === 'ArrowDown' ? 1 : -1, choices.length)];
      if (next) setActive(choiceKey(next));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;
      if (open && chosen) choose(chosen);
      // The marked result is gone, and Enter must not start something else in its place.
      else if (!open || active === null) submitText();
    }
  }

  const tools = toolsAt ? toolIds.flatMap(id => commands(url ?? '').find(command => command.id === id) ?? []) : [];

  return (
    <header className="urlbar" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) close(); }}>
      <div className="omnibox-row">
        <form onSubmit={(e) => { e.preventDefault(); submitText(); }}>
          <Icon name={intent.kind === 'search' ? 'search' : 'link'} size={19} />
          <input
            ref={input}
            type="text"
            role="combobox"
            // A link reads left to right. A name follows its own language.
            dir={intent.kind === 'search' ? 'auto' : 'ltr'}
            value={text}
            placeholder={S.urlPlaceholder}
            aria-label={S.urlPlaceholder}
            aria-expanded={open}
            aria-autocomplete="list"
            aria-controls={open ? 'omnibox-results' : undefined}
            aria-activedescendant={open && chosen ? 'omnibox-' + choiceKey(chosen) : undefined}
            onPaste={event => {
              const pasted = event.clipboardData.getData('text/plain');
              if (!shortcutEnabled || !/[\r\n]/u.test(pasted)) return;
              // A trailing newline on a single copied link still belongs to the normal input path.
              const lines = read(pasted);
              if (lines.kind !== 'links' || lines.text !== pasted) return;
              event.preventDefault();
              onReview(pasted);
            }}
            onChange={(e) => change(e.target.value, e.nativeEvent as InputEvent)}
            onClick={() => { if (text !== '') setOpened(true); }}
            onKeyDown={onInputKey}
            aria-keyshortcuts="Control+K Control+L"
            autoComplete="off"
            autoFocus
            spellCheck={false}
          />
          {/* A key name, the same in both languages, so not a dictionary entry. */}
          {text === '' ? <kbd aria-hidden="true">Ctrl+K</kbd> : (
            <button type="button" className="omnibox-clear" aria-label={S.omnibox.clear} title={S.omnibox.clear} onClick={clear}>
              <Icon name="close" size={17} />
            </button>
          )}
          <button type="submit" className="primary" aria-busy={busy}
            disabled={busy || blocked || intent.kind === 'empty' || intent.kind === 'search'}>
            {!busy && <Icon name="plus" size={18} />}{busy ? S.checking : S.add}
          </button>
        </form>
        {resumeReview && <button type="button" className="paste-resume" onClick={resumeReview}>
          <Icon name="stack" />{S.paste.resume}
        </button>}
        <div className="omnibox-tools">
          <button type="button" ref={toolsButton} data-control="tools" aria-haspopup="menu" aria-expanded={toolsAt !== null}
            disabled={busy || !shortcutEnabled} title={S.omnibox.tools} aria-label={S.omnibox.tools}
            onClick={e => { close(); setSavedOpen(false); setToolsAt(toolsAt ? null : e.currentTarget); }}>
            <Icon name="wrench" /><span>{S.omnibox.tools}</span>
          </button>
          {savedOpen && !busy && <SavedPlaylists opener={toolsButton} blocked={isBlocked} onClose={() => setSavedOpen(false)}
            check={value => void submit(value, true)} />}
        </div>
        {toolsAt && <FileMenu anchor={toolsAt} point={null} label={S.omnibox.tools} onClose={() => setToolsAt(null)}
          actions={tools.map(({ id, label, run }) => ({ id, label, run }))} />}
      </div>
      <SyncNotice />
      {syncFailed && <p className="error" role="alert">{S.playlistSync.unavailable}</p>}
      {started && busy && (
        <ProbePreview key={started.token} token={started.token} cancel={stop} active={shortcutEnabled}
          defaultQuality={started.video ? defaultQuality : null}
          choose={value => { if (running.current === started) preference.current = value; }} />
      )}
      {pasteIssue && <p role="alert" className="error">{S.paste[pasteIssue]}</p>}
      {single && <InspectionNotice subject={S.paste.singleSubject(held.size)} state={single.inspection}
        inspect={single.inspect} retry={busy || !shortcutEnabled ? undefined : single.retry} skip={single.skip} />}
      {inspection?.state === 'checked' && resumeReview && <p role="alert" className="paste-warning">
        <span><strong>{S.paste.title + ' · ' + S.paste.line(inspection.line)}</strong> · {S.paste.warning}</span>
        <button type="button" data-paste="resume" onClick={resumeReview}>{S.paste.resume}</button>
      </p>}
      {inspection && inspection.state !== 'checked' && inspectQueue &&
        <InspectionNotice subject={S.paste.title + ' · ' + S.paste.line(inspection.line)}
          state={inspection.state} inspect={inspectQueue} />}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {/* Below the messages, so a link that needs an answer is never covered. */}
      {open && <OmniboxResults sections={sections} chosen={chosen} bad={intent.kind === 'badLink'}
        onActive={choice => setActive(choiceKey(choice))} onChoose={choose} />}
    </header>
  );
}
