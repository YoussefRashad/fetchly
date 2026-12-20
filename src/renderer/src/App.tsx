import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { dirOf, resolveLang } from '../../shared/i18n';
import type { AppStatus, HandoffOffer, ProbeResult, Settings, Snapshot } from '../../shared/types';
import { banners, type BannerAction } from './banners';
import { AddDialog } from './components/AddDialog';
import { Banners } from './components/Banners';
import { GroupCancelContext } from './components/groupCancelContext';
import { InstallScreen } from './components/InstallScreen';
import { JobList } from './components/JobList';
import { GalleryContext } from './components/galleryContext';
import { MotionContext } from './components/motionContext';
import { ViewControls } from './components/ViewControls';
import { defaults, effectiveReduced, type Presentation, type View } from './model/presentation';
import { useSound } from './useSound';
import { QueueFilters, Rail } from './components/Rail';
import { SettingsDialog } from './components/SettingsDialog';
import { ShowAllContext } from './components/showAllContext';
import { SummaryStrip } from './components/SummaryStrip';
import { Toasts } from './components/Toasts';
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
import { dueOnVisible, holdHidden, holdWaiting, type HeldFinish } from './model/finished';
import { summary } from './model/summary';
import type { SettingsSection } from './model/settingsSection';
import { rememberThumb } from './model/thumbnail';
import type { UrlDraft } from './model/urlDraft';
import {
  TOASTS_EMPTY,
  markCancel,
  receiveStep,
  toastArrive,
  toastDelay,
  toastDismiss,
  toastHide,
  toastPause,
  toastTick,
  unmarkCancel,
  type ToastState,
} from './model/toasts';
import { S, setLanguage } from './strings';

