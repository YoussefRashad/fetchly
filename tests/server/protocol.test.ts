import { cookie } from '../logins/fixtures';
import { COOKIE_PAIR_MAX, COOKIE_DOMAIN_MAX, COOKIE_PATH_MAX, isWireCookie } from '../../src/shared/protocol';
// A1 Task 4 (protocol part): src/shared/protocol.ts, shared by main and the extension (no Node imports).
//
// Enumeration (R2-6, S20, section 2): the matchers of this module are ORIGIN_RE, PAIRING_ID_RE, NONCE_RE,
// TOKEN_RE, CODE_RE and BIDI. None has a g or y flag (a stateful regex gives two different answers in a row).
// BIDI covers exactly U+200E, U+200F, U+202A..U+202E and U+2066..U+2069.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BIDI,
  CANDIDATES_MAX,
  CANDIDATE_KINDS,
  CONTENT_TYPE_MAX,
  NO_VIDEO_MESSAGE,
  isContentType,
  CODE_ALPHABET,
  CODE_RE,
  COOKIES_MAX,
  DEFAULT_SERVER_PORT,
  LABEL_MAX,
  MAX_PAIRINGS,
  MESSAGE_MAX,
  NONCE_RE,
  ORIGIN_RE,
  OUTCOMES,
  PAIRING_ID_RE,
  PORT_MAX,
  PORT_MIN,
  PROOF_KEY_LABEL,
  PROTOCOL,
  REFERER_MAX,
  REQUEST_ID_RE,
  TITLE_MAX,
  TOKEN_RE,
  UA_MAX,
  URL_MAX,
  formatPairingString,
  helloInput,
  isServerPort,
  isUserAgent,
  parsePairingString,
  reduceReferer,
  type Candidate,
  type ErrorToken,
  type Handoff,
  type HandoffAccepted,
  type HandoffResult,
  type Outcome,
  type WireCookie,
} from '../../src/shared/protocol';

const chr = (code: number): string => String.fromCodePoint(code);

/** parsePairingString may return null or throw to reject; both are a rejection. */
function parsed(s: string): { port: number; code: string } | null {
  try {
    return parsePairingString(s);
  } catch {
    return null;
  }
}

