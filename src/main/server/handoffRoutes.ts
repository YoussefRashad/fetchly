/**
 * The two A3 routes (plan 4.4): POST /v1/handoff and POST /v1/handoff/result. The server has run every step of the
 * check order, the token included; a handler checks its body's exact shape and every field before the slot is asked.
 * No error body names a field or echoes a value.
 */
import { BODY_LIMIT, LARGE_BODY_LIMIT, REQUEST_ID_RE, TITLE_MAX, URL_MAX, isUserAgent, reduceReferer, type ErrorToken, type Handoff } from '../../shared/protocol';
import { CONTROL } from '../../shared/text';
import type { Handoffs } from '../handoff';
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
        // A3-Q7: candidates (A4) and cookies (A5) are not accepted yet.
        if (!Array.isArray(candidates) || candidates.length !== 0) return BAD_REQUEST;
        if (cookies !== null) return BAD_REQUEST;
        // A token route always has its pairing; a missing one is refused like a bad body.
        if (pairing === null) return BAD_REQUEST;
        const accepted = handoff.accept(
          { source, url: link, pageTitle: pageTitle as string | null, referer: reduced, userAgent: userAgent as string | null, candidates: [], cookies: null },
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
