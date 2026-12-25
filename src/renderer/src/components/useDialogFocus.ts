import { useEffect, useEffectEvent, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { FOCUSABLE, isCloseKey, pickReturnTarget, trapStep, type TabPosition } from '../model/dialogFocus';

/**
 * Esc, the focus trap, focus on open and focus return for one dialog (C5 4.4). `root` is the ref on the dialog's
 * backdrop root; `onClose` is what Esc calls (the same as the Close button); `fallbacks` are selectors tried in order
 * when the element that opened the dialog cannot take focus back. Call it once, before any effect of the dialog.
 * Returns the root's onKeyDown handler.
 */
export function useDialogFocus(
  root: RefObject<HTMLDivElement | null>,
  onClose: () => void,
  fallbacks: readonly string[],
): (e: ReactKeyboardEvent<HTMLDivElement>) => void {
  // Read during render, before the commit that mounts the dialog and makes the background inert, so it is the control
  // that opened it.
  const [opener] = useState<HTMLElement | null>(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el !== document.body ? el : null;
  });

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (isCloseKey(e.nativeEvent)) {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
    const box = root.current;
    if (!box) return;
    const list = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE));
    const active = document.activeElement;
    let position: TabPosition | null = null;
    if (active !== null && box.contains(active)) {
      const at = list.indexOf(active as HTMLElement);
      const before =
        at >= 0 ? at : list.filter((el) => (active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) !== 0).length;
      position = { before, listed: at >= 0 };
    }
    const index = trapStep(position, list.length, e.shiftKey);
    if (index === null) return;
    e.preventDefault();
    list[index]?.focus();
  };

  // The dialog's present onClose, not the one of its first render: what closing keeps can change while it is open.
  const closeNow = useEffectEvent(onClose);

  useEffect(() => {
    // Focus on open: the title, unless something inside the dialog (a section heading) already has focus.
    if (!root.current?.contains(document.activeElement)) {
      root.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
    }
    // Esc after the focused control went away (removed or disabled): focus is then on the body and the root's onKeyDown
    // never sees the key (amendment 1, A1). Only the dialog that is not inert closes, so a sheet over the drawer closes
    // alone; an Esc the root already handled is default-prevented.
    const onDocumentKeyDown = (e: KeyboardEvent): void => {
      if (!isCloseKey(e) || e.defaultPrevented) return;
      if (document.activeElement !== null && document.activeElement !== document.body) return;
      if (root.current?.closest('[inert]') !== null) return;
      e.preventDefault();
      closeNow();
    };
    document.addEventListener('keydown', onDocumentKeyDown);
    // Focus return. A passive cleanup: it runs after the closing commit's DOM changes, so an inert removed in that
    // commit is already gone.
    return () => {
      document.removeEventListener('keydown', onDocumentKeyDown);
      const elements = [opener, ...fallbacks.map((s) => document.querySelector<HTMLElement>(s))];
      const index = pickReturnTarget(
        elements.map((el) =>
          el === null ? null : { connected: el.isConnected, inert: el.closest('[inert]') !== null, disabled: el.matches(':disabled') },
        ),
      );
      if (index >= 0) elements[index]?.focus();
    };
  }, []);

  return onKeyDown;
}
