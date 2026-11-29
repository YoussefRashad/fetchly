/**
 * The two A3 routes (plan 4.4): POST /v1/handoff and POST /v1/handoff/result. The server has run every step of the
 * check order, the token included; a handler checks its body's exact shape and every field before the slot is asked.
 * No error body names a field or echoes a value.
 */
import {
  BODY_LIMIT,
  CANDIDATE_KINDS,
  CANDIDATES_MAX,
  COOKIES_MAX,
  LARGE_BODY_LIMIT,
  REQUEST_ID_RE,
  TITLE_MAX,
  URL_MAX,
  isContentType,
  isUserAgent,
  isWireCookie,
  reduceReferer,
  type Candidate,
  type ErrorToken,
  type Handoff,
  type WireCookie,
} from '../../shared/protocol';
import { CONTROL } from '../../shared/text';
import type { Handoffs } from '../handoff';
import { cookiesFor } from '../logins/cookiesFor';
import { validateUrl } from '../probe';
import type { Reply, Route } from './routes';

const error = (status: number, token: ErrorToken): Reply => ({ status, body: { error: token } });
const BAD_REQUEST = error(400, 'bad_request');

/** The seven keys of a hand-off. */
const HANDOFF_KEYS: readonly string[] = ['source', 'url', 'pageTitle', 'referer', 'userAgent', 'candidates', 'cookies'] satisfies (keyof Handoff)[];

/** True when the object has exactly these keys, in any order. */
function hasExactKeys(body: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(body);
  return own.length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(body, k));
}

/** The hand-off url as validateUrl gives it: 1 to URL_MAX units, no control character, http(s), no userinfo; else null. */
function checkedUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length < 1 || v.length > URL_MAX || CONTROL.test(v)) return null;
  let url: string;
  let parsed: URL;
  try {
    url = validateUrl(v);
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.username !== '' || parsed.password !== '') return null;
  return url;
}

/** The five keys of a candidate. */
const CANDIDATE_KEYS: readonly string[] = ['url', 'kind', 'referer', 'contentType', 'size'] satisfies (keyof Candidate)[];

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isKind = (v: unknown): v is Candidate['kind'] => (CANDIDATE_KINDS as readonly unknown[]).includes(v);
const isSize = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);

/**
 * Y27: one candidate with exactly the five keys, each field valid, its Referer reduced; else null. The url is checked as
 * the hand-off url is (checkedUrl) and passed on as sent: fallback.ts uses the parser's href of it.
 */
function checkedCandidate(v: unknown): Candidate | null {
  if (!isPlainObject(v) || !hasExactKeys(v, CANDIDATE_KEYS)) return null;
  const { url, kind, referer, contentType, size } = v;
  if (typeof url !== 'string' || checkedUrl(url) === null) return null;
  if (!isKind(kind)) return null;
  let reduced: string | null = null;
  if (referer !== null) {
    reduced = reduceReferer(referer);
    if (reduced === null) return null;
  }
  if (contentType !== null && !isContentType(contentType)) return null;
  if (!isSize(size)) return null;
  return { url, kind, referer: reduced, contentType, size };
}

/** Y27: `menu` carries no candidate, `button` 0 to CANDIDATES_MAX valid ones; the accepted list, or null. */
function checkedCandidates(v: unknown, source: Handoff['source']): Candidate[] | null {
  if (!Array.isArray(v) || v.length > (source === 'menu' ? 0 : CANDIDATES_MAX)) return null;
  const list: Candidate[] = [];
  for (const item of v) {
    const c = checkedCandidate(item);
    if (c === null) return null;
    list.push(c);
  }
  return list;
}

/**
 * A5 C2, C3: a hand-off's cookies. null stays null; on a `menu` hand-off, an array of at most COOKIES_MAX elements
 * each passing isWireCookie becomes the subset a browser would send to `link` (cookiesFor). Anything else (a `button`
 * with any non-null value, `[]` included; a non-array; too many; one bad element): undefined, the body is refused.
 */
function checkedCookies(v: unknown, source: Handoff['source'], link: string): WireCookie[] | null | undefined {
  if (v === null) return null;
  if (source !== 'menu' || !Array.isArray(v) || v.length > COOKIES_MAX) return undefined;
  const list: WireCookie[] = [];
  for (const item of v) {
    if (!isWireCookie(item)) return undefined;
    list.push(item);
  }
  return cookiesFor(link, list);
}

const isTitle = (v: unknown): boolean => v === null || (typeof v === 'string' && v.length >= 1 && v.length <= TITLE_MAX && !CONTROL.test(v));

/** The A3 routes; the caller registers them after the A1 routes. */
export function a3Routes(env: { handoff: Pick<Handoffs, 'accept' | 'result'> }): Route[] {
  const { handoff } = env;
  return [
    {
      path: '/v1/handoff',
      auth: 'token',
      bodyLimit: LARGE_BODY_LIMIT,
      handle({ body, pairing }) {
        if (!hasExactKeys(body, HANDOFF_KEYS)) return BAD_REQUEST;
        const { source, url, pageTitle, referer, userAgent, candidates, cookies } = body;
        if (source !== 'button' && source !== 'menu') return BAD_REQUEST;
        const link = checkedUrl(url);
        if (link === null) return BAD_REQUEST;
        // Only a menu hand-off carries a Referer; it is stored reduced (no query, no hash), whatever the extension sent.
        let reduced: string | null = null;
        if (referer !== null) {
          if (source !== 'menu') return BAD_REQUEST;
          reduced = reduceReferer(referer);
          if (reduced === null) return BAD_REQUEST;
        }
        if (userAgent !== null && !isUserAgent(userAgent)) return BAD_REQUEST;
        if (!isTitle(pageTitle)) return BAD_REQUEST;
        // Y27: a button hand-off carries 0 to 20 candidates, each Referer reduced; a menu one none. A host the rule rejects
        // and a repeated url are not refused here: fallback.ts drops them.
        const list = checkedCandidates(candidates, source);
        if (list === null) return BAD_REQUEST;
        // C2: null, or on a menu hand-off 0 to COOKIES_MAX valid cookies; C3: kept only as the browser would send them
        // to the hand-off url (an empty result is []). Nothing of a refused cookie is echoed.
        const kept = checkedCookies(cookies, source, link);
        if (kept === undefined) return BAD_REQUEST;
        // A token route always has its pairing; a missing one is refused like a bad body.
        if (pairing === null) return BAD_REQUEST;
        const accepted = handoff.accept(
          {
            source,
            url: link,
            pageTitle: pageTitle as string | null,
            referer: reduced,
            userAgent: userAgent as string | null,
            candidates: list,
            cookies: kept,
          },
          pairing.id,
        );
        if (accepted.ok) return { status: 200, body: { requestId: accepted.requestId } };
        return accepted.error === 'busy' ? error(429, 'busy') : error(503, 'not_ready');
      },
    },
    {
      path: '/v1/handoff/result',
      auth: 'token',
      bodyLimit: BODY_LIMIT,
      handle({ body, pairing }) {
        if (!hasExactKeys(body, ['requestId'])) return BAD_REQUEST;
        const { requestId } = body;
        if (typeof requestId !== 'string' || !REQUEST_ID_RE.test(requestId)) return BAD_REQUEST;
        if (pairing === null) return BAD_REQUEST;
        const result = handoff.result(requestId, pairing.id);
        return result === null ? error(404, 'unknown_request') : { status: 200, body: result };
      },
    },
  ];
}
