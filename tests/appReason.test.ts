// A3 amendment 3 (docs/plans/2026-11-25-phase2-a3-amendment-3.md, AM3-1 to AM3-3; section 2, "isAppReason, tested directly"): the allowlist
// that decides which probe reason may reach the page. Only Fetchly's own fixed texts pass: the VALUES of TEXTS in src/main/appReason.ts (`PRIVATE`
// is a key, `private` its value) and `server answered N`. A tool line passes only when it is word for word one of those texts, because then it is
// that text (`ERROR: download failed` gives `download failed`, below); every other tool line does not.
//
// Enumeration (AM3-2, the app reasons; there are no others):
//   RULES texts, as RULE_REASONS (src/main/ytdlp/parse.ts), eight today: protected, login required, unavailable in region, private,
//   removed, disk full, cannot write to folder, unsupported site;
//   GENERIC_FAILURE (parse.ts), the text classifyError gives when no `ERROR:` line has a message;
//   PROTECTED and LOGIN_REQUIRED (parse.ts), the two RULES texts by name;
//   STOPPED_EARLY, UNREADABLE, TIMED_OUT, NOT_INSTALLED, UNREACHABLE, WEB_PAGE (src/main/probe.ts);
//   `server answered N` for N from 100 to 999, built by serverAnswered(N) (probe.ts) and accepted by /^server answered [1-9][0-9]{2}$/.
//   Not app reasons, deliberately: NO_VIDEO_MESSAGE (A4), SIGN_IN_NEEDED and HANDOFF_GONE (their own outcomes), every ExtrasError text.
//   Ways in which a string can differ from an app text (each is a false case below): wrong type; a prototype key; a different case; a
//   look-alike character or a full-width letter; one character more or less, at the start, the end or inside; two texts joined; trailing or
//   leading whitespace; every tool-text form of the amendment.
//
// TEST CONTRACT. Amendment 5 (docs/plans/2026-11-29-phase2-a3-amendment-5.md, AM5-1 to AM5-3) moves the texts; the specs fix where they live and
// their types (tests/types/appReason.types.ts checks the types with tsc):
//   src/main/appReason.ts   imports nothing from the project. export type AppReason = string & { readonly [brand]: 'app' }; export type ToolReason =
//                           string & { readonly [brand]: 'tool' }. One `export const NAME: AppReason` per key of its literal table TEXTS, NAME
//                           the key and the export's text the value under that key (read from the source of appReason.ts with
//                           ts.createSourceFile, since TEXTS is not exported); a string export with another text, or a key with no export, fails.
//                           The original fifteen are pinned by name and text, as a subset that must be present and unchanged: STOPPED_EARLY,
//                           UNREADABLE, TIMED_OUT, NOT_INSTALLED, UNREACHABLE, WEB_PAGE, GENERIC_FAILURE, PROTECTED, LOGIN_REQUIRED, REGION_BLOCKED,
//                           PRIVATE, REMOVED, DISK_FULL, CANNOT_WRITE, UNSUPPORTED_SITE. Section 4 lets A5 add its fixed texts to TEXTS (each the
//                           value under a new key) and export them, so further string exports are allowed; every string export satisfies
//                           isAppReason. Of the fifteen, only appReason.ts exports REGION_BLOCKED, PRIVATE, REMOVED, DISK_FULL, CANNOT_WRITE and
//                           UNSUPPORTED_SITE (named for the first time here); probe.ts and parse.ts re-export only the constants they exported
//                           before (below). Three functions, no other:
//                           serverAnswered(status: number): AppReason, `server answered ${status}` for every number;
//                           isAppReason(s: unknown): s is AppReason (strict equality, true or false, never another value; the accepted set is built
//                           once from the table and nothing adds to it); toolReason(text: string): ToolReason, a pure identity (no coercion, no
//                           check, no throw). TEXTS, ACCEPTED, SERVER_ANSWERED and mint are not exported.
//   src/main/probe.ts       re-exports STOPPED_EARLY, UNREADABLE, TIMED_OUT, NOT_INSTALLED, UNREACHABLE, WEB_PAGE, serverAnswered and isAppReason
//                           (the same run-time values); class ProbeError { readonly reason: string; constructor(reason: AppReason | ToolReason) },
//                           with `reason` and `message` both the argument.
//   src/main/ytdlp/parse.ts re-exports PROTECTED, LOGIN_REQUIRED, GENERIC_FAILURE; export const RULE_REASONS: readonly AppReason[], the RULES texts
//                           in order (built as RULES.map; each row names an export of appReason.ts). GENERIC_FAILURE is still what classifyError uses.
//   Every app text is read from its export, never copied here. The exact texts of the exports are pinned once, in the first block and in the
//   amendment 5 block. RULES is not exported: its reasons are read through classifyError, with one stderr line per row (inputs, not texts), and a
//   row with no line here fails the spec ("RULES has an entry this spec has no trigger for").
//   Review fix (Codex review of amendment 5, finding 2): the export checks no longer require exactly fifteen string exports, which would reject the
//   A5 extension that section 4 describes; the fifteen are a pinned subset instead.
//   Codex closure review of amendment 5 (NON-BLOCKING): a wrong `mint` argument passed every check (a key LOGIN_EXAMPLE with its own text, exported
//   as `mint('LOGIN_REQUIRED')`, is still an app text); each string export is now held to the TEXTS value under its own name, read from the source.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import * as appReasonModule from '../src/main/appReason';
import { toolReason } from '../src/main/appReason';
import * as probeModule from '../src/main/probe';
import { isAppReason, NOT_INSTALLED, ProbeError, serverAnswered, STOPPED_EARLY, TIMED_OUT, UNREACHABLE, UNREADABLE, WEB_PAGE } from '../src/main/probe';
import * as parseModule from '../src/main/ytdlp/parse';
import { classifyError, GENERIC_FAILURE, LOGIN_REQUIRED, PROTECTED, RULE_REASONS, ruleIndex } from '../src/main/ytdlp/parse';

