import { toWireCookies } from '../../extension/src/lib/handoffInput';
import { cookie } from '../logins/fixtures';
/**
 * Task T9 (A3c): extension/src/lib/handoffInput.ts, plan X12 and X11's field rules. Pure: no clock, no chrome.
 *
 * TEST CONTRACT: the implementer creates extension/src/lib/handoffInput.ts with exactly these exports.
 *
 *   import type { Candidate, Handoff } from '../../../src/shared/protocol';
 *   export type MenuInfo = { linkUrl?: string | undefined; srcUrl?: string | undefined; frameUrl?: string | undefined; pageUrl?: string | undefined };
 *   export type HandoffSource =
 *     | { source: 'button'; tabUrl: unknown; tabTitle: unknown }          tabUrl = sender.tab.url, tabTitle = sender.tab.title
 *     | { source: 'menu'; info: MenuInfo; tabTitle: unknown };             info = the menu click's data, tabTitle = the tab's title
 *   export type BuildResult = { ok: true; handoff: Handoff } | { ok: false; reason: 'badLink' };
 *   export function cleanTitle(title: unknown): string | null;
 *   export function buildHandoff(input: HandoffSource, userAgent: unknown, candidates?: Candidate[]): BuildResult;       userAgent = navigator.userAgent
 *
 * Rules pinned here (all from plan X12 and X11):
 *   - The built Handoff has exactly the seven keys of `Handoff`. A4b takes the button selection as argument three.
 *   - cleanTitle: not a string -> null; C0 control characters and DEL (src/shared/text CONTROL) are removed FIRST; then every lone
 *     surrogate (a high one not followed by a low one, a low one not preceded by a high one) is REPLACED by U+FFFD; then the result is
 *     cut to TITLE_MAX (512) UTF-16 units, and a valid pair that straddles the cut is dropped whole; the empty string gives null.
 *     A title of 512 units is kept whole, 513 is cut.
 *     A3c fix loop 1, NB-a (CHANGED: the cut alone used to guard the end of a 513-unit title): the result NEVER holds a lone surrogate,
 *     wherever it was: at unit 512 of a title of exactly 512 units, at the end of a cut prefix, in the middle, at the start, at the end.
 *     The choice is REPLACE, not drop: it is String.prototype.toWellFormed() on the control-free text (note: tsconfig.ext.json has lib
 *     ES2023, which has no toWellFormed; a regex or a loop does the same), it keeps every unit's place, so the result is a pure
 *     function of the cleaned text whatever the cut does. So a title that is one lone surrogate gives U+FFFD, not null; a lone high
 *     surrogate at unit 512 of 512 becomes U+FFFD (still 512 units); controls removed from between a high and a low surrogate JOIN
 *     them into one valid pair (controls go first). The oracle in this spec is: remove CONTROL, toWellFormed, cut at 512, drop a high
 *     surrogate left at the end of the cut.
 *   - userAgent is the given value when `isUserAgent` accepts it (1..512 printable ASCII characters), else null.
 *   - button: url = tabUrl, referer null. menu: url = linkUrl ?? srcUrl (linkUrl wins even when it is not http(s): there is no
 *     fallback to srcUrl once linkUrl is present), referer = reduceReferer(frameUrl ?? pageUrl) with the same `??` reading
 *     (a frameUrl that is present but cannot be reduced gives null, not pageUrl's). The referer has no query and no hash.
 *   - A url that is not a string, does not parse, is not http(s) (blob:, data:, javascript:, ...) or is longer than URL_MAX
 *     (8192) UTF-16 units gives { ok: false, reason: 'badLink' }. Exactly URL_MAX passes.
 *   - Every empty-selection hand-off built in the A3b boundary cases is accepted by A3b's real route validation (checked below with a3Routes).
 *
 * A3c fix loop 1, R4 (BLOCKING; NEW RULES): the extension used to build hand-offs that the real route answers 400 (the user saw `mismatch`).
 *   buildHandoff returns badLink, for the button's tabUrl and for a menu's linkUrl and srcUrl alike, when the url
 *     (a) has a username or a password once parsed: http://u:p@host/x, http://u@host/x, http://:p@host/x, a percent-encoded one
 *         (http://%75:p@host/), in any case of the scheme. An EMPTY userinfo (http://@host/x, http://:@host/x) has neither, and an
 *         '@' in the path, the query or the fragment (https://medium.com/@name/x) is not userinfo: those are built.
 *     (b) holds, anywhere in the RAW string, a C0 control character (U+0000..U+001F), DEL (U+007F) or a C1 control character
 *         (U+0080..U+009F). It must be the raw string: the URL parser drops a tab, LF and CR anywhere and any leading or trailing C0
 *         control character, so a check on the parsed URL lets them through while the route's CONTROL test on the raw string refuses them.
 *         The neighbours stay legal: U+0020, U+007E and U+00A0 (and an '@' etc.).
 *   No network call is made for such a link: the worker shows badLink (handoff.test.ts). C1 is the one place where the extension is
 *   STRICTER than the route (the route's CONTROL covers C0 and DEL only); the orchestrator chose it, and this spec does not assert what the
 *   route does with C1.
 *   The route's URL rules (src/main/server/handoffRoutes.ts checkedUrl, with probe.ts validateUrl, and src/shared/protocol.ts), each one
 *   covered from the extension side in the last block of this file; no hand-off the extension builds may be refused by them:
 *     U1 the url is a string                                       U2 it has at least 1 unit
 *     U3 it has at most URL_MAX (8192) UTF-16 units, counted on the RAW string (also leading or trailing spaces)
 *     U4 no CONTROL (C0, DEL) anywhere in the raw string            U5 it parses (after trim()) and its protocol is http: or https:
 *     U6 the parsed username and password are both empty
 *   and, for the other fields of the same body, the ones the sweep in that block runs: exactly the 7 keys; source button or menu; referer
 *   null for a button, and for a menu null or a value whose reduceReferer is not null; userAgent null or isUserAgent; pageTitle null or
 *   1..512 units without CONTROL; candidates []; cookies null; and the largest empty-selection body stays under LARGE_BODY_LIMIT.
 *
 * Not pinned (plan silent): a title of spaces only, which element wins a tie, whether leading or trailing spaces in a url are
 * built (they are never refused by the route when they are, which the sweep checks), what the route does with C1.
 */
import { describe, expect, it } from 'vitest';
import { LARGE_BODY_LIMIT, REFERER_MAX, TITLE_MAX, UA_MAX, URL_MAX, reduceReferer } from '../../src/shared/protocol';
import { CONTROL } from '../../src/shared/text';
import { a3Routes } from '../../src/main/server/handoffRoutes';
import { change, select } from '../../extension/src/lib/candidateModel';
import { buildHandoff, cleanTitle, type HandoffSource } from '../../extension/src/lib/handoffInput';
import { NAV_CHROME, PAGE_URL, PAGE_URL_REDUCED, RID, units } from './fixtures';

