import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Cue, SoundSession } from './model/sound';
import { loadStudio, saveStudio, type Studio } from './model/studio';

function apply({ accent, background, scene }: Studio) {
  const root = document.documentElement.dataset;
  root.studioAccent = accent;
  root.studioBackground = background;
  root.studioScene = scene;
}

export function useStudio(session: RefObject<SoundSession | null>) {
  const [saved, setSaved] = useState(() => loadStudio(key => window.localStorage.getItem(key)));
  const committed = useRef(saved);
  const savedPack = useCallback(() => committed.current.pack, []);
  useLayoutEffect(() => apply(saved), [saved]);

  // A successful Save and drawer teardown can share a React commit.
  const preview = useCallback((draft: Studio) => {
    apply(draft);
    return () => apply(committed.current);
  }, []);
  const save = useCallback((draft: Studio) => {
    if (!saveStudio(draft, (key, value) => window.localStorage.setItem(key, value))) return false;
    committed.current = draft;
    setSaved(draft);
    return true;
  }, []);
  const play = useCallback((cue: Cue, pack: Studio['pack']) => {
    void session.current?.preview(cue, pack);
  }, [session]);
  const endPreview = useCallback(() => session.current?.endPreview(), [session]);
  return { saved, savedPack, preview, save, play, endPreview };
}
