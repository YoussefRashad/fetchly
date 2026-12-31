import type { ErrorInfo } from '../../../shared/types';

/** 'badLink' is a text that Fetchly refuses before any check. */
type Failure = ErrorInfo | 'rejected' | 'badLink';

export interface UrlDraft {
  text: string;
  revision: number;
  failure: Failure | null;
  /** A link that a search was typed over, with its error. It stays until the field is cleared or takes another link. */
  kept?: { text: string; failure: Failure | null };
}

export function editDraft(draft: UrlDraft, text: string): UrlDraft {
  return { text, revision: draft.revision + 1, failure: null };
}

/**
 * Whether an edit by hand put a new text in place of the whole old one, and did not only add to it or shorten it. The
 * letters alone cannot tell: "h" can be a search over a link or what is left of it. `data` is null for a paste.
 */
export function replacesText(old: string, next: string, { inputType = '', data = null }: { inputType?: string; data?: string | null }): boolean {
  return !inputType.startsWith('delete') && (data === null ? !next.includes(old) : data === next);
}

/** An edit by hand. `isLink` tells whether a text is one link, and `replaced` whether nothing is left of the old text. */
export function typeDraft(draft: UrlDraft, text: string, replaced: boolean, isLink: (text: string) => boolean): UrlDraft {
  const next = editDraft(draft, text);
  if (!text.trim() || (replaced && isLink(text))) return next;
  // A name can look like a link on its way, as "report.pd" does before "report.pdf", so only a whole link is kept.
  const kept = replaced && isLink(draft.text) ? { text: draft.text, failure: draft.failure } : draft.kept;
  return kept === undefined ? next : { ...next, kept };
}

/** The end of a search: the link it was typed over comes back as it was, or the field is empty. */
export function endSearch(draft: UrlDraft): UrlDraft {
  return { ...editDraft(draft, draft.kept?.text ?? ''), failure: draft.kept?.failure ?? null };
}

export function settleDraft(draft: UrlDraft, revision: number, outcome: Failure | 'accepted'): UrlDraft {
  // Typing B and then restoring A is still a new edit, even when the final text matches.
  if (draft.revision !== revision) return draft;
  return outcome === 'accepted' ? editDraft(draft, '') : { ...draft, failure: outcome };
}
