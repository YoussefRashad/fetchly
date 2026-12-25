/**
 * Wire protocol v1 between the app's local server and the browser extension: limits, formats, error
 * tokens and the A1 request and response types. Imported by the main process and by the extension, so
 * it has no Node imports.
 */

import { CONTROL } from './text';

export const PROTOCOL = 1;

/** The port the server listens on when settings.json holds none, or an invalid one (never clamped). */
export const DEFAULT_SERVER_PORT = 38917;
export const PORT_MIN = 1024;
export const PORT_MAX = 65535;

/** A whole number from PORT_MIN to PORT_MAX, of type number. No coercion: "38917" is not a port. */
export function isServerPort(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= PORT_MIN && v <= PORT_MAX;
}

/** Body limit of every route but /v1/handoff and /v1/logins. */
export const BODY_LIMIT = 64 * 1024;
/** Body limit of /v1/handoff and /v1/logins (A3, A6). */
export const LARGE_BODY_LIMIT = 512 * 1024;

/** An unpacked Chrome or Edge extension: 32 letters a to p. */
export const ORIGIN_RE = /^chrome-extension:\/\/[a-p]{32}$/u;
/** 16 random bytes, base64url without padding. */
export const PAIRING_ID_RE = /^[A-Za-z0-9_-]{22}$/u;
/** 32 random bytes, base64url without padding. */
export const NONCE_RE = /^[A-Za-z0-9_-]{43}$/u;
/** 32 random bytes, base64url without padding. */
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/u;

/** 32 symbols, without I, L, O and U. */
export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_RE = /^[0-9A-HJKMNP-TV-Z]{8}$/u;

/** The longest label, in UTF-16 code units. */
export const LABEL_MAX = 40;
export const MAX_PAIRINGS = 4;

/** proofKey = HMAC-SHA256(key = the token's ASCII bytes, message = this text). */
export const PROOF_KEY_LABEL = 'fetchly-server-proof-v1';

/** The longest Referer, in UTF-16 code units, before and after reduceReferer. */
export const REFERER_MAX = 2048;
/** The longest User-Agent, in characters (all ASCII, so also UTF-16 units and bytes). */
export const UA_MAX = 512;

const PRINTABLE_NO_SPACE = /^[\x21-\x7E]+$/u;
const PRINTABLE = /^[\x20-\x7E]+$/u;

/**
 * The Referer A3 sends and stores: origin + pathname of an http(s) URL, so no query, no hash and no userinfo.
 * null for a non-string, more than REFERER_MAX UTF-16 units, a control character, an unparsable text, a scheme
 * other than http(s), or userinfo; and when the result is longer than REFERER_MAX, is not printable ASCII without
 * spaces, or holds a `"` (aria2 rewrites it, PA3-6b). Never throws. A stored value is valid when it equals its own
 * reduction.
 */
export function reduceReferer(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > REFERER_MAX || CONTROL.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  const reduced = url.origin + url.pathname;
  if (reduced.length > REFERER_MAX || !PRINTABLE_NO_SPACE.test(reduced) || reduced.includes('"')) return null;
  return reduced;
}

/** A User-Agent A3 accepts: 1 to UA_MAX characters, each printable ASCII (U+0020 to U+007E). Never throws. */
export function isUserAgent(v: unknown): v is string {
  return typeof v === 'string' && v.length >= 1 && v.length <= UA_MAX && PRINTABLE.test(v);
}

/** Bidirectional formatting characters: U+200E, U+200F, U+202A..U+202E, U+2066..U+2069. */
export const BIDI = /[‎‏‪-‮⁦-⁩]/u;

/** The UTF-8 message of the server proof; the port in decimal. */
export function helloInput(pairingId: string, port: number, nonce: string): string {
  return `fetchly-hello-v1\n${pairingId}\n${port}\n${nonce}`;
}

/** What Settings shows and the popup reads: `<port>-<code>`. */
export function formatPairingString(port: number, code: string): string {
  return `${port}-${code}`;
}

const PAIRING_STRING_RE = /^([1-9][0-9]{3,4})-([0-9A-HJKMNP-TV-Z]{8})$/u;

/** The port and code of a pairing string, or null when it is not exactly `<port>-<code>`. Never throws. */
export function parsePairingString(s: string): { port: number; code: string } | null {
  if (typeof s !== 'string') return null;
  const m = PAIRING_STRING_RE.exec(s);
  if (!m || m[1] === undefined || m[2] === undefined) return null;
  const port = Number(m[1]);
  if (!isServerPort(port)) return null;
  return { port, code: m[2] };
}