export function App() {
  const [view, setView] = useState<View>(defaults.view);
  const [motion, setMotion] = useState(defaults.motion);
  const [osReduced, setOsReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const { enabled, failed, toggle, receiveSound } = useSound();
  const presentation: Presentation = { view, motion, sound: enabled };
  const motionState = useMemo(() => ({ motion, reduced: effectiveReduced(motion, osReduced) }), [motion, osReduced]);
  const [galleryThumbs, setGalleryThumbs] = useState(() => new Map<string, string>());
  const anchor = useRef<{ row: HTMLElement; offset: number } | null>(null);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setOsReduced(query.matches);
    query.addEventListener('change', sync);
    sync();
    return () => query.removeEventListener('change', sync);
  }, []);

  function switchView(next: View) {
    if (next === view) return;
    const main = document.querySelector('main');
    if (main && main.scrollTop > 0) {
      const top = main.getBoundingClientRect().top;
      const row = [...main.querySelectorAll<HTMLElement>('.job')].find(item => item.getBoundingClientRect().bottom > top);
      if (row) anchor.current = { row, offset: row.getBoundingClientRect().top - top };
    }
    setView(next);
  }

  useLayoutEffect(() => {
    const saved = anchor.current;
    anchor.current = null;
    const main = saved?.row.closest('main');
    if (!saved || !main || !saved.row.isConnected) return;
    const restore = () => {
      const box = saved.row.getBoundingClientRect();
      // A partially visible tile may be taller than its replacement. Keep at least one action visible.
      const offset = Math.max(saved.offset, Math.min(0, 48 - box.height));
      main.scrollTop += box.top - main.getBoundingClientRect().top - offset;
    };
    restore();
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [view]);

  const [snapshot, setSnapshot] = useState<Snapshot>({ jobs: [], groups: [] });
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  // handoffId: the browser hand-off this dialog shows; null for a link pasted in the bar.
  const [adding, setAdding] = useState<{ url: string; probe: ProbeResult; handoffId: string | null } | null>(null);
  // null: Settings is closed. Open: the section to scroll to, null for the top.
  const [settingsAt, setSettingsAt] = useState<{ section: SettingsSection | null } | null>(null);
  const [pastedProbe, setPastedProbe] = useState(false);
  // The text and edit history survive a language remount. Each bar still owns its busy flag.
  const [draft, setDraft] = useState<UrlDraft>({ text: '', revision: 0, failure: null });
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

  // C6: everything the toasts need lives here, above the key={lang} subtree, so a language change loses none of it.
  // Thumbnails remembered for media added in this session, keyed by the job's url (4.2).
  const thumbs = useRef<Map<string, string>>(new Map());
  // The snapshot the next one is diffed against; the first is diffed against the empty one, which gives no event (7.7).
  const prevSnapshot = useRef<Snapshot>({ jobs: [], groups: [] });
  // Finishes seen while the page was hidden, or waiting when it was hidden, each with its seenAt (7.11).
  const held = useRef<HeldFinish[]>([]);
  // The playlists whose group cancel this window sent (C2 amendment 1 A2, C6 4.4).
  const cancelMarks = useRef<ReadonlySet<string>>(new Set());
  const toastsRef = useRef<ToastState>(TOASTS_EMPTY);
  const [toasts, setToasts] = useState<ToastState>(TOASTS_EMPTY);

  // If the focused control would be covered, dock the toast stack on the opposite edge.
  useLayoutEffect(() => {
    const stack = document.querySelector<HTMLElement>('.toasts');
    if (!stack || !toasts.shown.length) return;
    const container = stack.closest('.app');
    const rail = container?.querySelector('.rail');
    let frame = 0;
    function place() {
      const node = document.activeElement;
      if (!stack || !node || stack.contains(node)) return;
      const box = node.getBoundingClientRect();
      // Scrolling back to Settings leaves keyboard focus on the offscreen row.
      const height = stack.offsetHeight;
      const above = node !== document.body && box.top < window.innerHeight &&
        box.bottom > window.innerHeight - height - 20 && box.top > height + 20;
      // Keep the rail free. In a tight gap, use the corner opposite Settings.
      const top = above ? Math.max(16, rail?.getBoundingClientRect().bottom ?? 0) : 16;
      const tight = above && top + height + 4 > box.top;
      stack.toggleAttribute('data-above', above);
      stack.toggleAttribute('data-opposite', tight);
      stack.style.setProperty('--toast-top', (tight ? 16 : top) + 'px');
    }
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    }
    place();
    container?.addEventListener('scroll', schedule, true);
    document.addEventListener('focusin', schedule);
    window.addEventListener('resize', schedule);
    return () => {
      container?.removeEventListener('scroll', schedule, true);
      document.removeEventListener('focusin', schedule);
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
      stack.removeAttribute('data-above');
      stack.removeAttribute('data-opposite');
      stack.style.removeProperty('--toast-top');
    };
  }, [toasts.shown, lang]);

  /** The one way the toast state changes: the ref is the truth (read by handlers), the state re-renders. */
  const updateToasts = useCallback((next: ToastState) => {
    toastsRef.current = next;
    setToasts(next);
  }, []);

  const hideToasts = useCallback(() => {
    const out = toastHide(toastsRef.current);
    held.current = holdWaiting(held.current, out.waiting);
    updateToasts(out.state);
  }, [updateToasts]);

  /**
   * Every snapshot, pushed or asked for, comes here: it is diffed once against the one before it, on receipt and before
   * the state is set, never in a render, an effect or an updater (4.3).
   */
  const receive = useCallback(
    (next: Snapshot) => {
      const seenAt = performance.now();
      const previous = prevSnapshot.current;
      const step = receiveStep(prevSnapshot.current, next, cancelMarks.current);
      prevSnapshot.current = next;
      cancelMarks.current = step.marks;
      if (
        isDocumentHidden(document.visibilityState) &&
        (toastsRef.current.shown.length > 0 || toastsRef.current.waiting.length > 0)
      ) {
        hideToasts();
      }
      if (step.events.length > 0) {
        if (isDocumentHidden(document.visibilityState)) {
          held.current = holdHidden(held.current, step.events, seenAt);
        } else {
          updateToasts(toastArrive(toastsRef.current, step.events.map((event) => ({ event, seenAt })), seenAt));
        }
      }
      setSnapshot(next);
      receiveSound(previous, next, step.events);
    },
    [hideToasts, updateToasts, receiveSound],
  );

  const refresh = useCallback(async () => {
    receive(await window.fetchly.snapshot());
  }, [receive]);

  /** Sends a group cancel, marking the playlist first so its group finish is not toasted (4.4). */
  const cancelGroup = useCallback(async (groupId: string) => {
    cancelMarks.current = markCancel(cancelMarks.current, groupId);
    try {
      const res = await window.fetchly.group(groupId, 'cancel');
      if (!res.ok) cancelMarks.current = unmarkCancel(cancelMarks.current, groupId);
      return res;
    } catch (err) {
      // The IPC call itself rejected (no reply): nothing is known to be cancelled, so the mark goes; the rejection reaches
      // the caller as it does today.
      cancelMarks.current = unmarkCancel(cancelMarks.current, groupId);
      throw err;
    }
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

  /** Only the latest start clears the running flag. A superseded probe cannot report an error either. */
  const onProbeEnd = useCallback((token: PasteToken) => {
    if (isLatestPaste(pasteTrack.current, token)) setPastedProbe(false);
    return onPastedProbe(model.current, pasteTrack.current, token) === 'open';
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
    const stopChanged = window.fetchly.onChanged(receive);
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
  }, [refresh, receive]);

  /**
   * The page was hidden or shown (C6 4.6). Hidden: shown toasts go and are not held (R10); waiting ones are held with
   * their own seenAt (R11). Visible: held finishes seen in the last 30 s are queued, the rest dropped (7.11).
   */
  const onVisibility = useCallback(
    (hidden: boolean, now: number) => {
      if (hidden) {
        hideToasts();
      } else {
        const due = dueOnVisible(held.current, now);
        held.current = [];
        updateToasts(toastArrive(toastsRef.current, due, now));
      }
    },
    [hideToasts, updateToasts],
  );

  // D4: <html> has data-hidden exactly while the page is hidden (minimised, in the tray, or fully covered); the
  // style sheet pauses every animation under it. Set on mount from the state at that moment, then on every change.
  // The same change hides or releases the toasts (C6 4.6).
  useEffect(() => {
    const apply = () => {
      const hidden = isDocumentHidden(document.visibilityState);
      document.documentElement.toggleAttribute('data-hidden', hidden);
      onVisibility(hidden, performance.now());
    };
    apply();
    document.addEventListener('visibilitychange', apply);
    return () => document.removeEventListener('visibilitychange', apply);
  }, [onVisibility]);

  // The one toast timer: it fires when the earliest shown toast is due. setTimeout truncates a fractional delay, so it
  // gets the delay rounded up; an early fire still returns a new state, so this effect arms again for the rest (4.5).
  useEffect(() => {
    const delay = toastDelay(toasts);
    if (delay === null) return;
    const timer = window.setTimeout(() => updateToasts(toastTick(toastsRef.current, performance.now())), Math.ceil(delay));
    return () => window.clearTimeout(timer);
  }, [toasts, updateToasts]);

  // While a dialog is open the rail and the frame are inert: Tab and clicks cannot reach the list, the strip, the banners
  // or the rail behind it.
  const dialogOpen = settingsAt !== null || adding !== null;

  // An open dialog pauses every shown toast's countdown; it does not stop a finish from taking a free slot (4.5).
  useEffect(() => {
    updateToasts(toastPause(toastsRef.current, 'dialog', dialogOpen, performance.now()));
  }, [dialogOpen, updateToasts]);

  // "Show all" in the no-match state: back to All, with the focus on the All filter, not on the removed button.
  // No dependency, so the context value is the same on every render.
  const showAll = useCallback(() => {
    setFilter('all');
    document.querySelector<HTMLElement>('.rail-filters .rail-item')?.focus();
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

  return (
    <div className="app" key={lang} data-view={view} data-filter={filter} data-reduced={motionState.reduced || undefined}>
      <Rail onOpenSettings={() => setSettingsAt({ section: null })} inert={dialogOpen}>
        <ViewControls presentation={presentation} setView={switchView} toggleMotion={() => setMotion(value => !value)}
          toggleSound={toggle} soundFailed={failed} osReduced={osReduced} />
      </Rail>

      <div className="frame" inert={dialogOpen}>
        <SummaryStrip summary={totals} view={view} reduced={motionState.reduced} modal={dialogOpen} />
        <UrlBar
          draft={draft}
          setDraft={setDraft}
          onProbeStart={onProbeStart}
          onProbeEnd={onProbeEnd}
          onProbed={onProbed}
          shortcutEnabled={adding === null && settingsAt === null}
        />
        <QueueFilters filter={filter} counts={counts} onFilter={setFilter} />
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
            <GroupCancelContext value={cancelGroup}>
              <MotionContext value={motionState}>
                <GalleryContext value={view === 'atlas' ? galleryThumbs : null}>
                  <JobList snapshot={snapshot} filter={filter} onError={setMessage} />
                </GalleryContext>
              </MotionContext>
            </GroupCancelContext>
          </ShowAllContext>
        </main>
      </div>

      <Toasts
        toasts={toasts}
        thumbs={thumbs.current}
        onPause={(reason, on) => updateToasts(toastPause(toastsRef.current, reason, on, performance.now()))}
        onDismiss={(id) => updateToasts(toastDismiss(toastsRef.current, id, performance.now()))}
      />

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
          onAdded={() => {
            rememberThumb(thumbs.current, adding.url, adding.probe.kind === 'media' ? adding.probe.thumbnail : null);
            setGalleryThumbs(new Map(thumbs.current));
          }}
        />
      )}
    </div>
  );
}
