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

/** An edit by hand. `isLink` tells whether a text is one link. */
export function typeDraft(draft: UrlDraft, text: string, isLink: (text: string) => boolean): UrlDraft {
  const next = editDraft(draft, text);
  if (!text.trim() || isLink(text)) return next;
  // Deleting the end of a link edits that link. Any other text over it is a search.
  const kept = isLink(draft.text) && !draft.text.trim().startsWith(text.trim())
    ? { text: draft.text, failure: draft.failure } : draft.kept;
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
