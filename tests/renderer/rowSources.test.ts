import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { contrast } from '../../src/renderer/src/model/contrast';
import { PALETTE, type PaletteKey, type PaletteMode } from '../../src/shared/palette';

// C4 plan 6.9: text checks of the C4 components and style sheet, the width budget and four contrast pairs, plus the
// Freeze note's test duties (FN-2: the laneView.ts text check strips comments; FN-5: `.jobs { isolation: isolate }` is
// always asserted; FN-6: `.job-speed` gets `line-height: 20px` inside the 735px block).
//
// Vitest runs in node with no DOM and no jsx setting, so no test imports a .tsx file: the components are read as text and
// the look is a manual check (plan section 10). These guard the e2e hooks, the stacking and scrolling declarations and the
// widths cheaply. They do not prove the layout.
//
// Each file is read lazily, inside the test that needs it, so a missing file fails only that test.
// "Contains" is checked on the code: comments removed, runs of whitespace as one space (6.9), so a word in a comment cannot
// stand in for the code. A "contains no" that the plan's section 9 gate commands also grep for is checked on the raw text too,
// because the gate reads the raw file.
//
// "(derived)" = not a row of 6.9: it restates a literal that the plan gives in its own sections 3, 4 or 5.

const ROOT = '../../';
const SRC = 'src/renderer/src/';

const read = (relative: string): string => readFileSync(fileURLToPath(new URL(ROOT + relative, import.meta.url)), 'utf8');
/** Block and line comments removed. A `//` that follows a colon is a URL, not a comment. */
const stripJs = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const stripCss = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '');
const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();
/** A source file as code. */
const code = (relative: string): string => squash(stripJs(read(relative)));
/** The style sheet as code. */
const css = (): string => squash(stripCss(read(SRC + 'styles.css')));

/** The index of the brace that closes the one at `open`. */
function matchBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  throw new Error(`no closing brace for the one at ${open}`);
}

interface Rule {
  selector: string;
  body: string;
}
/** A keyframe stop: from, to or a percentage (or a list of them). */
const KEYFRAME_STOP = /^(?:from|to|\d+(?:\.\d+)?%)(?:\s*,\s*(?:from|to|\d+(?:\.\d+)?%))*$/;
/**
 * Every plain rule of a comment-free, squashed style sheet. A rule inside @media is matched on its own, without the
 * @media header. The stops of a @keyframes block are not rules.
 */
function rules(styles: string): Rule[] {
  return [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((m) => ({ selector: (m[1] ?? '').trim(), body: (m[2] ?? '').trim() }))
    .filter((rule) => !KEYFRAME_STOP.test(rule.selector));
}

interface Block {
  /** The @media query, or the @keyframes name. */
  head: string;
  body: string;
}
function blocks(styles: string, at: '@media' | '@keyframes'): Block[] {
  const out: Block[] = [];
  const re = new RegExp(`${at}\\s*([^{]*)\\{`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(styles)) !== null) {
    const open = m.index + m[0].length - 1;
    const close = matchBrace(styles, open);
    out.push({ head: (m[1] ?? '').trim(), body: styles.slice(open + 1, close) });
    re.lastIndex = close + 1;
  }
  return out;
}
const mediaBlocks = (styles: string): Block[] => blocks(styles, '@media');
const keyframeBlocks = (styles: string): Block[] => blocks(styles, '@keyframes');

/** The style sheet with every @media block cut out. */
function outsideMedia(styles: string): string {
  const re = /@media\s*[^{]*\{/g;
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(styles)) !== null) {
    const open = m.index + m[0].length - 1;
    const close = matchBrace(styles, open);
    out += styles.slice(last, m.index);
    last = close + 1;
    re.lastIndex = close + 1;
  }
  return out + styles.slice(last);
}

/** [property, value] of every declaration of a rule body, in source order. */
function declarations(body: string): Array<[string, string]> {
  return body
    .split(';')
    .map((declaration) => declaration.trim())
    .filter((declaration) => declaration.includes(':'))
    .map((declaration): [string, string] => {
      const colon = declaration.indexOf(':');
      return [declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim()];
    });
}

/** True when the rule has a declaration with this property and exactly this value ("prop: value"). */
function holds(rule: Rule, declaration: string): boolean {
  const colon = declaration.indexOf(':');
  const property = declaration.slice(0, colon).trim();
  const value = declaration.slice(colon + 1).trim();
  return declarations(rule.body).some(([p, v]) => p === property && v === value);
}

/** The rules whose whole selector text is `selector`. */
const withSelector = (all: Rule[], selector: string): Rule[] => all.filter((rule) => rule.selector === selector);
/** True when any rule whose whole selector is `selector` holds the declaration. */
const anyHolds = (all: Rule[], selector: string, declaration: string): boolean => withSelector(all, selector).some((rule) => holds(rule, declaration));
/** A selector list as its entries. */
const entries = (selector: string): string[] => selector.split(',').map((entry) => entry.trim());
/** The value of a property in the rules whose whole selector is `selector`: the last declaration wins, as in the cascade. */
function valueOf(all: Rule[], selector: string, property: string): string | undefined {
  const found = withSelector(all, selector).flatMap((rule) => declarations(rule.body).filter(([name]) => name === property).map(([, value]) => value));
  return found[found.length - 1];
}
/** The whole number of an "<n>px" value; the test fails when the value is missing or is not in px. */
function pixels(value: string | undefined, what: string): number {
  const match = /^(-?\d+)px$/.exec(value ?? '');
  expect(match, `${what} is a whole number of px, got ${String(value)}`).not.toBeNull();
  return Number((match as RegExpExecArray)[1]);
}

/** Every file below a directory of the repository that is code or style, as a path below the repository root. */
function filesBelow(directory: string, pattern: RegExp): string[] {
  return (readdirSync(fileURLToPath(new URL(ROOT + directory, import.meta.url)), { recursive: true }) as string[])
    .map((name) => name.replace(/\\/g, '/'))
    .filter((name) => pattern.test(name))
    .map((name) => directory + name);
}

/** Every [specifier text, module] of every import of a code text. */
const imports = (source: string): Array<[string, string]> => [...source.matchAll(/\bimport\s+([^;]*?)\s+from\s+'([^']+)'/g)].map((m) => [m[1] ?? '', m[2] ?? '']);

/** True for `import type { A, B }` and for `import { type A, type B }`: nothing of it exists at run time. */
function typeOnly(specifier: string): boolean {
  if (specifier.startsWith('type ')) return true;
  const named = /^\{([^}]*)\}$/.exec(specifier);
  if (named === null) return false;
  const names = (named[1] ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
  return names.length > 0 && names.every((name) => name.startsWith('type '));
}

// Helpers for the C4 B1 wiring checks. They read comment-free, squashed code (`code()`), so they are text checks, not a parser.

/** The opening tag that starts at `start` (`<li`, `<div className="job-main"`), up to its closing `>`. Braces are skipped, so an arrow in a prop does not end it. */
function openingTag(text: string, start: number): string {
  expect(start, 'the tag is in the file').toBeGreaterThan(-1);
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (char === '{') depth += 1;
    else if (char === '}') depth -= 1;
    else if (char === '>' && depth === 0) return text.slice(start, i + 1);
  }
  throw new Error(`no end for the tag at ${start}`);
}

/** The name `x` of a `ref={x}` prop in a tag, or null (a callback ref is not read). */
const refName = (tag: string): string | null => /\bref=\{\s*([A-Za-z_$][\w$]*)\s*\}/.exec(tag)?.[1] ?? null;

/** The receivers of a call: the dotted chain in front of `.<call>`, optional-chaining marks removed. `call` is a regex source such as `checkVisibility\(`. */
const receivers = (text: string, call: string): string[] =>
  [...text.matchAll(new RegExp(`([A-Za-z_$][\\w$]*(?:\\??\\.[A-Za-z_$][\\w$]*)*)\\??\\.${call}`, 'g'))].map((m) => (m[1] ?? '').replace(/\?/g, ''));

/** The ref object a receiver stands for: `name.current`, or a const (let) set from `name.current`. Null when it cannot be traced. */
function refOfReceiver(text: string, receiver: string): string | null {
  const direct = /^([A-Za-z_$][\w$]*)\.current$/.exec(receiver);
  if (direct !== null) return direct[1] ?? null;
  if (!/^[A-Za-z_$][\w$]*$/.test(receiver)) return null;
  const alias = new RegExp(`\\b(?:const|let)\\s+${receiver.replace(/\$/g, '\\$')}\\s*=\\s*([A-Za-z_$][\\w$]*)\\.current\\b`).exec(text);
  return alias?.[1] ?? null;
}

/** The `{ ... }` object literal that holds the text index. */
function enclosingObject(text: string, index: number): string {
  let depth = 0;
  for (let i = index; i >= 0; i -= 1) {
    if (text[i] === '}') depth += 1;
    else if (text[i] === '{') {
      if (depth === 0) return text.slice(i, matchBrace(text, i) + 1);
      depth -= 1;
    }
  }
  throw new Error(`no object literal around ${index}`);
}

// ---------------------------------------------------------------------------------------------------------------
// 6.9: the components, file by file

interface Spec {
  file: string;
  /** What the rows are about, for the test names. */
  note?: string;
  /** Must be in the code. */
  has: readonly string[];
  /** Must not be in the code. */
  hasNot?: readonly string[];
  /** Must not be in the raw text either: the plan's section 9 gate commands grep the raw file for these. */
  hasNotRaw?: readonly string[];
}

const TABLE: readonly Spec[] = [
  {
    file: SRC + 'components/JobRow.tsx',
    has: ['className="job-main"', 'className="job-name"', 'className="job-status"', 'kindIcon(', 'laneModel(', 'laneView(', '<Lanes', 'memo(', 'sameRowProps'],
    hasNotRaw: ['className="bar"'],
  },
  {
    // Q-C4-2/3: the flash under F-B. C4 A4: the rule lives in model/flash.ts, so JobRow wires the controller and no longer
    // names flashStart, flashLate or FLASH_LATE_MS (those absences are asserted under "(C4 A4)" below).
    file: SRC + 'components/JobRow.tsx',
    note: 'the flash',
    has: ['flashStep(', 'flashOverlay(', 'flashListening(', 'isDocumentHidden(', 'visibilitychange', 'performance.now()'],
  },
  {
    file: SRC + 'components/GroupRow.tsx',
    has: ['className="group"', 'className="group-head"', 'className="job-quality"', 'S.items(', 'groupView(', 'groupStatusParts(', 'aria-expanded', 'className="group-members"', 'role="progressbar"'],
    hasNot: ['groupSummary'],
    hasNotRaw: ['className="bar"'],
  },
  {
    file: SRC + 'components/JobList.tsx',
    has: ['listItems(', 'dayStamp(', 'snapshot.live'],
    hasNot: ['c.status', 'S.columns.status'],
  },
  {
    file: SRC + 'components/Lanes.tsx',
    has: ['role="progressbar"', 'role="img"', 'aria-valuetext', 'laneTexts(', 'lane-zip', 'segs-sheen'],
    hasNot: ['job-main', '<button', 'tabIndex'],
  },
];

