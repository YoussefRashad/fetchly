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

/** 'replace' put a new text in place of the whole old one. 'change' only added to it or shortened it. */
export type EditKind = 'replace' | 'change' | 'undo' | 'redo';

/**
 * What an edit by hand did. The letters alone cannot tell: "h" can be a search over a link or what is left of it.
 * `data` is null for a paste.
 */
export function editKind(old: string, next: string, { inputType = '', data = null }: { inputType?: string; data?: string | null }): EditKind {
  if (inputType === 'historyUndo') return 'undo';
  if (inputType === 'historyRedo') return next.includes(old) || old.includes(next) ? 'redo' : 'replace';
  if (inputType.startsWith('delete')) return 'change';
  return (data === null ? !next.includes(old) : data === next) ? 'replace' : 'change';
}

/** An edit by hand. `isLink` tells whether a text is one link. */
export function typeDraft(draft: UrlDraft, text: string, kind: EditKind, isLink: (text: string) => boolean): UrlDraft {
  const next = editDraft(draft, text);
  if (!text.trim() || (kind === 'replace' && isLink(text))) return next;
  // After an undo the field can hold the kept link itself. A redo goes back to the search over it. Any other edit starts
  // from that link, so it is kept again only when a new text replaces it.
  const onKept = draft.text === draft.kept?.text;
  // A name can look like a link on its way, as "report.pd" does before "report.pdf", so only a whole link is kept.
  const kept = onKept ? (kind === 'replace' || kind === 'redo' ? draft.kept : undefined)
    : kind === 'replace' && isLink(draft.text) ? { text: draft.text, failure: draft.failure } : draft.kept;
  return kept === undefined ? next : { ...next, kept };
}

/** The link in the field is being checked: it is the one that counts now, and no older one comes back. */
export function checkDraft({ text, revision }: UrlDraft): UrlDraft {
  return { text, revision, failure: null };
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