describe('constants', () => {
  it('has the frozen values', () => {
    expect(PROTOCOL).toBe(1);
    expect(DEFAULT_SERVER_PORT).toBe(38917);
    expect(PORT_MIN).toBe(1024);
    expect(PORT_MAX).toBe(65535);
    expect(LABEL_MAX).toBe(40);
    expect(MAX_PAIRINGS).toBe(4);
    expect(PROOF_KEY_LABEL).toBe('fetchly-server-proof-v1');
  });

  it('CODE_ALPHABET is the 32 symbols of S3, without I, L, O and U', () => {
    expect(CODE_ALPHABET).toBe('0123456789ABCDEFGHJKMNPQRSTVWXYZ');
    expect(CODE_ALPHABET).toHaveLength(32);
    expect(new Set(CODE_ALPHABET).size).toBe(32);
    for (const c of 'ILOU') expect(CODE_ALPHABET.includes(c)).toBe(false);
  });

  it('the A1 error tokens are all in the ErrorToken union (compile-time check, tsc)', () => {
    const tokens = [
      'bad_request',
      'bad_host',
      'not_found',
      'preflight_refused',
      'method_not_allowed',
      'bad_origin',
      'bad_content_type',
      'too_large',
      'bad_token',
      'rate_limited',
      'pairing_closed',
      'bad_code',
      'unknown_pairing',
    ] satisfies ErrorToken[];
    expect(new Set(tokens).size).toBe(13);
  });

  it('has no Node imports: the extension bundles this file', () => {
    const source = readFileSync(join(__dirname, '..', '..', 'src', 'shared', 'protocol.ts'), 'utf8');
    expect(source).not.toMatch(/from\s+['"]node:/u);
    expect(source).not.toMatch(/\brequire\s*\(/u);
    expect(source).not.toMatch(/from\s+['"](fs|path|crypto|http|net|os|buffer)['"]/u);
  });
});

describe('isServerPort', () => {
  it.each([1024, 1025, 38917, 40000, 65534, 65535])('accepts %i', (v) => {
    expect(isServerPort(v)).toBe(true);
  });

  it.each<[string, unknown]>([
    ['one below the range', 1023],
    ['one above the range', 65536],
    ['zero', 0],
    ['negative', -1],
    ['a privileged port', 80],
    ['a fraction', 38917.5],
    ['a numeric string', '38917'],
    ['null', null],
    ['undefined', undefined],
    ['true', true],
    ['an empty array', []],
    ['an array holding a port', [38917]],
    ['an object', {}],
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
    ['Number.MAX_VALUE', Number.MAX_VALUE],
    ['-Infinity', Number.NEGATIVE_INFINITY],
    ['a bigint', 38917n],
    ['a Number object', new Number(38917)],
    ['the empty string', ''],
    ['a float that is whole', 38917.0000001],
  ])('refuses %s', (_name, v) => {
    expect(isServerPort(v)).toBe(false);
  });
});

describe('the matchers carry no g or y flag', () => {
  it.each([
    ['ORIGIN_RE', ORIGIN_RE],
    ['PAIRING_ID_RE', PAIRING_ID_RE],
    ['NONCE_RE', NONCE_RE],
    ['TOKEN_RE', TOKEN_RE],
    ['CODE_RE', CODE_RE],
    ['BIDI', BIDI],
  ])('%s', (_name, re) => {
    expect(re.global).toBe(false);
    expect(re.sticky).toBe(false);
  });

  it('two tests in a row agree', () => {
    const origin = `chrome-extension://${'a'.repeat(32)}`;
    expect(ORIGIN_RE.test(origin)).toBe(true);
    expect(ORIGIN_RE.test(origin)).toBe(true);
    expect(CODE_RE.test('01234567')).toBe(true);
    expect(CODE_RE.test('01234567')).toBe(true);
    expect(BIDI.test('\u202e')).toBe(true);
    expect(BIDI.test('\u202e')).toBe(true);
  });
});

describe('ORIGIN_RE', () => {
  const ext = (id: string): string => `chrome-extension://${id}`;

  it.each([
    ['32 letters a to p, all a', 'a'.repeat(32)],
    ['32 letters a to p, all p', 'p'.repeat(32)],
    ['32 letters a to p, mixed', 'abcdefghijklmnop'.repeat(2)],
  ])('accepts %s', (_name, id) => {
    expect(ORIGIN_RE.test(ext(id))).toBe(true);
  });

  it.each([
    ['31 letters', ext('a'.repeat(31))],
    ['33 letters', ext('a'.repeat(33))],
    ['the letter q last', ext(`${'a'.repeat(31)}q`)],
    ['the letter q first', ext(`q${'a'.repeat(31)}`)],
    ['the letter z in the middle', ext(`${'a'.repeat(15)}z${'a'.repeat(16)}`)],
    ['uppercase', ext('A'.repeat(32))],
    ['one uppercase letter', ext(`${'a'.repeat(31)}A`)],
    ['a digit', ext(`${'a'.repeat(31)}1`)],
    ['a trailing slash', `${ext('a'.repeat(32))}/`],
    ['a path', `${ext('a'.repeat(32))}/popup.html`],
    ['a trailing newline', `${ext('a'.repeat(32))}\n`],
    ['a leading space', ` ${ext('a'.repeat(32))}`],
    ['https instead of chrome-extension', `https://${'a'.repeat(32)}`],
    ['moz-extension', `moz-extension://${'a'.repeat(32)}`],
    ['the string null', 'null'],
    ['the empty string', ''],
    ['no scheme', 'a'.repeat(32)],
    ['a different host with the id as subdomain', `https://${'a'.repeat(32)}.example.com`],
    ['two origins joined', `${ext('a'.repeat(32))}, ${ext('b'.repeat(32))}`],
  ])('rejects %s', (_name, value) => {
    expect(ORIGIN_RE.test(value)).toBe(false);
  });
});

describe('PAIRING_ID_RE (22 base64url characters)', () => {
  const b64 = (n: number): string => 'Ab3_-'.repeat(10).slice(0, n);

  it('accepts exactly 22', () => {
    expect(PAIRING_ID_RE.test(b64(22))).toBe(true);
    expect(PAIRING_ID_RE.test(Buffer.alloc(16, 7).toString('base64url'))).toBe(true);
  });

  it.each([
    ['21 characters', b64(21)],
    ['23 characters', b64(23)],
    ['0 characters', ''],
    ['43 characters', b64(43)],
    ['a plus sign', `${b64(21)}+`],
    ['a slash', `${b64(21)}/`],
    ['padding', `${b64(21)}=`],
    ['a space', `${b64(21)} `],
    ['a trailing newline', `${b64(22)}\n`],
    ['a leading newline', `\n${b64(22)}`],
  ])('rejects %s', (_name, v) => {
    expect(PAIRING_ID_RE.test(v)).toBe(false);
  });
});

describe.each([
  ['NONCE_RE', NONCE_RE],
  ['TOKEN_RE', TOKEN_RE],
])('%s (43 base64url characters)', (_name, re) => {
  const b64 = (n: number): string => 'Zy9_-'.repeat(10).slice(0, n);

  it('accepts exactly 43', () => {
    expect(re.test(b64(43))).toBe(true);
    expect(re.test(Buffer.alloc(32, 9).toString('base64url'))).toBe(true);
  });

  it.each([
    ['42 characters', b64(42)],
    ['44 characters', b64(44)],
    ['22 characters', b64(22)],
    ['the empty string', ''],
    ['a plus sign', `${b64(42)}+`],
    ['a slash', `${b64(42)}/`],
    ['padding', `${b64(42)}=`],
    ['an inner space', `${b64(21)} ${b64(21)}`],
    ['a trailing newline', `${b64(43)}\n`],
    ['a non-ASCII letter', `${b64(42)}é`],
  ])('rejects %s', (_n, v) => {
    expect(re.test(v)).toBe(false);
  });
});

describe('CODE_RE (8 symbols of CODE_ALPHABET)', () => {
  it.each(['01234567', 'ABCDEFGH', 'ZZZZZZZZ', '00000000', 'JKMNPQRS', 'TVWXYZ01'])('accepts %s', (code) => {
    expect(CODE_RE.test(code)).toBe(true);
  });

  it('accepts a code made of every alphabet symbol in turn', () => {
    for (let i = 0; i < CODE_ALPHABET.length; i += 8) {
      const code = (CODE_ALPHABET + CODE_ALPHABET).slice(i, i + 8);
      expect(CODE_RE.test(code), code).toBe(true);
    }
  });

  it.each([
    ['7 symbols', '0123456'],
    ['9 symbols', '012345678'],
    ['lowercase', 'abcdefgh'],
    ['one lowercase symbol', '0123456a'],
    ['the letter I', '0123456I'],
    ['the letter L', '0123456L'],
    ['the letter O', '0123456O'],
    ['the letter U', '0123456U'],
    ['a space', '0123456 '],
    ['a dash', '0123-567'],
    ['a trailing newline', '01234567\n'],
    ['the empty string', ''],
    ['a non-ASCII digit', '0123456٣'],
  ])('rejects %s', (_name, code) => {
    expect(CODE_RE.test(code)).toBe(false);
  });
});

describe('formatPairingString and parsePairingString', () => {
  it('format gives <port>-<code>', () => {
    expect(formatPairingString(38917, 'ABCDEFGH')).toBe('38917-ABCDEFGH');
    expect(formatPairingString(1024, '01234567')).toBe('1024-01234567');
  });

  it.each([1024, 1025, 38917, 40000, 65535])('parse round-trips format for port %i', (port) => {
    expect(parsePairingString(formatPairingString(port, 'ABCDEFGH'))).toEqual({ port, code: 'ABCDEFGH' });
  });

  it.each(['01234567', 'ZZZZZZZZ', 'JKMNPQRS'])('parse round-trips the code %s', (code) => {
    expect(parsePairingString(formatPairingString(38917, code))).toEqual({ port: 38917, code });
  });

  it.each<[string, string]>([
    ['no dash', '38917ABCDEFGH'],
    ['only the code', 'ABCDEFGH'],
    ['only the port', '38917'],
    ['the port below the range, 1023', '1023-ABCDEFGH'],
    ['the port above the range, 65536', '65536-ABCDEFGH'],
    ['the port zero', '0-ABCDEFGH'],
    ['a leading zero', '038917-ABCDEFGH'],
    ['a leading zero on a short port', '01024-ABCDEFGH'],
    ['an empty port', '-ABCDEFGH'],
    ['a 7-symbol code', '38917-ABCDEFG'],
    ['a 9-symbol code', '38917-ABCDEFGHJ'],
    ['the letter O in the code', '38917-ABCDEFGO'],
    ['the letter I in the code', '38917-ABCDEFGI'],
    ['a lowercase code (A2 upper-cases before parsing)', '38917-abcdefgh'],
    ['two dashes', '38917--ABCDEFGH'],
    ['a second dash and more', '38917-ABCDEFGH-1'],
    ['a leading space', ' 38917-ABCDEFGH'],
    ['a trailing space', '38917-ABCDEFGH '],
    ['a trailing newline', '38917-ABCDEFGH\n'],
    ['a fractional port', '38917.5-ABCDEFGH'],
    ['an exponent port', '1e4-ABCDEFGH'],
    ['a plus sign on the port', '+38917-ABCDEFGH'],
    ['a hex port', '0x9805-ABCDEFGH'],
    ['a space inside the port', '38 917-ABCDEFGH'],
    ['a negative port', '-38917-ABCDEFGH'],
    ['a huge port', '99999999999999999999-ABCDEFGH'],
    ['the empty string', ''],
  ])('rejects %s', (_name, s) => {
    expect(parsed(s)).toBeNull();
  });

  it('accepts the boundary ports 1024 and 65535 and rejects their neighbours', () => {
    expect(parsed('1024-ABCDEFGH')).toEqual({ port: 1024, code: 'ABCDEFGH' });
    expect(parsed('65535-ABCDEFGH')).toEqual({ port: 65535, code: 'ABCDEFGH' });
    expect(parsed('1023-ABCDEFGH')).toBeNull();
    expect(parsed('65536-ABCDEFGH')).toBeNull();
  });
});

describe('helloInput', () => {
  it('is fetchly-hello-v1, then the id, the decimal port and the nonce, one per line', () => {
    const id = 'A'.repeat(22);
    const nonce = 'n'.repeat(43);
    expect(helloInput(id, 38917, nonce)).toBe(`fetchly-hello-v1\n${id}\n38917\n${nonce}`);
  });

  it('changes with each of the three inputs', () => {
    const base = helloInput('A'.repeat(22), 38917, 'n'.repeat(43));
    expect(helloInput('B'.repeat(22), 38917, 'n'.repeat(43))).not.toBe(base);
    expect(helloInput('A'.repeat(22), 38918, 'n'.repeat(43))).not.toBe(base);
    expect(helloInput('A'.repeat(22), 38917, 'm'.repeat(43))).not.toBe(base);
  });
});

describe('BIDI (R2-6: it lives in protocol.ts)', () => {
  const LISTED = [0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];

  it.each(LISTED)('matches U+%i', (code) => {
    expect(BIDI.test(chr(code))).toBe(true);
    expect(BIDI.test(`abc${chr(code)}def`)).toBe(true);
  });

  it.each([
    ['U+200D zero-width joiner', 0x200d],
    ['U+200B zero-width space', 0x200b],
    ['U+200C zero-width non-joiner', 0x200c],
    ['U+2010 hyphen', 0x2010],
    ['U+2029 paragraph separator', 0x2029],
    ['U+202F narrow no-break space', 0x202f],
    ['U+2065 unassigned, just below the isolates', 0x2065],
    ['U+206A deprecated format character, just above the isolates', 0x206a],
    ['U+0020 space', 0x20],
    ['U+061C Arabic letter mark (not listed)', 0x061c],
  ])('does not match %s', (_name, code) => {
    expect(BIDI.test(chr(code))).toBe(false);
  });

  it('does not match Arabic or Hebrew letters themselves', () => {
    expect(BIDI.test('متصفح')).toBe(false);
    expect(BIDI.test('שלום')).toBe(false);
  });
});

// A3 Task T1 (plan 3.3): reduceReferer and isUserAgent. The measured values come from probes PA3-6 and PA3-6b.
describe('REFERER_MAX and UA_MAX', () => {
  it('have the planned values (UTF-16 units of the Referer, characters of the User-Agent)', () => {
    expect(REFERER_MAX).toBe(2048);
    expect(UA_MAX).toBe(512);
  });
});

describe('reduceReferer', () => {
  const HOST = 'https://a.example';
  /** PA3-6b: the characters aria2 passed through unchanged. */
  const PA3_6B_PATH = "/a|b[c]'d^e/f%41g";
  /** A URL of exactly `units` UTF-16 units, plain ASCII, so its reduction is itself. */
  const urlOfLength = (units: number): string => `${HOST}/${'a'.repeat(units - HOST.length - 1)}`;

  it('keeps origin and path and drops the query and the fragment', () => {
    expect(reduceReferer('https://a.example/p/q?token=1#f')).toBe('https://a.example/p/q');
    expect(reduceReferer('http://a.example/p/q?token=1')).toBe('http://a.example/p/q');
    expect(reduceReferer('https://a.example/p/q#frag')).toBe('https://a.example/p/q');
    expect(reduceReferer('https://a.example/p/q?')).toBe('https://a.example/p/q');
    expect(reduceReferer('https://a.example/?x=1')).toBe('https://a.example/');
  });

  it('gives the origin with a slash for a link with no path', () => {
    expect(reduceReferer('https://a.example')).toBe('https://a.example/');
    expect(reduceReferer('http://a.example?x=1')).toBe('http://a.example/');
  });

  it('keeps a non-default port, drops a default one and lower-cases the host', () => {
    expect(reduceReferer('http://a.example:8080/x?y=1')).toBe('http://a.example:8080/x');
    expect(reduceReferer('https://a.example:443/x')).toBe('https://a.example/x');
    expect(reduceReferer('HTTPS://A.Example/X')).toBe('https://a.example/X');
  });

  it('writes characters the page address would not carry as percent escapes, so the result is printable ASCII', () => {
    expect(reduceReferer('https://a.example/a b')).toBe('https://a.example/a%20b');
    expect(reduceReferer('https://a.example/é')).toBe('https://a.example/%C3%A9');
    expect(reduceReferer('https://é.example/p')).toBe('https://xn--9ca.example/p');
  });

  it('is its own reduction, so a stored value can be checked by comparing it with its reduction', () => {
    for (const raw of ['https://a.example/p/q?token=1#f', 'https://a.example', 'http://a.example:8080/x y', `${HOST}${PA3_6B_PATH}`]) {
      const once = reduceReferer(raw);
      expect(once).not.toBeNull();
      expect(reduceReferer(once)).toBe(once);
    }
  });

  it.each<[string, unknown]>([
    ['undefined', undefined],
    ['null', null],
    ['a number', 5],
    ['a boolean', true],
    ['an object', { href: 'https://a.example/' }],
    ['an array holding a url', ['https://a.example/']],
    ['a String object', new String('https://a.example/')],
    ['a URL object', new URL('https://a.example/')],
    ['a symbol', Symbol('https://a.example/')],
    ['a bigint', 5n],
  ])('gives null for a non-string: %s', (_name, raw) => {
    expect(reduceReferer(raw)).toBeNull();
  });

  it.each([
    ['ftp', 'ftp://a.example/x'],
    ['file', 'file:///C:/x'],
    ['javascript', 'javascript:alert(1)'],
    ['data', 'data:text/html,hi'],
    ['blob', 'blob:https://a.example/0b0b0b0b'],
    ['chrome-extension', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html'],
    ['ws', 'ws://a.example/x'],
    ['an upper-case scheme that is not http', 'FTP://a.example/x'],
    ['no scheme', 'a.example/x'],
    ['a protocol-relative link', '//a.example/x'],
    ['a path only', '/p/q'],
  ])('gives null for a scheme other than http(s): %s', (_name, raw) => {
    expect(reduceReferer(raw)).toBeNull();
  });

  it.each([
    ['a user name', 'https://user@a.example/x'],
    ['a user name and a password', 'https://user:secret@a.example/x'],
    ['a password only', 'https://:secret@a.example/x'],
    ['a user name and an empty password', 'https://user:@a.example/x'],
    ['userinfo on http', 'http://user:secret@a.example/x'],
  ])('gives null for userinfo: %s', (_name, raw) => {
    expect(reduceReferer(raw)).toBeNull();
  });

  it.each([
    ['NUL', '\u0000'],
    ['tab', '\t'],
    ['LF', '\n'],
    ['CR', '\r'],
    ['U+001F', '\u001f'],
    ['DEL', '\u007f'],
  ])('gives null for a control character (%s) wherever it is, even where the address parser would drop it', (_name, c) => {
    expect(reduceReferer(`https://a.example/p${c}q`)).toBeNull(); // in the path; a parser strips tab, LF and CR
    expect(reduceReferer(`${c}https://a.example/p`)).toBeNull(); // first
    expect(reduceReferer(`https://a.example/p${c}`)).toBeNull(); // last
    expect(reduceReferer(`https://a.example/p?x=${c}`)).toBeNull(); // in the query, which the result drops
    expect(reduceReferer(`https://a.example/p#${c}`)).toBeNull(); // in the fragment, which the result drops
    expect(reduceReferer(`https://a${c}.example/p`)).toBeNull(); // in the host
  });

  it.each([
    ['the empty string', ''],
    ['a word', 'not a url'],
    ['a scheme and nothing else', 'https://'],
    ['a space in the host', 'http://exa mple.com/'],
    ['a port out of range', 'https://a.example:99999/x'],
    ['an unclosed IPv6 host', 'https://[::1/x'],
    ['a lone colon', ':'],
  ])('gives null for an unparsable text: %s', (_name, raw) => {
    expect(reduceReferer(raw)).toBeNull();
  });

  it('gives a result of exactly REFERER_MAX units and null for one more (the length of the text)', () => {
    expect(reduceReferer(urlOfLength(REFERER_MAX))).toBe(urlOfLength(REFERER_MAX));
    expect(reduceReferer(urlOfLength(REFERER_MAX))?.length).toBe(REFERER_MAX);
    expect(reduceReferer(urlOfLength(REFERER_MAX - 1))).toBe(urlOfLength(REFERER_MAX - 1));
    expect(reduceReferer(urlOfLength(REFERER_MAX + 1))).toBeNull();
    expect(reduceReferer(urlOfLength(REFERER_MAX + 1000))).toBeNull();
  });

  it('counts the text in UTF-16 units, not characters or bytes', () => {
    // 😀 is two units; the text below is 18 + 2 * 15 = 48 units, far under the limit, so it only has to reduce.
    expect(reduceReferer(`${HOST}/${'😀'.repeat(15)}`)).toBe(`${HOST}/${'%F0%9F%98%80'.repeat(15)}`);
    // A query of 2048 - 18 + 1 units on a short path is over the limit as text although the result is short.
    const longQuery = `${HOST}/p?${'q'.repeat(REFERER_MAX)}`;
    expect(longQuery.length).toBeGreaterThan(REFERER_MAX);
    expect(reduceReferer(longQuery)).toBeNull();
    // The same query cut to exactly REFERER_MAX units of text is accepted and reduced.
    const atLimit = `${HOST}/p?${'q'.repeat(REFERER_MAX - `${HOST}/p?`.length)}`;
    expect(atLimit).toHaveLength(REFERER_MAX);
    expect(reduceReferer(atLimit)).toBe(`${HOST}/p`);
  });

  it('gives null when the result is longer than REFERER_MAX although the text was not (escapes make it longer)', () => {
    // 10 emoji are 20 units in the text and 120 in the result. Pad so the result is exactly 2048, then 2049.
    const emoji = '😀'.repeat(10);
    const escaped = '%F0%9F%98%80'.repeat(10);
    const pad = (n: number): string => 'a'.repeat(n);
    const room = REFERER_MAX - `${HOST}/`.length - escaped.length;
    const fits = `${HOST}/${emoji}${pad(room)}`;
    expect(fits.length).toBeLessThan(REFERER_MAX);
    expect(reduceReferer(fits)).toBe(`${HOST}/${escaped}${pad(room)}`);
    expect(reduceReferer(fits)).toHaveLength(REFERER_MAX);
    const over = `${HOST}/${emoji}${pad(room + 1)}`;
    expect(over.length).toBeLessThanOrEqual(REFERER_MAX);
    expect(reduceReferer(over)).toBeNull();
  });

  it('never gives a raw double quote: a path with one gets %22 or null (PA3-6b: aria2 rewrites it)', () => {
    const r = reduceReferer('https://a.example/p"q');
    expect(r === null || r === 'https://a.example/p%22q').toBe(true);
    expect(r === null || (r.includes('%22') && !r.includes('"'))).toBe(true);
    for (const raw of ['https://a.example/"', 'https://a.example/a/"/b', 'https://a.example/%22"', 'https://a.example/""']) {
      const result = reduceReferer(raw);
      expect(result === null || !result.includes('"')).toBe(true);
    }
  });

  it('gives null for a double quote the address parser leaves in the host', () => {
    expect(reduceReferer('https://a".example/p')).toBeNull();
  });

  it('gives a result with no query when the double quote is only in the query or the fragment (the result holds none)', () => {
    expect(reduceReferer('https://a.example/p?x="1"#"')).toBe('https://a.example/p');
  });

  it('keeps an escaped double quote that is already %22', () => {
    expect(reduceReferer('https://a.example/%22')).toBe('https://a.example/%22');
  });

  it("PA3-6b's path gives an idempotent result with no double quote", () => {
    const r = reduceReferer(`${HOST}${PA3_6B_PATH}`);
    expect(r).not.toBeNull();
    expect(r).not.toContain('"');
    expect(r).toMatch(/^[\x21-\x7E]+$/u);
    expect(reduceReferer(r)).toBe(r);
    // The characters aria2 passed through unchanged are not what the result is rejected for.
    for (const c of ['|', '[', ']', "'", '%41']) expect(r).toContain(c);
  });

  it('gives only printable ASCII without spaces, whatever single UTF-16 unit the path holds, and is idempotent', () => {
    const bad: string[] = [];
    for (let unit = 0; unit <= 0xffff; unit += 1) {
      const raw = `${HOST}/p${String.fromCharCode(unit)}q`;
      const r = reduceReferer(raw);
      if (r === null) continue;
      if (!/^[\x21-\x7E]+$/u.test(r) || r.includes('"') || reduceReferer(r) !== r || r.length > REFERER_MAX) {
        bad.push(`U+${unit.toString(16).padStart(4, '0')} -> ${r}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('never throws, whatever it is given', () => {
    const hostile: unknown[] = [
      '\ud800',
      'https://a.example/\ud800',
      `https://a.example/${'\udc00'.repeat(10)}`,
      'https://[',
      `${'x'.repeat(100000)}`,
      new Proxy({}, { get: () => { throw new Error('read'); } }),
      { toString: () => { throw new Error('toString'); } },
      Object.create(null),
    ];
    for (const raw of hostile) expect(() => reduceReferer(raw)).not.toThrow();
  });

  it('gives the same answer every time (no matcher with state)', () => {
    for (let i = 0; i < 3; i += 1) {
      expect(reduceReferer('https://a.example/p?q=1')).toBe('https://a.example/p');
      expect(reduceReferer('https://a.example/p\n')).toBeNull();
    }
  });
});

describe('isUserAgent', () => {
  /** PA3-6: a value with every character the shell and the tools could treat as special; it went through byte for byte. */
  const PA3_6 = 'Mozilla/5.0 "q" \\ %PATH% ^ & | < > ` $(x) ; --output=evil -o x';
  const chr = (code: number): string => String.fromCharCode(code);

  it('accepts 1 and UA_MAX characters, and 512 is the planned limit', () => {
    expect(UA_MAX).toBe(512);
    expect(isUserAgent('a')).toBe(true);
    expect(isUserAgent('a'.repeat(UA_MAX))).toBe(true);
    expect(isUserAgent('a'.repeat(UA_MAX - 1))).toBe(true);
  });

  it('refuses the empty string and one character more than UA_MAX', () => {
    expect(isUserAgent('')).toBe(false);
    expect(isUserAgent('a'.repeat(UA_MAX + 1))).toBe(false);
    expect(isUserAgent('a'.repeat(UA_MAX * 2))).toBe(false);
  });

  it("accepts PA3-6's value, which every measured path passed through unchanged", () => {
    expect(PA3_6.length).toBeLessThanOrEqual(UA_MAX);
    expect(isUserAgent(PA3_6)).toBe(true);
  });

  it('accepts a real browser User-Agent and spaces', () => {
    expect(isUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36')).toBe(true);
    expect(isUserAgent(' ')).toBe(true);
    expect(isUserAgent('a b')).toBe(true);
  });

  it('accepts every printable ASCII character from U+0020 to U+007E', () => {
    for (let code = 0x20; code <= 0x7e; code += 1) expect(isUserAgent(chr(code)), `U+${code.toString(16)}`).toBe(true);
  });

  it.each([
    ['CR', '\r'],
    ['LF', '\n'],
    ['tab', '\t'],
    ['NUL', '\u0000'],
    ['U+001F', '\u001f'],
    ['DEL', '\u007f'],
    ['a non-ASCII letter', 'é'],
    ['an Arabic letter', 'ا'],
    ['an emoji', '😀'],
    ['U+0080', '\u0080'],
    ['a no-break space', '\u00a0'],
    ['a line separator', '\u2028'],
    ['a lone surrogate', '\ud800'],
  ])('refuses %s, alone and inside a value', (_name, c) => {
    expect(isUserAgent(c)).toBe(false);
    expect(isUserAgent(`Mozilla/5.0${c}`)).toBe(false);
    expect(isUserAgent(`${c}Mozilla/5.0`)).toBe(false);
    expect(isUserAgent(`Mozilla${c}5.0`)).toBe(false);
  });

  it('refuses a character outside the range at the end of an otherwise full value', () => {
    expect(isUserAgent(`${'a'.repeat(UA_MAX - 1)}\n`)).toBe(false);
    expect(isUserAgent(`${'a'.repeat(UA_MAX - 1)}é`)).toBe(false);
  });

  it('refuses every character below U+0020 and the DEL', () => {
    for (let code = 0; code < 0x20; code += 1) expect(isUserAgent(`a${chr(code)}b`), `U+${code.toString(16)}`).toBe(false);
    expect(isUserAgent('a\u007fb')).toBe(false);
  });

  it.each<[string, unknown]>([
    ['undefined', undefined],
    ['null', null],
    ['a number', 5],
    ['a boolean', true],
    ['an array holding a value', ['Mozilla']],
    ['an object', { toString: () => 'Mozilla' }],
    ['a String object', new String('Mozilla')],
    ['a symbol', Symbol('Mozilla')],
  ])('refuses a non-string: %s', (_name, v) => {
    expect(isUserAgent(v)).toBe(false);
  });

  it('gives the same answer every time and never throws', () => {
    for (let i = 0; i < 3; i += 1) {
      expect(isUserAgent('Mozilla/5.0')).toBe(true);
      expect(isUserAgent('Mozilla/5.0\n')).toBe(false);
    }
    expect(() => isUserAgent(new Proxy({}, { get: () => { throw new Error('read'); } }))).not.toThrow();
  });
});

// A3 stage A3b (plan 4.1, 4.4, 11): the wire types and caps this stage adds to src/shared/protocol.ts.
//
// Enumeration:
//   caps (UTF-16 units for strings, entries for lists): URL_MAX 8192, TITLE_MAX 512, CANDIDATES_MAX 20, COOKIES_MAX 300,
//   MESSAGE_MAX 300. REFERER_MAX and UA_MAX are tested above (A3a).
//   REQUEST_ID_RE (22 base64url characters); OUTCOMES (eight values: opened, app_busy, app_unresponsive, no_video, protected,
//   login_required, login_expired, probe_failed).
//   types: Handoff (seven keys), Candidate (five), WireCookie (eight), HandoffAccepted (one), HandoffResult (two shapes). Checked
//   at compile time (tsc), with the exhaustive key lists below failing the build when a key is added or removed; "No wire type,
//   token or Outcome is added" beyond these, and the three error tokens busy, not_ready and unknown_request already exist.
describe('the caps of A3b', () => {
  it('have the planned values (UTF-16 units; entries for the two lists)', () => {
    expect(URL_MAX).toBe(8192);
    expect(TITLE_MAX).toBe(512);
    expect(CANDIDATES_MAX).toBe(20);
    expect(COOKIES_MAX).toBe(300);
    expect(MESSAGE_MAX).toBe(300);
  });

  it('are whole positive numbers', () => {
    for (const v of [URL_MAX, TITLE_MAX, CANDIDATES_MAX, COOKIES_MAX, MESSAGE_MAX]) {
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThan(0);
    }
  });

  it('a Referer and a url each fit in the body limit that carries them (a hand-off is a body of at most 524 288 bytes)', () => {
    expect(URL_MAX * 3).toBeLessThan(524_288); // three UTF-8 bytes per unit at most
  });
});

describe('REQUEST_ID_RE (22 base64url characters)', () => {
  const b64 = (n: number): string => 'Rq7_-'.repeat(10).slice(0, n);

  it('accepts exactly 22, including a real 16-byte id', () => {
    expect(REQUEST_ID_RE.test(b64(22))).toBe(true);
    expect(REQUEST_ID_RE.test(Buffer.alloc(16, 7).toString('base64url'))).toBe(true);
    expect(REQUEST_ID_RE.test(Buffer.alloc(16, 255).toString('base64url'))).toBe(true);
    expect(REQUEST_ID_RE.test('A'.repeat(22))).toBe(true);
    expect(REQUEST_ID_RE.test('_'.repeat(22))).toBe(true);
    expect(REQUEST_ID_RE.test('-'.repeat(22))).toBe(true);
  });

  it.each([
    ['21 characters', b64(21)],
    ['23 characters', b64(23)],
    ['0 characters', ''],
    ['43 characters (a token)', b64(43)],
    ['a plus sign', `${b64(21)}+`],
    ['a slash', `${b64(21)}/`],
    ['padding', `${b64(21)}=`],
    ['a space', `${b64(21)} `],
    ['a dot', `${b64(21)}.`],
    ['a trailing newline', `${b64(22)}\n`],
    ['a leading newline', `\n${b64(22)}`],
    ['a non-ASCII letter', `${b64(21)}é`],
    ['an Arabic letter', `${b64(21)}ا`],
    ['a NUL', `${b64(21)}\u0000`],
    ['two ids joined', `${b64(22)}${b64(22)}`],
  ])('rejects %s', (_name, v) => {
    expect(REQUEST_ID_RE.test(v)).toBe(false);
  });

  it('carries no g or y flag: two tests in a row agree', () => {
    expect(REQUEST_ID_RE.global).toBe(false);
    expect(REQUEST_ID_RE.sticky).toBe(false);
    expect(REQUEST_ID_RE.test(b64(22))).toBe(true);
    expect(REQUEST_ID_RE.test(b64(22))).toBe(true);
  });
});

describe('OUTCOMES', () => {
  const EIGHT = ['opened', 'app_busy', 'app_unresponsive', 'no_video', 'protected', 'login_required', 'login_expired', 'probe_failed'];

  it('holds exactly the eight outcomes of the frozen plan, each once', () => {
    expect([...OUTCOMES].sort()).toEqual([...EIGHT].sort());
    expect(new Set(OUTCOMES).size).toBe(8);
  });

  it('is typed: every member is an Outcome (compile-time), and an unknown text is not a member', () => {
    const all: readonly Outcome[] = OUTCOMES;
    expect(all).toHaveLength(8);
    for (const unknown of ['', 'OPENED', 'opened ', 'busy', 'failed', 'mismatch', 'toString', '__proto__']) {
      expect((OUTCOMES as readonly string[]).includes(unknown), unknown).toBe(false);
    }
  });
});

describe('the wire types of A3b (compile-time)', () => {
  const HANDOFF_KEYS = ['source', 'url', 'pageTitle', 'referer', 'userAgent', 'candidates', 'cookies'] as const satisfies readonly (keyof Handoff)[];
  const CANDIDATE_KEYS = ['url', 'kind', 'referer', 'contentType', 'size'] as const satisfies readonly (keyof Candidate)[];
  const COOKIE_KEYS = ['name', 'value', 'domain', 'hostOnly', 'path', 'secure', 'httpOnly', 'expires'] as const satisfies readonly (keyof WireCookie)[];
  // tsc fails here when an interface gains a key that the list above lacks.
  const handoffComplete: [Exclude<keyof Handoff, (typeof HANDOFF_KEYS)[number]>] extends [never] ? true : false = true;
  const candidateComplete: [Exclude<keyof Candidate, (typeof CANDIDATE_KEYS)[number]>] extends [never] ? true : false = true;
  const cookieComplete: [Exclude<keyof WireCookie, (typeof COOKIE_KEYS)[number]>] extends [never] ? true : false = true;

  it('Handoff has seven keys, Candidate five and WireCookie eight', () => {
    expect([handoffComplete, candidateComplete, cookieComplete]).toEqual([true, true, true]);
    expect(HANDOFF_KEYS).toHaveLength(7);
    expect(CANDIDATE_KEYS).toHaveLength(5);
    expect(COOKIE_KEYS).toHaveLength(8);
  });

  it('a Handoff, a Candidate and a WireCookie are shaped as the frozen plan writes them', () => {
    const candidate = { url: 'https://a.example/v.m3u8', kind: 'hls', referer: null, contentType: 'application/vnd.apple.mpegurl', size: null } satisfies Candidate;
    const cookie = { name: 'a', value: 'b', domain: 'a.example', hostOnly: true, path: '/', secure: true, httpOnly: false, expires: null } satisfies WireCookie;
    const menu = { source: 'menu', url: 'https://a.example/x', pageTitle: null, referer: 'https://a.example/', userAgent: null, candidates: [candidate], cookies: [cookie] } satisfies Handoff;
    const button = { source: 'button', url: 'https://a.example/x', pageTitle: 'T', referer: null, userAgent: 'UA', candidates: [], cookies: null } satisfies Handoff;
    expect(Object.keys(menu).sort()).toEqual([...HANDOFF_KEYS].sort());
    expect(Object.keys(button).sort()).toEqual([...HANDOFF_KEYS].sort());
    expect(Object.keys(candidate).sort()).toEqual([...CANDIDATE_KEYS].sort());
    expect(Object.keys(cookie).sort()).toEqual([...COOKIE_KEYS].sort());
  });

  it('the answers are { requestId } and { state: "pending" } or { state: "done", outcome, message }', () => {
    const accepted = { requestId: 'R'.repeat(22) } satisfies HandoffAccepted;
    const pending = { state: 'pending' } satisfies HandoffResult;
    const done = { state: 'done', outcome: 'probe_failed', message: 'x' } satisfies HandoffResult;
    expect(Object.keys(accepted)).toEqual(['requestId']);
    expect(Object.keys(pending)).toEqual(['state']);
    expect(Object.keys(done).sort()).toEqual(['message', 'outcome', 'state']);
  });

  it('the three error tokens of the new routes are in the ErrorToken union (no token is added)', () => {
    const tokens = ['busy', 'not_ready', 'unknown_request'] satisfies ErrorToken[];
    expect(new Set(tokens).size).toBe(3);
  });
});

describe('A4 candidate constants and printable ASCII content type', () => {
  it('exports the wire constants', () => {
    expect(CONTENT_TYPE_MAX).toBe(255);
    expect(CANDIDATE_KINDS).toStrictEqual(['file', 'hls', 'dash']);
    expect(NO_VIDEO_MESSAGE).toBe('no downloadable video found on this page');
  });
  it.each([' ', '~', 'video/mp4; codecs="test"', 'a'.repeat(255)])('accepts printable ASCII of length %s', (value) => {
    expect(isContentType(value)).toBe(true);
  });
  it.each(['', 'a'.repeat(256), '\0', '\x1f', 'video\x7f', 'video\n', 'video\r', '\t', 'é', undefined, null, false, 1, {}, []].map((value) => ({ value })))('refuses $value', ({ value }) => {
    expect(isContentType(value)).toBe(false);
  });
});

describe('C1 wire cookie', () => {
  it('never throws on a hostile object and counts every own key (review A5-07)', () => {
    const getter = Object.defineProperty({ ...cookie }, 'name', { get() { throw Error('unreadable'); }, enumerable: true });
    const trap = new Proxy({ ...cookie }, { getPrototypeOf() { throw Error('trap'); } });
    const revocable = Proxy.revocable({ ...cookie }, {});
    revocable.revoke();
    expect(isWireCookie(getter)).toBe(false);
    expect(isWireCookie(trap)).toBe(false);
    expect(isWireCookie(revocable.proxy)).toBe(false);
    expect(isWireCookie({ ...cookie, [Symbol('extra')]: 1 })).toBe(false);
    expect(isWireCookie(Object.defineProperty({ ...cookie }, 'hidden', { value: 1, enumerable: false }))).toBe(false);
    expect(isWireCookie({ ...cookie })).toBe(true);
  });
  it('publishes the wire limits', () => {
    expect([COOKIE_PAIR_MAX, COOKIE_DOMAIN_MAX, COOKIE_PATH_MAX]).toEqual([4096, 255, 1024]);
  });
  it.each(Object.keys(cookie))('requires its own %s of the correct type', (key) => {
    const fields: Record<string, unknown> = { ...cookie };
    delete fields[key];
    expect(isWireCookie(fields)).toBe(false);
    expect(isWireCookie({ ...fields, [key]: {} })).toBe(false);
    expect(isWireCookie({ ...fields, [key]: undefined })).toBe(false);
  });
  it.each([null, 0, [], Object.assign([], cookie), { ...cookie, extra: null }, Object.create(cookie), Object.assign(new Date(), cookie)])('rejects a malformed object %#', (value) => {
    expect(isWireCookie(value)).toBe(false);
  });
  it.each([
    ...['hostOnly', 'httpOnly', 'secure'].flatMap(key => ['true', 'false', 0, 1, null].map(value => ({ [key]: value }))),
    { name: '', value: '' }, { name: 'a=' }, { name: 'a;' }, { value: ';' },
    { name: 'a'.repeat(2048), value: 'v'.repeat(2049) }, { domain: 'a'.repeat(256) },
    ...['', 'A', '..a', 'a..b', 'a.', '[::1]', 'a:1', 'a/b', 'é'].map(domain => ({ domain })),
    { hostOnly: true, domain: '.a' }, { path: '' }, { path: 'a' }, { path: '/' + 'a'.repeat(1024) },
    ...[-1, 1.5, 2 ** 53, NaN, Infinity, '0'].map(expires => ({ expires })),
    ...['name', 'value', 'domain', 'path'].flatMap(key =>
      ['\t', '\r', '\n', '\0', '\x7f', 'é'].map(end => ({ [key]: (key === 'path' ? '/' : 'a') + end }))),
  ])('rejects inconsistent or out-of-range fields %#', (over) => {
    expect(isWireCookie({ ...cookie, ...over })).toBe(false);
  });
  it.each([{}, { name: '' }, { value: '' }, { value: '==' }, { name: ' ~', value: ' ~' },
  { name: 'a'.repeat(2048), value: 'v'.repeat(2048) }, { domain: 'a'.repeat(255) },
  { hostOnly: false, domain: '.a-b._c' }, { hostOnly: false, domain: 'a' },
  { path: '/' + 'a'.repeat(1023) }, { expires: 0 }, { expires: Number.MAX_SAFE_INTEGER },
  ])('accepts boundary %#', (over) => expect(isWireCookie({ ...cookie, ...over })).toBe(true));
});
