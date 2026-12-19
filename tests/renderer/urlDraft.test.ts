import { describe, expect, it } from 'vitest';
import { editDraft, settleDraft, type UrlDraft } from '../../src/renderer/src/model/urlDraft';

const a: UrlDraft = { text: '  https://a.example  ', revision: 7, failure: null };
const failure = { ok: false, error: 'Example probe failure' } as const;

describe('edits during a pasted-link probe', () => {
  it.each(['accepted', 'rejected', failure] as const)('ignores a stale settlement (%j), including after retyping the same text', (outcome) => {
    const b = editDraft(a, 'https://b.example');
    expect(b.text).toBe('https://b.example');
    expect(settleDraft(b, a.revision, outcome)).toBe(b);
    const retyped = editDraft(b, a.text);
    expect(retyped.text).toBe(a.text);
    expect(settleDraft(retyped, a.revision, outcome)).toBe(retyped);
  });

  it('clears an unchanged draft only for an accepted dialog', () => {
    expect(settleDraft(a, a.revision, 'accepted')).toEqual({ text: '', revision: 8, failure: null });
  });

  it.each(['rejected', failure] as const)('keeps the original untrimmed text for %j until edited', (outcome) => {
    const failed = settleDraft(a, a.revision, outcome);
    expect(failed.text).toBe(a.text);
    expect(failed.failure).toBe(outcome);
    expect(editDraft(failed, 'next')).toEqual({ text: 'next', revision: 8, failure: null });
  });
});
