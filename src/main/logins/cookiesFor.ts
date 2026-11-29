/**
 * A5 C15: which one-shot cookies a browser would send to a URL, and the `Cookie` header made of them. Pure: no I/O, no
 * clock (`expires` is ignored, Q13), never throws, never logs.
 */
import { isIP } from 'node:net';
import type { WireCookie } from '../../shared/protocol';

/** RFC 6265 5.1.4: the cookie path equals the request path, or is a prefix of it at a `/` boundary. */
function pathMatches(requestPath: string, cookiePath: string): boolean {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  return cookiePath.endsWith('/') || requestPath[cookiePath.length] === '/';
}

/** The domain rule: a host-only cookie on its exact host; otherwise its domain or a subdomain of it (an IPv4 host: exact only). */
function domainMatches(host: string, c: WireCookie): boolean {
  if (c.hostOnly) return host === c.domain;
  const d = c.domain.startsWith('.') ? c.domain.slice(1) : c.domain;
  if (host === d) return true;
  if (isIP(host) === 4) return false;
  return host.endsWith(`.${d}`);
}

/**
 * The cookies of `cookies`, in input order, a browser would send to `url`: an http(s) URL only (else `[]`); a host
 * with a trailing dot or a bracketed IPv6 host gets `[]`; then the domain, path and secure rules each cookie must pass.
 */
export function cookiesFor(url: string, cookies: readonly WireCookie[]): WireCookie[] {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return [];
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return [];
  const host = parsed.hostname;
  if (host === '' || host.endsWith('.') || host.startsWith('[')) return [];
  const requestPath = parsed.pathname === '' ? '/' : parsed.pathname;
  const secure = parsed.protocol === 'https:';
  return cookies.filter((c) => domainMatches(host, c) && pathMatches(requestPath, c.path) && (secure || !c.secure));
}

/** `name=value` per cookie (just `value` when the name is empty), joined by `; `; null for an empty list. */
export function cookieHeader(cookies: readonly WireCookie[]): string | null {
  if (cookies.length === 0) return null;
  return cookies.map((c) => (c.name === '' ? c.value : `${c.name}=${c.value}`)).join('; ');
}