/** One yt-dlp stderr line for each entry of RULES, in its order. These are inputs; the reason of each is read from classifyError. */
const RULE_TRIGGERS = [
  'ERROR: [generic] x: This video is DRM protected',
  'ERROR: [youtube] x: Sign in to confirm you are not a bot',
  'ERROR: [youtube] x: The uploader has not made this video available in your country',
  'ERROR: [youtube] x: Private video',
  'ERROR: [youtube] x: Video unavailable',
  'ERROR: unable to write the file: No space left on device',
  'ERROR: unable to open for writing: [Errno 13] Permission denied',
  'ERROR: Unsupported URL: x',
];

/** Every AM3-2 text, each read from its export (a function, so a missing export fails the test that uses it, not the whole file). */
const appTexts = (): [string, string][] => [
  ...[...RULE_REASONS].map((text, i): [string, string] => [`RULE_REASONS[${i}]`, text]),
  ['GENERIC_FAILURE', GENERIC_FAILURE],
  ['PROTECTED', PROTECTED],
  ['LOGIN_REQUIRED', LOGIN_REQUIRED],
  ['STOPPED_EARLY', STOPPED_EARLY],
  ['UNREADABLE', UNREADABLE],
  ['TIMED_OUT', TIMED_OUT],
  ['NOT_INSTALLED', NOT_INSTALLED],
  ['UNREACHABLE', UNREACHABLE],
  ['WEB_PAGE', WEB_PAGE],
];
/** The distinct texts. */
const distinctTexts = (): string[] => [...new Set(appTexts().map(([, text]) => text))];

/** Full-width forms of the seven path and query characters `/ \ ? # & = %` (U+FF0F, U+FF3C, U+FF1F, U+FF03, U+FF06, U+FF1D, U+FF05). */
const FULL_WIDTH_SEVEN = ['\uff0f', '\uff3c', '\uff1f', '\uff03', '\uff06', '\uff1d', '\uff05'];
/** Characters that look like the Latin letter they stand for (Cyrillic, Greek, Armenian-free: each is one code unit). */
const LOOKALIKE: Record<string, string> = {
  a: '\u0430', e: '\u0435', o: '\u043e', p: '\u0440', c: '\u0441', i: '\u0456', s: '\u0455', d: '\u0501', k: '\u043a', l: '\u04cf', u: '\u03c5',
};
/** The text with its first look-alike-able letter swapped for the look-alike. */
const withLookalike = (text: string): string => text.replace(/[aeopcisdklu]/u, (ch) => LOOKALIKE[ch] ?? ch);
/** The text with its first letter as the full-width letter (NFKC turns it back into the Latin one). */
const withFullWidthFirst = (text: string): string => String.fromCodePoint(text.charCodeAt(0) + 0xfee0) + text.slice(1);

describe('the exports (AM3-2): exact texts', () => {
  it('pins the new exports: UNREACHABLE, WEB_PAGE, GENERIC_FAILURE, PROTECTED, LOGIN_REQUIRED and serverAnswered(404)', () => {
    expect(UNREACHABLE).toBe('could not reach the server');
    expect(WEB_PAGE).toBe('this link is a web page, not a file');
    expect(GENERIC_FAILURE).toBe('download failed');
    expect(PROTECTED).toBe('protected');
    expect(LOGIN_REQUIRED).toBe('login required');
    expect(serverAnswered(404)).toBe('server answered 404');
  });

  it('keeps the texts of the four constants that already existed (AM3-2: "The texts are unchanged")', () => {
    expect(STOPPED_EARLY).toBe('yt-dlp stopped before it could read the link. Try again.');
    expect(UNREADABLE).toBe('could not read the video information');
    expect(TIMED_OUT).toBe('timed out reading the link');
    expect(NOT_INSTALLED).toBe('yt-dlp is not installed');
  });

  it('serverAnswered(N) is `server answered N`, for every status of the range', () => {
    for (const n of [100, 101, 200, 206, 301, 403, 404, 500, 503, 599, 600, 999]) expect(serverAnswered(n), String(n)).toBe(`server answered ${n}`);
  });

  it('every app text is a non-empty string', () => {
    const all = appTexts();
    expect(all.length).toBeGreaterThanOrEqual(RULE_TRIGGERS.length + 9);
    for (const [name, text] of all) {
      expect(typeof text, name).toBe('string');
      expect(text, name).not.toBe('');
    }
  });

  it('RULE_REASONS equals the RULES texts in order: one trigger line per row, and the classifier gives the text at each position', () => {
    expect(RULE_REASONS, 'RULES has an entry this spec has no trigger for (or the reverse)').toHaveLength(RULE_TRIGGERS.length);
    RULE_TRIGGERS.forEach((line, i) => {
      expect(ruleIndex(line), `${line} reaches row ${i}`).toBe(i);
      expect(classifyError(line).reason, line).toBe(RULE_REASONS[i]);
    });
    expect(new Set(RULE_REASONS).size).toBe(RULE_REASONS.length);
  });

  it('holds protected and login required at their own rows, so other code can name them (PROTECTED, LOGIN_REQUIRED)', () => {
    expect(classifyError(RULE_TRIGGERS[0] as string).reason).toBe(PROTECTED);
    expect(classifyError(RULE_TRIGGERS[1] as string).reason).toBe(LOGIN_REQUIRED);
    expect(RULE_REASONS[0]).toBe(PROTECTED);
    expect(RULE_REASONS[1]).toBe(LOGIN_REQUIRED);
  });

  it('GENERIC_FAILURE is what classifyError says when no ERROR: line has a message', () => {
    for (const stderr of ['', 'ERROR:', 'ERROR:   ', 'a line\nERROR: \n', 'nothing to see here']) {
      expect(classifyError(stderr), JSON.stringify(stderr)).toStrictEqual({ outcome: 'failed', reason: GENERIC_FAILURE, retryable: true });
    }
  });
});

