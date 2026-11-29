/**
 * A5 C17: the reasons of a run given cookies. Only a matched classifier rule whose reason is one of Fetchly's own texts
 * passes; anything else (a tool's own `ERROR:` line included, which may echo a cookie) becomes SIGN_IN_HIDDEN. Fail
 * closed. Both functions take exactly the string classifyError takes at that site.
 */
import { isAppReason, SIGN_IN_HIDDEN, type AppReason } from '../appReason';
import { classifyError, RULE_REASONS, ruleIndex, type Classified } from '../ytdlp/parse';

/** The probe's reason for this evidence: the matched rule's app text, else SIGN_IN_HIDDEN. */
export function safeReason(evidence: string): AppReason {
  const i = ruleIndex(evidence);
  const r = i === -1 ? SIGN_IN_HIDDEN : (RULE_REASONS[i] ?? SIGN_IN_HIDDEN);
  return isAppReason(r) ? r : SIGN_IN_HIDDEN;
}

/** The engine's classification of this stderr: classifyError's when a rule matched with an app text, else a hidden failure. */
export function safeClassify(stderr: string): Classified {
  const c = classifyError(stderr);
  if (ruleIndex(stderr) !== -1 && isAppReason(c.reason)) return c;
  return { outcome: 'failed', reason: SIGN_IN_HIDDEN, retryable: true };
}
