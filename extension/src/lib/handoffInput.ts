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
import {
  COOKIES_MAX,
  TITLE_MAX,
  URL_MAX,
  isUserAgent,
  isWireCookie,
  reduceReferer,
  type Candidate,
  type Handoff,
  type WireCookie,
} from '../../../src/shared/protocol';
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

/** One element of the browser cookie reader's answer as a wire cookie, or null when it cannot be one (C6). May throw. */
function toWireCookie(raw: unknown): WireCookie | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const c = raw as Record<string, unknown>;
  // Frozen: a partitioned cookie is never sent.
  if (c['partitionKey'] !== undefined) return null;
  const domain = c['domain'];
  const expirationDate = c['expirationDate'];
  const mapped = {
    name: c['name'],
    value: c['value'],
    domain: typeof domain === 'string' ? domain.toLowerCase() : domain,
    hostOnly: c['hostOnly'],
    path: c['path'],
    secure: c['secure'],
    httpOnly: c['httpOnly'],
    expires: c['session'] === true ? null : typeof expirationDate === 'number' ? Math.floor(expirationDate) : undefined,
  };
  return isWireCookie(mapped) ? mapped : null;
}

/**
 * A5 C6: the browser's cookies for a menu hand-off as wire cookies, in order. A non-array gives null. An element that
 * is not an object, is partitioned, or does not pass isWireCookie once mapped is dropped (also one whose fields cannot
 * be read). More than COOKIES_MAX left gives null, never a cut list. Never throws.
 */
export function toWireCookies(raw: unknown): WireCookie[] | null {
  const list: WireCookie[] = [];
  try {
    if (!Array.isArray(raw)) return null;
    const length: unknown = (raw as unknown[]).length;
    // A proxy can answer any length; only a real array length is walked (review A5-16).
    if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0 || length > 2 ** 32 - 1) return null;
    for (let i = 0; i < length; i += 1) {
      let cookie: WireCookie | null;
      try {
        cookie = toWireCookie((raw as unknown[])[i]);
      } catch {
        cookie = null;
      }
      if (cookie !== null) list.push(cookie);
      if (list.length > COOKIES_MAX) return null; // more than the cap: never a cut list, and no need to read further
    }
  } catch {
    // A collection that cannot be read (a revoked proxy, a throwing length) sends nothing.
    return null;
  }
  return list.length > COOKIES_MAX ? null : list;
}
