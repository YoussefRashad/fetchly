/**
 * The pure parts of a dialog's keyboard handling (C5 6.1): which key closes it, where Tab must move focus by hand to
 * stay inside it, and which element takes focus back when it closes. The hook (components/useDialogFocus.ts) reads the
 * DOM and passes plain values in; this module reads no DOM.
 */

/** The fields of a key event that decide a close; a DOM KeyboardEvent satisfies the type. */
export interface CloseKeyEvent {
  key: string;
  isComposing: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/** True exactly for Escape, outside an IME composition, with no modifier held. */
export function isCloseKey(e: CloseKeyEvent): boolean {
  return e.key === 'Escape' && !e.isComposing && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
}

/**
 * Where focus is, against the dialog's listed (FOCUSABLE) elements: `before` is how many listed elements precede it in
 * document order, `listed` whether it is one of them.
 */
export interface TabPosition {
  before: number;
  listed: boolean;
}

/**
 * The index Tab (or Shift+Tab when `backwards`) must move focus to by hand, else null (the browser's own order applies).
 * `position` null means focus is outside the root. An impossible position is treated as null.
 */
export function trapStep(position: TabPosition | null, count: number, backwards: boolean): number | null {
  if (!Number.isInteger(count) || count <= 0) return null;
  const valid =
    position !== null &&
    Number.isInteger(position.before) &&
    position.before >= 0 &&
    position.before <= count &&
    !(position.listed && position.before === count);
  if (!valid) return backwards ? count - 1 : 0;
  if (backwards) return position.before - 1 < 0 ? count - 1 : null;
  const next = position.listed ? position.before + 1 : position.before;
  return next === count ? 0 : null;
}

/** A return-focus candidate as the hook describes it; null when the element is missing. */
export interface ReturnCandidate {
  connected: boolean;
  inert: boolean;
  disabled: boolean;
}

/** The index of the first candidate that exists, is connected, not inert and not disabled; -1 when none. */
export function pickReturnTarget(candidates: ReadonlyArray<ReturnCandidate | null>): number {
  return candidates.findIndex((c) => c !== null && c.connected && !c.inert && !c.disabled);
}

/** The elements Tab can reach inside a dialog. Anything with tabindex="-1" (the root, the h2, the h3s) is never listed. */
export const FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), a[href]:not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])';