describe('isAppReason: true for the app texts (AM3-2)', () => {
  it('is true for every AM3-2 text, each read from its export, RULE_REASONS and GENERIC_FAILURE included', () => {
    for (const [name, text] of appTexts()) expect(isAppReason(text), name).toBe(true);
  });

  it('is true for the reason classifyError gives for each RULES row and for its generic text (a check through behaviour, not through RULE_REASONS)', () => {
    for (const line of RULE_TRIGGERS) expect(isAppReason(classifyError(line).reason), line).toBe(true);
    expect(isAppReason(classifyError('').reason)).toBe(true);
    expect(isAppReason(classifyError('ERROR:').reason)).toBe(true);
  });

  it('is true for serverAnswered(100), (404), (599) and (999), and for every status of the range', () => {
    for (const n of [100, 404, 599, 999]) expect(isAppReason(serverAnswered(n)), String(n)).toBe(true);
    for (let n = 100; n <= 999; n += 1) if (!isAppReason(`server answered ${n}`)) throw new Error(`server answered ${n} is not an app reason`);
    expect(isAppReason('server answered 503')).toBe(true);
  });

  it('answers the same however often it is asked (a /g regex keeps state between calls)', () => {
    for (let call = 1; call <= 5; call += 1) {
      expect(isAppReason(serverAnswered(404)), `true, call ${call}`).toBe(true);
      expect(isAppReason('server answered 4040'), `false, call ${call}`).toBe(false);
      expect(isAppReason(PROTECTED), `text, call ${call}`).toBe(true);
    }
  });
});

describe('isAppReason: false for a `server answered` string that is not N from 100 to 999 with plain digits (AM3-2)', () => {
  const MALFORMED = [
    // the amendment's list
    'server answered 99',
    'server answered 099',
    'server answered 1000',
    'server answered 4040',
    'server answered 404 ', // a trailing space
    'server answered  404', // two spaces
    'Server answered 404',
    'server answered \uff14\uff10\uff14', // full-width digits
    'server answered \u0664\u0660\u0664', // Arabic-Indic digits
    'server answered 404.0',
    'server answered 4e2',
    'server answered ',
    'server answered undefined',
    // below 100 and the leading zero
    'server answered 000',
    'server answered 001',
    'server answered 010',
    'server answered 050',
    'server answered 0',
    'server answered 1',
    'server answered 10',
    'server answered 12345',
    'server answered 99999',
    // the shape
    'server answered',
    'server answered404',
    'server  answered 404',
    'server answered\t404',
    'server answered\u00a0404',
    'SERVER ANSWERED 404',
    'server answered +404',
    'server answered -404',
    'server answered 0x194',
    'server answered 4 04',
    'server answered 4_04',
    'server answered 404,0',
    'server answered 1e3',
    'server answered NaN',
    'server answered null',
    'server answered \u096a\u0966\u096a', // Devanagari digits
    // before and after (a regex without its anchors accepts these)
    'xserver answered 404',
    ' server answered 404',
    'the server answered 404',
    'server answered 404x',
    'server answered 404 Not Found',
    'server answered 404\n',
    '\nserver answered 404',
    'server answered 404\u0000',
    'server answered 404\r\n',
    'server answered 404. server answered 404',
    'server answered 404server answered 404',
  ];

  it.each(MALFORMED.map((s) => [JSON.stringify(s), s]))('%s', (_name, s) => {
    expect(isAppReason(s)).toBe(false);
  });
});