const UA = NAV_CHROME.userAgent;
const BASE = 'https://example.com/';
/** An https URL of exactly `n` UTF-16 units. */
const urlOf = (n: number): string => BASE + 'a'.repeat(n - BASE.length);
// Rest parameters, not default parameters: a default would swallow an explicit `undefined`, and `undefined` is a case under test.
const button = (...args: [tabUrl?: unknown, tabTitle?: unknown]): HandoffSource => ({
  source: 'button',
  tabUrl: args.length > 0 ? args[0] : PAGE_URL,
  tabTitle: args.length > 1 ? args[1] : 'A title',
});
const menu = (info: Record<string, string | undefined>, ...rest: [tabTitle?: unknown]): HandoffSource => ({
  source: 'menu',
  info,
  tabTitle: rest.length > 0 ? rest[0] : 'A title',
});
const handoffOf = (input: HandoffSource, ua: unknown = UA) => {
  const r = buildHandoff(input, ua);
  if (!r.ok) throw new Error(`expected a hand-off, got ${r.reason}`);
  return r.handoff;
};
const BAD = { ok: false, reason: 'badLink' } as const;

// Pieces for the surrogate and control cases. Written as escapes so that no invisible character sits in this file.
const HIGH = '\uD83D';
const LOW = '\uDE00';
const SMILE = HIGH + LOW;
const FFFD = '\uFFFD';
/** Every C0 control character, DEL and every C1 control character: U+0000..U+001F, U+007F..U+009F (65 characters). */
const ALL_CONTROLS: string[] = [...Array.from({ length: 0x20 }, (_v, i) => String.fromCharCode(i)), ...Array.from({ length: 0x21 }, (_v, i) => String.fromCharCode(0x7f + i))];
const hex = (c: string): string => `U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
const CONTROL_ALL = new RegExp(CONTROL.source, 'gu');
/** The contract of cleanTitle (NB-a) as an oracle: controls out, lone surrogates to U+FFFD, a cut at 512 that drops a pair it splits. */
function expectedTitle(title: string): string | null {
  let out = title.replace(CONTROL_ALL, '').toWellFormed();
  if (out.length > TITLE_MAX) {
    out = out.slice(0, TITLE_MAX);
    const last = out.charCodeAt(out.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
  }
  return out === '' ? null : out;
}
/** A small seeded generator, so a failing case can be replayed. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('cleanTitle (X12)', () => {
  it('returns an ordinary title unchanged', () => {
    expect(cleanTitle('My video - Example')).toBe('My video - Example');
    expect(cleanTitle('عنوان الفيديو')).toBe('عنوان الفيديو');
  });

  it.each([undefined, null, 5, {}, [], true, Symbol('x')] as unknown[])('a non-string (%s) gives null', (v) => {
    expect(cleanTitle(v)).toBeNull();
  });

  it('the empty string, and a title of control characters only, give null', () => {
    expect(cleanTitle('')).toBeNull();
    expect(cleanTitle('\u0000\t\n\r\u001f\u007f')).toBeNull();
  });

  it.each(['\u0000', '\u0001', '\t', '\n', '\r', '\u001b', '\u001f', '\u007f'])('removes the control character %j anywhere', (c) => {
    expect(cleanTitle(`a${c}b`)).toBe('ab');
    expect(cleanTitle(`${c}ab`)).toBe('ab');
    expect(cleanTitle(`ab${c}`)).toBe('ab');
  });

  it('keeps the characters next to the control range: U+0020 and U+007E stay', () => {
    expect(cleanTitle('a b~c')).toBe('a b~c');
  });

  it('changes nothing the plan does not list: spaces at either end stay (no trim)', () => {
    expect(cleanTitle('  a  ')).toBe('  a  ');
    expect(cleanTitle(' \u00a0a')).toBe(' \u00a0a');
  });

  it('length: 511 and 512 units are kept whole, 513 and 1000 are cut to the first 512', () => {
    for (const n of [1, 511, TITLE_MAX]) expect(cleanTitle(units(n))).toBe(units(n));
    const long = Array.from({ length: 1000 }, (_v, i) => String.fromCharCode(97 + (i % 26))).join('');
    for (const n of [TITLE_MAX + 1, 1000]) expect(cleanTitle(long.slice(0, n))).toBe(long.slice(0, TITLE_MAX));
  });

  it('control characters are removed before the cut: they do not count toward 512', () => {
    expect(cleanTitle(`${units(511)}\u0007bc`)).toBe(`${units(511)}b`);
    const sprinkled = Array.from({ length: 512 }, () => 'a\u0001').join('');
    expect(cleanTitle(sprinkled)).toBe(units(512));
  });

  it('a surrogate pair at the cut: kept when it ends at unit 512, dropped whole when it straddles the cut', () => {
    const smile = '\u{1F600}';
    expect(cleanTitle(units(510) + smile)).toBe(units(510) + smile);
    expect(cleanTitle(units(511) + smile)).toBe(units(511));
    expect(cleanTitle(`${units(511)}${smile}b`)).toBe(units(511));
    expect(cleanTitle(units(512) + smile)).toBe(units(512));
  });

  it('never returns a lone surrogate, never more than 512 units, and cuts as little as possible, wherever the cut falls', () => {
    for (let n = 500; n <= 520; n += 1) {
      const title = units(n) + '\u{1F600}'.repeat(10);
      const out = cleanTitle(title);
      expect(out, `n=${n}`).not.toBeNull();
      expect((out as string).length, `n=${n}`).toBeLessThanOrEqual(TITLE_MAX);
      expect((out as string).length, `n=${n}`).toBeGreaterThanOrEqual(TITLE_MAX - 1);
      expect((out as string).isWellFormed(), `n=${n}`).toBe(true);
      expect(title.startsWith(out as string), `n=${n}`).toBe(true);
    }
  });
});

describe('cleanTitle: never a lone surrogate, anywhere in the result (NB-a; REPLACE by U+FFFD)', () => {
  it('a title of exactly 512 units that ends in an unpaired HIGH surrogate: it becomes U+FFFD and the length stays 512', () => {
    const title = units(TITLE_MAX - 1) + HIGH;
    expect(title).toHaveLength(TITLE_MAX);
    expect(cleanTitle(title)).toBe(units(TITLE_MAX - 1) + FFFD);
  });

  it('a title of exactly 512 units that ends in an unpaired LOW surrogate: it becomes U+FFFD too', () => {
    const title = units(TITLE_MAX - 1) + LOW;
    expect(title).toHaveLength(TITLE_MAX);
    expect(cleanTitle(title)).toBe(units(TITLE_MAX - 1) + FFFD);
  });

  it('an unpaired LOW surrogate at the end of a cut prefix (unit 512 of 514): it becomes U+FFFD, the rest is cut', () => {
    expect(cleanTitle(`${units(TITLE_MAX - 1)}${LOW}xyz`)).toBe(units(TITLE_MAX - 1) + FFFD);
    expect(cleanTitle(`${units(TITLE_MAX - 1)}${LOW}${units(100)}`)).toBe(units(TITLE_MAX - 1) + FFFD);
  });

  it('an unpaired HIGH surrogate at the end of a cut prefix, followed by something that is not a low surrogate: U+FFFD', () => {
    expect(cleanTitle(`${units(TITLE_MAX - 1)}${HIGH}b`)).toBe(units(TITLE_MAX - 1) + FFFD);
    expect(cleanTitle(`${units(TITLE_MAX - 1)}${HIGH}${HIGH}${LOW}`)).toBe(units(TITLE_MAX - 1) + FFFD);
  });

  it('a valid pair that straddles the cut is still dropped whole, not turned into U+FFFD', () => {
    expect(cleanTitle(`${units(TITLE_MAX - 1)}${SMILE}b`)).toBe(units(TITLE_MAX - 1));
    expect(cleanTitle(units(TITLE_MAX - 2) + SMILE)).toBe(units(TITLE_MAX - 2) + SMILE);
  });

  it.each([
    ['a high one in the middle', `a${HIGH}b`, `a${FFFD}b`],
    ['a low one in the middle', `a${LOW}b`, `a${FFFD}b`],
    ['a low one then a high one (a reversed pair)', `a${LOW}${HIGH}b`, `a${FFFD}${FFFD}b`],
    ['two high ones, then a pair', `${HIGH}${HIGH}${LOW}`, `${FFFD}${SMILE}`],
    ['a pair, then a low one', `${SMILE}${LOW}`, `${SMILE}${FFFD}`],
    ['a high one at the start', `${HIGH}abc`, `${FFFD}abc`],
    ['a low one at the start', `${LOW}abc`, `${FFFD}abc`],
    ['a high one at the end of a short title', `abc${HIGH}`, `abc${FFFD}`],
    ['a low one at the end of a short title', `abc${LOW}`, `abc${FFFD}`],
    ['a title that is one lone high surrogate (not null)', HIGH, FFFD],
    ['a title that is one lone low surrogate (not null)', LOW, FFFD],
    ['a valid pair in the middle is kept', `a${SMILE}b`, `a${SMILE}b`],
    ['several valid pairs are kept', SMILE.repeat(5), SMILE.repeat(5)],
    ['a control character removed from between a high and a low surrogate joins them (controls go first)', `${HIGH}\u0001${LOW}`, SMILE],
    ['DEL between them joins them too', `${HIGH}\u007f${LOW}`, SMILE],
    ['a control character between a low and a high surrogate does not make a pair', `${LOW}\u0001${HIGH}`, `${FFFD}${FFFD}`],
  ])('%s', (_n, title, expected) => {
    expect(cleanTitle(title)).toBe(expected);
  });

  it('every position around the cut, for every kind of dangling unit: the result is well formed, at most 512 units, and exactly the oracle', () => {
    const tails = [HIGH, LOW, SMILE, `${HIGH}b`, `${LOW}b`, `b${HIGH}`, `b${LOW}`, `${HIGH}${HIGH}`, `${LOW}${LOW}`, `${LOW}${HIGH}`];
    for (let n = 496; n <= 520; n += 1) {
      for (const tail of tails) {
        for (const rest of ['', 'xyz', SMILE, HIGH, LOW]) {
          const title = units(n) + tail + rest;
          const out = cleanTitle(title);
          const label = `n=${n} tail=${JSON.stringify(tail)} rest=${JSON.stringify(rest)}`;
          expect(out, label).toBe(expectedTitle(title));
          expect((out as string).isWellFormed(), label).toBe(true);
          expect((out as string).length, label).toBeLessThanOrEqual(TITLE_MAX);
        }
      }
    }
  });

  it('seeded random titles over a small alphabet (controls, both halves, pairs, letters): the oracle agrees, and the result is always well formed, at most 512 units, with no control character', () => {
    const next = lcg(20261125);
    const pieces = ['a', 'a', 'a', 'a', 'a', 'a', 'b', ' ', '\u0001', '\u007f', HIGH, LOW, SMILE, 'é', 'ا'];
    for (let i = 0; i < 3000; i += 1) {
      const length = 480 + Math.floor(next() * 80);
      let title = '';
      while (title.length < length) title += pieces[Math.floor(next() * pieces.length)] as string;
      const out = cleanTitle(title);
      expect(out, `case ${i}`).toBe(expectedTitle(title));
      if (out !== null) {
        expect(out.isWellFormed(), `case ${i}`).toBe(true);
        expect(out.length, `case ${i}`).toBeLessThanOrEqual(TITLE_MAX);
        expect(CONTROL.test(out), `case ${i}`).toBe(false);
      }
    }
  });

  it('shorter titles too: no lone surrogate survives in a title far below the cut', () => {
    const next = lcg(7);
    const pieces = ['a', HIGH, LOW, SMILE, '\u0001'];
    for (let i = 0; i < 500; i += 1) {
      let title = '';
      const length = 1 + Math.floor(next() * 12);
      for (let k = 0; k < length; k += 1) title += pieces[Math.floor(next() * pieces.length)] as string;
      const out = cleanTitle(title);
      expect(out, JSON.stringify(title)).toBe(expectedTitle(title));
      if (out !== null) expect(out.isWellFormed(), JSON.stringify(title)).toBe(true);
    }
  });

  it('the button and the menu hand-off carry the cleaned title (a lone surrogate never reaches the wire)', () => {
    const dirty = `${units(TITLE_MAX - 1)}${HIGH}`;
    expect(handoffOf(button(PAGE_URL, dirty)).pageTitle).toBe(units(TITLE_MAX - 1) + FFFD);
    expect(handoffOf(menu({ linkUrl: 'https://files.example/a.zip' }, `a${LOW}b`)).pageTitle).toBe(`a${FFFD}b`);
    expect(JSON.stringify(handoffOf(button(PAGE_URL, `x${HIGH}`)))).not.toMatch(/\\ud[89ab][0-9a-f]{2}/iu);
  });
});

describe('buildHandoff, the button (X12)', () => {
  it('builds the seven keys with an empty selection, cookies null and referer null', () => {
    const h = handoffOf(button());
    expect(h).toEqual({ source: 'button', url: PAGE_URL, pageTitle: 'A title', referer: null, userAgent: UA, candidates: [], cookies: null });
    expect(Object.keys(h).sort()).toEqual(['candidates', 'cookies', 'pageTitle', 'referer', 'source', 'url', 'userAgent']);
  });

  it('keeps the query of the tab url (the app reduces only the referer)', () => {
    expect(handoffOf(button('https://example.com/watch?v=1#t=5')).url).toBe('https://example.com/watch?v=1#t=5');
  });

  it('the title is cleaned: control characters out, 512 units at most, empty or missing gives null', () => {
    expect(handoffOf(button(PAGE_URL, 'a\nb')).pageTitle).toBe('ab');
    expect(handoffOf(button(PAGE_URL, units(600))).pageTitle).toBe(units(512));
    for (const t of [undefined, '', '\n', null, 4]) expect(handoffOf(button(PAGE_URL, t)).pageTitle).toBeNull();
  });

  it('URL_MAX: 8192 units pass, 8193 are badLink', () => {
    expect(handoffOf(button(urlOf(URL_MAX))).url).toBe(urlOf(URL_MAX));
    expect(buildHandoff(button(urlOf(URL_MAX + 1)), UA)).toEqual(BAD);
    expect(buildHandoff(button(urlOf(URL_MAX - 1)), UA).ok).toBe(true);
  });

  it.each([
    ['blob:', 'blob:https://example.com/7b1d1f0e-5e0a-4c53-9a7c-0d0f1e2a3b4c'],
    ['data:', 'data:text/html,hello'],
    ['javascript:', 'javascript:void(0)'],
    ['ftp:', 'ftp://example.com/a.zip'],
    ['file:', 'file:///C:/a.mp4'],
    ['chrome-extension:', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html'],
    ['about:', 'about:blank'],
    ['an empty string', ''],
    ['text that is not a URL', 'not a url'],
    ['a relative URL', '/watch?v=1'],
    ['undefined', undefined],
    ['null', null],
    ['a number', 5],
    ['an object', { href: 'https://example.com/' }],
  ] as [string, unknown][])('%s is badLink', (_n, tabUrl) => {
    expect(buildHandoff(button(tabUrl), UA)).toEqual(BAD);
  });

  it.each(['http://example.com/a', 'https://example.com/a?b=c#d', 'HTTPS://EXAMPLE.COM/A', 'http://127.0.0.1:8080/x'])('%s is accepted', (u) => {
    expect(handoffOf(button(u)).url).toBe(u);
  });
});

describe('buildHandoff, the user agent (X12)', () => {
  it('passes a valid navigator.userAgent through unchanged', () => {
    expect(handoffOf(button(), UA).userAgent).toBe(UA);
  });

  it('UA_MAX: 512 characters pass, 513 give null', () => {
    expect(handoffOf(button(), units(UA_MAX)).userAgent).toBe(units(UA_MAX));
    expect(handoffOf(button(), units(UA_MAX + 1)).userAgent).toBeNull();
    expect(handoffOf(button(), units(1)).userAgent).toBe('a');
  });

  it.each([
    ['empty', ''],
    ['a control character', 'Mozilla/5.0\u0001'],
    ['a tab', 'Mozilla\t5.0'],
    ['a newline', 'Mozilla/5.0\nX'],
    ['DEL', 'Mozilla\u007f'],
    ['non-ASCII text', 'Mozilla/5.0 é'],
    ['undefined', undefined],
    ['null', null],
    ['a number', 7],
  ] as [string, unknown][])('%s gives null and the hand-off is still built', (_n, ua) => {
    const r = buildHandoff(button(), ua);
    expect(r.ok).toBe(true);
    expect(r.ok && r.handoff.userAgent).toBeNull();
  });
});

describe('buildHandoff, the menu (X11, X12)', () => {
  const LINK = 'https://files.example/a.zip';
  const SRC = 'https://cdn.example/clip.mp4';

  it('builds source menu with the link, the reduced frame address and the tab title', () => {
    const h = handoffOf(menu({ linkUrl: LINK, frameUrl: 'https://frame.example/dl?x=1#y', pageUrl: PAGE_URL }, 'Tab'));
    expect(h).toEqual({ source: 'menu', url: LINK, pageTitle: 'Tab', referer: 'https://frame.example/dl', userAgent: UA, candidates: [], cookies: null });
  });

  it('linkUrl comes before srcUrl; srcUrl is used only when linkUrl is absent', () => {
    expect(handoffOf(menu({ linkUrl: LINK, srcUrl: SRC })).url).toBe(LINK);
    expect(handoffOf(menu({ srcUrl: SRC })).url).toBe(SRC);
    expect(handoffOf(menu({ linkUrl: undefined, srcUrl: SRC })).url).toBe(SRC);
    expect(handoffOf(menu({ linkUrl: null as unknown as undefined, srcUrl: SRC })).url).toBe(SRC);
  });

  it('a linkUrl that is not http(s) is badLink: there is no fallback to a good srcUrl', () => {
    expect(buildHandoff(menu({ linkUrl: 'javascript:void(0)', srcUrl: SRC }), UA)).toEqual(BAD);
    expect(buildHandoff(menu({ linkUrl: 'blob:https://x.example/1', srcUrl: SRC }), UA)).toEqual(BAD);
  });

  it('neither linkUrl nor srcUrl is badLink', () => {
    expect(buildHandoff(menu({}), UA)).toEqual(BAD);
    expect(buildHandoff(menu({ frameUrl: PAGE_URL, pageUrl: PAGE_URL }), UA)).toEqual(BAD);
  });

  it.each([
    ['a blob: video source', 'blob:https://example.com/7b1d1f0e-5e0a-4c53-9a7c-0d0f1e2a3b4c'],
    ['a data: source', 'data:video/mp4;base64,AAAA'],
    ['an ftp: link', 'ftp://example.com/a.zip'],
    ['a file: link', 'file:///C:/a.mp4'],
  ])('%s is badLink', (_n, u) => {
    expect(buildHandoff(menu({ srcUrl: u }), UA)).toEqual(BAD);
    expect(buildHandoff(menu({ linkUrl: u }), UA)).toEqual(BAD);
  });

  it('URL_MAX applies to linkUrl and to srcUrl: 8192 pass, 8193 are badLink', () => {
    for (const key of ['linkUrl', 'srcUrl'] as const) {
      expect(handoffOf(menu({ [key]: urlOf(URL_MAX) })).url).toBe(urlOf(URL_MAX));
      expect(buildHandoff(menu({ [key]: urlOf(URL_MAX + 1) }), UA)).toEqual(BAD);
    }
  });

  it('frameUrl comes before pageUrl; pageUrl is used when frameUrl is absent; both absent gives null', () => {
    expect(handoffOf(menu({ linkUrl: LINK, frameUrl: 'https://frame.example/f', pageUrl: 'https://top.example/p' })).referer).toBe('https://frame.example/f');
    expect(handoffOf(menu({ linkUrl: LINK, pageUrl: 'https://top.example/p' })).referer).toBe('https://top.example/p');
    expect(handoffOf(menu({ linkUrl: LINK, frameUrl: undefined, pageUrl: 'https://top.example/p' })).referer).toBe('https://top.example/p');
    expect(handoffOf(menu({ linkUrl: LINK })).referer).toBeNull();
  });

  it('a referer with a query or a hash is reduced to origin and path before it is sent', () => {
    const r = handoffOf(menu({ linkUrl: LINK, pageUrl: PAGE_URL })).referer;
    expect(r).toBe(PAGE_URL_REDUCED);
    expect(r).not.toMatch(/[?#]/u);
    expect(handoffOf(menu({ linkUrl: LINK, frameUrl: 'https://f.example/a/b/?q=1' })).referer).toBe('https://f.example/a/b/');
  });

  it('a frameUrl that is present but cannot be reduced gives referer null (the plan reads `frameUrl ?? pageUrl`), the hand-off is still built', () => {
    const h = handoffOf(menu({ linkUrl: LINK, frameUrl: 'about:srcdoc', pageUrl: 'https://top.example/p' }));
    expect(h.referer).toBeNull();
    expect(h.url).toBe(LINK);
  });

  it.each([
    ['a pageUrl that is not http(s)', { pageUrl: 'chrome://newtab/' }],
    ['a pageUrl with userinfo', { pageUrl: 'https://u:p@top.example/p' }],
    ['a pageUrl that is text', { pageUrl: 'not a url' }],
    ['a pageUrl over REFERER_MAX', { pageUrl: `https://top.example/${units(REFERER_MAX)}` }],
  ] as [string, Record<string, string>][])('%s gives referer null and still builds', (_n, info) => {
    const h = handoffOf(menu({ linkUrl: LINK, ...info }));
    expect(h.referer).toBeNull();
  });

  it('a pageUrl with a double quote: the referer is whatever protocol.reduceReferer says and never holds a raw quote', () => {
    const page = 'https://top.example/a"b?x="y"';
    const r = handoffOf(menu({ linkUrl: LINK, pageUrl: page })).referer;
    expect(r).toBe(reduceReferer(page));
    expect(r === null || !r.includes('"')).toBe(true);
  });

  it('REFERER_MAX: a referer of exactly 2048 units is kept, 2049 gives null', () => {
    const at = (n: number): string => `https://top.example/${units(n - 'https://top.example/'.length)}`;
    expect(at(REFERER_MAX).length).toBe(REFERER_MAX);
    expect(handoffOf(menu({ linkUrl: LINK, pageUrl: at(REFERER_MAX) })).referer).toBe(at(REFERER_MAX));
    expect(handoffOf(menu({ linkUrl: LINK, pageUrl: at(REFERER_MAX + 1) })).referer).toBeNull();
  });

  it('the menu hand-off has the same seven keys, candidates [] and cookies null', () => {
    const h = handoffOf(menu({ linkUrl: LINK }));
    expect(Object.keys(h).sort()).toEqual(['candidates', 'cookies', 'pageTitle', 'referer', 'source', 'url', 'userAgent']);
    expect(h.candidates).toEqual([]);
    expect(h.cookies).toBeNull();
  });

  it('the title and the user agent follow the same rules as for the button', () => {
    expect(handoffOf(menu({ linkUrl: LINK }, 'x\ny')).pageTitle).toBe('xy');
    expect(handoffOf(menu({ linkUrl: LINK }, undefined)).pageTitle).toBeNull();
    expect(handoffOf(menu({ linkUrl: LINK }), units(UA_MAX + 1)).userAgent).toBeNull();
  });
});

