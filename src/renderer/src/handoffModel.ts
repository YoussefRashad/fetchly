/**
 * What the app does with a browser hand-off offer (A3, plan 4.5). Pure: it reads only its arguments.
 */
import type { HandoffOffer } from '../../shared/types';

export interface ModelState {
  /** The install screen is showing (no main content). */
  installScreen: boolean;
  /** The add dialog: null = none; a null handoffId = the app's own dialog (a pasted link). */
  adding: { handoffId: string | null } | null;
  /** A pasted-link probe is running. */
  pastedProbe: boolean;
  settingsOpen: boolean;
}

export type ModelAction =
  | { kind: 'none' }
  | { kind: 'decline'; id: string }
  | { kind: 'replace'; offer: HandoffOffer }
  | { kind: 'open'; offer: HandoffOffer };

/**
 * The action for an offer, by the rows of the table checked from the top. `replace` closes the old hand-off dialog
 * without telling main: its slot has already ended, or a new offer could not exist.
 */
export function onOffer(state: ModelState, offer: HandoffOffer | null): ModelAction {
  if (offer === null) return { kind: 'none' };
  const { adding } = state;
  if (adding !== null && adding.handoffId === offer.handoffId) return { kind: 'none' };
  if (state.installScreen) return { kind: 'decline', id: offer.handoffId };
  if (adding !== null && adding.handoffId !== null) return { kind: 'replace', offer };
  if (adding !== null) return { kind: 'decline', id: offer.handoffId };
  // A pasted probe still running, Settings open, or idle: the offer opens.
  return { kind: 'open', offer };
}

/**
 * What the app remembers about the pasted-link probe it started last (plan 4.5 row 6). Opaque to callers, and never
 * changed in place: every function returns a new value.
 */
export interface PasteTrack {
  /** A pasted-link probe has started since the app began (its result may have arrived since). */
  readonly started: boolean;
  /** A hand-off dialog opened while that probe was running, so its result is dropped when it arrives. */
  readonly superseded: boolean;
  /** The token of the probe started last: a count of the starts so far (0 = none). */
  readonly paste: number;
}

/**
 * The identity of one pasted-link probe start, taken when it starts and handed back with its end and its result. A
 * primitive, compared with ===.
 */
export type PasteToken = number;

/** Before any pasted-link probe started. */
export const NO_PASTE: PasteTrack = Object.freeze({ started: false, superseded: false, paste: 0 });

/** A pasted-link probe starts: it is a new probe, with a new token, and no earlier offer supersedes it. */
export function pasteStarted(track: PasteTrack): PasteTrack {
  // Every field is set: nothing of the earlier probe carries over.
  return { ...track, started: true, superseded: false, paste: track.paste + 1 };
}

/** The token of the pasted-link probe started last. An offer never changes it: only a newer start does. */
export function latestPaste(track: PasteTrack): PasteToken {
  return track.paste;
}

/** The probe with this token is the one started last, so its end clears the running flag. */
export function isLatestPaste(track: PasteTrack, token: PasteToken): boolean {
  return token === latestPaste(track);
}

/**
 * The app applied the action onOffer gave. `open` and `replace` open a hand-off dialog, which supersedes the pasted probe
 * started last (row 6: the offer wins); `none` and `decline` open nothing and leave the track as it was.
 */
export function offerApplied(track: PasteTrack, action: ModelAction): PasteTrack {
  const opens = action.kind === 'open' || action.kind === 'replace';
  return { started: track.started, superseded: track.superseded || (opens && track.started), paste: track.paste };
}

/**
 * A pasted-link probe resolved. 'drop' while a hand-off dialog is open, or when an offer opened while this probe ran
 * (the offer came first; the link stays in the bar), even if that dialog has closed since; otherwise 'open', which also
 * replaces the app's own dialog, as a probed link always has. With a token, also 'drop' when a newer probe started
 * since this one (the track describes that newer probe, not this one); without a token there is no identity check.
 */
export function onPastedProbe(state: ModelState, track: PasteTrack = NO_PASTE, token?: PasteToken): 'open' | 'drop' {
  if (token !== undefined && !isLatestPaste(track, token)) return 'drop';
  if (track.superseded) return 'drop';
  return state.adding !== null && state.adding.handoffId !== null ? 'drop' : 'open';
}

/**
 * A dialog asked to close (Close, a successful Add, or an acknowledgement that came back false or failed). It closes
 * only itself: `null` when `adding` is the dialog with exactly this handoffId (null = the pasted-link dialog), otherwise
 * `adding` unchanged, so a late close from a dialog that was replaced never closes the one showing now.
 */
export function onDialogClosed<T extends { handoffId: string | null }>(adding: T | null, handoffId: string | null): T | null {
  return adding !== null && adding.handoffId === handoffId ? null : adding;
}