/** Every error token of the wire protocol (architecture section 3). */
export type ErrorToken =
  | 'bad_request'
  | 'bad_host'
  | 'not_found'
  | 'preflight_refused'
  | 'method_not_allowed'
  | 'bad_origin'
  | 'bad_content_type'
  | 'too_large'
  | 'bad_token'
  | 'rate_limited'
  | 'pairing_closed'
  | 'bad_code'
  | 'unknown_pairing'
  | 'busy'
  | 'not_ready'
  | 'unknown_request'
  | 'storage_unavailable'
  | 'bad_site';

export interface ErrorBody {
  error: ErrorToken;
}

/** POST /v1/pair (no token). */
export interface PairRequest {
  code: string;
  label: string;
}
export interface PairResponse {
  pairingId: string;
  token: string;
  protocol: typeof PROTOCOL;
  appVersion: string;
}

/** POST /v1/hello (no token). */
export interface HelloRequest {
  pairingId: string;
  nonce: string;
}
export interface HelloResponse {
  proof: string;
}

/** POST /v1/status. `engine` is EngineStatus['state']. */
export type StatusRequest = Record<string, never>;
export interface StatusResponse {
  app: 'fetchly';
  protocol: typeof PROTOCOL;
  appVersion: string;
  engine: 'notInstalled' | 'starting' | 'ready' | 'error';
}

/** POST /v1/unpair. */
export type UnpairRequest = Record<string, never>;
export type UnpairResponse = Record<string, never>;

/** The longest hand-off url, in UTF-16 code units. */
export const URL_MAX = 8192;
/** The longest page title, in UTF-16 code units. */
export const TITLE_MAX = 512;
/** The most candidates in one hand-off (A4: a button hand-off sends and the route accepts 0 to 20; a menu one only []). */
export const CANDIDATES_MAX = 20;
/** The longest candidate `contentType`, in characters (all printable ASCII, so also UTF-16 units). */
export const CONTENT_TYPE_MAX = 255;
/** Every `Candidate.kind` (A4). */
export const CANDIDATE_KINDS = ['file', 'hls', 'dash'] as const satisfies readonly Candidate['kind'][];

/** Y5: segment, subtitle and key paths. */
const EXCLUDED_SUFFIXES = ['.ts', '.m4s', '.m4f', '.cmfv', '.cmfa', '.aac', '.vtt', '.key'];
export function excludedMediaPath(pathname: string): boolean {
  return EXCLUDED_SUFFIXES.some(suffix => pathname.endsWith(suffix));
}
/** The `message` of a `no_video` result (A4, plan 4.5). */
export const NO_VIDEO_MESSAGE = 'no downloadable video found on this page';

const CONTENT_TYPE_RE = /^[\x20-\x7E]{1,255}$/u;

/** A candidate `contentType` A4 accepts: 1 to CONTENT_TYPE_MAX characters, each printable ASCII (U+0020 to U+007E). Never throws. */
export function isContentType(v: unknown): v is string {
  return typeof v === 'string' && CONTENT_TYPE_RE.test(v);
}
/** The most cookies in one hand-off (A5: a menu hand-off; a button one sends only null). */
export const COOKIES_MAX = 300;
/** A5 C1: the longest `name` plus `value` of one cookie, in UTF-16 code units (all printable ASCII, so also bytes). */
export const COOKIE_PAIR_MAX = 4096;
/** A5 C1: the longest cookie `domain`, in UTF-16 code units. */
export const COOKIE_DOMAIN_MAX = 255;
/** A5 C1: the longest cookie `path`, in UTF-16 code units. */
export const COOKIE_PATH_MAX = 1024;
/** The longest `message` of a hand-off result, in UTF-16 code units. */
export const MESSAGE_MAX = 300;
/** A hand-off request id: 16 random bytes, base64url without padding. */
export const REQUEST_ID_RE = /^[A-Za-z0-9_-]{22}$/u;

/** Every outcome of a hand-off (architecture section 3). */
export const OUTCOMES = ['opened', 'app_busy', 'app_unresponsive', 'no_video', 'protected', 'login_required', 'login_expired', 'probe_failed'] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** A media URL the browser saw (A4). In a hand-off's `candidates`, array order is the extension's selection order (DR6). */
export interface Candidate {
  url: string;
  kind: 'file' | 'hls' | 'dash';
  /** The Referer the browser sent for this URL. */
  referer: string | null;
  contentType: string | null;
  /** Content-Length of a 200 answer, or the total after `/` in Content-Range of a 206 answer (A4 DR5); null = unknown. */
  size: number | null;
}

