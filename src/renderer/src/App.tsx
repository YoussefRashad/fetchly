import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { dirOf, resolveLang } from '../../shared/i18n';
import type { AppStatus, HandoffOffer, ProbeResult, Settings, Snapshot } from '../../shared/types';
import { banners, type BannerAction } from './banners';
import { AddDialog } from './components/AddDialog';
import { Banners } from './components/Banners';
import { InstallScreen } from './components/InstallScreen';
import { JobList } from './components/JobList';
import { Rail } from './components/Rail';
import { SettingsDialog } from './components/SettingsDialog';
import { ShowAllContext } from './components/showAllContext';
import { SummaryStrip } from './components/SummaryStrip';
import { UrlBar } from './components/UrlBar';
import { noticeText, type Notice } from './errors';
import { filterCounts, type Filter } from './format';
import { isDocumentHidden, sectionForOpens } from './frame';
import {
  NO_PASTE,
  isLatestPaste,
  latestPaste,
  offerApplied,
  onDialogClosed,
  onOffer,
  onPastedProbe,
  pasteStarted,
  type ModelState,
  type PasteToken,
  type PasteTrack,
} from './handoffModel';
import { summary } from './model/summary';
import type { SettingsSection } from './model/settingsSection';
import { S, setLanguage } from './strings';

