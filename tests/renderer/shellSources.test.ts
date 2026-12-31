import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SETTINGS_SECTIONS } from '../../src/renderer/src/model/settingsSection';

// C3 plan 6.8: text checks. Vitest runs in node with no DOM and no jsx setting, so no test imports a .tsx file;
// the components are read as text and the look is a manual check (plan section 10). These guard the e2e hooks and
// the D2 and D4 rules cheaply. They do not prove the layout.
//
// Each file is read lazily, inside the test that needs it, so a missing file fails only that test.
// "Contains" is checked on the code: comments removed, runs of whitespace as one space (6.8 last notes), so a word in a
// comment cannot stand in for the code. "Contains no" is checked the same way, and also on the raw text for the tokens
// that the plan's gate commands (section 9, grep on the raw file) look for.
//
// Sections after 6.8 ("beyond 6.8") check literals the plan gives in its own sections 3, 4 and 5; each says where.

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

/** The members named by `interface Props { ... }`, found by their first identifier, split on `;` outside any brackets. */
function propNames(relative: string): string[] {
  const source = code(relative);
  const at = source.indexOf('interface Props {');
  expect(at, `interface Props { is in ${relative}`).toBeGreaterThan(-1);
  const open = source.indexOf('{', at);
  const body = source.slice(open + 1, matchBrace(source, open));
  const members: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of body) {
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    if (ch === ';' && depth === 0) {
      members.push(current);
      current = '';
    } else current += ch;
  }
  members.push(current);
  return members
    .map((member) => /^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)\??\s*[:(]/.exec(member)?.[1])
    .filter((name): name is string => name !== undefined);
}

interface Rule {
  selector: string;
  body: string;
}
/** Every plain rule of a comment-free, squashed style sheet. A rule inside @media is matched on its own, without the @media header. */
function rules(styles: string): Rule[] {
  return [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: (m[1] ?? '').trim(), body: (m[2] ?? '').trim() }));
}

interface MediaBlock {
  query: string;
  body: string;
}
/** Every @media block, with its query and the text between its braces. */
function mediaBlocks(styles: string): MediaBlock[] {
  const out: MediaBlock[] = [];
  const re = /@media\s*([^{]*)\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(styles)) !== null) {
    const open = m.index + m[0].length - 1;
    const close = matchBrace(styles, open);
    out.push({ query: (m[1] ?? '').trim(), body: styles.slice(open + 1, close) });
    re.lastIndex = close + 1;
  }
  return out;
}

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

// ---------------------------------------------------------------------------------------------------------------
// 6.8: the table, file by file

interface Spec {
  file: string;
  /** Must be in the code. */
  has: readonly string[];
  /** Must not be in the code. */
  hasNot?: readonly string[];
  /** Must not be in the raw text either: the plan's gate commands grep the raw file for these. */
  hasNotRaw?: readonly string[];
}

const TABLE: readonly Spec[] = [
  {
    file: SRC + 'components/Rail.tsx',
    has: ['<nav', 'className="rail"', 'aria-pressed', 'aria-label={S.settings}', 'aria-describedby', 'RAIL_ENTRIES', 'countText'],
    hasNotRaw: ['is-zero'],
  },
  {
    file: SRC + 'components/Banners.tsx',
    has: ['role="alert"', 'role="status"', 'persistent', 'banner-', 'bannerIcon', 'S.openSettings'],
  },
  {
    file: SRC + 'components/Omnibox.tsx',
    has: ['className="urlbar"', 'type="submit"', 'isFocusLinkKey', 'aria-keyshortcuts="Control+K Control+L"', 'shortcutEnabled'],
    hasNot: ['onOpenSettings', 'S.settings'],
  },
  {
    file: SRC + 'components/JobList.tsx',
    has: ['<h2>{S.emptyTitle}</h2>', 'ShowAllContext', 'S.showAll'],
  },
  {
    file: SRC + 'components/SummaryStrip.tsx',
    has: ['stripFigures', 'S.about', 'S.notKnown'],
    hasNot: ['aria-live'],
  },
  {
    file: SRC + 'components/SettingsDialog.tsx',
    has: ['initialSection', 'data-section="appearance"', 'data-section="browser"', 'data-section="tools"', 'tabIndex={-1}'],
  },
  {
    file: SRC + 'components/LogoMark.tsx',
    has: ['viewBox="0 0 256 256"', 'aria-hidden="true"'],
  },
  {
    file: SRC + 'components/showAllContext.ts',
    has: ['createContext', 'null'],
  },
  {
    file: SRC + 'App.tsx',
    has: ['visibilitychange', 'data-hidden', 'isDocumentHidden', 'settingsAt', 'sectionForOpens', 'ShowAllContext', 'filterCounts', 'summary('],
    hasNot: ['formatSpeed'],
    hasNotRaw: ['showSettings', 'className="filters"'],
  },
  {
    file: 'src/main/index.ts',
    has: ['minWidth: 720', 'width: 1120'],
    hasNot: ['minWidth: 760'],
  },
  {
    file: 'e2e/real/lib.mjs',
    has: ['nav.rail button[aria-label=Settings]'],
    hasNotRaw: ['header.urlbar button[aria-label'],
  },
];