/** One site cookie (A5, menu only). */
export interface WireCookie {
  name: string;
  value: string;
  domain: string;
  hostOnly: boolean;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  /** Unix seconds; null = a session cookie. */
  expires: number | null;
}

/** The eight keys of a wire cookie. */
const WIRE_COOKIE_KEYS: readonly string[] = ['name', 'value', 'domain', 'hostOnly', 'path', 'secure', 'httpOnly', 'expires'] satisfies (keyof WireCookie)[];
/** Printable ASCII without `;` and `=`. */
const COOKIE_NAME_RE = /^[\x20-\x3A\x3C\x3E-\x7E]*$/u;
/** Printable ASCII without `;`. */
const COOKIE_VALUE_RE = /^[\x20-\x3A\x3C-\x7E]*$/u;
/** Lower-case labels of letters, digits, `_` and `-`, joined by single dots; one optional leading dot. */
const COOKIE_DOMAIN_RE = /^\.?[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/u;
/** `/`, then printable ASCII. */
const COOKIE_PATH_RE = /^\/[\x20-\x7E]*$/u;

/**
 * A5 C1: one cookie as the extension sends it and the route accepts it. True only for a plain object with exactly the
 * eight WireCookie keys: `name` printable ASCII without `;` and `=`, `value` printable ASCII without `;`, not both
 * empty, together at most COOKIE_PAIR_MAX units; `domain` lower-case labels (an optional leading dot; no `[`, `:` or
 * trailing dot, so an IPv6 host never gets a cookie), at most COOKIE_DOMAIN_MAX units; `hostOnly`, `secure`,
 * `httpOnly` booleans, `hostOnly: true` only without a leading dot; `path` starting with `/`, printable ASCII, at most
 * COOKIE_PATH_MAX units; `expires` null or a safe integer of 0 or more. No control character passes any field, so a
 * Netscape cookie-file row can never be split and a `Cookie` header can never be made ambiguous. Never throws.
 */
export function isWireCookie(v: unknown): v is WireCookie {
  try {
    return checkWireCookie(v);
  } catch {
    // A hostile object (a throwing getter or proxy trap) is not a cookie.
    return false;
  }
}

function checkWireCookie(v: unknown): v is WireCookie {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return false;
  const o = v as Record<string, unknown>;
  // Every own key, symbols and non-enumerable ones included: exactly the eight.
  const own = Reflect.ownKeys(o);
  if (own.length !== WIRE_COOKIE_KEYS.length || !WIRE_COOKIE_KEYS.every((k) => Object.prototype.hasOwnProperty.call(o, k))) return false;
  const { name, value, domain, hostOnly, path, secure, httpOnly, expires } = o;
  if (typeof name !== 'string' || typeof value !== 'string' || !COOKIE_NAME_RE.test(name) || !COOKIE_VALUE_RE.test(value)) return false;
  if ((name === '' && value === '') || name.length + value.length > COOKIE_PAIR_MAX) return false;
  if (typeof domain !== 'string' || domain.length > COOKIE_DOMAIN_MAX || !COOKIE_DOMAIN_RE.test(domain)) return false;
  if (typeof hostOnly !== 'boolean' || typeof secure !== 'boolean' || typeof httpOnly !== 'boolean') return false;
  if (hostOnly && domain.startsWith('.')) return false;
  if (typeof path !== 'string' || path.length > COOKIE_PATH_MAX || !COOKIE_PATH_RE.test(path)) return false;
  return expires === null || (typeof expires === 'number' && Number.isSafeInteger(expires) && expires >= 0);
}

/** POST /v1/handoff (token). */
export interface Handoff {
  source: 'button' | 'menu';
  /** button: the tab's URL; menu: the link or media URL. */
  url: string;
  pageTitle: string | null;
  /** menu: the URL of the frame holding the link; null for button. */
  referer: string | null;
  /** The browser's User-Agent. */
  userAgent: string | null;
  /** A4: button, at most CANDIDATES_MAX in the extension's order; menu: always []. */
  candidates: Candidate[];
  /** A5, menu only; null = not sent. */
  cookies: WireCookie[] | null;
}
export interface HandoffAccepted {
  requestId: string;
}

/** POST /v1/handoff/result (token): body `{ requestId }`. */
export type HandoffResult = { state: 'pending' } | { state: 'done'; outcome: Outcome; message: string };