describe('isAppReason: false for what is not a string, and for a key of an object or an array', () => {
  it('is false for a number, null, undefined, a boolean, a symbol, a function, an object and an array', () => {
    for (const v of [0, 5, 404, NaN, null, undefined, true, false, Symbol('private'), () => 'private', {}, [], ['private'], [PROTECTED]]) {
      expect(isAppReason(v), String(typeof v)).toBe(false);
    }
  });

  it('is false for a value that turns into an app text (a String object, an object with toString or valueOf, an array holding one)', () => {
    for (const [name, text] of appTexts()) {
      expect(isAppReason(new String(text)), `new String: ${name}`).toBe(false);
      expect(isAppReason(Object(text)), `Object: ${name}`).toBe(false);
      expect(isAppReason({ toString: () => text }), `toString: ${name}`).toBe(false);
      expect(isAppReason({ valueOf: () => text }), `valueOf: ${name}`).toBe(false);
      expect(isAppReason([text]), `array: ${name}`).toBe(false);
    }
    expect(isAppReason(new String('private'))).toBe(false);
    expect(isAppReason(new String(serverAnswered(404)))).toBe(false);
  });

  it.each([
    'constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString',
    '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__', 'prototype', 'length', 'name', '0', '1', '7', '-1',
  ])('is false for the key %s (an object-key or an array lookup would find it)', (key) => {
    expect(isAppReason(key)).toBe(false);
  });

  it('is false for the empty string and for whitespace alone', () => {
    for (const s of ['', ' ', '  ', '\n', '\t', '\u00a0']) expect(isAppReason(s), JSON.stringify(s)).toBe(false);
  });
});

describe('isAppReason: false for an app text that is not exactly itself (strict equality: no trim, no case fold, no normalisation)', () => {
  it('is false for the text in another case: lower case with a capital, all capitals', () => {
    expect(isAppReason('Download failed')).toBe(false);
    for (const [name, text] of appTexts()) {
      const capital = (text[0] ?? '').toUpperCase() + text.slice(1);
      expect(capital, `${name}: the check of this spec`).not.toBe(text);
      expect(isAppReason(capital), `capital: ${name}`).toBe(false);
      expect(isAppReason(text.toUpperCase()), `upper: ${name}`).toBe(false);
    }
  });

  it('is false for the text with a look-alike letter (Cyrillic, Greek) and with a full-width first letter', () => {
    for (const [name, text] of appTexts()) {
      const lookalike = withLookalike(text);
      expect(lookalike, `${name}: the look-alike of this spec`).not.toBe(text);
      expect(isAppReason(lookalike), `look-alike: ${name}`).toBe(false);
      const wide = withFullWidthFirst(text);
      expect(wide.normalize('NFKC'), `${name}: NFKC turns the full-width letter back`).toBe(text);
      expect(isAppReason(wide), `full-width: ${name}`).toBe(false);
    }
  });

  it('is false for the text with one character before or after it (a space, a line end, a tab, a no-break space, a BOM, a zero-width or bidi character, a dot, a slash)', () => {
    const extras = [' ', '\n', '\r', '\t', '\u00a0', '\ufeff', '\u2028', '\u200b', '\u200e', '\u0000', 'x', '.', '/', '?', ':'];
    for (const [name, text] of appTexts()) {
      for (const extra of extras) {
        expect(isAppReason(`${extra}${text}`), `${JSON.stringify(extra)} before ${name}`).toBe(false);
        expect(isAppReason(`${text}${extra}`), `${JSON.stringify(extra)} after ${name}`).toBe(false);
      }
      expect(isAppReason(` ${text} `), `padded ${name}`).toBe(false);
    }
  });

  it('is false for the text with a character cut, doubled, or a space changed inside it', () => {
    for (const [name, text] of appTexts()) {
      expect(isAppReason(text.slice(1)), `first cut: ${name}`).toBe(false);
      expect(isAppReason(text.slice(0, -1)), `last cut: ${name}`).toBe(false);
      expect(isAppReason(`${text}${text}`), `doubled: ${name}`).toBe(false);
      if (text.includes(' ')) {
        expect(isAppReason(text.replace(' ', '  ')), `two spaces: ${name}`).toBe(false);
        expect(isAppReason(text.replace(' ', '\t')), `tab: ${name}`).toBe(false);
        expect(isAppReason(text.replace(' ', '\u00a0')), `no-break space: ${name}`).toBe(false);
        expect(isAppReason(text.replace(' ', '')), `no space: ${name}`).toBe(false);
      }
    }
  });

  it('is false for two app texts joined, in any of several ways, and for a text and a status', () => {
    const texts = distinctTexts();
    texts.forEach((a, i) => {
      const b = texts[(i + 1) % texts.length] as string;
      for (const glue of ['', ' ', '\n', ', ', ': ', ' | ', '; ', '/']) expect(isAppReason(`${a}${glue}${b}`), `${a} ${JSON.stringify(glue)} ${b}`).toBe(false);
      expect(isAppReason(`${a} ${serverAnswered(404)}`), `${a} and a status`).toBe(false);
      expect(isAppReason(`${serverAnswered(404)} ${a}`), `a status and ${a}`).toBe(false);
    });
    expect(isAppReason(`${serverAnswered(404)} ${serverAnswered(404)}`)).toBe(false);
    expect(isAppReason(`${serverAnswered(404)}${serverAnswered(500)}`)).toBe(false);
  });
});

