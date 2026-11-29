import { describe, expect, it, vi } from 'vitest';
import * as reasons from '../../src/main/appReason';
import { safeClassify, safeReason } from '../../src/main/logins/safeReason';
import { classifyError, RULE_REASONS } from '../../src/main/ytdlp/parse';

const rows = ['DRM', 'members-only', 'geo-restricted', 'private video', 'has been removed', 'ENOSPC', 'EACCES', 'unsupported URL'];
describe('C17 signed-in classifier', () => {
  it('covers the classifier table in priority order', () => {
    expect(rows.map(t => classifyError(t).reason)).toEqual(RULE_REASONS);
  });
  it.each([...rows, 'private video\nlog in', 'log in\nprivate video'])('keeps outcome, reason and retryability for %j', (text) => {
    expect(safeReason(text)).toBe(classifyError(text).reason);
    expect(safeClassify(text)).toStrictEqual(classifyError(text));
  });
  it.each(['', 'noise', 'ERROR: earlier\nERROR: private-fixture-marker', 'ERROR: private-fixture-marker\nnoise'])('hides unmatched evidence %#', (text) => {
    expect(safeReason(text)).toBe(reasons.SIGN_IN_HIDDEN);
    expect(safeClassify(text)).toStrictEqual({ outcome: 'failed', reason: reasons.SIGN_IN_HIDDEN, retryable: true });
  });
  it('fails closed for a matched untrusted reason', () => {
    const spy = vi.spyOn(reasons, 'isAppReason').mockReturnValue(false);
    try {
      expect(safeReason('DRM')).toBe(reasons.SIGN_IN_HIDDEN);
      expect(safeClassify('DRM')).toStrictEqual({ outcome: 'failed', reason: reasons.SIGN_IN_HIDDEN, retryable: true });
    } finally { spy.mockRestore(); }
  });
});