describe.each(TABLE)('$file $note (6.9)', ({ file, has, hasNot = [], hasNotRaw = [] }) => {
  it.each(has)('contains %s', (needle) => {
    expect(code(file)).toContain(needle);
  });

  it.each(hasNot)('contains no %s', (needle) => {
    expect(code(file)).not.toContain(needle);
  });

  it.each(hasNotRaw)('contains no %s, not even in a comment', (needle) => {
    expect(read(file)).not.toContain(needle);
    expect(code(file)).not.toContain(needle);
  });
});

describe('components/JobRow.tsx (6.9): the kind icon and the name', () => {
  const source = (): string => code(SRC + 'components/JobRow.tsx');

  it('has an <Icon, and the first <Icon comes before the first className="job-name" (the kind icon is the first child, a sibling of the name)', () => {
    const icon = source().indexOf('<Icon');
    const name = source().indexOf('className="job-name"');
    expect(icon, '<Icon is in the file').toBeGreaterThan(-1);
    expect(name, 'className="job-name" is in the file').toBeGreaterThan(-1);
    expect(icon).toBeLessThan(name);
  });

  it('holds no <Icon and no sr-only between className="job-name" and the next </span>: .job-name holds nothing but the name', () => {
    const text = source();
    const from = text.indexOf('className="job-name"');
    expect(from).toBeGreaterThan(-1);
    const to = text.indexOf('</span>', from);
    expect(to, 'a </span> after className="job-name"').toBeGreaterThan(from);
    const inside = text.slice(from, to);
    expect(inside).not.toContain('<Icon');
    expect(inside).not.toContain('sr-only');
  });
});

describe('components/GroupRow.tsx (6.9): the count cell', () => {
  it('holds no "skipped" between className="job-quality" and the next </span>: the skipped count goes in .job-status, never in .job-quality', () => {
    const text = code(SRC + 'components/GroupRow.tsx');
    const from = text.indexOf('className="job-quality"');
    expect(from).toBeGreaterThan(-1);
    const to = text.indexOf('</span>', from);
    expect(to, 'a </span> after className="job-quality"').toBeGreaterThan(from);
    expect(text.slice(from, to)).not.toContain('skipped');
  });
});

describe('components/*.tsx (6.9, D10): only the list and the playlist look a live entry up', () => {
  const components = (): string[] => filesBelow(SRC + 'components/', /\.tsx?$/);

  it('finds the components, so the check below is not empty', () => {
    expect(components()).toEqual(expect.arrayContaining([SRC + 'components/JobList.tsx', SRC + 'components/GroupRow.tsx', SRC + 'components/JobRow.tsx']));
  });

  it('the text .live appears in no component but JobList.tsx and GroupRow.tsx (the raw text, as the gate greps it)', () => {
    const holders = components().filter((file) => /\.live\b/.test(read(file)));
    expect(holders.filter((file) => !file.endsWith('/JobList.tsx') && !file.endsWith('/GroupRow.tsx'))).toEqual([]);
  });

  it('JobList.tsx does hold it (snapshot.live), so the check above is not vacuous', () => {
    expect(/\.live\b/.test(read(SRC + 'components/JobList.tsx'))).toBe(true);
  });

  it('no component reads a field of a live entry (.stream or .segments): the entry goes to laneModel unread (derived, D10)', () => {
    for (const file of components()) {
      expect(code(file), file).not.toMatch(/\.(stream|segments)\b/);
    }
  });
});

describe('model/laneView.ts and rows.ts (6.9, FN-2, section 3 imports)', () => {
  const laneView = (): string => code(SRC + 'model/laneView.ts');

  it('contains no ../strings and no ../format', () => {
    expect(laneView()).not.toContain('../strings');
    expect(laneView()).not.toContain('../format');
  });

  it('contains no document and no performance, with TS comments (//... and /*...*/) removed first (FN-2)', () => {
    const stripped = laneView();
    expect(stripped).not.toContain('document');
    expect(stripped).not.toContain('performance');
  });

  it('the comment strip is real: the same check on the raw text would see a word that only a comment holds (the strip removes // and /* */)', () => {
    const sample = '/** The page `document` and `performance`. */\nconst a = 1; // document performance\nconst b = "https://x";';
    expect(squash(stripJs(sample))).toBe('const a = 1; const b = "https://x";');
  });

  it('(gate) no file of model/ imports from ../strings or ../format, on the raw text', () => {
    for (const file of filesBelow(SRC + 'model/', /\.ts$/)) expect(read(file), file).not.toMatch(/from '\.\.\/(strings|format)'/);
  });

  it('(derived, section 3) laneView.ts imports types only, from ../../../shared/types, ./icons and ./lanes', () => {
    const found = imports(laneView());
    expect(found.length).toBeGreaterThan(0);
    for (const [specifier, from] of found) {
      expect(typeOnly(specifier), `${from}: ${specifier}`).toBe(true);
      expect(['../../../shared/types', './icons', './lanes'], from).toContain(from);
    }
  });

  it('(derived, section 3) rows.ts imports only from ./strings, ./format, ./model/rowEqual, ./model/laneView and ../../shared/types, and the last two as types', () => {
    const found = imports(code(SRC + 'rows.ts'));
    expect(found.length).toBeGreaterThan(0);
    for (const [specifier, from] of found) {
      expect(['./strings', './format', './model/rowEqual', './model/laneView', '../../shared/types'], from).toContain(from);
      if (from === './model/laneView' || from === '../../shared/types') expect(typeOnly(specifier), `${from}: ${specifier}`).toBe(true);
    }
    expect(found.map(([, from]) => from)).toEqual(expect.arrayContaining(['./strings', './format', './model/rowEqual']));
  });

  it('(derived, section 3) neither file uses a DOM global or React', () => {
    for (const file of [SRC + 'model/laneView.ts', SRC + 'rows.ts']) {
      expect(code(file), file).not.toMatch(/\b(?:window|document|navigator|HTMLElement|localStorage)\b/);
      expect(code(file), file).not.toMatch(/\breact\b/i);
    }
  });

  it('(derived, 6) the exports the tests and the components use are there, with the plan\'s names', () => {
    for (const name of ['laneView', 'kindIcon', 'flashStart', 'flashLate', 'FLASH_LATE_MS']) expect(laneView(), name).toMatch(new RegExp(`export (?:function|const) ${name}\\b`));
    for (const name of ['listItems', 'laneTexts', 'groupStatusParts', 'dayStamp', 'sameRowProps']) expect(code(SRC + 'rows.ts'), name).toMatch(new RegExp(`export function ${name}\\b`));
  });
});

describe('model/flash.ts (C4 A4): source checks', () => {
  const flash = (): string => code(SRC + 'model/flash.ts');

  it.each(['document', 'performance', 'window', 'matchMedia'])('(C4 A4) contains no %s, with TS comments (//... and /*...*/) removed first (FN-6\'s rule, extended to this file)', (word) => {
    expect(flash()).not.toContain(word);
  });

  // C4 B1: the skip is read by JobRow and travels in the event, so the pure module names neither the DOM call nor the CSS
  // feature. Case-insensitive: it catches the call, the option (contentVisibilityAuto) and the event name alike.
  it.each(['checkVisibility', 'contentvisibility'])('(C4 B1) contains no %s (any case), with TS comments removed first: the controller only receives the skipped field and the skip event', (word) => {
    expect(flash().toLowerCase()).not.toContain(word.toLowerCase());
  });

  it('(C4 A4) imports no react', () => {
    expect(flash()).not.toMatch(/\breact\b/i);
    for (const [, from] of imports(flash())) expect(from.toLowerCase(), from).not.toContain('react');
  });

  it('(C4 A4) its imports are exactly two: the type JobState from ../../../shared/types, and FLASH_LATE_MS, flashLate and flashStart from ./laneView', () => {
    const found = imports(flash());
    expect(found.map(([, from]) => from).sort(), 'the two modules, nothing else').toEqual(['../../../shared/types', './laneView']);
    const names = (specifier: string): string[] =>
      specifier
        .replace(/^type\s+/, '')
        .replace(/[{}]/g, '')
        .split(',')
        .map((name) => name.trim().replace(/^type\s+/, ''))
        .filter((name) => name !== '')
        .sort();
    for (const [specifier, from] of found) {
      if (from === '../../../shared/types') {
        expect(names(specifier), 'only JobState').toEqual(['JobState']);
        expect(typeOnly(specifier), 'JobState is imported as a type').toBe(true);
      } else {
        expect(names(specifier), 'the three values of ./laneView').toEqual(['FLASH_LATE_MS', 'flashLate', 'flashStart']);
        expect(specifier.includes('type '), 'no type modifier on the values').toBe(false);
      }
    }
  });

  it('(derived, C4 A4) exports the names of the amendment: FLASH_IDLE, flashStep, flashOverlay, flashListening and the types FlashPhase, FlashState, FlashEvent', () => {
    for (const name of ['FLASH_IDLE']) expect(flash(), name).toMatch(new RegExp(`export const ${name}\\b`));
    for (const name of ['flashStep', 'flashOverlay', 'flashListening']) expect(flash(), name).toMatch(new RegExp(`export function ${name}\\b`));
    for (const name of ['FlashPhase', 'FlashState', 'FlashEvent']) expect(flash(), name).toMatch(new RegExp(`export (?:type|interface) ${name}\\b`));
  });
});

