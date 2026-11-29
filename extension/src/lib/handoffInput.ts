/**
 * Builds the `Handoff` the worker sends to POST /v1/handoff (plan X11, X12). Pure: no clock, no chrome, no DOM.
 *
 * - url: the tab's URL for the button; `linkUrl ?? srcUrl` for the menu. Not a string, not parseable, not http(s)
 *   (blob:, data:, javascript:, ...), longer than URL_MAX UTF-16 units, holding a C0, DEL or C1 control character in
 *   the raw string, or with a username or password (R4): badLink, and nothing is sent.
 * - referer: null for the button; `reduceReferer(frameUrl ?? pageUrl)` for the menu, so no query, hash or userinfo
 *   leaves the browser. A value that cannot be reduced gives null, not the other field.
 * - pageTitle: control characters removed, every lone surrogate replaced by U+FFFD, then cut to TITLE_MAX units with
 *   no half pair at the end; empty gives null.
 * - userAgent: the browser's when `isUserAgent` accepts it, else null.
 * - candidates: for the button, the selection the worker read for the clicking frame (A4b, section 3.4), in that order;
 *   for the menu always []. cookies null (A5 relaxes it on both sides).
 */
import { TITLE_MAX, URL_MAX, isUserAgent, reduceReferer, type Candidate, type Handoff } from '../../../src/shared/protocol';
import { CONTROL } from '../../../src/shared/text';

export type MenuInfo = { linkUrl?: string | undefined; srcUrl?: string | undefined; frameUrl?: string | undefined; pageUrl?: string | undefined };

export type HandoffSource =
  | { source: 'button'; tabUrl: unknown; tabTitle: unknown }
  | { source: 'menu'; info: MenuInfo; tabTitle: unknown };

export type BuildResult = { ok: true; handoff: Handoff } | { ok: false; reason: 'badLink' };

/** Every control character, not only the first. */
const CONTROL_ALL = new RegExp(CONTROL.source, 'gu');
/**
 * R4: a C0 control character, DEL or a C1 control character anywhere in the raw URL string. Built from CONTROL's source
 * (as CONTROL_ALL is), so lint's no-control-regex has no literal to flag.
 */
const RAW_URL_CONTROL = new RegExp(`${CONTROL.source}|[\\u0080-\\u009f]`, 'u');
/**
 * NB-a: a lone surrogate, either a high one not followed by a low one or a low one not preceded by a high one. No u flag:
 * the pattern must see single UTF-16 units.
 */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** True for a high surrogate (the first unit of a pair). */
const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;

/**
 * X12: control characters out first, then every lone surrogate replaced by U+FFFD (NB-a, as toWellFormed does), then at
 * most TITLE_MAX units, never ending in half a pair; empty gives null.
 */
export function cleanTitle(title: unknown): string | null {
  if (typeof title !== 'string') return null;
  let out = title.replace(CONTROL_ALL, '').replace(LONE_SURROGATE, '\ufffd');
  if (out.length > TITLE_MAX) {
    out = out.slice(0, TITLE_MAX);
    // A pair that straddles the cut is dropped whole.
    if (isHighSurrogate(out.charCodeAt(out.length - 1))) out = out.slice(0, -1);
  }
  return out === '' ? null : out;
}

/**
 * An http(s) URL of at most URL_MAX units with no control character in the raw string (R4: the URL parser drops some
 * that the route refuses) and no username or password once parsed (R4: the route refuses userinfo). The text itself is
 * sent unchanged.
 */
function isSendableUrl(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > URL_MAX || RAW_URL_CONTROL.test(v)) return false;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return false;
  }
  if (url.username !== '' || url.password !== '') return false;
  return url.protocol === 'http:' || url.protocol === 'https:';
}

export function buildHandoff(input: HandoffSource, userAgent: unknown, candidates: readonly Candidate[] = []): BuildResult {
  const url = input.source === 'button' ? input.tabUrl : (input.info.linkUrl ?? input.info.srcUrl);
  if (!isSendableUrl(url)) return { ok: false, reason: 'badLink' };
  const referer = input.source === 'button' ? null : reduceReferer(input.info.frameUrl ?? input.info.pageUrl);
  return {
    ok: true,
    handoff: {
      source: input.source,
      url,
      pageTitle: cleanTitle(input.tabTitle),
      referer,
      userAgent: isUserAgent(userAgent) ? userAgent : null,
      candidates: input.source === 'button' ? [...candidates] : [],
      cookies: null,
    },
  };
}