describe('buildHandoff: userinfo and control characters make badLink (R4: rules U4 and U6 of the route, and C1)', () => {
  const LINK_OK = 'https://files.example/a.zip';
  /** A link in each of the three places the url can come from. Returns the three results for one text. */
  const everywhere = (u: string) => [buildHandoff(button(u), UA), buildHandoff(menu({ linkUrl: u }), UA), buildHandoff(menu({ srcUrl: u }), UA)];
  const positions = (c: string): [string, string][] => [
    ['at the start', `${c}https://example.com/a`],
    ['in the host', `https://exa${c}mple.com/a`],
    ['in the path', `https://example.com/a${c}b`],
    ['in the query', `https://example.com/a?q=1${c}2`],
    ['in the fragment', `https://example.com/a#f${c}g`],
    ['at the end', `https://example.com/a${c}`],
  ];

  it('the control set is what it says: 65 characters, C0 (32), DEL and C1 (33)', () => {
    expect(ALL_CONTROLS).toHaveLength(65);
    expect(new Set(ALL_CONTROLS).size).toBe(65);
    expect(ALL_CONTROLS.every((c) => CONTROL.test(c) || (c.charCodeAt(0) >= 0x80 && c.charCodeAt(0) <= 0x9f))).toBe(true);
  });

  it.each([
    ['a username and a password', 'http://u:p@host.example/x'],
    ['a username only', 'http://u@host.example/x'],
    ['a password only', 'http://:p@host.example/x'],
    ['a username with an empty password', 'https://u:@host.example/x'],
    ['a percent-encoded username', 'http://%75:p@host.example/'],
    ['a percent-encoded at sign as the username', 'http://%40@host.example/'],
    ['userinfo in capitals', 'HTTPS://U:P@HOST.EXAMPLE/X'],
    ['userinfo and a port', 'https://user:pass@host.example:8443/x'],
    ['userinfo and a query', 'http://u:p@host.example/x?y=1#z'],
    ['userinfo and a leading space (the parser strips it)', ' http://u:p@host.example/x'],
    ['userinfo and a trailing space', 'http://u:p@host.example/x '],
    ['userinfo with an at sign in the password', 'http://u:p%40q@host.example/x'],
  ])('%s is badLink, as a button link, a menu link and a menu source', (_n, u) => {
    for (const r of everywhere(u)) expect(r, u).toEqual(BAD);
  });

  it('userinfo in the url is badLink even when the referer and the title are fine, and a good srcUrl is not tried (no fallback)', () => {
    expect(buildHandoff(menu({ linkUrl: 'http://u:p@host.example/x', srcUrl: LINK_OK, pageUrl: PAGE_URL }), UA)).toEqual(BAD);
  });

  it.each([
    ['an at sign in the path', 'https://medium.com/@name/post'],
    ['an at sign in the query', 'https://example.com/p?mail=a@b.example'],
    ['an at sign in the fragment', 'https://example.com/#@frag'],
    ['an empty userinfo (nothing before the at sign)', 'http://@example.com/x'],
    ['an empty username and an empty password', 'http://:@example.com/x'],
    ['a colon in the path (a port-looking text)', 'https://example.com/a:b@c'],
    ['an IPv6 host with a port', 'http://[::1]:8080/x'],
    ['an internationalised host', 'https://b\u00FCcher.example/'],
    ['U+0020 inside the path (the character before the controls)', 'https://example.com/a b'],
    ['U+007E (the character before DEL)', 'https://example.com/a~b'],
    ['U+00A0 (the character after C1)', 'https://example.com/a\u00A0b'],
    ['U+3000 at the end of the path', 'https://example.com/\u3000'],
    ['U+2028 in the path', 'https://example.com/a\u2028b'],
    ['an Arabic path', 'https://example.com/\u0641\u064A\u062F\u064A\u0648'],
  ])('%s is still built, unchanged', (_n, u) => {
    for (const r of everywhere(u)) {
      expect(r.ok, u).toBe(true);
      expect(r.ok && r.handoff.url, u).toBe(u);
    }
  });

  it.each(ALL_CONTROLS.map((c) => [hex(c), c] as const))('the control character %s anywhere in the raw url is badLink: start, host, path, query, fragment, end', (_n, c) => {
    for (const [where, u] of positions(c)) expect(buildHandoff(button(u), UA), `${where} (button)`).toEqual(BAD);
  });

  it.each(ALL_CONTROLS.map((c) => [hex(c), c] as const))('the control character %s is badLink for a menu link and a menu source too', (_n, c) => {
    for (const [where, u] of positions(c)) {
      expect(buildHandoff(menu({ linkUrl: u }), UA), `${where} (linkUrl)`).toEqual(BAD);
      expect(buildHandoff(menu({ srcUrl: u }), UA), `${where} (srcUrl)`).toEqual(BAD);
    }
  });

  it('the controls the URL parser itself drops (tab, LF, CR in the middle; any C0 at the ends) are the ones a parsed-URL check would miss: all are badLink', () => {
    for (const u of ['https://exa\tmple.com/a', 'https://example.com/a\nb', 'https://example.com/\rx', '\u0001https://example.com/a', 'https://example.com/a\u001f', '\thttps://example.com/a', 'https://example.com/a\n']) {
      expect(() => new URL(u), `the parser takes ${JSON.stringify(u)}`).not.toThrow();
      for (const r of everywhere(u)) expect(r, JSON.stringify(u)).toEqual(BAD);
    }
  });

  it('several controls, or a control together with userinfo, are badLink as well', () => {
    for (const u of ['https://example.com/a\u0001\u0085', 'http://u:p@example.com/a\u0001', 'https://example.com/\u0000\u007f\u009f']) {
      for (const r of everywhere(u)) expect(r, JSON.stringify(u)).toEqual(BAD);
    }
  });

  it('a control character in the page address or in the frame address is not the url: the referer is null and the hand-off is still built', () => {
    const h = handoffOf(menu({ linkUrl: LINK_OK, pageUrl: 'https://top.example/a\u0001b' }));
    expect(h.referer).toBeNull();
    expect(h.url).toBe(LINK_OK);
  });

  it('a control character in the TITLE is still removed, not a reason to refuse the link', () => {
    expect(handoffOf(button(PAGE_URL, 'a\u0001b')).pageTitle).toBe('ab');
  });
});