export function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>({ jobs: [], groups: [] });
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  // handoffId: the browser hand-off this dialog shows; null for a link pasted in the bar.
  const [adding, setAdding] = useState<{ url: string; probe: ProbeResult; handoffId: string | null } | null>(null);
  // null: Settings is closed. Open: the section to scroll to, null for the top.
  const [settingsAt, setSettingsAt] = useState<{ section: SettingsSection | null } | null>(null);
  const [pastedProbe, setPastedProbe] = useState(false);
  // A value, not text: an ErrorInfo is translated at render, so it follows a language change (C3).
  const [message, setMessage] = useState<Notice | null>(null);
  const [pending, setPending] = useState<BannerAction | null>(null);

  // The language is known once the settings are; everything below reads S in it.
  const lang = settings === null ? null : resolveLang(settings.language, navigator.language);
  if (lang !== null) setLanguage(lang);

  useLayoutEffect(() => {
    if (lang === null) return;
    document.documentElement.lang = lang;
    document.documentElement.dir = dirOf(lang);
  }, [lang]);

  const refresh = useCallback(async () => {
    setSnapshot(await window.fetchly.snapshot());
  }, []);

  // What the hand-off model reads. A ref, so an offer that arrives later is judged on the window as it is then.
  const model = useRef<ModelState>({ installScreen: false, adding: null, pastedProbe: false, settingsOpen: false });
  model.current = {
    installScreen: status?.engine.state === 'notInstalled',
    adding: adding === null ? null : { handoffId: adding.handoffId },
    pastedProbe,
    settingsOpen: settingsAt !== null,
  };

  // The pasted-link probe started last, and whether an offer superseded it (plan 4.5 row 6). A ref, so a probe that
  // settles later reads the value as it is then.
  const pasteTrack = useRef<PasteTrack>(NO_PASTE);

  const openAdding = useCallback((next: { url: string; probe: ProbeResult; handoffId: string | null }) => {
    model.current = { ...model.current, adding: { handoffId: next.handoffId } };
    setAdding(next);
  }, []);

  /**
   * The dialog with this handoffId asked to close (null: the pasted-link dialog). The id is the closing dialog's own, so
   * a late close from a dialog that was replaced leaves the one showing now open.
   */
  const closeAdding = useCallback((handoffId: string | null) => {
    model.current = { ...model.current, adding: onDialogClosed(model.current.adding, handoffId) };
    setAdding((cur) => onDialogClosed(cur, handoffId));
  }, []);

  /**
   * UrlBar's probe started: a new probe that no earlier offer supersedes. Its token names it in its end and its result,
   * which may arrive after a remount (a language change) and after a newer probe started.
   */
  const onProbeStart = useCallback((): PasteToken => {
    pasteTrack.current = pasteStarted(pasteTrack.current);
    setPastedProbe(true);
    return latestPaste(pasteTrack.current);
  }, []);

  /** UrlBar's probe with this token ended. Only the probe started last clears the running flag. */
  const onProbeEnd = useCallback((token: PasteToken) => {
    if (isLatestPaste(pasteTrack.current, token)) setPastedProbe(false);
  }, []);

  const applyOffer = useCallback(
    (offer: HandoffOffer | null) => {
      const action = onOffer(model.current, offer);
      // Recorded before it is applied: an opening supersedes the pasted probe that is running.
      pasteTrack.current = offerApplied(pasteTrack.current, action);
      // A failed call changes nothing here: main ends an unanswered hand-off at its deadline.
      if (action.kind === 'decline') void window.fetchly.handoffDeclined(action.id).catch(() => undefined);
      // A replace closes the old hand-off dialog without handoffClose: its slot has already ended.
      if (action.kind === 'open' || action.kind === 'replace') {
        openAdding({ url: action.offer.url, probe: action.offer.probe, handoffId: action.offer.handoffId });
      }
    },
    [openAdding],
  );

  // The model needs the status, so taking waits for it. An event missed before that is recovered by the take.
  const loaded = status !== null && settings !== null;
  useEffect(() => {
    if (!loaded) return;
    // A failed take is ignored: the next event, or main's deadline, settles the hand-off.
    const take = (): void => void window.fetchly.handoffTake().then(applyOffer, () => undefined);
    const stopHandoff = window.fetchly.onHandoff(take);
    take();
    return stopHandoff;
  }, [loaded, applyOffer]);

  /**
   * A pasted link was read: its dialog opens, unless a hand-off dialog is open or opened while it ran, even if that
   * dialog has closed since, or a newer pasted probe started since (the link then stays in the bar).
   */
  function onProbed(url: string, probe: ProbeResult, token: PasteToken): boolean {
    if (onPastedProbe(model.current, pasteTrack.current, token) === 'drop') return false;
    openAdding({ url, probe, handoffId: null });
    return true;
  }

  useEffect(() => {
    const stopChanged = window.fetchly.onChanged(setSnapshot);
    // Subscribe first, then ask: the status is state, so whichever answer arrives last is current.
    const stopStatus = window.fetchly.onStatus(setStatus);
    void window.fetchly.status().then(setStatus);
    void refresh();
    void window.fetchly.getSettings().then(setSettings);
    void window.fetchly.startupNotice().then((n) => n && setMessage(n));
    return () => {
      stopChanged();
      stopStatus();
    };
  }, [refresh]);

  // D4: <html> has data-hidden exactly while the page is hidden (minimised, in the tray, or fully covered); the
  // style sheet pauses every animation under it. Set on mount from the state at that moment, then on every change.
  useEffect(() => {
    const apply = () => document.documentElement.toggleAttribute('data-hidden', isDocumentHidden(document.visibilityState));
    apply();
    document.addEventListener('visibilitychange', apply);
    return () => document.removeEventListener('visibilitychange', apply);
  }, []);

  // "Show all" in the no-match state: back to All, with the focus on the All filter, not on the removed button.
  // No dependency, so the context value is the same on every render.
  const showAll = useCallback(() => {
    setFilter('all');
    document.querySelector<HTMLElement>('nav.rail .rail-item')?.focus();
  }, []);

  async function runBannerAction(action: BannerAction) {
    if (action === 'confirmStraysGone' && !window.confirm(S.confirmStraysGone)) return;
    setPending(action);
    try {
      const res = await window.fetchly[action]();
      if (!res.ok) setMessage(res);
    } finally {
      setPending(null);
    }
  }

  if (status === null || lang === null || settings === null) return null;
  if (status.engine.state === 'notInstalled') {
    return (
      <InstallScreen
        key={lang}
        onInstalled={() => {
          void window.fetchly.status().then(setStatus);
          void refresh();
        }}
      />
    );
  }

  const counts = filterCounts(snapshot.jobs);
  const totals = summary(snapshot.jobs);
  // While a dialog is open the rail and the frame are inert: Tab and clicks cannot reach the list, the strip, the banners
  // or the rail behind it.
  const dialogOpen = settingsAt !== null || adding !== null;

  return (
    <div className="app" key={lang}>
      <Rail filter={filter} counts={counts} onFilter={setFilter} onOpenSettings={() => setSettingsAt({ section: null })} inert={dialogOpen} />

      <div className="frame" inert={dialogOpen}>
        <UrlBar onProbeStart={onProbeStart} onProbeEnd={onProbeEnd} onProbed={onProbed} shortcutEnabled={adding === null && settingsAt === null} />
        <SummaryStrip summary={totals} />
        <Banners
          banners={banners(status, snapshot)}
          pending={pending}
          message={message === null ? null : noticeText(message)}
          onAction={(action) => void runBannerAction(action)}
          onOpenSettings={(opens) => setSettingsAt({ section: sectionForOpens(opens) })}
          onCloseMessage={() => setMessage(null)}
        />
        <main>
          <ShowAllContext value={showAll}>
            <JobList snapshot={snapshot} filter={filter} onError={setMessage} />
          </ShowAllContext>
        </main>
      </div>

      {settingsAt && (
        <SettingsDialog
          settings={settings}
          onSaved={setSettings}
          onNotice={setMessage}
          initialSection={settingsAt.section}
          onClose={() => setSettingsAt(null)}
          // While the Add sheet is open over it, the drawer can take no focus.
          inert={adding !== null}
        />
      )}
      {/* After Settings: both are a fixed .backdrop with no z-index, so the later one paints on top, and a hand-off opens above Settings (plan 4.5 row 7). */}
      {adding && (
        <AddDialog
          // A new hand-off is a new dialog, with its own acknowledgement.
          key={adding.handoffId ?? 'own'}
          url={adding.url}
          probe={adding.probe}
          handoffId={adding.handoffId}
          settings={settings}
          // Bound to this render's handoffId, the same value as the handoffId prop beside it, so every onClose a dialog
          // holds (its mount-time acknowledgement included) closes only that dialog (NB1).
          onClose={() => closeAdding(adding.handoffId)}
        />
      )}
    </div>
  );
}