describe('components (derived, 4.2 to 4.4 and section 3): the DOM the style sheet and e2e rely on', () => {
  const jobRow = (): string => code(SRC + 'components/JobRow.tsx');
  const groupRow = (): string => code(SRC + 'components/GroupRow.tsx');
  const jobList = (): string => code(SRC + 'components/JobList.tsx');
  const lanes = (): string => code(SRC + 'components/Lanes.tsx');

  /** The indexes of the needles in the text must be found and increase. */
  function expectOrder(text: string, needles: readonly string[]): void {
    let last = -1;
    for (const needle of needles) {
      const at = text.indexOf(needle, last + 1);
      expect(at, `${needle} comes after the one before it`).toBeGreaterThan(last);
      last = at;
    }
  }

  describe('JobRow.tsx', () => {
    it('is memo(JobRowView, sameRowProps), exported as JobRow', () => {
      expect(jobRow()).toMatch(/export const JobRow\s*=\s*memo\(\s*JobRowView\s*,\s*sameRowProps\s*\)/);
    });

    it('JobRowView takes job, live and onError and does not destructure today (it is there for the comparison only)', () => {
      const parameters = /function JobRowView\s*\(\s*\{([^}]*)\}/.exec(jobRow());
      expect(parameters, 'function JobRowView({ ... })').not.toBeNull();
      expect(parameters?.[1]).toMatch(/\bjob\b/);
      expect(parameters?.[1]).toMatch(/\blive\b/);
      expect(parameters?.[1]).toMatch(/\bonError\b/);
      expect(parameters?.[1]).not.toMatch(/\btoday\b/);
    });

    it('declares the props live and today beside job and onError', () => {
      const at = jobRow().indexOf('interface Props {');
      expect(at).toBeGreaterThan(-1);
      const body = jobRow().slice(at, matchBrace(jobRow(), jobRow().indexOf('{', at)));
      expect(body).toMatch(/\blive\s*:\s*JobLive\s*\|\s*undefined/);
      expect(body).toMatch(/\btoday\s*:\s*number/);
    });

    it('gives Lanes laneView(laneModel(job, live), job)', () => {
      expect(jobRow()).toMatch(/laneView\(\s*laneModel\(\s*job\s*,\s*live\s*\)\s*,\s*job\s*\)/);
    });

    it('draws the kind icon of kindIcon(job) with the class job-kind (the grid area of the style sheet)', () => {
      expect(jobRow()).toMatch(/<Icon\b[^>]*name=\{\s*kindIcon\(\s*job\s*\)\s*\}/);
      expect(jobRow()).toContain('job-kind');
    });

    it('keeps today\'s children of .job-main in today\'s order: name, quality, size, status, speed, time left, added, actions', () => {
      expectOrder(jobRow(), ['className="job-main"', 'className="job-name"', 'className="job-quality"', '<SizeCell', 'className="job-status"', 'className="job-speed"', 'className="job-eta"', 'className="job-added"', 'className="job-actions"']);
    });

    it('draws Lanes after .job-main is closed, so .job-main > span (e2e) never sees a lane', () => {
      const text = jobRow();
      const open = text.indexOf('<div className="job-main"');
      const lanesAt = text.indexOf('<Lanes');
      expect(open, '<div className="job-main"').toBeGreaterThan(-1);
      expect(lanesAt).toBeGreaterThan(open);
      const between = text.slice(open, lanesAt);
      expect((between.match(/<div\b/g) ?? []).length, 'every <div between .job-main and <Lanes is closed').toBe((between.match(/<\/div>/g) ?? []).length);
    });

    it('keeps the li: class job, state-<state>, in-group, and the double click that opens a finished file', () => {
      expect(jobRow()).toMatch(/<li\s+className=\{`job state-\$\{job\.state\}/);
      expect(jobRow()).toContain('in-group');
      expect(jobRow()).toContain('onDoubleClick');
    });

    it('keeps the buttons: Open (S.openFile), Open folder and the verbs, by their names', () => {
      for (const needle of ['S.openFile', 'S.openFolder', 'S.verbs[verb]', 'allowedVerbs(job)', 'rowStatus(job, view)', 'statusText(job)', 'addedText(job.createdAt)', 'addedTitle(job.createdAt)']) expect(jobRow(), needle).toContain(needle);
    });

    // C4 A4. The flash controller moved to model/flash.ts (checked below), so these cases read JobRow as its wiring. They
    // replace the four cases of the first C4 tests lane that pinned the old flash/held/playing states (see the report).
    it('(C4 A4) the flash overlay is an <i className="job-flash" aria-hidden="true", drawn in one place and only under flashOverlay(', () => {
      const text = jobRow();
      const tag = '<i className="job-flash" aria-hidden="true"';
      expect(text, 'the tag of A4').toContain(tag);
      expect(text.split('className="job-flash"').length - 1, 'the overlay is drawn in one place only').toBe(1);
      // The condition in front of the tag: "{ condition &&", where the condition is flashOverlay(...) or a const set from it.
      const guard = /\{\s*([^{}]*?)\s*&&\s*\(?\s*$/.exec(text.slice(0, text.indexOf(tag)));
      expect(guard, 'the overlay follows "{ condition &&"').not.toBeNull();
      const condition = guard?.[1] ?? '';
      const fromConst = /^[A-Za-z_$][\w$]*$/.test(condition) && new RegExp(`\\bconst ${condition.replace(/\$/g, '\\$')}\\s*=\\s*flashOverlay\\(`).test(text);
      expect(condition.includes('flashOverlay(') || fromConst, `the condition "${condition}" is flashOverlay(...) or a const set from flashOverlay(...)`).toBe(true);
    });

    it('(C4 A4) imports isDocumentHidden from ../frame, and flashStep, flashOverlay, flashListening and FLASH_IDLE from ../model/flash', () => {
      expect(jobRow()).toMatch(/import\s*\{[^}]*\bisDocumentHidden\b[^}]*\}\s*from\s*'\.\.\/frame'/);
      const named = imports(jobRow())
        .filter(([, from]) => from === '../model/flash')
        .flatMap(([specifier]) => specifier.replace(/[{}]/g, '').split(','))
        .map((name) => name.trim().replace(/^type\s+/, ''))
        .filter((name) => name !== '');
      expect(named.length, 'an import from ../model/flash').toBeGreaterThan(0);
      for (const name of ['flashStep', 'flashOverlay', 'flashListening', 'FLASH_IDLE']) expect(named, name).toContain(name);
    });

    it.each(['flashLate(', 'flashStart(', 'FLASH_LATE_MS'])('(C4 A4) does not contain %s: the rule and the bound live in model/flash.ts and model/laneView.ts', (needle) => {
      expect(jobRow()).not.toContain(needle);
    });

    it.each(['flashLate', 'flashStart'])('(derived, C4 A4) does not name %s at all, not even in an import that nothing calls', (name) => {
      expect(jobRow()).not.toMatch(new RegExp(`\\b${name}\\b`));
    });

    it('(C4 A4) reads the clock as performance.now() and the visibility as isDocumentHidden(document.visibilityState)', () => {
      expect(jobRow()).toContain('performance.now()');
      expect(jobRow()).toMatch(/isDocumentHidden\(\s*document\.visibilityState\s*\)/);
    });

    it("(C4 A4) adds addEventListener('visibilitychange' once and removes it with removeEventListener('visibilitychange' once, on document: one listener for the whole flash (A2, FN-2)", () => {
      expect(jobRow().match(/addEventListener\(\s*['"]visibilitychange['"]/g) ?? []).toHaveLength(1);
      expect(jobRow().match(/removeEventListener\(\s*['"]visibilitychange['"]/g) ?? []).toHaveLength(1);
      // A2: the row listens to visibilitychange on document, so the listener it removes is the one it added.
      expect(jobRow(), 'added on document').toMatch(/\bdocument\.addEventListener\(\s*['"]visibilitychange['"]/);
      expect(jobRow(), 'removed from document').toMatch(/\bdocument\.removeEventListener\(\s*['"]visibilitychange['"]/);
    });

    it('(C4 A4) asks the reduced-motion query (prefers-reduced-motion: reduce), and adds a change listener to it and removes it (A3 rule 3)', () => {
      expect(jobRow()).toContain('(prefers-reduced-motion: reduce)');
      expect(jobRow(), 'a change listener added').toMatch(/addEventListener\(\s*['"]change['"]/);
      expect(jobRow(), 'the same listener removed').toMatch(/removeEventListener\(\s*['"]change['"]/);
    });

    it.each([
      ['animationend', 'onAnimationEnd', 'animationEnd'],
      ['animationcancel', 'onAnimationCancel', 'animationCancel'],
    ])('(C4 A4) handles %s on the overlay, as the prop %s or as a listener added and removed, and dispatches the event %s', (name, prop, event) => {
      const text = jobRow();
      const propForm = new RegExp(`\\b${prop}\\s*=`).test(text);
      const listenerForm = new RegExp(`addEventListener\\(\\s*['"]${name}['"]`).test(text) && new RegExp(`removeEventListener\\(\\s*['"]${name}['"]`).test(text);
      expect(propForm || listenerForm, `${name}: the prop form or the listener form (added and removed)`).toBe(true);
      expect(text, `an action of type '${event}' is dispatched`).toMatch(new RegExp(`type:\\s*'${event}'`));
    });

    it("(derived, C4 A4; C4 B1) dispatches the other four events of the controller too: type: 'state', type: 'visibility', type: 'reduce' and type: 'skip'", () => {
      for (const type of ['state', 'visibility', 'reduce', 'skip']) expect(jobRow(), type).toMatch(new RegExp(`type:\\s*'${type}'`));
    });

    it('uses no timer for the flash bound (a timer in a hidden window is throttled): no setTimeout and no setInterval in JobRow.tsx', () => {
      expect(jobRow()).not.toMatch(/\bsetTimeout\b|\bsetInterval\b/);
    });

    // C4 amendment 2, B1: a row that content-visibility is skipping gets no overlay. The wiring cannot run here (no DOM), so
    // it is read as text: the read, the listener, the dispatch, and what B1 says is not used. What text cannot see (the
    // starting read inside the overlay effect, the effect keys) is left to the orchestrator's adversarial read (B3).
    it('(C4 B1) reads whether the row is skipped as checkVisibility({ contentVisibilityAuto: true }): the option is what makes the read see content-visibility', () => {
      expect(jobRow()).toMatch(/\bcheckVisibility\(\s*\{\s*contentVisibilityAuto\s*:\s*true\s*,?\s*\}\s*\)/);
      for (const call of jobRow().match(/\bcheckVisibility\([^)]*\)?/g) ?? []) expect(call, 'every call of checkVisibility has the option').toMatch(/contentVisibilityAuto\s*:\s*true/);
    });

    it('(C4 B1) listens to contentvisibilityautostatechange: a listener added, and each one removed', () => {
      const adds = jobRow().match(/addEventListener\(\s*['"]contentvisibilityautostatechange['"]/g) ?? [];
      const removes = jobRow().match(/removeEventListener\(\s*['"]contentvisibilityautostatechange['"]/g) ?? [];
      expect(adds.length, 'a listener added').toBeGreaterThan(0);
      expect(removes.length, 'every listener added is removed').toBe(adds.length);
    });

    it("(C4 B1) dispatches type: 'skip'", () => {
      expect(jobRow()).toMatch(/type:\s*'skip'/);
    });

    it.each(['IntersectionObserver', 'getBoundingClientRect'])('(C4 B1) contains no %s: no geometry and no observer decide the skip', (needle) => {
      expect(jobRow()).not.toContain(needle);
    });

    it('(C4 B1) still uses no setTimeout and no setInterval (the row has no timer for the skip either)', () => {
      expect(jobRow()).not.toMatch(/\bsetTimeout\b|\bsetInterval\b/);
    });

    // Derived from B1's rule and wiring (not rows of its source-check list). Each is a text reading of one sentence of B1.
    it('(derived, C4 B1) the read is on the element of the ref that .job-main carries, never on the li (the probe: the li reads true while skipped, and checkVisibility() without the option reads true always)', () => {
      const text = jobRow();
      const mainRef = refName(openingTag(text, text.indexOf('<div className="job-main"')));
      const rowRef = refName(openingTag(text, text.indexOf('<li ')));
      expect(mainRef, '<div className="job-main" carries ref={name}').not.toBeNull();
      expect(rowRef, '<li carries ref={name}').not.toBeNull();
      expect(mainRef, 'two different refs').not.toBe(rowRef);
      const found = receivers(text, 'checkVisibility\\(');
      expect(found.length, 'checkVisibility is called').toBeGreaterThan(0);
      for (const receiver of found) expect(refOfReceiver(text, receiver), `checkVisibility is called on "${receiver}": ${mainRef ?? 'the main ref'}.current, or a const set from it`).toBe(mainRef);
    });

    it('(derived, C4 B1) the contentvisibilityautostatechange listener is added to and removed from the li (the event fires on the element that content-visibility skips), not on .job-main', () => {
      const text = jobRow();
      const rowRef = refName(openingTag(text, text.indexOf('<li ')));
      expect(rowRef, '<li carries ref={name}').not.toBeNull();
      for (const method of ['addEventListener', 'removeEventListener']) {
        const found = receivers(text, `${method}\\(\\s*['"]contentvisibilityautostatechange['"]`);
        expect(found.length, `${method} of contentvisibilityautostatechange`).toBeGreaterThan(0);
        for (const receiver of found) expect(refOfReceiver(text, receiver), `${method} is called on "${receiver}": ${rowRef ?? 'the li ref'}.current, or a const set from it`).toBe(rowRef);
      }
    });

    it('(derived, C4 B1) skipped means checkVisibility says false: the read is compared with false (or negated), never read as true', () => {
      const calls = [...jobRow().matchAll(/(!\s*)?[A-Za-z_$][\w$.?]*\.checkVisibility\(\s*\{[^}]*\}\s*\)(\s*===\s*false\b)?/g)];
      expect(calls.length, 'a checkVisibility call with the option').toBeGreaterThan(0);
      for (const call of calls) expect(call[1] !== undefined || call[2] !== undefined, `"${call[0]}" is "=== false" or negated`).toBe(true);
    });

    it.each(['state', 'visibility'])("(derived, C4 B1) every dispatched '%s' event carries a skipped field, read at that moment (not the literal true or false)", (type) => {
      const text = jobRow();
      const sites = [...text.matchAll(new RegExp(`type:\\s*'${type}'`, 'g'))];
      expect(sites.length, `an event of type '${type}' is dispatched`).toBeGreaterThan(0);
      for (const site of sites) {
        const literal = enclosingObject(text, site.index);
        expect(literal, `the '${type}' event ${literal}`).toMatch(/\bskipped\b/);
        expect(literal, `the skipped of the '${type}' event is not a literal`).not.toMatch(/\bskipped\s*:\s*(?:true|false)\b/);
      }
    });
  });

  describe('GroupRow.tsx', () => {
    it('the head: twisty, name, count, status, speed, added, actions, then the group lane, then the members, in this order', () => {
      expectOrder(groupRow(), [
        'className="group-head"',
        'className="twisty"',
        'className="job-name"',
        'className="job-quality"',
        'className="job-status"',
        'className="job-speed"',
        'className="job-added"',
        'className="job-actions"',
        'className="group-lane"',
        'className="group-members"',
      ]);
    });

    it('has no size cell and no time-left cell in the head (their grid areas stay empty)', () => {
      expect(groupRow()).not.toContain('className="job-size"');
      expect(groupRow()).not.toContain('className="job-eta"');
    });

    it('the status cell is groupStatusParts(view), and the count cell is S.items(view.done, view.total)', () => {
      expect(groupRow()).toMatch(/groupStatusParts\(\s*view\s*\)/);
      expect(groupRow()).toMatch(/S\.items\(\s*view\.done\s*,\s*view\.total\s*\)/);
    });

    it('the speed is formatSpeed(view.speed), shown only when it is not empty', () => {
      expect(groupRow()).toMatch(/formatSpeed\(\s*view\.speed\s*\)/);
    });

    it('the group lane is a progressbar named S.group.progress, valued by view.percent, with the text S.group.progressText(view.done, view.total)', () => {
      // `S.group.progress` is a prefix of `S.group.progressText`, so the name is read as the whole expression of aria-label.
      expect(groupRow()).toMatch(/aria-label=\{\s*S\.group\.progress\s*\}/);
      expect(groupRow()).toMatch(/aria-valuenow=\{\s*view\.percent\s*\}/);
      expect(groupRow()).toMatch(/S\.group\.progressText\(\s*view\.done\s*,\s*view\.total\s*\)/);
      expect(groupRow()).toMatch(/aria-valuemin=\{\s*0\s*\}/);
      expect(groupRow()).toMatch(/aria-valuemax=\{\s*100\s*\}/);
      expect(groupRow()).toMatch(/--f['"]?\s*:\s*view\.percent\s*\/\s*100/);
    });

    it('takes the view from groupView(members) and has no local named summary (C2 flagged it)', () => {
      expect(groupRow()).toMatch(/const view\s*=\s*groupView\(\s*members\s*\)/);
      expect(groupRow()).not.toMatch(/\bconst summary\b/);
    });

    it('the collapse button has aria-expanded, aria-controls only while open, and an id from useId()', () => {
      expect(groupRow()).toMatch(/aria-controls=\{\s*open\s*\?\s*id\s*:\s*undefined\s*\}/);
      expect(groupRow()).toMatch(/useId\(\)/);
      expect(groupRow()).toMatch(/aria-label=\{\s*group\.title\s*\}/);
    });

    it('the li carries data-open while open (the style sheet rounds a closed head by it)', () => {
      expect(groupRow()).toMatch(/data-open=\{\s*open\s*\?\s*''\s*:\s*undefined\s*\}/);
    });

    it('the actions: Pause all when view.canPause, Resume all when view.canResume, the last button Cancel all while view.unfinished, else Remove from list', () => {
      for (const needle of ['view.canPause', 'view.canResume', 'view.unfinished', 'S.groupVerbs.pause', 'S.groupVerbs.resume', 'S.groupVerbs.cancel', 'S.verbs.remove', 'S.confirmCancelGroup(']) expect(groupRow(), needle).toContain(needle);
    });

    it('hands each visible member its entry, live?.[job.id], and the day stamp, and nothing else of the live map', () => {
      expect(groupRow()).toMatch(/<JobRow\b[^>]*live=\{\s*live\?\.\[\s*job\.id\s*\]\s*\}/);
      expect(groupRow()).toMatch(/<JobRow\b[^>]*today=\{\s*today\s*\}/);
    });

    it('takes groupStatusParts from ../rows and groupView from ../format', () => {
      expect(groupRow()).toMatch(/import\s*\{[^}]*\bgroupStatusParts\b[^}]*\}\s*from\s*'\.\.\/rows'/);
      expect(groupRow()).toMatch(/import\s*\{[^}]*\bgroupView\b[^}]*\}\s*from\s*'\.\.\/format'/);
    });
  });

  describe('JobList.tsx', () => {
    it('the no-match test is items.length === 0, after the no-downloads test (4.1)', () => {
      const text = jobList();
      expect(text).toContain('items.length === 0');
      expect(text.indexOf('jobs.length === 0')).toBeGreaterThan(-1);
      expect(text.indexOf('items.length === 0')).toBeGreaterThan(text.indexOf('jobs.length === 0'));
    });

    it('takes the items from listItems(snapshot, filter) and the day stamp from dayStamp(Date.now())', () => {
      expect(jobList()).toMatch(/listItems\(\s*snapshot\s*,\s*filter\s*\)/);
      expect(jobList()).toMatch(/dayStamp\(\s*Date\.now\(\)\s*\)/);
    });

    it('hands a lone job snapshot.live?.[job.id] and the playlist the whole map, and both the day stamp and onError', () => {
      // 4.1 writes `[job.id]`; `listItems` yields `{ kind: 'job', job }`, so `[item.job.id]` is the same lookup and is accepted too.
      expect(jobList()).toMatch(/<JobRow\b[^>]*live=\{\s*snapshot\.live\?\.\[\s*(?:[A-Za-z_]\w*\s*\.\s*)?job\.id\s*\]\s*\}/);
      expect(jobList()).toMatch(/<GroupRow\b[^>]*live=\{\s*snapshot\.live\s*\}/);
      expect(jobList()).toMatch(/<JobRow\b[^>]*today=\{\s*today\s*\}/);
      expect(jobList()).toMatch(/<GroupRow\b[^>]*today=\{\s*today\s*\}/);
    });

    it('the headings are aria-hidden and run name, quality, size, speed, time left, added, actions: no status heading (DV-2)', () => {
      const text = jobList();
      const at = text.indexOf('className="jobs-head"');
      expect(at, 'className="jobs-head"').toBeGreaterThan(-1);
      const head = text.slice(text.lastIndexOf('<', at), text.indexOf('</div>', at));
      expect(head).toContain('aria-hidden="true"');
      expect([...head.matchAll(/className="(job-[a-z]+)"/g)].map((m) => m[1])).toEqual(['job-name', 'job-quality', 'job-size', 'job-speed', 'job-eta', 'job-added', 'job-actions']);
      for (const word of ['c.name', 'c.quality', 'c.size', 'c.speed', 'c.timeLeft', 'c.added']) expect(head, word).toContain(word);
    });

    it('keeps the list <ul className="jobs"> (the style sheet isolates it)', () => {
      expect(jobList()).toContain('<ul className="jobs">');
    });
  });

  describe('Lanes.tsx', () => {
    it('takes one prop, view, and has no return-type annotation', () => {
      expect(lanes()).toMatch(/export function Lanes\s*\(\s*\{\s*view\s*\}\s*:\s*Props\s*\)\s*\{/);
      expect(lanes()).toMatch(/interface Props\s*\{\s*view\s*:\s*LaneView\s*;?\s*\}/);
    });

    it('draws the classes the style sheet styles', () => {
      for (const needle of ['lanes lanes-', 'lane-label', 'lane-track', 'lane-fill', 'lane-value', 'lane-merge', 'lane-merge-v', 'lane-merge-a', 'lane-zip', 'className="segs"', 'className="seg"', 'segs-sheen', 'lane lane-map', 'tone-', 'fill-']) expect(lanes(), needle).toContain(needle);
    });

    it('sets one custom property, --f, through style, and cuts no cell (no slice, splice or length assignment)', () => {
      expect(lanes()).toMatch(/'--f'/);
      expect(lanes()).toContain('CSSProperties');
      expect(lanes()).not.toMatch(/\.slice\(|\.splice\(|\.length\s*=(?!=)/);
    });

    it('is a determinate progressbar only for a known size: aria-valuenow is undefined for an unknown fill; aria-valuemin 0 and aria-valuemax 100', () => {
      expect(lanes()).toMatch(/aria-valuenow=\{[^}]*\bundefined\b[^}]*\}/);
      expect(lanes()).toMatch(/aria-valuemin=\{\s*0\s*\}/);
      expect(lanes()).toMatch(/aria-valuemax=\{\s*100\s*\}/);
    });

    it('hides the visible label and value from assistive technology, and names the progressbar by its label', () => {
      expect((lanes().match(/aria-hidden="true"/g) ?? []).length).toBeGreaterThanOrEqual(2);
      expect(lanes()).toMatch(/aria-label=\{\s*texts\.label\s*\}/);
      expect(lanes()).toMatch(/aria-valuetext=\{\s*texts\.aria\s*\}/);
      expect(lanes()).toMatch(/aria-label=\{\s*texts\.aria\s*\}/);
    });

    it('draws the sheen only for the motion sheen, and holds no timer or effect (it is a pure drawing)', () => {
      expect(lanes()).toMatch(/motion\s*===\s*'sheen'/);
      expect(lanes()).not.toMatch(/\buseEffect\b|\buseState\b|\bsetTimeout\b|\bsetInterval\b/);
    });
  });

  describe('no component has a return-type annotation and none names JSX.Element (C1 plan 5.4)', () => {
    it.each([
      ['JobRow.tsx', 'JobRowView'],
      ['GroupRow.tsx', 'GroupRow'],
      ['JobList.tsx', 'JobList'],
      ['Lanes.tsx', 'Lanes'],
    ])('%s: function %s has no return type, and the file never writes JSX.Element', (name, fn) => {
      const source = code(`${SRC}components/${name}`);
      expect(source).toMatch(new RegExp(`function ${fn}\\s*\\(`));
      expect(source).not.toMatch(new RegExp(`function ${fn}\\s*\\([^)]*\\)\\s*:`));
      expect(source).not.toContain('JSX.Element');
    });
  });

  it('(gate) no literal colour in Lanes.tsx, JobRow.tsx or GroupRow.tsx: no #rrggbb, rgb( or hsl( in the raw text', () => {
    for (const file of ['Lanes.tsx', 'JobRow.tsx', 'GroupRow.tsx']) expect(read(`${SRC}components/${file}`), file).not.toMatch(/#[0-9a-fA-F]{6}\b|rgb\(|hsl\(/);
  });

  it('(gate) className="bar" is in no renderer file, raw', () => {
    const files = filesBelow(SRC, /\.(tsx?|css)$/);
    expect(files).toEqual(expect.arrayContaining([SRC + 'styles.css', SRC + 'components/JobRow.tsx']));
    expect(files.filter((file) => read(file).includes('className="bar"'))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.9: styles.css

describe('styles.css, structure (6.9)', () => {
  it.each([
    'content-visibility: auto',
    'contain-intrinsic-size: auto var(--row-h)',
    'position: sticky',
    '(max-width: 1039px)',
    '(max-width: 929px)',
    '(max-width: 735px)',
    '(max-width: 800px)',
    '--name-min: 98px',
    'minmax(var(--name-min, 120px), 1fr)',
    'outline-offset: -2px',
  ])('contains %s', (needle) => {
    expect(css()).toContain(needle);
  });

  it('the rule whose selector is .job holds content-visibility', () => {
    expect(withSelector(rules(css()), '.job').some((rule) => holds(rule, 'content-visibility: auto'))).toBe(true);
  });

  it('no rule whose selector contains .group holds content-visibility (the playlist li and its head are never contained)', () => {
    const offenders = rules(css()).filter((rule) => rule.selector.includes('.group') && rule.body.includes('content-visibility'));
    expect(offenders.map((rule) => rule.selector)).toEqual([]);
  });

  it('(derived, 4.6) the rule .job holds contain-intrinsic-size: auto var(--row-h), position: relative and overflow: hidden (the clip moved here)', () => {
    const job = withSelector(rules(css()), '.job');
    expect(job.some((rule) => holds(rule, 'contain-intrinsic-size: auto var(--row-h)'))).toBe(true);
    expect(job.some((rule) => holds(rule, 'position: relative'))).toBe(true);
    expect(job.some((rule) => holds(rule, 'overflow: hidden'))).toBe(true);
  });

  it('(derived, 4.6) the playlist li is not clipped: no .jobs > li, .group or .jobs > .group rule holds overflow', () => {
    for (const selector of ['.jobs > li', '.group', '.jobs > .group', 'li.group', '.jobs > li.group']) {
      for (const rule of withSelector(rules(css()), selector)) expect(rule.body, selector).not.toMatch(/(^|;)\s*overflow(-[xy])?\s*:/);
    }
  });

  it('(derived, 4.6) the head sticks: .group-head holds position: sticky and top: 0, and .jobs-head does not stick', () => {
    expect(anyHolds(rules(css()), '.group-head', 'position: sticky')).toBe(true);
    expect(anyHolds(rules(css()), '.group-head', 'top: 0')).toBe(true);
    for (const rule of withSelector(rules(css()), '.jobs-head')) expect(rule.body).not.toContain('sticky');
  });

  it('(derived, 4.6, 4.8) the focus offset is on the elements inside .job and .group-head: .job :focus-visible and .group-head :focus-visible hold outline-offset: -2px', () => {
    const found = rules(css()).filter((rule) => entries(rule.selector).includes('.job :focus-visible') && entries(rule.selector).includes('.group-head :focus-visible'));
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.some((rule) => holds(rule, 'outline-offset: -2px'))).toBe(true);
  });

  it('(derived, 4.6) a playlist member holds --name-min: 98px and a 22px start padding: .group-members .job', () => {
    const member = withSelector(rules(css()), '.group-members .job');
    expect(member.some((rule) => holds(rule, '--name-min: 98px'))).toBe(true);
    expect(member.some((rule) => holds(rule, 'padding-inline-start: 22px'))).toBe(true);
  });

  it('(derived, 4.6) the grid areas are named by the cells: .job-kind and .twisty take kind, and the six cells and the actions take theirs', () => {
    const all = rules(css());
    expect(anyHolds(all, '.job-kind, .twisty', 'grid-area: kind')).toBe(true);
    for (const [selector, area] of [
      ['.job-name', 'name'],
      ['.job-quality', 'quality'],
      ['.job-size', 'size'],
      ['.job-speed', 'speed'],
      ['.job-eta', 'eta'],
      ['.job-added', 'added'],
      ['.job-actions', 'actions'],
    ] as const) {
      expect(anyHolds(all, selector, `grid-area: ${area}`), `${selector} holds grid-area: ${area}`).toBe(true);
    }
    expect(withSelector(all, '.job-status').some((rule) => holds(rule, 'grid-area: status') && holds(rule, 'min-width: 0'))).toBe(true);
  });

  it('(derived, 4.6) every class the components draw has a rule: the lanes, the segment map, the flash and the group parts', () => {
    const selectors = rules(css())
      .map((rule) => rule.selector)
      .join(' , ');
    for (const name of [
      '.job-kind',
      '.twisty',
      '.job-flash',
      '.lanes',
      '.lane',
      '.lane-label',
      '.lane-value',
      '.lane-track',
      '.lane-fill',
      '.lane-merge',
      '.lane-merge-v',
      '.lane-merge-a',
      '.lane-zip',
      '.lane-v',
      '.lane-a',
      '.segs',
      '.seg',
      '.segs-sheen',
      '.group-lane',
      '.group-members',
      '.group-head',
      '.tone-waiting',
      '.tone-paused',
      '.tone-failed',
      '.fill-empty',
      '.fill-unknown',
    ]) {
      expect(selectors, name).toMatch(new RegExp(`${name.replace('.', '\\.')}(?![\\w-])`));
    }
  });

  it('(derived, 4.6) the flash overlay rests invisible and takes no click: .job-flash holds opacity: 0, pointer-events: none and the animation job-flash', () => {
    const flash = withSelector(rules(css()), '.job-flash');
    expect(flash.some((rule) => holds(rule, 'opacity: 0'))).toBe(true);
    expect(flash.some((rule) => holds(rule, 'pointer-events: none'))).toBe(true);
    expect(flash.some((rule) => declarations(rule.body).some(([p, v]) => p === 'animation' && v.startsWith('job-flash ')))).toBe(true);
  });

  it('(derived, 4.6) the bracket and the sheen take no click, and the bracket sits under the head: pointer-events: none; z-index 1 against the head\'s 2', () => {
    expect(anyHolds(rules(css()), '.group-members::before', 'pointer-events: none')).toBe(true);
    expect(anyHolds(rules(css()), '.group-members::before', 'z-index: 1')).toBe(true);
    expect(anyHolds(rules(css()), '.group-head', 'z-index: 2')).toBe(true);
    expect(anyHolds(rules(css()), '.segs-sheen', 'pointer-events: none')).toBe(true);
    expect(anyHolds(rules(css()), '.lane-zip', 'pointer-events: none')).toBe(true);
  });

  it('(derived, 4.6) every form has the same height: .lanes holds a fixed height, in Arabic too, and the lanes block is a grid centred in it', () => {
    const lanes = withSelector(rules(css()), '.lanes');
    expect(lanes.some((rule) => declarations(rule.body).some(([p, v]) => p === 'height' && /^\d+px$/.test(v)))).toBe(true);
    expect(withSelector(rules(css()), ':lang(ar) .lanes').some((rule) => declarations(rule.body).some(([p, v]) => p === 'height' && /^\d+px$/.test(v)))).toBe(true);
  });

  it('(derived, 4.6, D2) the fills grow from the start side, and each of the four directional things has its [dir=rtl] rule', () => {
    const all = rules(css());
    expect(anyHolds(all, '.lane-fill', 'transform-origin: 0 50%')).toBe(true);
    expect(anyHolds(all, "[dir='rtl'] .lane-fill", 'transform-origin: 100% 50%')).toBe(true);
    expect(anyHolds(all, '.seg > i', 'transform-origin: 0 50%')).toBe(true);
    expect(anyHolds(all, "[dir='rtl'] .seg > i", 'transform-origin: 100% 50%')).toBe(true);
    expect(anyHolds(all, "[dir='rtl'] .lane-zip", 'animation-name: lane-zip-rtl')).toBe(true);
    expect(anyHolds(all, "[dir='rtl'] .segs-sheen", 'animation-name: lane-sheen-rtl')).toBe(true);
  });

  it('(derived, 4.6) the tones: waiting is solid --muted, failed is solid --bad, paused is a hatch of --muted', () => {
    const all = rules(css());
    expect(anyHolds(all, '.tone-waiting .lane-fill', 'background: var(--muted)')).toBe(true);
    expect(anyHolds(all, '.tone-failed .lane-fill', 'background: var(--bad)')).toBe(true);
    expect(withSelector(all, '.tone-paused .lane-fill').some((rule) => /repeating-linear-gradient\([^)]*var\(--muted\)/.test(rule.body))).toBe(true);
    expect(anyHolds(all, '.tone-waiting .seg > i', 'background: var(--muted)')).toBe(true);
    expect(anyHolds(all, '.tone-failed .seg > i', 'background: var(--bad)')).toBe(true);
  });

  it('(derived, 4.6) an empty lane is a 1px --field outline on a clear ground (D5), and an unknown lane is a dashed fill on a clear ground', () => {
    const all = rules(css());
    expect(anyHolds(all, '.fill-empty .lane-track', 'background: transparent')).toBe(true);
    expect(withSelector(all, '.fill-empty .lane-track').some((rule) => /inset 0 0 0 1px var\(--field\)/.test(rule.body))).toBe(true);
    expect(anyHolds(all, '.fill-unknown .lane-track', 'background: transparent')).toBe(true);
    expect(withSelector(all, '.fill-unknown .lane-fill').some((rule) => /repeating-linear-gradient\(90deg[^)]*var\(--lane-c\)/.test(rule.body))).toBe(true);
  });

  it('(derived, 4.6) the fill is scaled by --f, from a transform: .lane-fill and .seg > i read var(--f, 0)', () => {
    const all = rules(css());
    expect(anyHolds(all, '.lane-fill', 'transform: scaleX(var(--f, 0))')).toBe(true);
    expect(anyHolds(all, '.seg > i', 'transform: scaleX(var(--f, 0))')).toBe(true);
  });
});

describe('styles.css, stacking (6.9, PC-2, FN-5)', () => {
  it('the rule whose selector is .jobs holds isolation: isolate (never to be removed, FN-5)', () => {
    expect(anyHolds(rules(css()), '.jobs', 'isolation: isolate')).toBe(true);
  });

  it('isolation appears exactly once in the file, in the code and in the raw text (the gate counts lines of "isolation: isolate")', () => {
    expect(css().match(/isolation/g) ?? []).toHaveLength(1);
    expect(read(SRC + 'styles.css').match(/isolation: isolate/g) ?? []).toHaveLength(1);
  });

  it('no rule whose selector contains .backdrop or .dialog holds z-index (C4\'s state; C5 may supersede this one assertion, never the isolation one)', () => {
    const offenders = rules(css()).filter((rule) => (rule.selector.includes('.backdrop') || rule.selector.includes('.dialog')) && /(^|;)\s*z-index\s*:/.test(rule.body));
    expect(offenders.map((rule) => rule.selector)).toEqual([]);
  });

  it('(derived) the backdrop and the dialog rules exist, so the check above is not vacuous', () => {
    expect(withSelector(rules(css()), '.backdrop').length).toBeGreaterThanOrEqual(1);
    expect(withSelector(rules(css()), '.dialog').length).toBeGreaterThanOrEqual(1);
  });
});

describe('styles.css, focus under the head (6.9, PC-2)', () => {
  it('the rule whose selector is .group-members button holds scroll-margin-block-start: calc(var(--head-h) + 8px)', () => {
    expect(anyHolds(rules(css()), '.group-members button', 'scroll-margin-block-start: calc(var(--head-h) + 8px)')).toBe(true);
  });

  it('the file contains --head-h: 76px and --head-h: 80px', () => {
    expect(css()).toContain('--head-h: 76px');
    expect(css()).toContain('--head-h: 80px');
  });

  it('the file contains no scroll-padding', () => {
    expect(css()).not.toContain('scroll-padding');
  });

  it('(gate) scroll-margin-block-start appears once in the raw file', () => {
    expect(read(SRC + 'styles.css').match(/scroll-margin-block-start/g) ?? []).toHaveLength(1);
  });

  it('(derived) --head-h is set on .jobs, 76px, and 80px in Arabic, where the rule reads it', () => {
    const all = rules(css());
    expect(anyHolds(all, '.jobs', '--head-h: 76px')).toBe(true);
    expect(anyHolds(all, ':lang(ar) .jobs', '--head-h: 80px')).toBe(true);
  });
});

describe('styles.css, the stuck head is flush with the top of the list (C4 A1, R1)', () => {
  /** What a selector entry styles: its last compound selector. */
  const subject = (entry: string): string => entry.trim().split(/\s*[>+~]\s*|\s+/).pop() ?? '';
  /** The rules that style main itself: some entry of the selector list ends in a compound that starts with `main`. */
  const rulesForMain = (): Rule[] => rules(css()).filter((rule) => entries(rule.selector).some((entry) => /^main(?![\w-])/.test(subject(entry))));
  /** The rules that style the playlist head itself. */
  const rulesForHead = (): Rule[] => rules(css()).filter((rule) => entries(rule.selector).some((entry) => /^\.group-head(?![\w-])/.test(subject(entry))));

  it('(C4 A1) a rule whose selector is `main > :first-child`, outside any media query, holds margin-block-start: 8px (the 8px above the list scrolls with the content)', () => {
    expect(anyHolds(rules(outsideMedia(css())), 'main > :first-child', 'margin-block-start: 8px')).toBe(true);
  });

  it('(C4 A1) no rule for main holds padding-top, padding-block (or its -start) or any scroll-padding: the head sticks to the scrollport\'s top edge', () => {
    const found = rulesForMain();
    expect(found.length, 'the main rule and the main rule of the 800px query are found, so the check is not empty').toBeGreaterThanOrEqual(2);
    const offenders = found.flatMap((rule) =>
      declarations(rule.body)
        .map(([property]) => property)
        .filter((property) => property === 'padding-top' || property === 'padding-block' || property === 'padding-block-start' || property.startsWith('scroll-padding'))
        .map((property) => `${rule.selector} { ${property} }`),
    );
    expect(offenders).toEqual([]);
  });

  it('(C4 A1) no .group-head rule holds a negative top (no top: -8px, and no negative inset-block-start or inset): with no top padding the head is flush whichever box the engine sticks to', () => {
    const found = rulesForHead();
    expect(found.some((rule) => holds(rule, 'top: 0')), 'the head\'s top: 0 is found, so the check is not empty').toBe(true);
    const offenders = found.flatMap((rule) =>
      declarations(rule.body)
        .filter(([property, value]) => ['top', 'inset-block-start', 'inset-block', 'inset'].includes(property) && value.trim().startsWith('-'))
        .map(([property, value]) => `${rule.selector} { ${property}: ${value} }`),
    );
    expect(offenders).toEqual([]);
  });
});

describe('styles.css, row height (6.9)', () => {
  it('the rule whose selector is .job-actions button holds line-height: 20px and min-height: 28px', () => {
    const all = rules(css());
    expect(anyHolds(all, '.job-actions button', 'line-height: 20px')).toBe(true);
    expect(anyHolds(all, '.job-actions button', 'min-height: 28px')).toBe(true);
  });

  it('the file contains --row-h: 108px and --row-h: 116px', () => {
    expect(css()).toContain('--row-h: 108px');
    expect(css()).toContain('--row-h: 116px');
  });

  it('(derived) --row-h is set on .jobs, 108px, and 116px in Arabic', () => {
    const all = rules(css());
    expect(anyHolds(all, '.jobs', '--row-h: 108px')).toBe(true);
    expect(anyHolds(all, ':lang(ar) .jobs', '--row-h: 116px')).toBe(true);
  });
});

describe('styles.css, merge marker (6.9, critique N-7)', () => {
  it('the rule whose selector is .lane-zip::before holds background: var(--surface) and var(--ink) (the body is the ground, the edge is the ink)', () => {
    const marker = withSelector(rules(css()), '.lane-zip::before');
    expect(marker.length).toBeGreaterThanOrEqual(1);
    expect(marker.some((rule) => holds(rule, 'background: var(--surface)'))).toBe(true);
    expect(marker.some((rule) => rule.body.includes('var(--ink)'))).toBe(true);
  });
});

describe('styles.css, removed (6.9)', () => {
  // The three queries and /\.bar\b/ are what section 9's gate commands grep, on the raw file; 6.9 strips comments first for the rest.
  it.each(['(max-width: 1095px)', '(max-width: 985px)', '(max-width: 1117px)'])('contains no %s, in the code and in the raw text (a gate)', (needle) => {
    expect(css()).not.toContain(needle);
    expect(read(SRC + 'styles.css')).not.toContain(needle);
  });

  it.each(['minmax(76px, 2fr)', '2fr'])('contains no %s in the code (6.9 strips comments first; a comment may name what was removed)', (needle) => {
    expect(css()).not.toContain(needle);
  });

  it('matches no /\\.bar\\b/, in the code and in the raw text (the old bar, the width transition and the opacity debt are gone)', () => {
    expect(css()).not.toMatch(/\.bar\b/);
    expect(read(SRC + 'styles.css')).not.toMatch(/\.bar\b/);
  });

  it('(derived, 4.6) the old .group ul .job rule and the old .twisty padding are replaced: no .group ul selector, and .twisty holds padding: 0', () => {
    expect(css()).not.toContain('.group ul');
    expect(withSelector(rules(css()), '.twisty').some((rule) => holds(rule, 'padding: 0'))).toBe(true);
  });

  it('(derived, 4.6) overflow: hidden is no longer on .jobs > li', () => {
    for (const rule of withSelector(rules(css()), '.jobs > li')) expect(rule.body).not.toMatch(/overflow\s*:\s*hidden/);
  });
});

describe('styles.css, motion (6.9, D4)', () => {
  it('has exactly one prefers-reduced-motion, in the code and in the raw file', () => {
    expect(css().match(/prefers-reduced-motion/g) ?? []).toHaveLength(1);
    expect(read(SRC + 'styles.css').match(/prefers-reduced-motion/g) ?? []).toHaveLength(1);
  });

  it('has exactly one animation-play-state (C3\'s rule), in the code and in the raw file', () => {
    expect(css().match(/animation-play-state/g) ?? []).toHaveLength(1);
    expect(read(SRC + 'styles.css').match(/animation-play-state/g) ?? []).toHaveLength(1);
  });

  it('the drawer, sheet, job, lane and toast @keyframes names occur exactly once each', () => {
    const names = keyframeBlocks(css()).map((block) => block.head);
    expect([...names].sort()).toEqual(['drawer-in', 'drawer-in-rtl', 'gallery-in', 'job-flash', 'lane-sheen', 'lane-sheen-rtl', 'lane-zip', 'lane-zip-rtl', 'sheet-in', 'sheet-in-rtl', 'toast-in']);
  });

  it('every declaration inside a @keyframes block is transform or opacity', () => {
    const found = keyframeBlocks(css());
    expect(found.length).toBe(11);
    for (const block of found) {
      const stops = [...block.body.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
      expect(stops.length, `${block.head} has stops`).toBeGreaterThanOrEqual(1);
      for (const stop of stops) {
        const properties = declarations(stop[2] ?? '').map(([property]) => property);
        expect(properties.length, `${block.head} ${(stop[1] ?? '').trim()} has declarations`).toBeGreaterThanOrEqual(1);
        for (const property of properties) expect(['transform', 'opacity'], `${block.head}: ${property}`).toContain(property);
      }
    }
  });

  it('every transition: value, after a trailing !important is removed, names transform or none only', () => {
    const values: string[] = [];
    for (const rule of rules(css())) for (const [property, value] of declarations(rule.body)) if (property === 'transition') values.push(value.replace(/\s*!important\s*$/, '').trim());
    expect(values.length, 'at least the fills and the reduced-motion none').toBeGreaterThanOrEqual(2);
    for (const value of values) {
      for (const part of value.split(',')) expect(['transform', 'none'], `transition: ${value}`).toContain(part.trim().split(/\s+/)[0]);
    }
  });

  it('(derived) no transition-property or will-change names anything but transform, opacity or none', () => {
    for (const rule of rules(css())) {
      for (const [property, value] of declarations(rule.body)) {
        if (property === 'transition-property') for (const part of value.replace(/\s*!important\s*$/, '').split(',')) expect(['transform', 'opacity', 'none'], rule.selector).toContain(part.trim());
        if (property === 'will-change') for (const part of value.split(',')) expect(['transform', 'opacity', 'auto'], rule.selector).toContain(part.trim());
      }
    }
  });

  it('(derived) every animation names a keyframes block that exists (or none), and the two perpetual ones loop', () => {
    const names = new Set(keyframeBlocks(css()).map((block) => block.head));
    for (const rule of rules(css())) {
      for (const [property, value] of declarations(rule.body)) {
        if (property === 'animation') {
          const first = value.replace(/\s*!important\s*$/, '').split(/\s+/)[0] ?? '';
          expect(first === 'none' || names.has(first), `${rule.selector}: animation: ${value}`).toBe(true);
        }
        if (property === 'animation-name') expect(names.has(value), `${rule.selector}: animation-name: ${value}`).toBe(true);
      }
    }
    const animationOf = (selector: string): string => {
      const found = withSelector(rules(css()), selector).flatMap((rule) => declarations(rule.body)).find(([property]) => property === 'animation');
      return found?.[1] ?? '';
    };
    expect(animationOf('.lane-zip')).toMatch(/\binfinite\b/);
    expect(animationOf('.segs-sheen')).toMatch(/\binfinite\b/);
    expect(animationOf('.job-flash')).not.toMatch(/\binfinite\b/);
  });
});

describe('styles.css, direction (6.9)', () => {
  it('C3\'s two patterns still find nothing: no left: or right: property, and no margin, padding or border with -left or -right', () => {
    expect(css()).not.toMatch(/\b(left|right)\s*:/);
    expect(css()).not.toMatch(/(margin|padding|border)-(left|right)/);
  });
});

describe('styles.css, the 735px block (6.9, Q-C4-1 = V-M, FN-6)', () => {
  const block = (): Block => {
    const found = mediaBlocks(css()).filter((candidate) => candidate.head === '(max-width: 735px)');
    expect(found, 'exactly one (max-width: 735px) block').toHaveLength(1);
    return found[0] as Block;
  };

  it("has the areas line '. status status status speed': the speed moves to the end of line two", () => {
    expect(block().body).toContain("'. status status status speed'");
  });

  it('(derived) the first areas line is kind, name, quality, size, actions', () => {
    expect(block().body).toContain("'kind name quality size actions'");
  });

  it('the rule whose selector is .jobs-head .job-speed holds display: none (the Speed heading goes while its cell stays)', () => {
    expect(anyHolds(rules(block().body), '.jobs-head .job-speed', 'display: none')).toBe(true);
  });

  it('no other rule in the block hides .job-speed (display: none or visibility: hidden)', () => {
    const others = rules(block().body).filter((rule) => rule.selector !== '.jobs-head .job-speed' && rule.selector.includes('.job-speed'));
    for (const rule of others) expect(rule.body, rule.selector).not.toMatch(/display\s*:\s*none|visibility\s*:\s*hidden/);
  });

  it('(FN-6) the rule whose selector is .job-speed, inside the block, holds line-height: 20px, so an English row and head keep the heights of 4.6', () => {
    expect(anyHolds(rules(block().body), '.job-speed', 'line-height: 20px')).toBe(true);
  });

  it('(derived) the block hides no other column: no .job-added, .job-eta, .job-quality, .job-size or .job-actions display: none (a third column is not dropped)', () => {
    for (const rule of rules(block().body)) {
      if (/(^|;)\s*display\s*:\s*none\b/.test(rule.body)) expect(rule.selector, 'the only rule that hides anything').toBe('.jobs-head .job-speed');
    }
  });

  it('(derived, 4.6) the 800px block holds no row template and no name minimum: C3\'s speed drop and its remedy rules are gone, main\'s padding stays', () => {
    const found = mediaBlocks(css()).filter((candidate) => candidate.head === '(max-width: 800px)');
    expect(found).toHaveLength(1);
    expect(found[0]?.body).not.toContain('grid-template-columns');
    expect(found[0]?.body).not.toContain('--name-min');
    expect(found[0]?.body).not.toContain('.job-speed');
    expect(found[0]?.body).toContain('main { padding-inline: 8px; }');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.9: the width budget

describe('the width budget (6.9, section 5)', () => {
  const ROW = '.jobs-head, .job-main, .group-head';

  /** The tokens of a value, split on spaces outside parentheses. */
  function tokens(value: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let current = '';
    for (const ch of value) {
      if (ch === '(') depth += 1;
      if (ch === ')') depth -= 1;
      if (ch === ' ' && depth === 0) {
        if (current !== '') out.push(current);
        current = '';
      } else current += ch;
    }
    if (current !== '') out.push(current);
    return out;
  }

  /** The 'need' of a template: Npx counts N, the name column counts nameMin, auto counts 156; add 10 per gap and 22 (6.9). */
  function need(template: string, nameMin = 120): number {
    const columns = tokens(template);
    let sum = 0;
    for (const column of columns) {
      if (/^\d+px$/.test(column)) sum += Number.parseInt(column, 10);
      else if (column === 'minmax(var(--name-min, 120px), 1fr)') sum += nameMin;
      else if (column === 'auto') sum += 156;
      else throw new Error(`a column this budget does not know: ${column}`);
    }
    return sum + 10 * (columns.length - 1) + 22;
  }

  /** The grid-template-columns of the rule whose selector is ROW in a list of rules: the last one wins, as in the cascade. */
  function templateIn(list: Rule[]): string {
    const found = withSelector(list, ROW).flatMap((rule) => declarations(rule.body).filter(([property]) => property === 'grid-template-columns').map(([, value]) => value));
    expect(found.length, `a ${ROW} rule with grid-template-columns`).toBeGreaterThanOrEqual(1);
    return found[found.length - 1] as string;
  }

  /** The grid-template-areas rows of the same rule, each as its list of cells. */
  function areasIn(list: Rule[]): string[][] {
    const found = withSelector(list, ROW).flatMap((rule) => declarations(rule.body).filter(([property]) => property === 'grid-template-areas').map(([, value]) => value));
    expect(found.length, `a ${ROW} rule with grid-template-areas`).toBeGreaterThanOrEqual(1);
    const value = found[found.length - 1] as string;
    return [...value.matchAll(/'([^']*)'/g)].map((m) => (m[1] ?? '').split(' ').filter((cell) => cell !== ''));
  }

  const queryRules = (query: string): Rule[] => {
    const found = mediaBlocks(css()).filter((candidate) => candidate.head === query);
    expect(found, `exactly one ${query} block`).toHaveLength(1);
    return rules((found[0] as Block).body);
  };

  const base = (): string => templateIn(rules(outsideMedia(css())));
  const at1039 = (): string => templateIn(queryRules('(max-width: 1039px)'));
  const at929 = (): string => templateIn(queryRules('(max-width: 929px)'));
  const at735 = (): string => templateIn(queryRules('(max-width: 735px)'));

  it('base: need 840, and 840 + 191 <= 1040 - 9 (all eight columns at a 1040px viewport beside the wide rail)', () => {
    expect(need(base())).toBe(840);
    expect(need(base()) + 191).toBeLessThanOrEqual(1040 - 9);
  });

  it('inside (max-width: 1039px): need 730, and 730 + 191 <= 930 - 9', () => {
    expect(need(at1039())).toBe(730);
    expect(need(at1039()) + 191).toBeLessThanOrEqual(930 - 9);
  });

  it('inside (max-width: 929px): need 640, and 640 + 191 <= 900 - 9, 640 + 99 <= 801 - 9 and 640 + 87 <= 736 - 9', () => {
    expect(need(at929())).toBe(640);
    expect(need(at929()) + 191).toBeLessThanOrEqual(900 - 9);
    expect(need(at929()) + 99).toBeLessThanOrEqual(801 - 9);
    expect(need(at929()) + 87).toBeLessThanOrEqual(736 - 9);
  });

  it('the minimum (Q-C4-1/3): need of the template inside (max-width: 735px) is 554, and 554 + 87 <= 706 - 9', () => {
    expect(need(at735())).toBe(554);
    expect(need(at735()) + 87).toBeLessThanOrEqual(706 - 9);
  });

  it('a playlist member needs what a lone row needs: its 22px start padding plus the 98px name minimum is the 120px of a lone row, in every template', () => {
    for (const template of [base(), at1039(), at929(), at735()]) expect(need(template, 98) + 22).toBe(need(template, 120));
  });

  it('(derived) each template has the columns its areas say: the same number of cells in every areas row', () => {
    const lists: Array<[string, Rule[]]> = [
      ['base', rules(outsideMedia(css()))],
      ['1039', queryRules('(max-width: 1039px)')],
      ['929', queryRules('(max-width: 929px)')],
      ['735', queryRules('(max-width: 735px)')],
    ];
    for (const [name, list] of lists) {
      const columns = tokens(templateIn(list)).length;
      const areas = areasIn(list);
      expect(areas, `${name}: two areas rows (line one and the status line)`).toHaveLength(2);
      for (const row of areas) expect(row.length, `${name}: ${row.join(' ')}`).toBe(columns);
    }
  });

  it('(derived) the base columns are, in order, 24 (kind), the name, 56, 136, 76, 80, 100 and auto (5.2)', () => {
    expect(tokens(base())).toEqual(['24px', 'minmax(var(--name-min, 120px), 1fr)', '56px', '136px', '76px', '80px', '100px', 'auto']);
    expect(tokens(at1039())).toEqual(['24px', 'minmax(var(--name-min, 120px), 1fr)', '56px', '136px', '76px', '80px', 'auto']);
    expect(tokens(at929())).toEqual(['24px', 'minmax(var(--name-min, 120px), 1fr)', '56px', '136px', '76px', 'auto']);
    expect(tokens(at735())).toEqual(['24px', 'minmax(var(--name-min, 120px), 1fr)', '56px', '136px', 'auto']);
  });

  it('(derived, 5.3) the drops are monotonic and in order: .job-added in the 1039 block, .job-eta in the 929 block, each hiding nothing else', () => {
    const hidden = (list: Rule[]): string[] => list.filter((rule) => /(^|;)\s*display\s*:\s*none\b/.test(rule.body)).map((rule) => rule.selector);
    expect(hidden(queryRules('(max-width: 1039px)'))).toEqual(['.job-added']);
    expect(hidden(queryRules('(max-width: 929px)'))).toEqual(['.job-eta']);
  });

  it('(derived, 5.3) the queries come in the order of the cascade: the base, then 1039, then 929, then 735', () => {
    const text = css();
    const baseAt = text.indexOf(`grid-template-columns: ${base()}`);
    const heads = ['(max-width: 1039px)', '(max-width: 929px)', '(max-width: 735px)'].map((query) => text.indexOf(`@media ${query}`));
    expect(baseAt).toBeGreaterThan(-1);
    for (const head of heads) expect(head, 'every query is in the file').toBeGreaterThan(-1);
    expect(baseAt).toBeLessThan(heads[0] as number);
    expect(heads[0]).toBeLessThan(heads[1] as number);
    expect(heads[1]).toBeLessThan(heads[2] as number);
  });

  it('(derived, 4.6) Pulse keeps one grid for headings and rows. Only the Atlas tile has its own columns', () => {
    const offenders = rules(css()).filter((rule) => /\.(jobs-head|job-main|group-head)\b/.test(rule.selector) && rule.selector !== ROW && rule.body.includes('grid-template-columns'));
    expect(offenders.map((rule) => rule.selector)).toEqual(["[data-view='atlas'] .group-head", "[data-view='atlas'] .job-main"]);
    expect(offenders[0]?.body).toContain('grid-template-columns: 24px minmax(0, 1fr) auto');
    expect(offenders[1]?.body).toContain('grid-template-columns: minmax(0, 1fr) auto');
  });

  it('(derived, 5.1) the queries do not touch the frame: none of the three row queries sets padding-inline, so the 28px and 16px padding of main in the budget hold', () => {
    for (const query of ['(max-width: 1039px)', '(max-width: 929px)', '(max-width: 735px)']) {
      const found = mediaBlocks(css()).find((candidate) => candidate.head === query);
      expect(found?.body, query).not.toContain('padding-inline');
    }
  });

  it('(derived, 5.1) the action column is the 156px minimum of C1 (a changed value is permitted remedy 1 and needs a new budget)', () => {
    const all = rules(css());
    expect(withSelector(all, '.jobs-head .job-actions, .job-main .job-actions, .group-head .job-actions').some((rule) => holds(rule, 'min-width: 156px'))).toBe(true);
  });

  it('(derived, 5.1) the constants need() adds up: 10px between columns, 8px 10px of padding in a row, a 1px border on each side of a row (22 = 2 x 10 + 2)', () => {
    const all = rules(css());
    expect(anyHolds(all, ROW, 'column-gap: 10px')).toBe(true);
    expect(anyHolds(all, ROW, 'padding: 8px 10px')).toBe(true);
    expect(anyHolds(all, '.jobs > li', 'border: 1px solid var(--line)')).toBe(true);
  });

  it('(derived, 5.1; C4 A1) the frame the budget assumes: main, outside any media query, holds padding: 0 14px 14px (14px on each side, 28 in the table; the 8px above the list moved to its first child) and no longer padding: 8px 14px 14px; at 800px or less it pads 8px on each side (16)', () => {
    const outside = rules(outsideMedia(css()));
    expect(anyHolds(outside, 'main', 'padding: 0 14px 14px')).toBe(true);
    expect(valueOf(outside, 'main', 'padding'), 'the cascade ends on 0 14px 14px').toBe('0 14px 14px');
    expect(anyHolds(outside, 'main', 'padding: 8px 14px 14px')).toBe(false);
    expect(anyHolds(queryRules('(max-width: 800px)'), 'main', 'padding-inline: 8px')).toBe(true);
  });

  it('(derived, 4.6) the twisty fills the kind column: it is as wide and as tall as the first column, so it does not push the name', () => {
    const all = rules(css());
    const kind = tokens(base())[0];
    expect(valueOf(all, '.twisty', 'width')).toBe(kind);
    expect(valueOf(all, '.twisty', 'height')).toBe(kind);
  });

  it('(derived, 4.6) the lanes line up under the names: .lanes pads its start by the row padding, the kind column and one gap (10 + 24 + 10), and its end by the row padding', () => {
    const kind = pixels(tokens(base())[0], 'the kind column');
    expect(valueOf(rules(css()), '.lanes', 'padding-inline')).toBe(`${10 + kind + 10}px 10px`);
  });

  it('(derived, 5.6 remedy 4) the lane label column is 104px to 128px wide, the range the plan permits, and the lane is label, bar, 44px value', () => {
    const template = valueOf(rules(css()), '.lane', 'grid-template-columns');
    const match = /^minmax\(0, (\d+)px\) minmax\(0, 1fr\) 44px$/.exec(template ?? '');
    expect(match, `the .lane template is "minmax(0, Npx) minmax(0, 1fr) 44px", got ${String(template)}`).not.toBeNull();
    expect(Number(match?.[1])).toBeGreaterThanOrEqual(104);
    expect(Number(match?.[1])).toBeLessThanOrEqual(128);
  });

  it('the need function itself: a known template gives the figure of the plan, and an unknown column is refused', () => {
    expect(need('24px minmax(var(--name-min, 120px), 1fr) 56px 136px 76px 80px 100px auto')).toBe(840);
    expect(need('24px minmax(var(--name-min, 120px), 1fr) 56px 136px 76px 80px 100px auto', 98)).toBe(818);
    expect(need('24px minmax(var(--name-min, 120px), 1fr) 56px 136px auto')).toBe(554);
    expect(() => need('24px minmax(76px, 2fr) 56px')).toThrow();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 4.6: the hand sums of the height table (derived)

describe('styles.css, the heights of 4.6 add up (derived)', () => {
  const ROW = '.jobs-head, .job-main, .group-head';

  it.each([
    { language: 'English', prefix: '', rowH: 108, headH: 76 },
    { language: 'Arabic', prefix: ':lang(ar) ', rowH: 116, headH: 80 },
  ])('$language: padding + line one + row gap + status + lanes + margin is --row-h; the head adds two row gaps and the group lane to its status line and is --head-h', ({ prefix, rowH, headH }) => {
    const all = rules(css());
    const padding = /^(\d+)px \d+px$/.exec(valueOf(all, ROW, 'padding') ?? '');
    expect(padding, 'the row padding is "Apx Bpx"').not.toBeNull();
    const block = 2 * Number(padding?.[1]);
    const lineOne = pixels(valueOf(all, '.job-actions button', 'min-height'), 'the action button height');
    const status = pixels(valueOf(all, `${prefix}.job-status`, 'line-height'), 'the status line');
    const rowGap = pixels(valueOf(all, ROW, 'row-gap'), 'the row gap');
    const lanes = pixels(valueOf(all, `${prefix}.lanes`, 'height'), 'the lanes block');
    const lanesMargin = pixels(valueOf(all, '.lanes', 'margin-bottom'), 'the lanes margin');
    expect(block + lineOne + rowGap + status + lanes + lanesMargin, 'a row').toBe(rowH);

    const laneHeight = pixels(valueOf(all, `${prefix}.lane`, 'height'), 'a lane');
    expect(2 * laneHeight + pixels(valueOf(all, '.lanes', 'gap'), 'the lanes gap'), 'two lanes and their gap fill the lanes block').toBe(lanes);

    const groupLane = pixels(valueOf(all, '.group-lane', 'height'), 'the group lane') + pixels(valueOf(all, '.group-lane', 'margin-top'), 'the group lane margin');
    expect(block + lineOne + status + 2 * rowGap + groupLane, 'a head').toBe(headH);

    expect(valueOf(all, `${prefix}.jobs`, '--row-h')).toBe(`${rowH}px`);
    expect(valueOf(all, `${prefix}.jobs`, '--head-h')).toBe(`${headH}px`);
  });

  it('the headings add no row gap of their own: .jobs-head holds row-gap: 0 (their second grid row is empty)', () => {
    expect(anyHolds(rules(css()), '.jobs-head', 'row-gap: 0')).toBe(true);
  });

  it('the group lane is the third grid row across every column: grid-column: 1 / -1 and grid-row: 3', () => {
    expect(anyHolds(rules(css()), '.group-lane', 'grid-column: 1 / -1')).toBe(true);
    expect(anyHolds(rules(css()), '.group-lane', 'grid-row: 3')).toBe(true);
  });

  it('the head sits on --tint (the ground of two contrast pairs), and a closed head rounds all four corners (GroupRow sets data-open only while open)', () => {
    const all = rules(css());
    expect(anyHolds(all, '.group-head', 'background: var(--tint)')).toBe(true);
    expect(anyHolds(all, '.group:not([data-open]) .group-head', 'border-radius: 7px')).toBe(true);
  });

  it('the kind icon is --muted, and --ok on a done row', () => {
    const all = rules(css());
    expect(anyHolds(all, '.job-kind', 'color: var(--muted)')).toBe(true);
    expect(anyHolds(all, '.state-done .job-kind', 'color: var(--ok)')).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.9: contrast

describe('contrast of the four new pairs (6.9), at least 3 in both modes', () => {
  const PAIRS: Array<[string, PaletteKey, PaletteKey]> = [
    ['muted on track (waiting fill, paused hatch)', 'muted', 'track'],
    ['bad on track (failed fill)', 'bad', 'track'],
    ['field on tint (outline buttons on the playlist head)', 'field', 'tint'],
    ['laneV on tint (the playlist lane\'s fill beside the head)', 'laneV', 'tint'],
  ];

  describe.each(['light', 'dark'] as PaletteMode[])('%s', (mode) => {
    it.each(PAIRS)('%s is at least 3', (_name, foreground, background) => {
      expect(contrast(PALETTE[mode][foreground], PALETTE[mode][background]), `${mode} ${foreground}/${background}`).toBeGreaterThanOrEqual(3);
    });
  });

  it('names all four pairs of the table, so a pair cannot be dropped without this test changing', () => {
    expect(PAIRS.map(([, foreground, background]) => `${foreground}/${background}`)).toEqual(['muted/track', 'bad/track', 'field/tint', 'laneV/tint']);
  });
});
