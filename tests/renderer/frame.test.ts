import { describe, expect, it } from 'vitest';
import type { BannerOpens, BannerTone } from '../../src/renderer/src/banners';
import { filterCounts } from '../../src/renderer/src/format';
import { RAIL_ENTRIES, bannerIcon, countText, isDocumentHidden, isFocusLinkKey, sectionForOpens, type KeyLike, type RailEntry } from '../../src/renderer/src/frame';
import { ICON_NAMES, ICONS, type IconName } from '../../src/renderer/src/model/icons';
import { SETTINGS_SECTIONS, type SettingsSection } from '../../src/renderer/src/model/settingsSection';

// C3 plan sections 6.1 to 6.6: the pure rules of the shell, in src/renderer/src/frame.ts.
// Non-ASCII characters are written as \u escapes so the file reads the same in every editor.

// ---------------------------------------------------------------------------------------------------------------
// 6.1 RAIL_ENTRIES

/** The table of 6.1, written out literally: the five filters in today's order (App.tsx FILTERS), each with its icon. */
const EXPECTED_RAIL: ReadonlyArray<RailEntry> = [
  { filter: 'all', icon: 'list' },
  { filter: 'downloading', icon: 'download' },
  { filter: 'paused', icon: 'pause' },
  { filter: 'done', icon: 'check' },
  { filter: 'failed', icon: 'alert' },
];