describe('isAppReason: false for every tool-text form (AM3-2, AM3-5)', () => {
  const TOOL_TEXT: [string, string][] = [
    ['a clean yt-dlp line', 'ERROR: [youtube] abc: Video unavailable'],
    ['a clean HTTP line', 'HTTP Error 404: Not Found'],
    ['a clean sentence', 'a clean reason'],
    ['a mailto link', 'mailto:reader@example.invalid'],
    ['a javascript link', 'javascript:void(0)'],
    ['a data link', 'data:,hello'],
    ['a drive-relative Windows path', 'C:report.txt'],
    ['a host and a port', 'a.example:8080'],
    ['an address with an at sign', 'user@a.example'],
    ['a host name alone', 'a.example'],
    ['a video id alone', 'dQw4w9WgXcQ'],
    ['a video id with - and _', 'a-b_c-D_e12'],
    ['Arabic text', 'متصفح'],
    ['a base64url string (22 characters, like an id)', 'Zm9vYmFyLV9iYXNlNjR1cmw'],
    ['a base64url string of the pairing rig', 'P'.repeat(22)],
    ['the bare word preview', 'preview'],
    ['the word preview in a sentence', 'preview not available'],
    ['a full link', 'https://a.example/x?token=1'],
    ['a path', 'a/b'],
    ['a Windows path', 'C:\\Users\\x\\a.mp4'],
    ['a query pair', 'v=abc'],
    ['a percent-encoded value', 'a%20b'],
    ['a text that names the sign-in outcome', 'sign in needed'],
    ['the text of HANDOFF_GONE (its own outcome)', 'This link from the browser is no longer open. Send it again from the browser.'],
    ['an app-like text of the tool', 'Private video. Sign in if you\'ve been granted access to this video'],
  ];

  it.each(TOOL_TEXT)('is false for %s', (_name, text) => {
    expect(isAppReason(text)).toBe(false);
  });

  it.each(FULL_WIDTH_SEVEN.map((c) => [`U+${(c.codePointAt(0) ?? 0).toString(16)}`, c]))('is false for the full-width form %s, alone, between letters and after an app text', (_name, c) => {
    expect(isAppReason(c)).toBe(false);
    expect(isAppReason(`a${c}b`)).toBe(false);
    expect(isAppReason(`${c}ab`)).toBe(false);
    expect(isAppReason(`ab${c}`)).toBe(false);
    expect(isAppReason(`${PROTECTED}${c}`)).toBe(false);
    expect(isAppReason(`${c}${UNREACHABLE}`)).toBe(false);
  });

  it('is false for a 200-unit line that ends in the ellipsis, as classifyError cuts a long ERROR: line', () => {
    const line = classifyError(`ERROR: ${'x'.repeat(500)}`).reason;
    expect(line).toHaveLength(200);
    expect(line.endsWith('\u2026')).toBe(true);
    expect(isAppReason(line)).toBe(false);
    expect(isAppReason(`${'a'.repeat(199)}\u2026`)).toBe(false);
  });

  it('is false for the last ERROR: line of the tool, which classifyError gives as it is (its other result)', () => {
    for (const message of ['HTTP Error 404: Not Found', '[youtube] abc: something nobody wrote a rule for', 'mailto:reader@example.invalid']) {
      const { reason } = classifyError(`[info] a line\nERROR: ${message}\n`);
      expect(reason, 'the check of this spec').toBe(message);
      expect(isAppReason(reason), message).toBe(false);
    }
  });

  it('is true for a tool ERROR: line whose text is exactly an app text (the accepted exception, AM3-2)', () => {
    const { reason } = classifyError('ERROR: download failed');
    expect(reason).toBe(GENERIC_FAILURE);
    expect(isAppReason(reason)).toBe(true);
    expect(isAppReason(classifyError(`ERROR: ${UNREACHABLE}`).reason)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// Amendment 5 (docs/plans/2026-11-29-phase2-a3-amendment-5.md, AM5-1 to AM5-3 and section 3).

/** The string exports of src/main/appReason.ts: [name, text]. */
const stringExports = (): [string, string][] =>
  Object.entries(appReasonModule as Record<string, unknown>).flatMap(([name, value]): [string, string][] => (typeof value === 'string' ? [[name, value]] : []));
/** The function exports of src/main/appReason.ts, by name. */
const functionExports = (): string[] =>
  Object.entries(appReasonModule)
    .filter(([, value]) => typeof value === 'function')
    .map(([name]) => name)
    .sort();

/**
 * AM5-1: the table's original fifteen keys and texts (the six probe constants, GENERIC_FAILURE, PROTECTED, LOGIN_REQUIRED and the six other RULES
 * reasons). A key is the name of an export (`PRIVATE`); the text is the value under it (`private`), and only the values are accepted texts. A
 * subset: section 4 lets A5 add its own fixed texts to TEXTS (each the value under a new key) and export them, so further string exports are
 * allowed; these fifteen must stay, each under its name with its text. probe.ts and ytdlp/parse.ts re-export the constants they exported before;
 * the six other RULES reasons (REGION_BLOCKED, PRIVATE, REMOVED, DISK_FULL, CANNOT_WRITE, UNSUPPORTED_SITE) are newly named and exported by
 * appReason.ts only.
 */
const TABLE: Record<string, string> = {
  STOPPED_EARLY: 'yt-dlp stopped before it could read the link. Try again.',
  UNREADABLE: 'could not read the video information',
  TIMED_OUT: 'timed out reading the link',
  NOT_INSTALLED: 'yt-dlp is not installed',
  UNREACHABLE: 'could not reach the server',
  WEB_PAGE: 'this link is a web page, not a file',
  GENERIC_FAILURE: 'download failed',
  PROTECTED: 'protected',
  LOGIN_REQUIRED: 'login required',
  REGION_BLOCKED: 'unavailable in region',
  PRIVATE: 'private',
  REMOVED: 'removed',
  DISK_FULL: 'disk full',
  CANNOT_WRITE: 'cannot write to folder',
  UNSUPPORTED_SITE: 'unsupported site',
};

/** The source of src/main/appReason.ts, as text. */
const APP_REASON_SOURCE = (): string => readFileSync(join(__dirname, '../src/main/appReason.ts'), 'utf8');

/**
 * The TEXTS table of an appReason.ts source as written, key to text: parsed with `ts.createSourceFile` alone (no Program), parentheses, `as` and
 * `satisfies` around the object literal unwrapped. TEXTS is not exported, so this is the only way to read it. Throws when there is not exactly
 * one TEXTS object literal, or an entry is not `KEY: 'text'` (the guard's rule 4 rejects those too), or a key appears twice.
 */
function textsTable(source: string): Record<string, string> {
  const sf = ts.createSourceFile('appReason.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const tables: ts.ObjectLiteralExpression[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'TEXTS' && n.initializer !== undefined) {
      let init: ts.Expression = n.initializer;
      while (ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isSatisfiesExpression(init)) init = init.expression;
      if (!ts.isObjectLiteralExpression(init)) throw new Error('TEXTS is not an object literal');
      tables.push(init);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  const [only, ...more] = tables;
  if (only === undefined || more.length > 0) throw new Error(`appReason.ts has ${tables.length} TEXTS tables; the spec reads exactly one`);
  const table: Record<string, string> = {};
  for (const p of only.properties) {
    if (!ts.isPropertyAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) || !ts.isStringLiteralLike(p.initializer)) {
      throw new Error(`a TEXTS entry this spec cannot read: ${p.getText(sf)}`);
    }
    if (Object.hasOwn(table, p.name.text)) throw new Error(`TEXTS has the key ${p.name.text} twice`);
    table[p.name.text] = p.initializer.text;
  }
  return table;
}

/**
 * Where the string exports and the table differ: a string export whose text is not the table's value under its own name (a wrong `mint`
 * argument), a string export with no key of its name, and a key with no string export of its name. Empty when they agree, whatever the count.
 */
function tableMismatches(table: Readonly<Record<string, string>>, exports: Readonly<Record<string, unknown>>): string[] {
  const out: string[] = [];
  for (const [name, value] of Object.entries(exports)) {
    if (typeof value !== 'string') continue;
    if (!Object.hasOwn(table, name)) out.push(`${name}: a string export with no TEXTS key of its name`);
    else if (value !== table[name]) out.push(`${name}: exports ${JSON.stringify(value)}, but TEXTS.${name} is ${JSON.stringify(table[name])}`);
  }
  for (const key of Object.keys(table)) if (typeof exports[key] !== 'string') out.push(`TEXTS.${key}: no string export of its name`);
  return out;
}

describe('appReason.ts: each string export is the TEXTS value under its own name (Codex closure review of amendment 5)', () => {
  it('the real table and the real exports agree: every string export equals TEXTS under its name, and every key has its export', () => {
    const table = textsTable(APP_REASON_SOURCE());
    expect(table).toMatchObject(TABLE);
    expect(tableMismatches(table, { ...(appReasonModule as Record<string, unknown>) })).toEqual([]);
    expect(stringExports().map(([name]) => name).sort()).toStrictEqual(Object.keys(table).sort());
  });

  // The fixtures below use a synthetic table and synthetic exports, so a real A5 addition to appReason.ts never changes what they expect.
  /** A synthetic appReason.ts table: three of the real entries, then `extra` lines. */
  const fixtureSource = (...extra: string[]): string =>
    ['const TEXTS = {', "  PRIVATE: 'private',", "  REMOVED: 'removed',", "  LOGIN_REQUIRED: 'login required',", ...extra, '} as const;'].join('\n');
  /** The synthetic exports that match fixtureSource(): one string per key, and a function (skipped). */
  const fixtureExports = (): Record<string, unknown> => ({ PRIVATE: 'private', REMOVED: 'removed', LOGIN_REQUIRED: 'login required', isAppReason: (): boolean => true });

  it('passes the synthetic table with its matching exports (the check of the fixtures)', () => {
    expect(tableMismatches(textsTable(fixtureSource()), fixtureExports())).toEqual([]);
  });

  it('fails the reviewer\'s counterexample: a key LOGIN_EXAMPLE with its own text, exported as mint(\'LOGIN_REQUIRED\')', () => {
    const table = textsTable(fixtureSource("  LOGIN_EXAMPLE: 'login example',"));
    const exports = { ...fixtureExports(), LOGIN_EXAMPLE: table.LOGIN_REQUIRED };
    expect(isAppReason(exports.LOGIN_EXAMPLE), 'the check of this spec: the wrong text is still an app text').toBe(true);
    expect(tableMismatches(table, exports)).toEqual(['LOGIN_EXAMPLE: exports "login required", but TEXTS.LOGIN_EXAMPLE is "login example"']);
  });

  it('fails a swap of two exports (each a text of the table, under the other\'s name)', () => {
    const exports = { ...fixtureExports(), PRIVATE: 'removed', REMOVED: 'private' };
    expect(tableMismatches(textsTable(fixtureSource()), exports).map((m) => m.split(':')[0]).sort()).toStrictEqual(['PRIVATE', 'REMOVED']);
  });

  it('passes a further key with its own correct export (section 4: A5 adds keys)', () => {
    const table = textsTable(fixtureSource("  A5_EXAMPLE: 'an example text of A5',"));
    expect(Object.keys(table)).toHaveLength(4);
    expect(tableMismatches(table, { ...fixtureExports(), A5_EXAMPLE: 'an example text of A5' })).toEqual([]);
  });

  it('fails a table key with no export, a key whose export is not a string, and a string export with no key', () => {
    expect(tableMismatches(textsTable(fixtureSource("  A5_EXAMPLE: 'an example text of A5',")), fixtureExports())).toEqual(['TEXTS.A5_EXAMPLE: no string export of its name']);
    expect(tableMismatches(textsTable(fixtureSource()), { ...fixtureExports(), PRIVATE: (): string => 'private' })).toEqual(['TEXTS.PRIVATE: no string export of its name']);
    expect(tableMismatches(textsTable(fixtureSource()), { ...fixtureExports(), STRAY: 'private' })).toEqual(['STRAY: a string export with no TEXTS key of its name']);
  });

  it('reads the table through `as const satisfies`, parentheses and quoted keys, and only the TEXTS declaration', () => {
    const src = [
      "const OTHER = { PRIVATE: 'not this one' } as const;",
      "const TEXTS = ({ PRIVATE: 'private', 'REMOVED': 'removed' } as const) satisfies Record<string, string>;",
      'void OTHER;',
    ].join('\n');
    expect(textsTable(src)).toStrictEqual({ PRIVATE: 'private', REMOVED: 'removed' });
  });

  it('throws on a table it cannot read: none, two, a spread, a non-literal value, a repeated key', () => {
    expect(() => textsTable('const TABLE = {} as const;')).toThrow(/0 TEXTS tables/u);
    expect(() => textsTable("const TEXTS = { A: 'a' } as const;\nfunction f(): void { const TEXTS = { B: 'b' } as const; void TEXTS; }")).toThrow(/2 TEXTS tables/u);
    expect(() => textsTable("const TEXTS = { ...{ A: 'a' } } as const;")).toThrow(/cannot read/u);
    expect(() => textsTable('const TEXTS = { A: String(1) } as const;')).toThrow(/cannot read/u);
    expect(() => textsTable("const TEXTS = { A: 'a', A: 'b' } as const;")).toThrow(/twice/u);
  });
});

describe('appReason.ts: the exports (AM5-1)', () => {
  it('exports the original fifteen texts, each under its name and unchanged (a subset: section 4 lets A5 add string exports)', () => {
    const exported = Object.fromEntries(stringExports());
    for (const [name, text] of Object.entries(TABLE)) expect(exported[name], name).toBe(text);
    expect(exported).toMatchObject(TABLE);
  });

  it('exports exactly three functions: serverAnswered, isAppReason and toolReason (no minting function)', () => {
    expect(functionExports()).toStrictEqual(['isAppReason', 'serverAnswered', 'toolReason']);
  });

  it('does not export TEXTS, ACCEPTED, SERVER_ANSWERED or mint', () => {
    for (const name of ['TEXTS', 'ACCEPTED', 'SERVER_ANSWERED', 'mint', 'APP_REASONS']) expect(Object.keys(appReasonModule), name).not.toContain(name);
  });

  it('every string export and every RULE_REASONS entry satisfies isAppReason', () => {
    const all = stringExports();
    expect(all.length).toBeGreaterThanOrEqual(Object.keys(TABLE).length);
    for (const [name, text] of all) expect(isAppReason(text), name).toBe(true);
    for (const [i, text] of [...RULE_REASONS].entries()) expect(isAppReason(text), `RULE_REASONS[${i}]`).toBe(true);
  });

  it('every app text of the older exports (AM3-2) is one of the string exports, and they are the texts of the original fifteen, text for text', () => {
    const texts = new Set(stringExports().map(([, text]) => text));
    for (const [name, text] of appTexts()) expect(texts.has(text), name).toBe(true);
    expect(new Set(appTexts().map(([, text]) => text))).toStrictEqual(new Set(Object.values(TABLE)));
  });

  it('RULE_REASONS names the exports of appReason.ts in RULES order (AM5-2)', () => {
    const m = appReasonModule;
    expect([...RULE_REASONS]).toStrictEqual([m.PROTECTED, m.LOGIN_REQUIRED, m.REGION_BLOCKED, m.PRIVATE, m.REMOVED, m.DISK_FULL, m.CANNOT_WRITE, m.UNSUPPORTED_SITE]);
  });

  it('probe.ts and ytdlp/parse.ts re-export the same run-time values (AM5-2; section 1, every name they export today)', () => {
    for (const name of ['STOPPED_EARLY', 'UNREADABLE', 'TIMED_OUT', 'NOT_INSTALLED', 'UNREACHABLE', 'WEB_PAGE', 'serverAnswered', 'isAppReason'] as const) {
      expect(probeModule[name], `probe.ts ${name}`).toBe(appReasonModule[name]);
    }
    for (const name of ['PROTECTED', 'LOGIN_REQUIRED', 'GENERIC_FAILURE'] as const) expect(parseModule[name], `parse.ts ${name}`).toBe(appReasonModule[name]);
  });

  it('the regular expression of serverAnswered is the one of AM3-2, word for word, in appReason.ts (AM5-1: its source is unchanged)', () => {
    const src = readFileSync(join(__dirname, '../src/main/appReason.ts'), 'utf8');
    expect(src.split('/^server answered [1-9][0-9]{2}$/').length - 1).toBe(1);
  });
});

describe('toolReason (AM5-1): a pure identity at run time', () => {
  it('returns its argument unchanged, the same value, for a string', () => {
    for (const text of ['', 'x', 'HTTP Error 404: Not Found', UNREADABLE, PROTECTED, serverAnswered(404), 'a'.repeat(5000)]) expect(toolReason(text)).toBe(text);
  });

  it('returns a non-string unchanged: no coercion, no check, no throw', () => {
    const object = { toString: () => 'private' };
    const boxed = new String('private');
    const symbol = Symbol('private');
    const fn = (): string => 'private';
    for (const v of [5, 0, NaN, null, undefined, true, object, boxed, symbol, fn, ['private'], 10n]) {
      expect(() => toolReason(v as unknown as string), String(typeof v)).not.toThrow();
      expect(Object.is(toolReason(v as unknown as string), v), String(typeof v)).toBe(true);
    }
  });

  it('isAppReason(toolReason("x")) is false, and isAppReason answers the same before and after toolReason calls', () => {
    const probe = ['x', 'HTTP Error 404: Not Found', 'private ', 'server answered 99', ...Object.values(TABLE)];
    const before = probe.map((s) => isAppReason(s));
    expect(isAppReason(toolReason('x'))).toBe(false);
    for (const s of probe) toolReason(s);
    for (let i = 0; i < 50; i += 1) toolReason(`tool line ${i}`);
    expect(probe.map((s) => isAppReason(s))).toStrictEqual(before);
    expect(isAppReason('x')).toBe(false);
    expect(isAppReason('tool line 7')).toBe(false);
    for (const text of Object.values(TABLE)) expect(isAppReason(toolReason(text)), text).toBe(true);
  });
});

describe('serverAnswered outside 100 to 999 (AM5-1: typed AppReason, but not an app reason)', () => {
  it('serverAnswered(99) and serverAnswered(1000) keep their text and are not app reasons', () => {
    expect(serverAnswered(99)).toBe('server answered 99');
    expect(serverAnswered(1000)).toBe('server answered 1000');
    expect(isAppReason(serverAnswered(99))).toBe(false);
    expect(isAppReason(serverAnswered(1000))).toBe(false);
  });

  it('keeps its text for every number, and only 100 to 999 is an app reason, before and after the others were built', () => {
    for (const n of [0, -1, -404, 1, 10, 99, 1000, 4040, 404.5, NaN, Infinity, -Infinity, 1e21]) {
      expect(serverAnswered(n), String(n)).toBe(`server answered ${n}`);
      expect(isAppReason(serverAnswered(n)), String(n)).toBe(false);
    }
    expect(isAppReason(serverAnswered(100))).toBe(true);
    expect(isAppReason(serverAnswered(999))).toBe(true);
  });
});

describe('ProbeError (AM5-3)', () => {
  it('new ProbeError(X).reason === X for an app reason and for a tool reason; the message is X and the name is ProbeError', () => {
    const tool = toolReason('ERROR: [youtube] abc: Video unavailable');
    for (const x of [UNREADABLE, PROTECTED, serverAnswered(404), appReasonModule.PRIVATE, tool, toolReason('')]) {
      const e = new ProbeError(x);
      expect(e.reason, x).toBe(x);
      expect(e.message, x).toBe(x);
      expect(e.name).toBe('ProbeError');
      expect(e).toBeInstanceOf(Error);
      expect(typeof e.reason).toBe('string');
    }
  });
});

describe('no load-order dependence (AM5-1; section 6)', () => {
  it('a fresh appReason.ts, imported alone, already accepts UNREADABLE and every text of its table', async () => {
    vi.resetModules();
    const fresh = await import('../src/main/appReason');
    expect(fresh).not.toBe(appReasonModule);
    expect(fresh.isAppReason(fresh.UNREADABLE)).toBe(true);
    expect(fresh.isAppReason('could not read the video information')).toBe(true);
    for (const text of Object.values(TABLE)) expect(fresh.isAppReason(text), text).toBe(true);
    expect(fresh.isAppReason(fresh.serverAnswered(404))).toBe(true);
    expect(fresh.isAppReason('x')).toBe(false);
  });
});

it('C30 publishes both fixed reasons', () => {
  expect(appReasonModule.SIGN_IN_HIDDEN).toBe('download failed (details hidden because a sign-in was used)');
  expect(appReasonModule.PLAYLIST_SIGN_IN).toBe('playlists behind a sign-in need Use my login for this site');
  for (const reason of [appReasonModule.SIGN_IN_HIDDEN, appReasonModule.PLAYLIST_SIGN_IN]) expect(isAppReason(reason)).toBe(true);
});
