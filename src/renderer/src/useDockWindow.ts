import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { DockMode, DockState, Settings } from '../../shared/types';
import { queueAnchor, restoreQueueAnchor, type QueueAnchor } from './queueViewport';
import { S } from './strings';

type Selection = { id: string; action: 'follow' | 'play' };
type Entry = Selection & { opener: HTMLButtonElement };
type Problem = 'window' | 'save' | 'apply' | 'busy' | 'unknown' | 'sync' | 'folder';
type SaveState = 'idle' | 'pending' | 'unconfirmed';

/**
 * Lives above both layouts so a forced restore cannot abandon a settings write.
 * `onHidden` shows a row that something hides, and says false when that download is gone.
 */
export function useDockWindow(setSettings: (settings: Settings) => void, onHidden: (id: string) => boolean) {
  const reveal = useEffectEvent(onHidden);
  const current = useRef<DockState | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const returnId = useRef<string | null>(null);
  const [mode, setMode] = useState<DockMode>('full');
  const [moving, setMoving] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [save, setSave] = useState<SaveState>('idle');
  const saving = useRef(false);
  const inFlight = useRef<{ to: DockMode; done: Promise<boolean> } | null>(null);
  const anchor = useRef<QueueAnchor | null>(null);
  const control = useRef<HTMLElement | null>(null);
  const apply = useCallback((next: DockState) => {
    if (current.current && next.revision <= current.current.revision) return;
    if (next.mode === 'full') setSelection(null);
    else if (next.mode === 'compact') setSelection(old => old?.action === 'play' ? null : old);
    current.current = next;
    setMode(next.mode);
  }, []);

  useEffect(() => {
    let live = true;
    const stop = window.fetchly.onDock(apply);
    void window.fetchly.getDock().then(result => {
      if (live && result.ok) apply(result.value);
    }, () => { if (live) setProblem('window'); });
    return () => { live = false; stop(); };
  }, [apply]);

  useLayoutEffect(() => {
    if (mode !== 'full' || moving || !control.current) return;
    const saved = anchor.current;
    const button = control.current;
    const id = returnId.current;
    returnId.current = null;
    control.current = null;
    anchor.current = null;
    // A filter, a closed playlist or a finished transfer can have hidden the row meanwhile.
    if (id && !document.querySelector('main [data-queue-id="' + CSS.escape(id) + '"]') && reveal(id)) return;
    const restore = () => {
      if (saved) restoreQueueAnchor(saved);
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const replacement = id ? document.querySelector<HTMLElement>(
        '[data-queue-id="' + CSS.escape(id) + '"] [data-action=more]') : null;
      const target = [button, replacement, document.querySelector<HTMLElement>('[data-control="dock"]')]
        .find(node => node?.isConnected && !node.matches(':disabled') && node.getClientRects().length);
      const heading = document.querySelector<HTMLElement>('.queue-heading h1');
      const active = document.activeElement;
      if (active !== document.body && active !== target) return;
      // The row can move to another section while its transfer completes.
      // Keep the saved viewport when the originating control is still in view.
      if (target && id && (target === button || target === replacement)) {
        target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      }
      (target ?? heading)?.focus({ preventScroll: true });
    };
    restore();
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [mode, moving]);

  const transition = useCallback(async (to: DockMode, entry?: Entry): Promise<boolean> => {
    setProblem(old => old === 'window' ? null : old);
    try {
      if (!current.current) {
        const initial = await window.fetchly.getDock();
        if (!initial.ok) { setProblem('window'); return false; }
        apply(initial.value);
      }
      const before = current.current;
      if (!before) return false;
      if (before.mode === to) return true;
      if (before.mode === 'full') {
        anchor.current = queueAnchor();
        control.current = entry?.opener ?? document.querySelector('[data-control="dock"]');
        returnId.current = entry?.id ?? null;
        // Record the target before onDock can arrive. A newer full revision clears it.
        setSelection(entry ? { id: entry.id, action: entry.action } : null);
      }
      const result = await window.fetchly.setDock(to, before.revision);
      if (result.ok) {
        apply(result.value);
        return current.current?.mode === to;
      }
    } catch {
      // A lost reply may follow a successful native resize. Read the authoritative state.
    }
    try {
      const refreshed = await window.fetchly.getDock();
      if (refreshed.ok) apply(refreshed.value);
    } catch { /* Leave the retryable action visible. */ }
    if (current.current?.mode === to) return true;
    if (entry && current.current?.mode === 'full') setSelection(null);
    setProblem('window');
    return false;
  }, [apply]);

  const move = useCallback((to: DockMode, entry?: Entry): Promise<boolean> => {
    const active = inFlight.current;
    if (entry && (active || (current.current && current.current.mode !== 'full'))) return Promise.resolve(false);
    if (active?.to === to) return active.done;
    // A drop or Open during an animation needs the new revision. Never replay a resize.
    if (active && to !== 'full') return Promise.resolve(false);
    setMoving(true);
    const result = active ? active.done.then(() => transition(to)) : transition(to, entry);
    const done = result.finally(() => {
      if (inFlight.current?.done !== done) return;
      inFlight.current = null;
      setMoving(false);
    });
    inFlight.current = { to, done };
    return done;
  }, [transition]);

  const speed = useCallback(async (kbps?: number) => {
    if (saving.current) return;
    saving.current = true;
    setSave('pending');
    setProblem(null);
    let confirmed = false;
    try {
      if (kbps !== undefined) {
        try {
          const result = await window.fetchly.setDockSpeed(kbps);
          if (result.ok) {
            setSettings(result.value);
            if (result.warning) setProblem('apply');
          } else if (result.code === 'chooseFolder') {
            setProblem('folder');
          } else {
            setProblem(result.code === 'settingsBusy' ? 'busy' : 'save');
          }
          confirmed = true;
          return;
        } catch {
          setProblem('unknown');
        }
      }
      setSettings(await window.fetchly.getSettings());
      confirmed = true;
    } catch {
      setProblem('sync');
    } finally {
      saving.current = false;
      setSave(confirmed ? 'idle' : 'unconfirmed');
    }
  }, [setSettings]);

  const notices = {
    window: S.dock.failed, save: S.dockSaveFailed, apply: S.dockApplyFailed, folder: S.errors.chooseFolder,
    busy: S.dockSaveBusy, unknown: S.dockReadBack, sync: S.dockReadFailed,
  };
  return {
    followedId: selection?.action === 'follow' ? selection.id : null,
    playerId: selection?.action === 'play' ? selection.id : null,
    stopFollowing: () => setSelection(null),
    mode, move, moving, speed, save, notice: save === 'unconfirmed' ? S.dockReadFailed : problem && notices[problem],
    dismiss: () => setProblem(null),
  };
}