describe('boundary A3b/A3c: every hand-off built here passes A3b\'s real route checks (src/main/server/handoffRoutes.ts)', () => {
  const route = a3Routes({
    handoff: {
      accept: () => ({ ok: true, requestId: RID }),
      result: () => null,
    },
  }).find((r) => r.path === '/v1/handoff');
  const post = async (body: unknown): Promise<{ status: number; body: object }> => {
    if (!route) throw new Error('A3b registers no /v1/handoff route');
    return route.handle({ body: body as Record<string, unknown>, origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop', pairing: { id: 'PAIRID' } as never, port: 38917 });
  };
  const LINK = 'https://files.example/a.zip';

  it.each([
    ['a button hand-off', button()],
    ['a button hand-off with a title of 512 units', button(PAGE_URL, units(TITLE_MAX))],
    ['a button hand-off with a title cut from 600 units', button(PAGE_URL, units(600))],
    ['a button hand-off with no title', button(PAGE_URL, undefined)],
    ['a button hand-off with a url of 8192 units', button(urlOf(URL_MAX))],
    ['a menu hand-off with a frame referer that has a query', menu({ linkUrl: LINK, frameUrl: 'https://f.example/a?b=1#c', pageUrl: PAGE_URL })],
    ['a menu hand-off with a referer of 2048 units', menu({ linkUrl: LINK, pageUrl: `https://top.example/${units(REFERER_MAX - 'https://top.example/'.length)}` })],
    ['a menu hand-off with no referer', menu({ srcUrl: 'https://cdn.example/c.mp4' })],
    ['a menu hand-off whose referer could not be reduced', menu({ linkUrl: LINK, frameUrl: 'about:srcdoc' })],
  ] as [string, HandoffSource][])('%s: 200 with a request id', async (_n, input) => {
    for (const ua of [UA, units(UA_MAX), units(UA_MAX + 1)]) {
      const r = await post(handoffOf(input, ua));
      expect(r, JSON.stringify(handoffOf(input, ua)).slice(0, 80)).toEqual({ status: 200, body: { requestId: RID } });
    }
  });

  it('review-1 #19: a selected stream with a withheld Referer builds an accepted route body', async () => {
    const stream = { url: BASE + 'movie.mp4', kind: 'file' as const, contentType: 'video/mp4', size: 42, referer: null };
    const stored = change(null, { type: 'add', entry: { ...stream, frameId: 4, documentId: 'child', refererSeen: true } }, 10);
    const selected = select(stored, { frameId: 4, documentId: 'child', tabUrl: PAGE_URL }, 11);
    const result = buildHandoff(button(), UA, selected);
    if (!result.ok) throw new Error('expected a button hand-off');
    expect(result.handoff.candidates).toStrictEqual([stream]);
    expect(await post(result.handoff)).toEqual({ status: 200, body: { requestId: RID } });
  });

  it('a title of 513 units would be refused by the app, so the extension must never send one', async () => {
    expect((await post({ ...handoffOf(button()), pageTitle: units(TITLE_MAX + 1) })).status).toBe(400);
    expect((handoffOf(button(PAGE_URL, units(TITLE_MAX + 1))).pageTitle ?? '').length).toBe(TITLE_MAX);
  });

  // ---- R4: the route's URL rules, one by one. Each row: (1) the REAL route refuses a body with that url (so the rule is real and this
  // list cannot go stale unnoticed), and (2) the extension answers badLink for the same url, from the button and from the menu.
  const baseBody = (): Record<string, unknown> => ({ ...handoffOf(button()) });
  const URL_RULES: [rule: string, urls: unknown[]][] = [
    ['U1: the url is a string', [undefined, null, 5, true, {}, ['https://example.com/']]],
    ['U2: at least 1 unit', ['']],
    ['U3: at most URL_MAX (8192) units, counted on the raw string', [urlOf(URL_MAX + 1), ` ${urlOf(URL_MAX)}`, `${urlOf(URL_MAX)} `, urlOf(URL_MAX + 100)]],
    ['U4: no C0 control character or DEL anywhere in the raw string', ALL_CONTROLS.filter((c) => c.charCodeAt(0) <= 0x7f).flatMap((c) => [`${c}https://example.com/a`, `https://example.com/a${c}b`, `https://example.com/a${c}`])],
    ['U5: it parses and is http(s)', ['not a url', '/watch?v=1', 'ftp://example.com/a.zip', 'blob:https://example.com/1', 'data:text/html,x', 'javascript:void(0)', 'file:///C:/a.mp4', 'about:blank', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/p.html']],
    ['U6: no username and no password', ['http://u:p@host.example/x', 'http://u@host.example/x', 'http://:p@host.example/x', 'https://u:@host.example/x', 'http://%75:p@host.example/', ` http://u:p@host.example/x`]],
  ];

  it.each(URL_RULES)('%s: the route refuses every url that breaks it, and the extension builds none of them', async (_rule, urls) => {
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) {
      const label = `${_rule} ${JSON.stringify(u)}`.slice(0, 100);
      expect((await post({ ...baseBody(), url: u })).status, `route: ${label}`).toBe(400);
      expect(buildHandoff(button(u), UA), `button: ${label}`).toEqual(BAD);
      expect(buildHandoff(menu({ linkUrl: u as string }), UA), `menu link: ${label}`).toEqual(BAD);
      expect(buildHandoff(menu({ srcUrl: u as string }), UA), `menu source: ${label}`).toEqual(BAD);
    }
  });

  it('the near misses of those rules are built, and the route accepts every one: 8192 units, an at sign outside the userinfo, an empty userinfo, the neighbours of the controls', async () => {
    const urls = [
      urlOf(URL_MAX),
      urlOf(URL_MAX - 1),
      'https://medium.com/@name/post',
      'https://example.com/p?mail=a@b.example',
      'https://example.com/#@frag',
      'http://@example.com/x',
      'http://:@example.com/x',
      'https://example.com/a b',
      'https://example.com/a~b',
      'https://example.com/a\u00a0b',
      'https://example.com/\u3000',
      'http://[::1]:8080/x',
      'https://b\u00fccher.example/',
      'HTTP://EXAMPLE.COM/A',
    ];
    for (const u of urls) {
      for (const input of [button(u), menu({ linkUrl: u }), menu({ srcUrl: u })]) {
        const r = buildHandoff(input, UA);
        expect(r.ok, u.slice(0, 60)).toBe(true);
        if (r.ok) expect(await post(r.handoff), u.slice(0, 60)).toEqual({ status: 200, body: { requestId: RID } });
      }
    }
  });

  it('every C1 control character is badLink (the extension is stricter than the route here; what the route does with C1 is not asserted)', () => {
    for (const c of ALL_CONTROLS.filter((x) => x.charCodeAt(0) >= 0x80)) {
      for (const u of [`https://example.com/a${c}b`, `${c}https://example.com/a`, `https://example.com/a?q=${c}`]) expect(buildHandoff(button(u), UA), `${hex(c)} ${u}`).toEqual(BAD);
    }
  });

  it('SWEEP: for a wide list of texts, from the button, as a menu link and as a menu source: a built hand-off is ALWAYS accepted by the real route; anything else is badLink', async () => {
    const texts: string[] = [
      PAGE_URL,
      'http://example.com/',
      'https://example.com',
      'HTTPS://EXAMPLE.COM/A',
      ' https://example.com/ ',
      '  https://example.com/a',
      'https://example.com/a  ',
      ` ${urlOf(URL_MAX - 1)}`,
      `${urlOf(URL_MAX - 1)} `,
      ` ${urlOf(URL_MAX)}`,
      'http:/example.com/a',
      'http:example.com/a',
      'http:\\\\example.com\\a',
      'https://example.com:443/a',
      'https://example.com:99999/a',
      'https://exa mple.com/a',
      'https://example.com/%00',
      'https://example.com/%E0%A4%A',
      'https://example.com/\uD800',
      `https://example.com/${HIGH}`,
      `https://example.com/${LOW}${HIGH}`,
      'https://\u0627\u0644\u0645\u0648\u0642\u0639.example/',
      'https://example.com/\u{1F600}',
      'https://example.com/?q=a b&r=\u00e9',
      'https://example.com/a#',
      'https://example.com/a?',
      'http://u:p@example.com/',
      'http://@example.com/',
      'http://:@example.com/',
      'https://a@b@example.com/',
      'https://a:b:c@example.com/',
      'https://example.com\\@evil.example/',
      'https://example.com/a\tb',
      'https://example.com/a\u0085b',
      'https://example.com/a\u2028b',
      '\u00a0https://example.com/',
      '\ufeffhttps://example.com/',
      'https://example.com/\ufeff',
      '',
      ' ',
      'https:',
      'https://',
      '//example.com/a',
      'example.com/a',
      'ws://example.com/a',
      'wss://example.com/a',
      'view-source:https://example.com/a',
      'filesystem:https://example.com/temporary/a',
    ];
    let built = 0;
    for (const u of texts) {
      for (const input of [button(u), menu({ linkUrl: u }), menu({ srcUrl: u })]) {
        const r = buildHandoff(input, UA);
        if (r.ok) {
          built += 1;
          expect(await post(r.handoff), `built from ${JSON.stringify(u).slice(0, 70)}`).toEqual({ status: 200, body: { requestId: RID } });
        } else {
          expect(r, JSON.stringify(u).slice(0, 70)).toEqual(BAD);
        }
      }
    }
    // Not vacuous: plenty of the texts do build.
    expect(built).toBeGreaterThan(40);
  });

  it('SWEEP (seeded fuzz): random urls built from the pieces that matter (scheme, userinfo, at signs, colons, slashes, spaces, tabs, controls, C1, NBSP): built means the route accepts', async () => {
    const next = lcg(424242);
    const pieces = ['a', 'b', 'x.y', '.', '/', '/', ':', '@', '@', '?', '#', '%41', ' ', '\t', '\n', '\u0001', '\u007f', '\u0085', '\u009f', '\u00a0', '\u3000', 'u:p@', 'u@', ':p@', '[::1]', ':80'];
    let built = 0;
    for (let i = 0; i < 4000; i += 1) {
      let u = next() < 0.5 ? 'http://' : 'https://';
      if (next() < 0.1) u = ` ${u}`;
      const n = 1 + Math.floor(next() * 8);
      for (let k = 0; k < n; k += 1) u += pieces[Math.floor(next() * pieces.length)] as string;
      const r = buildHandoff(button(u), UA);
      if (r.ok) {
        built += 1;
        expect((await post(r.handoff)).status, `case ${i} ${JSON.stringify(u)}`).toBe(200);
      } else {
        expect(r, `case ${i} ${JSON.stringify(u)}`).toEqual(BAD);
      }
    }
    expect(built).toBeGreaterThan(300);
  });

  it('SWEEP: the other fields: titles (lone surrogates, controls, around the cut), user agents and referers of every kind are never refused when the hand-off is built', async () => {
    const next = lcg(99);
    const pieces = ['a', 'b', ' ', '\u0001', '\u007f', '\u0085', HIGH, LOW, SMILE, '\u0627'];
    for (let i = 0; i < 400; i += 1) {
      let title = '';
      const length = 495 + Math.floor(next() * 40);
      while (title.length < length) title += pieces[Math.floor(next() * pieces.length)] as string;
      const input = i % 2 === 0 ? button(PAGE_URL, title) : menu({ linkUrl: 'https://files.example/a.zip', frameUrl: i % 3 === 0 ? 'https://f.example/a?b=1' : undefined, pageUrl: PAGE_URL }, title);
      for (const ua of [UA, units(UA_MAX), units(UA_MAX + 1), '', 'Mozilla\u0001', undefined]) {
        const h = handoffOf(input, ua);
        expect((await post(h)).status, `title case ${i}`).toBe(200);
      }
    }
    for (const referer of ['https://top.example/p', `https://top.example/${units(REFERER_MAX)}`, 'https://u:p@top.example/', 'about:blank', 'https://top.example/a"b', 'https://top.example/a\u0001b', 'https://top.example/a b', 'https://top.example/\u0627']) {
      const h = handoffOf(menu({ linkUrl: 'https://files.example/a.zip', pageUrl: referer }));
      expect((await post(h)).status, `referer ${referer.slice(0, 40)}`).toBe(200);
    }
  });

  it('the largest empty-selection body stays under LARGE_BODY_LIMIT (the route\'s bodyLimit), in bytes', () => {
    // 8192 units of 3-byte characters in the path, a 512-unit title of 3-byte characters, the longest referer and user agent.
    const url = `https://example.com/${'\u0627'.repeat(URL_MAX - 'https://example.com/'.length)}`;
    expect(url).toHaveLength(URL_MAX);
    const h = handoffOf(menu({ linkUrl: url, pageUrl: `https://top.example/${units(REFERER_MAX - 'https://top.example/'.length)}` }, '\u0627'.repeat(TITLE_MAX)), units(UA_MAX));
    expect(Buffer.byteLength(JSON.stringify(h), 'utf8')).toBeLessThan(LARGE_BODY_LIMIT);
    // The same with every unit a lone-surrogate-free emoji half: 4 bytes per two units.
    const emoji = `https://example.com/${SMILE.repeat((URL_MAX - 'https://example.com/'.length) / 2)}`;
    expect(Buffer.byteLength(JSON.stringify(handoffOf(button(emoji), UA)), 'utf8')).toBeLessThan(LARGE_BODY_LIMIT);
  });
});

it('A4b builds a maximum-sized button selection, preserving wire order and every field under the byte limit', () => {
  const escaped = '"\\';
  const candidates = Array.from({ length: 20 }, (_, i) => ({
    url: (BASE + i + '?v=').padEnd(4096, escaped),
    kind: 'dash' as const,
    referer: BASE.padEnd(2048, 'x'),
    contentType: ''.padEnd(255, escaped),
    size: Number.MAX_SAFE_INTEGER,
  }));
  const url = BASE.padEnd(8192, '\u4e00'),
    title = '\u4e00'.repeat(512),
    ua = ''.padEnd(512, escaped);
  const result = buildHandoff(button(url, title), ua, candidates);
  expect(result).toEqual({
    ok: true,
    handoff: { source: 'button', url, pageTitle: title, userAgent: ua, referer: null, cookies: null, candidates },
  });
  if (!result.ok) throw new Error('expected a button hand-off');
  expect(Buffer.byteLength(JSON.stringify(result.handoff), 'utf8')).toBeLessThan(524_288);
  const menuResult = buildHandoff(menu({ linkUrl: PAGE_URL }), ua, candidates);
  expect(menuResult).toMatchObject({ ok: true, handoff: { source: 'menu', candidates: [] } });
});

describe('C6 toWireCookies', () => {
  it('never throws when the collection itself cannot be read (review A5-06)', () => {
    const revocable = Proxy.revocable([cookie], {});
    revocable.revoke();
    const badLength = new Proxy([cookie], { get(t, k, r) { if (k === 'length') throw Error('length'); return Reflect.get(t, k, r); } });
    const badItem = Object.defineProperty([raw, raw], 0, { get() { throw Error('item'); } });
    expect(() => toWireCookies(revocable.proxy)).not.toThrow();
    expect(toWireCookies(revocable.proxy)).toBeNull();
    expect(toWireCookies(badLength)).toBeNull();
    expect(toWireCookies(badItem)).toEqual([cookie]);
  });
  const raw = { ...cookie, domain: 'A.EXAMPLE', session: true, expirationDate: 2.9, extra: 1 };
  it.each([NaN, Infinity, -1, 1.5, '1', 2 ** 32])('rejects proxy length %s before reading any cookie', length => {
    let reads = 0;
    const collection = new Proxy([raw], {
      get(_target, key) {
        if (key === 'length') return length;
        reads++;
        return raw;
      },
    });
    expect(toWireCookies(collection)).toBeNull();
    expect(reads).toBe(0);
  });
  it('stops reading at the 301st eligible cookie', () => {
    let tailReads = 0;
    const collection = [null, ...Array.from({ length: 301 }, () => raw)];
    Object.defineProperty(collection, collection.length, { get() { tailReads++; return raw; } });
    expect(toWireCookies(collection)).toBeNull();
    expect(tailReads).toBe(0);
  });
  it('maps only wire fields, preserves order and distinguishes session and persistent expiry', () => {
    expect(toWireCookies([raw, { ...raw, name: 'next', session: false }]))
      .toStrictEqual([cookie, { ...cookie, name: 'next', expires: 2 }]);
  });
  it('drops malformed and partitioned entries before applying the cap', () => {
    const broken = Object.defineProperty({ ...raw }, 'domain', { get() { throw Error('unreadable'); } });
    const bad = [null, false, {}, broken, { ...raw, domain: 9 }, { ...raw, name: ';' }, { ...raw, partitionKey: null },
      { ...raw, partitionKey: {} }, ...[undefined, null, NaN, Infinity, '7', Symbol(), 2n].map(expirationDate => ({ ...raw, session: false, expirationDate }))];
    const batch = Array.from({ length: 300 }, () => ({ ...raw, partitionKey: undefined }));
    expect(toWireCookies([...bad, ...batch])).toEqual(batch.map(() => cookie));
    expect(toWireCookies([...batch, raw])).toBeNull();
    expect(toWireCookies(bad)).toEqual([]);
  });
  it.each([null, undefined, 3, {}, 'raw'])('returns null for non-array %#', value => expect(toWireCookies(value)).toBeNull());
});
