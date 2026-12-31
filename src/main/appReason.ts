// Fetchly's own reason texts (X19; amendment 5, docs/plans/2026-11-29-phase2-a3-amendment-5.md, AM5-1). Every fixed text a
// link probe or the yt-dlp classifier gives is a value of TEXTS below, and only here: probe.ts and ytdlp/parse.ts re-export
// the constants they exported before. The texts are typed AppReason, so a ProbeError (and a RULES row) cannot be built from a plain string;
// a text that may be a tool's own line is typed ToolReason instead (toolReason). This is not a security boundary: at
// the hand-off, safeMessage in handoff.ts lets a reason through only when isAppReason is true for it.
// This module imports nothing from the project.

declare const brand: unique symbol;
/** One of Fetchly's own fixed reason texts. */
export type AppReason = string & { readonly [brand]: 'app' };
/** A text that may be a tool's own line. Never an AppReason. */
export type ToolReason = string & { readonly [brand]: 'tool' };

/** Every fixed reason text, one key each. A new text is added here and nowhere else; the accepted set is built from it. */
const TEXTS = {
  STOPPED_EARLY: 'yt-dlp stopped before it could read the link. Try again.',
  UNREADABLE: 'could not read the video information',
  TIMED_OUT: 'timed out reading the link',
  NOT_INSTALLED: 'yt-dlp is not installed',
  UNREACHABLE: 'could not reach the server',
  WEB_PAGE: 'this link is a web page, not a file',
  GENERIC_FAILURE: 'download failed',
  PROTECTED: 'protected',
  LOGIN_REQUIRED: 'login required',
  REGION_BLOCKED: 'unavailable in region',
  PRIVATE: 'private',
  REMOVED: 'removed',
  DISK_FULL: 'disk full',
  CANNOT_WRITE: 'cannot write to folder',
  SUBTITLES_NOT_SAVED: 'subtitles could not be saved',
  UNSUPPORTED_SITE: 'unsupported site',
  SIGN_IN_HIDDEN: 'download failed (details hidden because a sign-in was used)',
  PLAYLIST_SIGN_IN: 'playlists behind a sign-in need Use my login for this site',
} as const;

/** The accepted texts, built once from TEXTS when this module loads; nothing adds to it. */
const ACCEPTED: ReadonlySet<string> = new Set(Object.values(TEXTS));
/** What serverAnswered gives for a status of 100 to 999. No `g` flag, so `test` keeps no state between calls. */
const SERVER_ANSWERED = /^server answered [1-9][0-9]{2}$/;
const mint = (key: keyof typeof TEXTS): AppReason => TEXTS[key] as string as AppReason;

/** Why a link cannot be added; a ProbeError's `reason` is shown to the user as is. */
export const STOPPED_EARLY = mint('STOPPED_EARLY');
/** The fixed text of a result that cannot be read: output that is not usable JSON, or more than the output cap. */
export const UNREADABLE = mint('UNREADABLE');
export const TIMED_OUT = mint('TIMED_OUT');
export const NOT_INSTALLED = mint('NOT_INSTALLED');
/** The plain-file request got no answer. */
export const UNREACHABLE = mint('UNREACHABLE');
/** The plain-file request answered with an HTML page. */
export const WEB_PAGE = mint('WEB_PAGE');
/** classifyError's reason when no rule matches and no `ERROR:` line has a message. */
export const GENERIC_FAILURE = mint('GENERIC_FAILURE');
/** The reason of the DRM rule; X3 maps it to its own `protected` outcome. */
export const PROTECTED = mint('PROTECTED');
/** The reason of the sign-in rule; X3 maps it to its own `login_required` outcome. */
export const LOGIN_REQUIRED = mint('LOGIN_REQUIRED');
/** The reasons of the other RULES rows in ytdlp/parse.ts. */
export const REGION_BLOCKED = mint('REGION_BLOCKED');
export const PRIVATE = mint('PRIVATE');
export const REMOVED = mint('REMOVED');
export const DISK_FULL = mint('DISK_FULL');
export const CANNOT_WRITE = mint('CANNOT_WRITE');
/** The video itself is saved. */
export const SUBTITLES_NOT_SAVED = mint('SUBTITLES_NOT_SAVED');
export const UNSUPPORTED_SITE = mint('UNSUPPORTED_SITE');
/** A5 C17: the reason of a run given cookies when no classifier rule with an app text matched (fail closed). */
export const SIGN_IN_HIDDEN = mint('SIGN_IN_HIDDEN');
/** A5 C14: a probe with the one-shot cookies found a playlist, which group jobs cannot use; the hand-off ends `login_required`. */
export const PLAYLIST_SIGN_IN = mint('PLAYLIST_SIGN_IN');

/**
 * The reason for a plain-file request answered with a status other than 200 or 206: `server answered N` for every
 * number. Only N from 100 to 999 is accepted by isAppReason.
 */
export function serverAnswered(status: number): AppReason {
  return `server answered ${status}` as AppReason;
}

/**
 * X19: whether `s` is word for word one of Fetchly's own reason texts: a string equal (`===`, no trim, case fold or
 * normalisation) to a text of TEXTS, or `server answered N` for N from 100 to 999. Anything else, a tool's own line
 * included, is not.
 */
export function isAppReason(s: unknown): s is AppReason {
  return typeof s === 'string' && (ACCEPTED.has(s) || SERVER_ANSWERED.test(s));
}

/**
 * Marks a text that may be a tool's own line. An identity at run time: no coercion, no check, no throw. Used once
 * under src/, in probeUrl (probe.ts).
 */
export function toolReason(text: string): ToolReason {
  return text as ToolReason;
}
