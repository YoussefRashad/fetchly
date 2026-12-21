import type { ErrorInfo } from '../../../shared/types';

type Failure = ErrorInfo | 'rejected';

export interface UrlDraft {
  text: string;
  revision: number;
  failure: Failure | null;
}

export function editDraft(draft: UrlDraft, text: string): UrlDraft {
  return { text, revision: draft.revision + 1, failure: null };
}

export function settleDraft(draft: UrlDraft, revision: number, outcome: Failure | 'accepted'): UrlDraft {
  // Typing B and then restoring A is still a new edit, even when the final text matches.
  if (draft.revision !== revision) return draft;
  return outcome === 'accepted' ? editDraft(draft, '') : { ...draft, failure: outcome };
}