describe('RAIL_ENTRIES (6.1)', () => {
  it('equals the five filters in today\'s order, each with its icon', () => {
    expect(RAIL_ENTRIES).toEqual(EXPECTED_RAIL);
  });

  it('has exactly five entries', () => {
    expect(RAIL_ENTRIES).toHaveLength(5);
  });

  it.each(EXPECTED_RAIL.map((entry, index) => [index + 1, entry.filter, entry.icon] as const))('entry %i is the %s filter with the %s icon', (index, filter, icon) => {
    expect(RAIL_ENTRIES[index - 1]).toEqual({ filter, icon });
  });

  it('gives each entry exactly the keys filter and icon', () => {
    for (const entry of RAIL_ENTRIES) expect(Object.keys(entry).sort()).toEqual(['filter', 'icon']);
  });

  it('lists every filter there is, so a sixth filter cannot be missed', () => {
    expect(RAIL_ENTRIES.map((entry) => entry.filter).sort()).toEqual(Object.keys(filterCounts([])).sort());
  });

  it('names every filter once', () => {
    const filters = RAIL_ENTRIES.map((entry) => entry.filter);
    expect(new Set(filters).size).toBe(filters.length);
  });

  it('draws icons that exist', () => {
    for (const entry of RAIL_ENTRIES) expect(ICON_NAMES, `${entry.filter}: ${entry.icon}`).toContain(entry.icon);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.2 countText

/** The table of 6.2, then the boundaries around it. A count that is not finite counts as 0; otherwise m = max(0, floor(n)), '999+' above 999. */
const COUNT_TEXT: ReadonlyArray<readonly [input: number, expected: string]> = [
  [0, '0'],
  [1, '1'],
  [7, '7'],
  [999, '999'],
  [1000, '999+'],
  [1001, '999+'],
  [123456, '999+'],
  [3.9, '3'],
  [-1, '0'],
  [Number.NaN, '0'],
  [Number.POSITIVE_INFINITY, '0'],
  [Number.NEGATIVE_INFINITY, '0'],
  // Around the cap and the digits.
  [10, '10'],
  [99, '99'],
  [100, '100'],
  [998, '998'],
  [999.5, '999'],
  [999.999, '999'],
  [1000.5, '999+'],
  // Around zero: floor first, then the clamp.
  [0.9, '0'],
  [-0.5, '0'],
  [-0, '0'],
  [Number.MIN_VALUE, '0'],
  [-Number.MIN_VALUE, '0'],
  [-1000, '0'],
  // Far above the cap, where String(n) would read '1e+21'.
  [Number.MAX_SAFE_INTEGER, '999+'],
  [1e21, '999+'],
  [Number.MAX_VALUE, '999+'],
];

describe('countText (6.2)', () => {
  it.each(COUNT_TEXT)('%s gives %j', (input, expected) => {
    expect(countText(input)).toBe(expected);
  });

  it('answers 0, not 999+, for Infinity: a count that is not finite counts as 0', () => {
    expect(countText(Number.POSITIVE_INFINITY)).toBe('0');
    expect(countText(Number.NaN)).toBe('0');
  });

  it('gives String(n) up to 999 and 999+ above, for every integer 0 to 1200, and always matches the badge pattern', () => {
    const wrong: string[] = [];
    for (let n = 0; n <= 1200; n += 1) {
      const text = countText(n);
      const expected = n <= 999 ? String(n) : '999+';
      if (text !== expected || !/^(\d{1,3}|999\+)$/.test(text)) wrong.push(`${n} -> ${text}`);
    }
    expect(wrong).toEqual([]);
  });

  it('never gives more than four characters', () => {
    for (const [input] of COUNT_TEXT) expect(countText(input).length, String(input)).toBeLessThanOrEqual(4);
  });

  it('returns a string', () => {
    expect(typeof countText(5)).toBe('string');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.3 bannerIcon

/** Every tone and its icon. `satisfies` makes a new BannerTone fail the typecheck until it is listed here. */
const TONE_ICON = { bad: 'errorCircle', warn: 'alert' } as const satisfies Record<BannerTone, IconName>;
const TONES = Object.keys(TONE_ICON) as BannerTone[];

describe('bannerIcon (6.3)', () => {
  it.each(Object.entries(TONE_ICON) as Array<[BannerTone, IconName]>)('tone %s draws %s', (tone, icon) => {
    expect(bannerIcon(tone)).toBe(icon);
  });

  it('lists exactly the two tones of the plan', () => {
    expect([...TONES].sort()).toEqual(['bad', 'warn']);
  });

  it('draws a different icon for each tone, so tone is not carried by colour alone', () => {
    expect(bannerIcon('bad')).not.toBe(bannerIcon('warn'));
    expect(new Set(TONES.map((tone) => bannerIcon(tone))).size).toBe(TONES.length);
  });

  it('draws icons that exist', () => {
    for (const tone of TONES) expect(ICON_NAMES, tone).toContain(bannerIcon(tone));
  });

  it('maps a literal tone list, in order and with repeats, and builds no AppStatus', () => {
    expect((['bad', 'warn', 'bad', 'warn'] as const).map(bannerIcon)).toEqual(['errorCircle', 'alert', 'errorCircle', 'alert']);
  });
});

describe('errorCircle (4.5, DV-5)', () => {
  it('remains the 23rd of ICON_NAMES, after C1\'s 22', () => {
    expect(ICON_NAMES).toHaveLength(33);
    expect(ICON_NAMES.slice(23)).toEqual(['clock', 'pulse', 'atlas', 'motion', 'motionOff', 'sound', 'muted', 'plus', 'search', 'chart']);
    expect(ICON_NAMES.indexOf('errorCircle')).toBe(22);
  });

  it('keeps its original geometry entry alongside the new icons', () => {
    const keys = Object.keys(ICONS);
    expect(keys).toHaveLength(33);
    expect(keys[keys.length - 1]).toBe('errorCircle');
  });

  it('keeps C1\'s names where they were: the first 22 are unchanged and in order', () => {
    expect(ICON_NAMES.slice(0, 22)).toEqual([
      'pause',
      'play',
      'close',
      'retry',
      'trash',
      'folder',
      'gear',
      'chevronDown',
      'chevronEnd',
      'check',
      'alert',
      'link',
      'list',
      'download',
      'open',
      'film',
      'music',
      'file',
      'stack',
      'palette',
      'globe',
      'wrench',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.4 sectionForOpens

/** Every `opens` value and its section. `satisfies` makes a new BannerOpens fail the typecheck until it is listed here. */
const OPENS_SECTION = { settingsBrowser: 'browser' } as const satisfies Record<BannerOpens, SettingsSection>;

describe('sectionForOpens (6.4)', () => {
  it.each(Object.entries(OPENS_SECTION) as Array<[BannerOpens, SettingsSection]>)('%s opens the %s section', (opens, section) => {
    expect(sectionForOpens(opens)).toBe(section);
  });

  it('gives the browser section for settingsBrowser', () => {
    expect(sectionForOpens('settingsBrowser')).toBe('browser');
  });

  it('gives a section that exists, for every opens value', () => {
    for (const opens of Object.keys(OPENS_SECTION) as BannerOpens[]) expect(SETTINGS_SECTIONS, opens).toContain(sectionForOpens(opens));
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.5 isFocusLinkKey
//
// Rule, first match wins: (1) isComposing -> false; (2) ctrlKey false, or any of alt/shift/meta -> false;
// (3) key.toLowerCase() === 'l' -> true; (4) a single letter a to z -> false; (5) otherwise code === 'KeyL'.

/** The base event of 6.5. Rows give only the fields that differ. */
const BASE: KeyLike = { key: 'l', code: 'KeyL', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false };
const event = (over: Partial<KeyLike> = {}): KeyLike => ({ ...BASE, ...over });

/** Arabic meem: the key the Arabic layout types on the L key. */
const MEEM = 'م';

const FOCUS_ROWS: ReadonlyArray<readonly [row: number, what: string, over: Partial<KeyLike>, expected: boolean]> = [
  [1, 'the base event', {}, true],
  [2, "key 'L' (Caps Lock)", { key: 'L' }, true],
  [3, 'key meem (Arabic layout, same key)', { key: MEEM }, true],
  [4, "key 'l', code 'KeyP' (another Latin layout)", { key: 'l', code: 'KeyP' }, true],
  [5, "key 'l', code ''", { key: 'l', code: '' }, true],
  [6, "key 'n', code 'KeyL' (Dvorak: the L key types n)", { key: 'n', code: 'KeyL' }, false],
  [7, "key 'k', code 'KeyK'", { key: 'k', code: 'KeyK' }, false],
  [8, 'ctrlKey false', { ctrlKey: false }, false],
  [9, 'shiftKey true', { shiftKey: true }, false],
  [10, 'altKey true (AltGr reports Ctrl and Alt together)', { altKey: true }, false],
  [11, 'metaKey true', { metaKey: true }, false],
  [12, 'isComposing true', { isComposing: true }, false],
  [13, 'isComposing false', { isComposing: false }, true],
  [14, "key meem, code 'KeyK'", { key: MEEM, code: 'KeyK' }, false],
  [15, "key 'Control', code 'ControlLeft'", { key: 'Control', code: 'ControlLeft' }, false],
  [16, "key 'Dead', code 'KeyL'", { key: 'Dead', code: 'KeyL' }, true],
  [17, "key '1', code 'Digit1'", { key: '1', code: 'Digit1' }, false],
];

describe('isFocusLinkKey (6.5): the table', () => {
  it.each(FOCUS_ROWS)('row %i: %s', (_row, _what, over, expected) => {
    expect(isFocusLinkKey(event(over))).toBe(expected);
  });

  it('has the 17 rows of the plan, numbered 1 to 17', () => {
    expect(FOCUS_ROWS.map(([row]) => row)).toEqual(Array.from({ length: 17 }, (_, i) => i + 1));
  });
});

describe('isFocusLinkKey (6.5): every modifier combination', () => {
  const booleans = [false, true] as const;
  const combos = booleans.flatMap((ctrlKey) => booleans.flatMap((altKey) => booleans.flatMap((shiftKey) => booleans.map((metaKey) => ({ ctrlKey, altKey, shiftKey, metaKey })))));

  it('has the 16 combinations', () => {
    expect(combos).toHaveLength(16);
  });

  // Only Ctrl alone qualifies, for every kind of key rule 3 and rule 5 accept.
  it.each([
    ['l', 'KeyL'],
    ['L', 'KeyL'],
    ['l', 'KeyP'],
    ['l', ''],
    [MEEM, 'KeyL'],
    ['Dead', 'KeyL'],
  ] as const)('key %j with code %j is true for Ctrl alone and false for the other 15 combinations', (key, code) => {
    const wrong = combos.filter((mods) => isFocusLinkKey(event({ key, code, ...mods })) !== (mods.ctrlKey && !mods.altKey && !mods.shiftKey && !mods.metaKey)).map((mods) => JSON.stringify(mods));
    expect(wrong).toEqual([]);
  });

  it('is false for a key that is not L under every combination', () => {
    const wrong = combos.filter((mods) => isFocusLinkKey(event({ key: 'k', code: 'KeyK', ...mods }))).map((mods) => JSON.stringify(mods));
    expect(wrong).toEqual([]);
  });
});

describe('isFocusLinkKey (6.5): composition', () => {
  it.each([
    ['l', 'KeyL'],
    ['L', 'KeyL'],
    [MEEM, 'KeyL'],
    ['Dead', 'KeyL'],
    ['l', 'KeyP'],
  ] as const)('is false while composing, whatever the key (%j, %j), and true once composing is false or absent', (key, code) => {
    expect(isFocusLinkKey(event({ key, code, isComposing: true }))).toBe(false);
    expect(isFocusLinkKey(event({ key, code, isComposing: false }))).toBe(true);
    expect(isFocusLinkKey(event({ key, code }))).toBe(true);
  });

  it('is false while composing even with the modifiers wrong as well', () => {
    expect(isFocusLinkKey(event({ isComposing: true, ctrlKey: false }))).toBe(false);
    expect(isFocusLinkKey(event({ isComposing: true, altKey: true }))).toBe(false);
  });
});

describe('isFocusLinkKey (6.5): rule 3 and rule 4, a Latin letter wins over the physical key', () => {
  const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('');
  const OTHER_LETTERS = LETTERS.filter((letter) => letter !== 'l');

  it('has the 25 other letters', () => {
    expect(OTHER_LETTERS).toHaveLength(25);
  });

  it('is false for every other Latin letter, lower or upper case, even on the L key', () => {
    const wrong: string[] = [];
    for (const letter of OTHER_LETTERS) {
      for (const key of [letter, letter.toUpperCase()]) {
        for (const code of ['KeyL', 'KeyP', '']) if (isFocusLinkKey(event({ key, code }))) wrong.push(`${key} ${code}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('is true for l and L on any physical key', () => {
    const wrong: string[] = [];
    for (const key of ['l', 'L']) {
      for (const code of ['KeyL', 'KeyP', 'KeyN', '', 'Semicolon', 'Digit1']) if (!isFocusLinkKey(event({ key, code }))) wrong.push(`${key} ${code}`);
    }
    expect(wrong).toEqual([]);
  });
});

describe('isFocusLinkKey (6.5): rule 5, a key that is not a Latin letter is the L key only by its code', () => {
  // Not a single letter a to z: another script, a dead or special key, a digit, a name, nothing. ' l' and 'l ' are not
  // the letter l either: rule 3 compares the whole key.
  const NOT_LATIN = [MEEM, 'ل', 'Dead', 'Unidentified', 'Process', '1', '', ' ', 'ł', 'll', 'Enter', ' l', 'l '];

  it.each(NOT_LATIN)('key %j is true on code KeyL and false on any other code', (key) => {
    expect(isFocusLinkKey(event({ key, code: 'KeyL' }))).toBe(true);
    for (const code of ['KeyK', 'KeyM', 'KeyP', 'Digit1', 'ControlLeft', '']) expect(isFocusLinkKey(event({ key, code })), `${code}`).toBe(false);
  });

  it('compares the code exactly: a lower-case or padded code is not KeyL', () => {
    expect(isFocusLinkKey(event({ key: MEEM, code: 'keyl' }))).toBe(false);
    expect(isFocusLinkKey(event({ key: MEEM, code: 'KEYL' }))).toBe(false);
    expect(isFocusLinkKey(event({ key: MEEM, code: 'KeyL ' }))).toBe(false);
    expect(isFocusLinkKey(event({ key: MEEM, code: 'Key' }))).toBe(false);
  });
});

describe('isFocusLinkKey (6.5): it returns a boolean and does not change its argument', () => {
  it('returns true or false, nothing else', () => {
    for (const [, , over] of FOCUS_ROWS) expect(typeof isFocusLinkKey(event(over))).toBe('boolean');
  });

  it.each(FOCUS_ROWS)('row %i leaves a frozen event as it was: %s', (_row, _what, over) => {
    const input = Object.freeze(event(over));
    const before = structuredClone(input);
    isFocusLinkKey(input);
    expect(input).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.6 isDocumentHidden

const asString = (value: unknown): string => value as string;

describe('isDocumentHidden (6.6)', () => {
  it.each([
    ['hidden', true],
    ['visible', false],
    ['prerender', false],
    ['', false],
    ['Hidden', false],
    [' hidden', false],
    [asString(undefined), false],
    [asString(null), false],
  ] as const)('%j gives %s', (input, expected) => {
    expect(isDocumentHidden(input)).toBe(expected);
  });

  it('is true exactly for the string hidden: the nearest wrong spellings and values are not it', () => {
    const wrong: string[] = [];
    const inputs: unknown[] = ['hidden', 'hidden ', ' hidden', 'HIDDEN', 'hiddenx', 'xhidden', 'hid', 'hide', 'unhidden', '\thidden', 'hidden\n', 'visible', 'prerender', 'unloaded', 'collapsed', '', ' ', 'true', 'false', '0', '1'];
    for (const input of inputs) if (isDocumentHidden(asString(input)) !== (input === 'hidden')) wrong.push(JSON.stringify(input));
    expect(wrong).toEqual([]);
  });

  it('is false for a value that only reads as hidden: an array, a String object, a number and a boolean', () => {
    // A loose == or a String() coercion would say true for the first two.
    expect(isDocumentHidden(asString(['hidden']))).toBe(false);
    expect(isDocumentHidden(asString(new String('hidden')))).toBe(false);
    expect(isDocumentHidden(asString(0))).toBe(false);
    expect(isDocumentHidden(asString(true))).toBe(false);
  });

  it('counts an unknown value as visible', () => {
    for (const value of ['unknown', 'minimized', 'occluded', 'background']) expect(isDocumentHidden(value), value).toBe(false);
  });

  it('returns a boolean, nothing else', () => {
    for (const value of ['hidden', 'visible', '']) expect(typeof isDocumentHidden(value)).toBe('boolean');
  });
});
