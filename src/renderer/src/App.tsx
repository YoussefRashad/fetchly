import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { dirOf, resolveLang } from '../../shared/i18n';
import type { AddRequest, AppStatus, HandoffOffer, Job, ProbeResult, Quality, Settings, Snapshot } from '../../shared/types';
import { queueAnchor, restoreQueueAnchor, watchToastPlacement, type QueueAnchor } from './queueViewport';
import { banners, type BannerAction } from './banners';
import { FollowContext, type FollowAction } from './components/followContext';
import { canFollow } from './model/followTransfer';
import { useDockWindow } from './useDockWindow';
import { usePasteBatch } from './usePasteBatch';
import { MiniPlayer } from './components/MiniPlayer';
import { canPlay } from '../../shared/playable';
import { FetchlyDock } from './components/FetchlyDock';
import { AddDialog } from './components/AddDialog';
import { Banners } from './components/Banners';
import { DeleteFileDialog, RequestDeleteContext } from './components/DeleteFileDialog';
import { deleteTarget, stillDeletable, type DeleteTarget } from './model/deleteFile';
import { runQueueCommand } from './queueCommand';
import { GroupCancelContext } from './components/groupCancelContext';
import { InstallScreen } from './components/InstallScreen';
import { MediaContext, MediaDialog } from './components/MediaDialog';
import type { ToolTarget } from './model/mediaTools';
import { JobList } from './components/JobList';
import { GalleryContext } from './components/galleryContext';
import { MotionContext } from './components/motionContext';
import { ViewControls } from './components/ViewControls';
import { loadLayout, saveLayout, type LayoutChoice } from './model/layoutChoice';
import { effectiveReduced, type View } from './model/presentation';
import { useSound } from './useSound';
import { QueueFilters, Rail } from './components/Rail';
import { RetryFailed } from './components/RetryFailed';
import { clockText } from './model/settingsDraft';
import { LanguageContext, WaitingUntilContext } from './components/languageContext';
import { SettingsDialog } from './components/SettingsDialog';
import { ShowAllContext } from './components/showAllContext';
import { ChangeAll } from './components/ChangeAll';
import { ActionHint } from './components/ActionHint';
import { SummaryStrip } from './components/SummaryStrip';
import { Toasts } from './components/Toasts';
import { toastActions } from './toastActions';
import { useQueueReveal, type Destination } from './useQueueReveal';
import { Omnibox, type FieldRequest } from './components/Omnibox';
import { noticeText, type Notice, type QueueError } from './errors';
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
import { useUpdates } from './useUpdates';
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
import { PlaylistGroups, hasSavedPlaylists } from './components/PlaylistSync';
import { queueCommands } from './components/queueCommands';
import { isCommandKey } from './model/commandPalette';
import { canEdit } from './model/mediaTools';
import { Icon } from './components/Icon';
import { searchItems } from './model/queueSearch';
import { addedDownloads, type Added } from './model/addedDownload';
import { listItems } from './rows';
import { DownloadInsights, useDownloadInsights } from './components/DownloadInsights';
import { S, setLanguage } from './strings';

type Adding = { quality?: Quality; url: string; probe: ProbeResult; handoffId: string | null; batchId?: string; retry?: AddRequest };

/** How long to look for a download that was just added. */
const ADDED_WAIT_MS = 5000;

