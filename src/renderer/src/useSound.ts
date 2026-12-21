import { useCallback, useEffect, useRef, useState } from 'react';
import type { Snapshot } from '../../shared/types';
import type { FinishedEvent } from './model/finished';
import { SoundSession } from './model/sound';
import { observeQueueCommands } from './queueCommand';
import { soundPlayer } from './soundPlayer';
import { useStudio } from './useStudio';

const foreground = () => document.visibilityState === 'visible' && document.hasFocus();

/** Owned by App above the language key. No subscriptions or audio state belong to rows. */
export function useSound() {
  const [status, setStatus] = useState({ enabled: false, failed: false });
  const session = useRef<SoundSession | null>(null);
  const studio = useStudio(session);
  const { savedPack } = studio;

  useEffect(() => {
    const sound = new SoundSession(soundPlayer(savedPack), foreground, (delay, run) => {
      const id = window.setTimeout(run, delay);
      return () => window.clearTimeout(id);
    }, (enabled, failed) => setStatus({ enabled, failed }), () => performance.now());
    session.current = sound;
    const unsubscribe = observeQueueCommands(event => sound.command(event));
    const blur = () => sound.background();
    const visibility = () => { if (!foreground()) blur(); };
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      unsubscribe();
      window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', visibility);
      session.current = null;
      sound.dispose();
    };
  }, [savedPack]);

  const toggle = useCallback(() => { void session.current?.toggle(); }, []);
  const receiveSound = useCallback((prev: Snapshot, next: Snapshot, events: readonly FinishedEvent[]) => {
    session.current?.receive(prev, next, events);
  }, []);

  return { ...status, toggle, receiveSound, studio: { ...studio, ...status, toggle } };
}

export type StudioControls = ReturnType<typeof useSound>['studio'];