describe.each(TABLE)('$file (6.8)', ({ file, has, hasNot = [], hasNotRaw = [] }) => {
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

describe('components/Banners.tsx (6.8): the first <span is the text', () => {
  it('has an <Icon and a <span, and the first <span comes after the first <Icon', () => {
    const source = code(SRC + 'components/Banners.tsx');
    const icon = source.indexOf('<Icon');
    const span = source.indexOf('<span');
    expect(icon, '<Icon is in the file').toBeGreaterThan(-1);
    expect(span, '<span is in the file').toBeGreaterThan(-1);
    expect(span).toBeGreaterThan(icon);
  });
});

describe('components/JobList.tsx (6.8): its props', () => {
  it('names exactly what the list shows, what it must not hide and where the focus and its two buttons lead', () => {
    expect([...propNames(SRC + 'components/JobList.tsx')].sort())
      .toEqual(['failed', 'filter', 'onConnect', 'onError', 'onLeave', 'onShowFailed', 'search', 'shown', 'snapshot']);
  });
});

describe('components/LogoMark.tsx (6.8): no colour of its own', () => {
  it('contains no # followed by six hex digits', () => {
    expect(read(SRC + 'components/LogoMark.tsx').match(/#[0-9a-fA-F]{6}/)).toBeNull();
  });
});

describe('components/LogoMark.tsx (beyond 6.8: 4.2)', () => {
  const source = (): string => code(SRC + 'components/LogoMark.tsx');

  it.each(['LOGO_SHAPES', 'strokePath', 'size = 24', 'logo-mark', '<rect', '<path', '<polygon', 'fill="none"', 'strokeLinecap="round"', 'focusable="false"', 'width={size}', 'height={size}'])('contains %s', (needle) => {
    expect(source()).toContain(needle);
  });

  it('takes exactly size and className', () => {
    expect(propNames(SRC + 'components/LogoMark.tsx').sort()).toEqual(['className', 'size']);
  });

  it('does not mirror under RTL (D2): no icon-mirror class and no scaleX', () => {
    expect(source()).not.toContain('icon-mirror');
    expect(source()).not.toContain('scaleX');
  });
});

describe('src/main/index.ts (6.8): the window size', () => {
  it('has minWidth 720 once and no minWidth 760 anywhere in the file', () => {
    expect(code('src/main/index.ts').match(/minWidth:\s*720\b/g) ?? []).toHaveLength(1);
    expect(code('src/main/index.ts')).not.toMatch(/minWidth:\s*760\b/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6.8: styles.css

describe('styles.css (6.8)', () => {
  it('has exactly one prefers-reduced-motion, in the code and in the raw file', () => {
    expect(css().match(/prefers-reduced-motion/g) ?? []).toHaveLength(1);
    expect(read(SRC + 'styles.css').match(/prefers-reduced-motion/g) ?? []).toHaveLength(1);
  });

  // C4 plan section 9 (the styles.css row): the interim row grid is replaced, so the expectations of
  // minmax(var(--name-min, 120px), 2fr), minmax(76px, 2fr), (max-width: 1095px) and (max-width: 985px) are removed here;
  // C4's own checks of the new grid are in rowSources.test.ts.
  it.each([
    '(width < 900px)',
    'grid-template-columns: auto auto 1fr auto',
    'grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr))',
    '--name-min: 98px',
    '(max-width: 800px)',
    'html[data-hidden]',
  ])('contains %s', (needle) => {
    expect(css()).toContain(needle);
  });

  it.each(['(max-width: 1000px)', '(max-width: 880px)', 'minmax(120px, 2fr)', 'minmax(100px, 2fr)', 'is-zero'])('contains no %s', (needle) => {
    expect(css()).not.toContain(needle);
    expect(read(SRC + 'styles.css')).not.toContain(needle);
  });

  it('has no .filters rule or selector left', () => {
    expect(css()).not.toMatch(/\.filters\b/);
    expect(read(SRC + 'styles.css')).not.toMatch(/\.filters\b/);
  });

  it('has no physical left or right: no left: or right: property and no margin, padding or border with -left or -right', () => {
    expect(css()).not.toMatch(/\b(left|right)\s*:/);
    expect(css()).not.toMatch(/(margin|padding|border)-(left|right)/);
  });

  it('has the html[data-hidden] rule, and its body holds animation-play-state: paused', () => {
    const found = rules(css()).filter((rule) => rule.selector.includes('html[data-hidden]'));
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.some((rule) => rule.body.includes('animation-play-state: paused'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Beyond 6.8. Everything below is a literal of the plan's own sections 3 to 5, written as a text check.

describe('styles.css (beyond 6.8: 4.8 and section 5): the pause rule, the rail and the frame', () => {
  it('pauses every element and both pseudo-elements while html[data-hidden], with !important (section 5)', () => {
    const found = rules(css()).filter((rule) => rule.selector.includes('html[data-hidden]'));
    expect(found).toHaveLength(1);
    const selectors = (found[0]?.selector ?? '').split(',').map((s) => s.trim());
    expect(selectors).toContain('html[data-hidden] *');
    expect(selectors.some((s) => s.startsWith('html[data-hidden]') && s.includes('::before'))).toBe(true);
    expect(selectors.some((s) => s.startsWith('html[data-hidden]') && s.includes('::after'))).toBe(true);
    expect(found[0]?.body).toContain('animation-play-state: paused !important');
  });

  // Pulse replaces C3's 148/56px side rail. Filters now keep visible labels at narrow widths.
  it('puts the controls in a top rail and the queue in a flexible frame', () => {
    const styles = outsideMedia(css());
    expect(styles).toContain('grid-template-columns: auto auto 1fr auto');
    expect(styles).not.toContain('grid-template-columns: 148px minmax(0, 1fr)');
    expect(styles).not.toContain('grid-template-columns: 56px minmax(0, 1fr)');
    expect(styles).toContain('.rail-filters { flex-wrap: wrap;');
  });

  it('hides only the Ctrl+K hint at narrow widths and retains filter text', () => {
    const styles = css();
    const narrow = mediaBlocks(styles).find((block) => block.query === '(width < 900px)');
    expect(narrow?.body).toContain('.urlbar kbd { display: none; }');
    expect(styles).not.toMatch(/\.rail-label[^{}]*\{[^{}]*display:\s*none/);
    expect(outsideMedia(styles)).not.toMatch(/\.urlbar kbd[^{}]*\{[^{}]*display:\s*none/);
  });

  it('never hides the count badge: no rule on .rail-count says display: none or visibility: hidden (DV-8)', () => {
    const counts = rules(css()).filter((rule) => /\.rail-count\b/.test(rule.selector));
    expect(counts.length).toBeGreaterThanOrEqual(1);
    for (const rule of counts) expect(rule.body, rule.selector).not.toMatch(/display:\s*none|visibility:\s*hidden/);
  });

  it('keeps the rail buttons borderless, since --field may not be a boundary on --chrome', () => {
    const item = rules(css()).filter((rule) => rule.selector === '.rail-item');
    expect(item.some((rule) => /(^|;)\s*border: 0\b/.test(rule.body))).toBe(true);
  });

  it('has an .sr-only rule that takes the text out of the layout', () => {
    const only = rules(css()).filter((rule) => rule.selector === '.sr-only');
    expect(only.length).toBeGreaterThanOrEqual(1);
    expect(only.some((rule) => rule.body.includes('position: absolute'))).toBe(true);
  });

  it('gives .frame min-width: 0, so a long row cannot widen the frame', () => {
    const frame = rules(css()).filter((rule) => rule.selector === '.frame');
    expect(frame.some((rule) => /(^|;)\s*min-width: 0\b/.test(rule.body))).toBe(true);
  });

  it('lets the banner area scroll past 40% of the window height', () => {
    const banners = rules(css()).filter((rule) => rule.selector === '.banners');
    expect(banners.some((rule) => rule.body.includes('max-height: 40vh') && rule.body.includes('overflow-y: auto'))).toBe(true);
  });

  it('has the warn tone: an edge colour and an icon colour', () => {
    expect(css()).toContain('.banner.tone-warn');
    expect(css()).toContain('.tone-warn .banner-icon');
    expect(css()).toContain('.banner-icon');
  });
});

describe('styles.css (Pulse): the filter bar keeps labels and counts together', () => {
  /** [property, value] of every declaration of a rule, in source order. A trailing !important is dropped from the value. */
  const declarations = (rule: Rule): Array<[string, string]> =>
    rule.body
      .split(';')
      .map((declaration): [string, string] | null => {
        const colon = declaration.indexOf(':');
        return colon < 0 ? null : [declaration.slice(0, colon).trim(), declaration.slice(colon + 1).replace(/\s*!important\s*$/, '').trim()];
      })
      .filter((pair): pair is [string, string] => pair !== null);

  /** The value `property` ends with across `found`, in source order: the last declaration wins. */
  const lastValue = (found: readonly Rule[], property: string): string | undefined => {
    let value: string | undefined;
    for (const rule of found) for (const [name, declared] of declarations(rule)) if (name === property) value = declared;
    return value;
  };

  /** The rules of a list whose selector is .rail-item, alone or as one entry of a selector list. A pseudo-class or a descendant is another selector. */
  const railItem = (found: readonly Rule[]): Rule[] => found.filter((rule) => rule.selector.split(',').some((selector) => selector.trim() === '.rail-item'));

  /** The rules of the one (width < 900px) block, found the way the checks above find it. */
  const narrowRules = (): Rule[] => {
    const narrow = mediaBlocks(css()).filter((block) => block.query === '(width < 900px)');
    expect(narrow).toHaveLength(1);
    return rules(narrow[0]?.body ?? '');
  };

  /** Every rule of the style sheet with .rail-count in its selector, inside or outside a media query. */
  const countRules = (): Rule[] => rules(css()).filter((rule) => /\.rail-count\b/.test(rule.selector));

  it('Pulse keeps counts beside the text in compact horizontal filters', () => {
    const narrow = narrowRules().filter(rule => rule.selector === '.rail-filters .rail-item');
    expect(lastValue(narrow, 'gap')).toBe('5px');
    expect(lastValue(narrow, 'padding-inline')).toBe('7px');
    expect(lastValue(railItem(rules(outsideMedia(css()))), 'height')).toBe('36px');
    expect(lastValue(narrow, 'flex-direction')).not.toBe('column');
  });

  it('(C3 A1) the wide rail stays a row: no .rail-item rule outside the (width < 900px) block sets flex-direction: column', () => {
    const outside = railItem(rules(outsideMedia(css())));
    expect(outside.length, 'the base .rail-item rule').toBeGreaterThanOrEqual(1);
    expect(lastValue(outside, 'flex-direction')).not.toBe('column');
  });

  it('(C3 A1) no .rail-count rule anywhere in the style sheet contains position: absolute', () => {
    expect(countRules().length, 'at least one .rail-count rule').toBeGreaterThanOrEqual(1);
    for (const rule of countRules()) {
      const positions = declarations(rule).filter(([name]) => name === 'position');
      expect(
        positions.map(([, value]) => value),
        `position in ${rule.selector}`,
      ).not.toContain('absolute');
    }
  });

  it('(C3 A1) no .rail-count rule anywhere in the style sheet contains an inset- property', () => {
    expect(countRules().length, 'at least one .rail-count rule').toBeGreaterThanOrEqual(1);
    for (const rule of countRules()) {
      const insets = declarations(rule)
        .map(([name]) => name)
        .filter((name) => name === 'inset' || name.startsWith('inset-'));
      expect(insets, `inset properties in ${rule.selector}`).toEqual([]);
    }
  });
});

// C4 plan section 9 (the styles.css row) replaces C3's interim row grid (C3 plan 4.9). What is removed: the base and the
// three query templates (2fr, the 76px head minimum, the queries at 1095 and 985, the speed drop at 800), the "exactly three
// queries" list, the two "hides its own column" cases and the 76px head case. What stays: --name-min: 98px on a playlist
// member (its selector is now .group-members .job: C4 plan 4.6 removes .group ul .job), and main's 8px padding at 800px.
// C4's own checks of the new grid, the queries and the width budget are in rowSources.test.ts.
describe('styles.css (beyond 6.8: 4.9): what C4 keeps of the interim row grid', () => {
  it('narrows main at (max-width: 800px), the one rule of C3\'s 800px query that C4 keeps', () => {
    const blocks = mediaBlocks(css());
    const at = (query: string): string => blocks.find((block) => block.query === query)?.body ?? '';
    expect(at('(max-width: 800px)')).toContain('main { padding-inline: 8px; }');
  });

  it('sets --name-min: 98px on a playlist member (.group-members .job) and nowhere else', () => {
    // A declaration of the variable, not a var() that reads it.
    const holders = rules(css()).filter((rule) => /(^|;)\s*--name-min\s*:/.test(rule.body));
    expect(holders.map((rule) => rule.selector)).toEqual(['.group-members .job']);
    expect(holders[0]?.body).toMatch(/--name-min: 98px(;|$)/);
  });
});

describe('components/SettingsDialog.tsx (beyond 6.8: 4.7): every heading, the mount effect', () => {
  const source = (): string => code(SRC + 'components/SettingsDialog.tsx');

  /** The opening tag that holds `anchor`, from its `<` to its `>`. The headings have no arrow function in their attributes. */
  const tagWith = (anchor: string): string => {
    const text = source();
    const at = text.indexOf(anchor);
    expect(at, `${anchor} is in SettingsDialog.tsx`).toBeGreaterThan(-1);
    return text.slice(text.lastIndexOf('<', at), text.indexOf('>', at) + 1);
  };

  it.each(['appearance', 'downloads', 'browser', 'tools'])('the %s heading is an h3 with data-section and tabIndex={-1}', (section) => {
    const tag = tagWith(`data-section="${section}"`);
    expect(tag.startsWith('<h3')).toBe(true);
    expect(tag).toContain('tabIndex={-1}');
  });

  it('has a heading for every settings section', () => {
    for (const section of SETTINGS_SECTIONS) expect(source()).toContain(`data-section="${section}"`);
  });

  it('has exactly four h3 headings with data-section and four with tabIndex={-1}', () => {
    expect(source().match(/<h3\b[^>]*\bdata-section=/g) ?? []).toHaveLength(4);
    expect(source().match(/<h3\b[^>]*\btabIndex=\{-1\}/g) ?? []).toHaveLength(4);
  });

  it('takes initialSection as an optional prop that may be null', () => {
    expect(propNames(SRC + 'components/SettingsDialog.tsx').sort()).toEqual(['inert', 'initialSection', 'motion', 'onClose', 'onNotice', 'onPendingSave', 'onPreviewLanguage', 'onSaved', 'pendingSave', 'schedule', 'settings', 'studio', 'updates']);
    expect(source()).toMatch(/initialSection\?\s*:\s*SettingsSection\s*\|\s*null/);
  });

  it('looks the heading up by data-section inside the dialog, then scrolls it to the start and focuses it without scrolling again', () => {
    const text = source();
    expect(text).toMatch(/\[data-section=/);
    const scroll = text.search(/scrollIntoView\(\s*\{\s*block:\s*'start'\s*\}\s*\)/);
    const focus = text.search(/focus\(\s*\{\s*preventScroll:\s*true\s*\}\s*\)/);
    expect(scroll, "scrollIntoView({ block: 'start' })").toBeGreaterThan(-1);
    expect(focus, 'focus({ preventScroll: true })').toBeGreaterThan(-1);
    expect(focus).toBeGreaterThan(scroll);
  });

  it('never scrolls smoothly, so nothing moves under reduced motion either', () => {
    expect(source()).not.toMatch(/smooth/i);
  });
});

describe('components/Rail.tsx (beyond 6.8: 4.2)', () => {
  it.each([
    'S.railLabel',
    'S.filterGroup',
    'S.railCount(',
    'rail-count-',
    'name="gear"',
    'rail-settings',
    'rail-item',
    'rail-label',
    'rail-count',
    'LogoMark',
    'S.appName',
    'role="group"',
    '<bdi dir="ltr">',
  ])('contains %s', (needle) => {
    expect(code(SRC + 'components/Rail.tsx')).toContain(needle);
  });

  it('keeps filter selection separate from the top controls and Settings', () => {
    expect(propNames(SRC + 'components/Rail.tsx').sort()).toEqual(['children', 'inert', 'onOpenSettings', 'settingsDisabled', 'updateAvailable']);
    expect(code(SRC + 'components/Rail.tsx')).toContain('QueueFilters({ children, filter, counts, onFilter }: FilterProps)');
  });

  it('hides the visible count badge from assistive technology (section 7) and gives the exact count as a sr-only description', () => {
    const text = code(SRC + 'components/Rail.tsx');
    const badge = /<span\b[^>]*className="[^"]*\brail-count\b[^"]*"[^>]*>/.exec(text);
    expect(badge, 'a <span> with the class rail-count').not.toBeNull();
    expect(badge?.[0]).toContain('aria-hidden="true"');
    const description = /<span\b[^>]*className="sr-only"[^>]*>/.exec(text);
    expect(description, 'a <span> with the class sr-only').not.toBeNull();
    expect(description?.[0]).toMatch(/id=\{`rail-count-\$\{/);
  });

  it('points each filter button at its own description, rail-count-<filter>', () => {
    expect(code(SRC + 'components/Rail.tsx')).toMatch(/aria-describedby=\{`rail-count-\$\{/);
  });
});

describe('components/Banners.tsx (beyond 6.8: 4.5)', () => {
  const source = (): string => code(SRC + 'components/Banners.tsx');

  it.each(['tone-', 'banner-icon', 'size={18}', 'dir="auto"', 'S.close', 'icon-btn', 'S.retry', 'S.theyAreGone', 'retryEngines', 'confirmStraysGone', 'pending'])('contains %s', (needle) => {
    expect(source()).toContain(needle);
  });

  it('takes a separate settings lock alongside banner state and callbacks', () => {
    expect(propNames(SRC + 'components/Banners.tsx').sort()).toEqual(['banners', 'message', 'onAction', 'onCloseMessage', 'onOpenSettings', 'pending', 'settingsDisabled']);
  });

  it('shows the transient message only when it is truthy, and draws nothing without banners and message', () => {
    expect(source()).toContain('return null');
    expect(source()).toMatch(/!message\b/);
    expect(source()).toMatch(/\bmessage\s*(&&|\?)/);
  });

  it('does not disable the Open settings button by pending, and does not send it through onAction', () => {
    const text = source();
    const at = text.indexOf('S.openSettings');
    const start = text.lastIndexOf('<button', at);
    expect(start, 'a <button before S.openSettings').toBeGreaterThan(-1);
    const button = text.slice(start, at);
    expect(button).toContain('disabled={settingsDisabled}');
    expect(button).not.toContain('pending');
    expect(button).not.toContain('onAction');
    expect(button).toContain('onOpenSettings(');
  });

  it('disables the action button while an action is pending', () => {
    expect(source()).toMatch(/disabled=\{\s*pending\s*!==\s*null\s*\}/);
  });
});

describe('components/Omnibox.tsx (beyond 6.8: 4.4)', () => {
  const source = (): string => code(SRC + 'components/Omnibox.tsx');

  it.each(['<kbd', 'Ctrl+K</kbd>', "window.addEventListener('keydown'", "window.removeEventListener('keydown'", 'defaultPrevented', 'preventDefault()', '.select()', '.focus()', 'autoFocus', 'className="error"'])('contains %s', (needle) => {
    expect(source()).toContain(needle);
  });

  it('takes the App-owned draft, probe callbacks and separate single and batch inspection state', () => {
    expect(propNames(SRC + 'components/Omnibox.tsx').sort()).toEqual([
      'commands', 'defaultQuality', 'draft', 'held', 'inspectQueue', 'inspection', 'onProbeEnd', 'onProbeStart', 'onProbed',
      'onRequestDone', 'onReveal', 'onReview', 'onSearch', 'pasteIssue', 'request', 'resumeReview', 'reviewRevision', 'setDraft',
      'shortcutEnabled', 'single', 'snapshot', 'stopCheck', 'uncertainUrl',
    ]);
    expect(code(SRC + 'App.tsx')).toMatch(/<Omnibox\b[^>]*draft=\{draft\}[^>]*setDraft=\{setDraft\}/);
  });

  it('hides the key hint from the accessible name: the kbd is aria-hidden', () => {
    expect(source()).toMatch(/<kbd\s+aria-hidden="true"/);
  });

  it('checks shortcutEnabled, defaultPrevented and isFocusLinkKey together, and calls preventDefault after them', () => {
    const text = source();
    const call = text.indexOf('isFocusLinkKey(');
    expect(call, 'a call of isFocusLinkKey(').toBeGreaterThan(-1);
    // The three conditions sit right around the call (before it in an `if (a && b && c)` or an early return, after it
    // when the call comes first). The window stops short of the effect's dependency array.
    const around = text.slice(Math.max(0, call - 160), call + 90);
    expect(around).toContain('shortcutEnabled');
    expect(around).toContain('defaultPrevented');
    // The submit handler's own preventDefault() sits elsewhere in the file; this one is the shortcut's, right after the call.
    expect(text.slice(call, call + 140), 'preventDefault() right after the conditions').toContain('preventDefault()');
  });});

describe('components/JobList.tsx (beyond 6.8: 4.6)', () => {
  const source = (): string => code(SRC + 'components/JobList.tsx');

  it.each(['useContext', 'empty-filter', 'className="ghost"', '<p>{S.emptyHint}</p>', ': S.emptyFilter}</p>'])('contains %s', (needle) => {
    expect(source()).toContain(needle);
  });

  it('tests the no-downloads state before the no-match state, so 0 jobs with a filter shows the ghost lanes', () => {
    const text = source();
    expect(text.indexOf('S.emptyTitle')).toBeGreaterThan(-1);
    expect(text.indexOf('S.emptyFilter')).toBeGreaterThan(text.indexOf('S.emptyTitle'));
    // Today's two conditions stay: jobs.length === 0 first (11: "0 jobs and a filter other than All"), then the no-match test.
    // C4 plan 4.1: the no-match test becomes items.length === 0 (the loop is replaced by listItems), so rows.length is now items.length.
    expect(text.indexOf('jobs.length === 0'), 'jobs.length === 0').toBeGreaterThan(-1);
    expect(text.indexOf('items.length === 0'), 'items.length === 0').toBeGreaterThan(text.indexOf('jobs.length === 0'));
    expect(text.indexOf('S.emptyTitle')).toBeLessThan(text.indexOf('items.length === 0'));
  });

  it('draws the Show all button only when the context gives a function', () => {
    expect(source()).toMatch(/\bshowAll\s*(?:!==\s*null\s*)?(?:&&|\?)[^;]{0,60}<button/);
  });

  it('reads ShowAllContext with useContext', () => {
    expect(source()).toMatch(/useContext\(\s*ShowAllContext\s*\)/);
  });
});

describe('components/showAllContext.ts (beyond 6.8: 4.6)', () => {
  it('exports ShowAllContext, a context of a function or null, null outside App', () => {
    const source = code(SRC + 'components/showAllContext.ts');
    expect(source).toMatch(/export\s+const\s+ShowAllContext\s*=\s*createContext<.*\|\s*null>\(\s*null\s*\)/);
  });
});

describe('components/SummaryStrip.tsx (beyond 6.8: 4.3)', () => {
  it.each(['S.summaryTitle', 'S.summaryHints', 'S.summary[', '<dl', '<dt', '<dd', 'className="strip"', 'sr-only', '<bdi dir="ltr">'])('contains %s', (needle) => {
    expect(code(SRC + 'components/SummaryStrip.tsx')).toContain(needle);
  });

  it('receives global summary and the scene lifecycle inputs', () => {
    expect(propNames(SRC + 'components/SummaryStrip.tsx')).toEqual(['summary', 'view', 'reduced', 'modal', 'insights']);
  });
});

describe('App.tsx (beyond 6.8: 4.1, 4.4 and section 5)', () => {
  const source = (): string => code(SRC + 'App.tsx');

  it('uses the tools section from the rail only for available updates and from the banner through sectionForOpens, never through runBannerAction', () => {
    expect(source()).toContain("onOpenSettings={() => requestSettings(updates.available ? 'tools' : null)}");
    expect(source()).toContain('onOpenSettings={(opens) => requestSettings(sectionForOpens(opens))}');
    expect(source()).toContain('const settingsDisabled = saveLocked || docked || dock.moving;');
    expect(source()).toContain('if (!settingsDisabled) setSettingsAt({ section });');
  });

  it('closes the dialog with setSettingsAt(null) and hands the section to it as initialSection', () => {
    expect(source()).toMatch(/onClose=\{\(\)\s*=>\s*setSettingsAt\(null\)\s*\}/);
    expect(source()).toMatch(/initialSection=\{\s*settingsAt\.section\s*\}/);
  });

  it('renders the dialog only while settingsAt is set', () => {
    expect(source()).toMatch(/settingsAt\s*(?:!==\s*null\s*)?&&\s*\(?\s*<SettingsDialog/);
  });

  it('turns Ctrl+L off while the Add dialog or Settings is open', () => {
    expect(source()).toContain('dialogOpen = settingsAt !== null || adding !== null || batch.visible');
    expect(source()).toContain('shortcutEnabled={!dialogOpen && !docked && !dock.moving}');
  });

  it('wraps the list in ShowAllContext with the memoised showAll, which sets the filter to all and focuses the first rail item', () => {
    expect(source()).toMatch(/<ShowAllContext(?:\.Provider)?\s+value=\{\s*showAll\s*\}/);
    expect(source()).toMatch(/const\s+showAll\s*=\s*useCallback\(/);
    expect(source()).toContain("setFilter('all')");
    expect(source()).toContain("'.rail-filters .rail-item'");
  });

  it('listens for visibilitychange on the document and removes the listener in the cleanup', () => {
    expect(source()).toMatch(/document\.addEventListener\(\s*'visibilitychange'/);
    expect(source()).toMatch(/document\.removeEventListener\(\s*'visibilitychange'/);
    expect(source()).toMatch(/isDocumentHidden\(\s*document\.visibilityState\s*\)/);
  });

  it('sets data-hidden on the root element, not on a component', () => {
    expect(source()).toMatch(/document\.documentElement[\s\S]{0,200}data-hidden|data-hidden[\s\S]{0,200}document\.documentElement/);
  });

  it('draws Rail, SummaryStrip, Banners and the one field, and no filter bar of its own', () => {
    for (const element of ['<Rail', '<SummaryStrip', '<Banners', '<Omnibox']) expect(source(), element).toContain(element);
    expect(source()).not.toContain('FILTERS');
  });

  it('keeps main as the list\'s only scroll container, inside the frame, after the strip', () => {
    const text = source();
    const rail = text.indexOf('<Rail');
    const bar = text.indexOf('<Omnibox');
    const strip = text.indexOf('<SummaryStrip');
    const banners = text.indexOf('<Banners');
    const main = text.indexOf('<main');
    expect([rail, bar, strip, banners, main].every((i) => i > -1)).toBe(true);
    expect(rail).toBeLessThan(strip);
    expect(strip).toBeLessThan(bar);
    expect(bar).toBeLessThan(text.indexOf('<QueueFilters'));
    expect(text.indexOf('<QueueFilters')).toBeLessThan(banners);
    expect(banners).toBeLessThan(main);
  });
});

describe('src/renderer/src/frame.ts and format.ts (beyond 6.8: section 3, imports)', () => {
  const frame = (): string => code(SRC + 'frame.ts');

  /** [specifier text, module] of every import in a source. */
  const imports = (source: string): Array<[string, string]> => [...source.matchAll(/\bimport\s+([^;]*?)\s+from\s+'([^']+)'/g)].map((m) => [m[1] ?? '', m[2] ?? '']);

  it('imports types only into frame.ts', () => {
    const found = imports(frame());
    expect(found.length).toBeGreaterThan(0);
    for (const [specifier, from] of found) expect(specifier.startsWith('type '), `${from}: ${specifier}`).toBe(true);
  });

  it('imports into frame.ts from exactly ./format, ./banners, ./model/icons and ./model/settingsSection', () => {
    expect(imports(frame()).map(([, from]) => from).sort()).toEqual(['./banners', './format', './model/icons', './model/settingsSection']);
  });

  it('uses no DOM global and no React in frame.ts', () => {
    expect(frame()).not.toMatch(/\b(?:window|document|navigator|KeyboardEvent|HTMLElement)\b/);
    expect(frame()).not.toMatch(/\breact\b/i);
  });

  it('makes sectionForOpens a switch with no default, so a new BannerOpens value fails the typecheck until it gets a section', () => {
    const text = frame();
    const at = text.indexOf('function sectionForOpens');
    expect(at, 'function sectionForOpens is in frame.ts').toBeGreaterThan(-1);
    const open = text.indexOf('{', at);
    const body = text.slice(open, matchBrace(text, open) + 1);
    expect(body).toMatch(/\bswitch\s*\(/);
    expect(body).not.toMatch(/\bdefault\b/);
  });

  it('adds only the Summary type import to format.ts, from ./model/summary', () => {
    expect(code(SRC + 'format.ts')).toContain("import type { Summary } from './model/summary'");
  });
});

describe('the new components (beyond 6.8: section 3, no return-type annotation)', () => {
  it.each(['Rail', 'SummaryStrip', 'Banners', 'LogoMark'])('%s is exported as a function with no return-type annotation', (name) => {
    const source = code(`${SRC}components/${name}.tsx`);
    expect(source).toMatch(new RegExp(`export function ${name}\\s*\\(`));
    expect(source).not.toMatch(new RegExp(`export function ${name}\\s*\\([^)]*\\)\\s*:`));
    expect(source).not.toContain('JSX.Element');
  });
});

describe('e2e (beyond 6.8: section 8)', () => {
  /** Every script under e2e/, as a path below the repository root. */
  const scripts = (): string[] =>
    (readdirSync(fileURLToPath(new URL(ROOT + 'e2e/', import.meta.url)), { recursive: true }) as string[])
      .map((name) => name.replace(/\\/g, '/'))
      .filter((name) => /\.(mjs|cjs|js|ts)$/.test(name))
      .map((name) => `e2e/${name}`);

  it('finds the e2e scripts, so the check below is not empty', () => {
    expect(scripts()).toContain('e2e/real/lib.mjs');
  });

  it('has the old Settings selector in no e2e script', () => {
    const offenders = scripts().filter((file) => read(file).includes('header.urlbar button[aria-label'));
    expect(offenders).toEqual([]);
  });

  it('still reaches header.urlbar and .dialog, the hooks the rest of the plan leaves alone', () => {
    const lib = read('e2e/real/lib.mjs');
    expect(lib).toContain('header.urlbar');
    expect(lib).toContain('.dialog');
  });
});

describe('the old filter bar is gone from the renderer sources (section 9 gate, as text)', () => {
  /** Every file below src/renderer/src/ that is code or style, as a path below the repository root. */
  const files = (): string[] =>
    (readdirSync(fileURLToPath(new URL(ROOT + SRC, import.meta.url)), { recursive: true }) as string[])
      .map((name) => name.replace(/\\/g, '/'))
      .filter((name) => /\.(tsx?|css)$/.test(name))
      .map((name) => SRC + name);

  it('finds the renderer sources, so the checks below are not empty', () => {
    expect(files()).toEqual(expect.arrayContaining([SRC + 'App.tsx', SRC + 'styles.css', SRC + 'frame.ts', SRC + 'components/Rail.tsx']));
  });

  it('names showSettings and className="filters" in no renderer file', () => {
    expect(files().filter((file) => /showSettings|className="filters"/.test(read(file)))).toEqual([]);
  });

  it('names is-zero in no renderer file', () => {
    expect(files().filter((file) => read(file).includes('is-zero'))).toEqual([]);
  });
});