export function App() {
  const [layout, setLayout] = useState(() => loadLayout(key => window.localStorage.getItem(key)));
  const { view, motion } = layout;
  const [editor, setEditor] = useState<ToolTarget | null>(null);
  const [osReduced, setOsReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const { enabled, failed, toggle, receiveSound, studio } = useSound();
  const motionState = useMemo(() => ({ motion, reduced: effectiveReduced(motion, osReduced) }), [motion, osReduced]);
  const [galleryThumbs, setGalleryThumbs] = useState(() => new Map<string, string>());
  const anchor = useRef<QueueAnchor | null>(null);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setOsReduced(query.matches);
    query.addEventListener('change', sync);
    sync();
    return () => query.removeEventListener('change', sync);
  }, []);

  /** Applied and remembered at once. These choices have no Save. */
  function changeLayout(change: Partial<LayoutChoice>) {
    const next = { ...layout, ...change };
    setLayout(next);
    saveLayout(next, (key, value) => window.localStorage.setItem(key, value));
  }
  const toggleMotion = () => changeLayout({ motion: !motion });

  function switchView(next: View) {
    if (next === view) return;
    anchor.current = queueAnchor();
    changeLayout({ view: next });
  }

  useLayoutEffect(() => {
    const saved = anchor.current;
    anchor.current = null;
    if (!saved) return;
    const restore = () => restoreQueueAnchor(saved);
    restore();
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [view]);

  const [snapshot, setSnapshot] = useState<Snapshot>({ jobs: [], groups: [] });
  const insights = useDownloadInsights(snapshot);
  const [panel, setPanel] = useState<'insights' | null>(null);
  // A shortcut or a command that wants the one field, kept until the field is on screen.
  const [fieldRequest, setFieldRequest] = useState<FieldRequest | null>(null);
  const fieldRequestDone = useCallback(() => setFieldRequest(null), []);
  const [deletion, setDeletion] = useState<DeleteTarget | null>(null);
  const deleting = useRef(false);
  const [hasSnapshot, setHasSnapshot] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [dockCommandError, setDockCommandError] = useState<QueueError | null>(null);
  const [completed, setCompleted] = useState(0);
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [startup, setStartup] = useState<'loading' | 'failed' | 'retrying'>('loading');
  const [filter, setFilter] = useState<Filter>('all');
  // Only "Show all in the list" sets it. What is typed in the field never filters the list.
  const [search, setSearch] = useState('');
  // handoffId: the browser hand-off this dialog shows; null for a link pasted in the bar.
  const [adding, setAdding] = useState<Adding | null>(null);
  // null: Settings is closed. Open: the section to scroll to, null for the top.
  const [pendingSave, setPendingSave] = useState<Partial<Settings> | null>(null);
  const updates = useUpdates();
  const [settingsAt, setSettingsAt] = useState<{ section: SettingsSection | null; language?: Settings['language'] } | null>(null);
  const previewLanguage = useCallback((language: Settings['language']) => {
    setSettingsAt(open => open && open.language !== language ? { ...open, language } : open);
  }, []);
  const [pastedProbe, setPastedProbe] = useState(false);
  // Keep the bar mounted through language changes so the current probe stays cancellable.
  const [draft, setDraft] = useState<UrlDraft>({ text: '', revision: 0, failure: null });
  // A value, not text: an ErrorInfo is translated at render, so it follows a language change (C3).
  const [message, setMessage] = useState<Notice | null>(null);
  const [pending, setPending] = useState<BannerAction | null>(null);

  // A failed settings read still needs a localized recovery screen.
  const savedLang = resolveLang(settings?.language ?? 'system', navigator.language);
  const lang = settingsAt?.language ? resolveLang(settingsAt.language, navigator.language) : savedLang;
  setLanguage(lang);
  /** The whole queue, so that nothing can hide a download that is already in it. */
  const clearList = useCallback(() => {
    setFilter('all');
    setSearch('');
  }, []);
  const [revealRow, shown, forgetShown] = useQueueReveal();
  const reveal = useCallback((target: Destination) => {
    clearList();
    revealRow(target);
  }, [clearList, revealRow]);
  const dock = useDockWindow(setSettings, id => {
    const job = snapshot.jobs.find(candidate => candidate.id === id);
    if (job) reveal({ kind: 'job', id, groupId: job.groupId });
    return job !== undefined;
  });
  const docked = dock.mode !== 'full';
  useEffect(() => {
    if (docked || !dockCommandError) return;
    setMessage(dockCommandError);
    setDockCommandError(null);
  }, [docked, dockCommandError]);
  const saveLocked = dock.save !== 'idle';
  const settingsDisabled = saveLocked || docked || dock.moving;
  const dropping = useRef(false);
  const [drop, setDrop] = useState<{ text: string; uriList: boolean } | null>(null);

  useLayoutEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dirOf(lang);
  }, [lang]);

  // Toasts survive both previewing and committing a language.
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

  // Hover and focus pause the timer and copy the shown list. Keep the same
  // placement watcher through those updates so Dismiss stays under the pointer.
  const showingToasts = toasts.shown.length > 0;
  useLayoutEffect(() => {
    const stack = document.querySelector<HTMLElement>('.toasts');
    if (showingToasts && stack) return watchToastPlacement(stack);
  }, [showingToasts, lang, docked]);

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
        setCompleted(count => count + 1);
        if (isDocumentHidden(document.visibilityState)) {
          held.current = holdHidden(held.current, step.events, seenAt);
        } else {
          updateToasts(toastArrive(toastsRef.current, step.events.map((event) => ({ event, seenAt })), seenAt));
        }
      }
      setDeletion(target => target && stillDeletable(target, next.jobs) ? target : null);
      setSnapshot(next);
      setHasSnapshot(true);
      receiveSound(previous, next, step.events);
    },
    [hideToasts, updateToasts, receiveSound],
  );

  const readId = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++readId.current;
    const before = prevSnapshot.current;
    const next = await window.fetchly.snapshot();
    // A newer read owns the result. A push during this read already updated the queue.
    if (id !== readId.current) return false;
    if (prevSnapshot.current === before) receive(next);
    return true;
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

  const requestDelete = useCallback((job: Job) => {
    if (deleting.current || model.current.adding || model.current.settingsOpen) return;
    const target = deleteTarget(job);
    if (target && stillDeletable(target, prevSnapshot.current.jobs)) setDeletion(target);
  }, []);

  function confirmDeletion(target: DeleteTarget) {
    setDeletion(null);
    if (deleting.current || model.current.adding || !stillDeletable(target, prevSnapshot.current.jobs)) return;
    const { id } = target;
    deleting.current = true;
    void runQueueCommand(
      { kind: 'job', id, jobIds: [id], verb: 'removeWithFile' },
      () => window.fetchly.job(id, 'removeWithFile'),
      setMessage,
    ).finally(() => { deleting.current = false; });
  }

  const openAdding = useCallback((next: Adding) => {
    // A late link check or browser offer takes priority. Never restore a stale confirmation.
    setPanel(null);
    setDeletion(null);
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
   * which may arrive after cancellation or a newer probe start.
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

  const invalidateProbe = useCallback(() => {
    const token = latestPaste(pasteTrack.current);
    if (token) void window.fetchly.cancelProbe(token).catch(() => undefined);
    pasteTrack.current = pasteStarted(pasteTrack.current);
    onProbeEnd(latestPaste(pasteTrack.current));
  }, [onProbeEnd]);
  // What was just added, until the queue shows it.
  const [added, setAdded] = useState<(Added & { at: number; revision: number }) | null>(null);
  const typed = useRef(draft.revision);
  typed.current = draft.revision;
  const showAdded = useCallback((urls: string[], known: ReadonlySet<string>) => {
    clearList();
    setAdded(old => ({ urls: [...old?.urls ?? [], ...urls], known: old?.known ?? known,
      at: performance.now(), revision: typed.current }));
  }, [clearList]);
  const inspectQueue = useCallback(async () => {
    clearList();
    // Move focus with the user's action. A late IPC reply must never interrupt typing.
    const trigger = document.activeElement;
    requestAnimationFrame(() => {
      if (document.activeElement === trigger || document.activeElement === document.body) {
        document.querySelector<HTMLElement>('.rail-filters .rail-item')?.focus();
      }
    });
    return await refresh() && !model.current.adding && !model.current.settingsOpen;
  }, [refresh, clearList]);
  const batch = usePasteBatch({ snapshot: prevSnapshot, onProbeStart, onProbeEnd, openAdding, invalidateProbe,
    toolsStarting: status?.engine.state === 'starting', onInspect: inspectQueue, onAdded: showAdded });
  const { preempt, acceptDrop } = batch;

  useEffect(() => {
    if (!drop || docked || adding || model.current.adding || settingsAt) return;
    setDrop(null);
    acceptDrop(drop.text, drop.uriList);
  }, [drop, docked, adding, settingsAt, acceptDrop]);

  const applyOffer = useCallback(
    (offer: HandoffOffer | null) => {
      const action = onOffer(model.current, offer);
      // Recorded before it is applied: an opening supersedes the pasted probe that is running.
      pasteTrack.current = offerApplied(pasteTrack.current, action);
      // A failed call changes nothing here: main ends an unanswered hand-off at its deadline.
      if (action.kind === 'decline') void window.fetchly.handoffDeclined(action.id).catch(() => undefined);
      // A replace closes the old hand-off dialog without handoffClose: its slot has already ended.
      if (action.kind === 'open' || action.kind === 'replace') {
        preempt();
        openAdding({ url: action.offer.url, probe: action.offer.probe, handoffId: action.offer.handoffId });
      }
    },
    [openAdding, preempt],
  );

  // Main restores the full window before sending an offer. Keep it full until every read settles.
  const [takingOffers, setTakingOffers] = useState(0);
  // The model needs the status, so taking waits for it. An event missed before that is recovered by the take.
  const loaded = status !== null && settings !== null && hasSnapshot;
  useEffect(() => {
    if (!loaded) return;
    // A failed take is ignored: the next event, or main's deadline, settles the hand-off.
    const take = (): void => {
      setTakingOffers(count => count + 1);
      void window.fetchly.handoffTake().then(applyOffer, () => undefined)
        .finally(() => setTakingOffers(count => count - 1));
    };
    const stopHandoff = window.fetchly.onHandoff(take);
    take();
    return stopHandoff;
  }, [loaded, applyOffer]);

  /**
   * A pasted link was read: its dialog opens, unless a hand-off dialog is open or opened while it ran, even if that
   * dialog has closed since, or a newer pasted probe started since (the link then stays in the bar).
   */
  function onProbed(url: string, probe: ProbeResult, token: PasteToken, quality?: Quality): boolean {
    if (onPastedProbe(model.current, pasteTrack.current, token) === 'drop') return false;
    openAdding({ url, probe, handoffId: null, quality });
    return true;
  }

  // Retry only missing state. A push can also fill a gap while the reads are in flight.
  const load = useCallback(async (need: { status: boolean; settings: boolean; snapshot: boolean }) => {
    const results = await Promise.allSettled([
      need.status && window.fetchly.status().then(setStatus),
      need.settings && window.fetchly.getSettings().then(setSettings),
      need.snapshot && refresh(),
    ]);
    if (results.some(result => result.status === 'rejected')) setStartup('failed');
  }, [refresh]);

  const started = useRef(false);
  useEffect(() => {
    const stopChanged = window.fetchly.onChanged(receive);
    // Subscribe first, then ask: the status is state, so whichever answer arrives last is current.
    const stopStatus = window.fetchly.onStatus(setStatus);
    if (!started.current) {
      started.current = true;
      void load({ status: true, settings: true, snapshot: true });
      // Main consumes this notice on read. Never repeat it on retry or StrictMode effect replay.
      void window.fetchly.startupNotice().then(
        notice => { if (notice) setMessage(notice); },
        () => setMessage({ local: 'startupNoticeFailed' }),
      );
    }
    return () => {
      stopChanged();
      stopStatus();
    };
  }, [load, receive]);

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
    const delay = toastDelay(toasts, performance.now());
    if (delay === null) return;
    const timer = window.setTimeout(() => updateToasts(toastTick(toastsRef.current, performance.now())), Math.ceil(delay));
    return () => window.clearTimeout(timer);
  }, [toasts, updateToasts]);

  // While a dialog is open the rail and the frame are inert: Tab and clicks cannot reach the list, the strip, the banners
  // or the rail behind it.
  const dialogOpen = settingsAt !== null || adding !== null || batch.visible || deletion !== null || editor !== null || panel !== null;
  // The user went on to something else while the list was late, so nothing may take the focus from there.
  const awaiting = added !== null && !dialogOpen && !docked;
  useEffect(() => {
    if (!awaiting) return;
    // Any key but one that is still held from Add, or a modifier on its own.
    const moved = (e: Event) => {
      if (!(e instanceof KeyboardEvent) || !(e.repeat || ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key))) setAdded(null);
    };
    window.addEventListener('keydown', moved, true);
    window.addEventListener('pointerdown', moved, true);
    return () => {
      window.removeEventListener('keydown', moved, true);
      window.removeEventListener('pointerdown', moved, true);
    };
  }, [awaiting]);
  // Take the user to what they added, once every window is closed. A text typed since then keeps the focus.
  useEffect(() => {
    if (!added || dialogOpen || docked) return;
    const targets = addedDownloads(added, snapshot);
    if (targets === null && performance.now() - added.at < ADDED_WAIT_MS) return;
    setAdded(null);
    const [first, ...others] = targets ?? [];
    if (!first || (draft.text !== '' && draft.revision !== added.revision)) return;
    const also = others.map(target => target.id);
    reveal(first.kind === 'group' ? { kind: 'group', id: first.id, closed: true, also } : { kind: 'job', id: first.id, groupId: null, also });
  }, [added, dialogOpen, docked, snapshot, draft.text, draft.revision, reveal]);
  const dockDisabled = takingOffers > 0 || dialogOpen || pastedProbe || dock.moving || saveLocked || !!drop || docked;
  // A running link check does not close the field: its results then keep to this screen.
  const canSearch = loaded && status?.engine.state !== 'notInstalled' && !dialogOpen && !docked && !dock.moving
    && takingOffers === 0 && !saveLocked && !drop;
  useEffect(() => {
    if (!canSearch) return;
    const shortcut = (e: KeyboardEvent) => {
      if (!isCommandKey(e) || model.current.adding) return;
      e.preventDefault();
      setFieldRequest('results');
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [canSearch]);
  const entry = useRef<FollowAction | null>(null);
  useLayoutEffect(() => {
    entry.current = dockDisabled ? null : (id, opener, action) => {
      const job = prevSnapshot.current.jobs.find(row => row.id === id);
      if (!job || !(action === 'play' ? canPlay(job) : canFollow(job)) || model.current.adding) return;
      batch.interruptInspection();
      void dock.move(action === 'play' ? 'expanded' : 'compact', { id, opener, action });
    };
  });
  const follow = useCallback<FollowAction>((id, opener, action) => entry.current?.(id, opener, action), []);
  const toastAction = toastActions(snapshot, setMessage, dialogOpen || docked, reveal);
  const requestSettings = (section: SettingsSection | null) => {
    if (!settingsDisabled) setSettingsAt({ section });
  };

  // An open dialog pauses every shown toast's countdown; it does not stop a finish from taking a free slot (4.5).
  useEffect(() => {
    updateToasts(toastPause(toastsRef.current, 'dialog', dialogOpen, performance.now()));
  }, [dialogOpen, updateToasts]);

  // "Show all" in the no-match state: back to All, with the focus on the All filter, not on the removed button.
  // No dependency, so the context value is the same on every render.
  const showAll = useCallback(() => {
    setFilter('all');
    setSearch('');
    document.querySelector<HTMLElement>('.rail-filters .rail-item')?.focus();
  }, []);

  /** Its button goes with the limit, so the focus moves to the filter that it opened. */
  function showFailed() {
    setSearch('');
    setFilter('failed');
    document.querySelector<HTMLElement>('.rail-filters [data-filter=failed]')?.focus();
  }

  async function runBannerAction(action: BannerAction) {
    if (action === 'confirmStraysGone' && !window.confirm(S.confirmStraysGone)) return;
    setPending(action);
    try {
      const res = await window.fetchly[action]();
      if (!res.ok) setMessage(action === 'reviewRecovery' ? { local: 'commandFailed' } : res);
    } catch {
      setMessage({ local: 'commandFailed' });
    } finally {
      setPending(null);
    }
  }

  if (status === null || settings === null || !hasSnapshot) {
    if (startup === 'loading') return null;
    return (
      <StartupFailure
        retrying={startup === 'retrying'}
        onRetry={() => {
          setStartup('retrying');
          void load({ status: status === null, settings: settings === null, snapshot: !hasSnapshot });
        }}
      />
    );
  }
  if (status.engine.state === 'notInstalled') {
    return (
      <InstallScreen
        key={lang}
        onInstalled={() => {
          // The pre-install queue can be empty. Retry these reads without repeating installation.
          setStartup('loading');
          setStatus(current => current?.engine.state === 'notInstalled' ? null : current);
          setHasSnapshot(false);
          void load({ status: true, settings: false, snapshot: true });
        }}
      />
    );
  }

  const openDock = () => {
    batch.interruptInspection();
    void dock.move('compact');
  };
  const commands = (link: string) => queueCommands({
    settings: requestSettings, view: switchView, dock: openDock,
    filter: next => { setSearch(''); setFilter(next); },
    insights: () => setPanel('insights'),
    saved: hasSavedPlaylists() ? () => setFieldRequest('saved') : undefined,
    review: batch.canStart ? batch.openLinks : batch.urlProps.resumeReview,
    tool: mode => {
      setEditor(mode === 'convert' ? { mode, jobId: snapshot.jobs.find(canEdit)?.id ?? '' } : { mode, url: link });
    },
    motion: osReduced ? undefined : toggleMotion,
    sound: toggle,
    state: { resume: !batch.canStart, view, failed: counts.failed > 0, motion, sound: enabled },
  });
  const counts = filterCounts(snapshot.jobs);
  const found = search ? searchItems(listItems(snapshot, filter), search)
    .reduce((sum, item) => sum + (item.kind === 'job' ? 1 : item.visible.length), 0) : 0;
  const totals = summary(snapshot.jobs);
  const minute = status.schedule?.startMinute === undefined ? settings.startWindow?.startMinute : status.schedule.startMinute;
  const waiting = status.schedule?.startsAllowed === false && minute != null
    ? clockText(minute) : null;

  return (
    <div className="app" data-docked={docked || undefined} data-view={view} data-filter={filter} data-reduced={motionState.reduced || undefined}>
      {!dialogOpen && !docked && <ActionHint />}
      <Rail updateAvailable={updates.available} onOpenSettings={() => requestSettings(updates.available ? 'tools' : null)} settingsDisabled={settingsDisabled} inert={dialogOpen}>
        <ViewControls view={view} setView={switchView}
          openDock={openDock} dockDisabled={dockDisabled} />
      </Rail>

      <div className="frame" inert={dialogOpen}>
        <SummaryStrip summary={totals} view={view} reduced={motionState.reduced} modal={dialogOpen}
          insights={{ disabled: dockDisabled, open: () => setPanel('insights') }} />
        <PlaylistGroups value={snapshot.groups}>
        <Omnibox
          defaultQuality={settings.defaultQuality}
          draft={draft}
          setDraft={setDraft}
          onProbeStart={onProbeStart}
          onProbeEnd={onProbeEnd}
          onProbed={onProbed}
          stopCheck={pastedProbe ? invalidateProbe : undefined}
          shortcutEnabled={!dialogOpen && !docked && !dock.moving}
          snapshot={snapshot}
          commands={commands}
          request={fieldRequest}
          onRequestDone={fieldRequestDone}
          onReveal={reveal}
          onSearch={query => { setFilter('all'); setSearch(query); }}
          {...batch.urlProps}
        />
        </PlaylistGroups>
        <QueueFilters filter={filter} counts={counts} onFilter={setFilter}>
          <ChangeAll visible={filter === 'all' && !search} jobs={snapshot.jobs} onError={setMessage} />
          {filter === 'failed' && !search && <RetryFailed jobs={snapshot.jobs} onError={setMessage} />}
        </QueueFilters>
        {search && <div className="list-search">
          <span role="status">{S.omnibox.found(found, search)}</span>
          <button type="button" data-control="clear-search" onClick={() => {
            setSearch('');
            // The button goes with the search, so the focus moves to a control that starts nothing.
            document.querySelector<HTMLElement>('.rail-filters [aria-pressed=true]')?.focus();
          }}><Icon name="close" size={15} />{S.omnibox.clearSearch}</button>
        </div>}
        {!docked && dock.notice && (
          <div className="dock-feedback" role="status">
            <span>{dock.notice}</span>
            {dock.save === 'unconfirmed'
              ? <button type="button" onClick={() => void dock.speed()}>{S.dockReadRetry}</button>
              : <button type="button" onClick={dock.dismiss}>{S.close}</button>}
          </div>
        )}
        {!docked && failed && (
          <div className="dock-feedback" role="status">
            <span>{S.retrySound}</span>
            <button type="button" data-action="retrySound" onClick={toggle}>{S.verbs.retry}</button>
          </div>
        )}
        <Banners
          banners={banners(status, snapshot)}
          settingsDisabled={settingsDisabled}
          pending={pending}
          message={message === null ? null : noticeText(message)}
          onAction={(action) => void runBannerAction(action)}
          onOpenSettings={(opens) => requestSettings(sectionForOpens(opens))}
          onCloseMessage={() => setMessage(null)}
        />
        <main>
          <ShowAllContext value={showAll}>
            <GroupCancelContext value={cancelGroup}>
              <MotionContext value={motionState}>
                <GalleryContext value={view === 'atlas' ? galleryThumbs : null}>
                  <WaitingUntilContext value={waiting}>
                  <LanguageContext value={lang}>
                    <RequestDeleteContext value={requestDelete}>
                      <FollowContext value={dockDisabled ? null : follow}>
                      <MediaContext value={setEditor}>
                        <JobList search={search} snapshot={snapshot} filter={filter} shown={shown} onLeave={forgetShown} failed={counts.failed}
                          onShowFailed={showFailed}
                          onConnect={() => requestSettings('browser')} onError={setMessage} />
                      </MediaContext>
                      </FollowContext>
                    </RequestDeleteContext>
                  </LanguageContext>
                  </WaitingUntilContext>
                </GalleryContext>
              </MotionContext>
            </GroupCancelContext>
          </ShowAllContext>
        </main>
      </div>

      <Toasts
        toasts={toasts}
        onAction={toastAction}
        thumbs={thumbs.current}
        onPause={(reason, on) => updateToasts(toastPause(toastsRef.current, reason, on, performance.now()))}
        onDismiss={(id) => updateToasts(toastDismiss(toastsRef.current, id, performance.now()))}
      />

      {dock.mode === 'expanded' && dock.playerId ? (
        <MiniPlayer key={dock.playerId}
          job={snapshot.jobs.find(job => job.id === dock.playerId && canPlay(job)) ?? null}
          onClose={() => void dock.move('full')} />
      ) : dock.mode !== 'full' && (
        <FetchlyDock followedId={dock.followedId} onStopFollowing={dock.stopFollowing} latest={prevSnapshot}
          mode={dock.mode} snapshot={snapshot} settings={settings} reduced={motionState.reduced}
          schedule={status.schedule}
          speedLocked={dock.save === 'unconfirmed'} moving={dock.moving} saving={dock.save === 'pending'}
          completed={completed} notice={dock.notice} onDismissNotice={dock.dismiss}
          onCommandError={setDockCommandError} commandError={dockCommandError}
          onMode={mode => void dock.move(mode)}
          onSpeed={kbps => { if (!saveLocked) void dock.speed(kbps); }}
          onDropLinks={(text, uriList) => {
            if (dropping.current) return;
            dropping.current = true;
            void dock.move('full').then(restored => {
              dropping.current = false;
              if (restored) setDrop({ text, uriList });
            });
          }} />
      )}
      {editor && <MediaDialog target={editor} jobs={snapshot.jobs} inert={!!adding} close={() => setEditor(null)}
        resumeReview={batch.urlProps.resumeReview}
        review={links => {
          if (!batch.canStart || model.current.adding || !acceptDrop(links.join('\n'))) return false;
          setEditor(null);
          return true;
        }} />}
      {batch.review}
      {deletion && (
        <DeleteFileDialog target={deletion} cancel={() => setDeletion(null)} confirm={() => confirmDeletion(deletion)} />
      )}

      {panel === 'insights' && <DownloadInsights data={insights} onClose={() => setPanel(null)} />}

      {settingsAt && (
        <SettingsDialog
          studio={studio}
          motion={{ on: motion, blocked: osReduced, toggle: toggleMotion }}
          updates={updates}
          schedule={status.schedule}
          settings={settings}
          onSaved={setSettings}
          onPreviewLanguage={previewLanguage}
          pendingSave={pendingSave}
          onPendingSave={setPendingSave}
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
          key={adding.handoffId ?? adding.batchId ?? 'own'}
          {...batch.addProps(adding.batchId, adding.probe)}
          jobs={snapshot.jobs}
          groups={snapshot.groups}
          waiting={waiting}
          toolsStarting={status.engine.state === 'starting'}
          requestedQuality={adding.quality}
          onClip={!adding.handoffId && !adding.batchId && !adding.retry && !settingsAt && !editor ? () => {
            closeAdding(null);
            setEditor({ mode: 'remote', url: adding.url });
          } : undefined}
          retry={adding.retry}
          onUncertain={batch.parkSingle}
          url={adding.url}
          probe={adding.probe}
          handoffId={adding.handoffId}
          settings={settings}
          // Bound to this render's handoffId, the same value as the handoffId prop beside it, so every onClose a dialog
          // holds (its mount-time acknowledgement included) closes only that dialog (NB1).
          onClose={() => closeAdding(adding.handoffId)}
          onAdded={known => {
            if (adding.retry) batch.clearSingle();
            showAdded([adding.url], known);
            rememberThumb(thumbs.current, adding.url, adding.probe.kind === 'media' ? adding.probe.thumbnail : null);
            setGalleryThumbs(new Map(thumbs.current));
          }}
        />
      )}
    </div>
  );
}

function StartupFailure({ retrying, onRetry }: { retrying: boolean; onRetry(): void }) {
  return (
    <main className="install">
      <div className="install-card">
        <p role="alert">{S.startupFailed}</p>
        <button type="button" className="primary" disabled={retrying} onClick={onRetry}>
          {S.retry}
        </button>
      </div>
    </main>
  );
}
