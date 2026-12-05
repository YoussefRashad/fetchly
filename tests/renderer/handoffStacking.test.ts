// A3b-B1 (A3b review, BLOCKING; plan 4.5 row 7): a browser hand-off that arrives while Settings is open "opens above it". The model
// already answers `open` for that state (tests/renderer/handoffModel.test.ts); what the user SEES is the composition's: App renders
// the add dialog and Settings, both as a `.backdrop` that is `position: fixed` with no z-index, so the one rendered later paints on
// top. Today App renders Settings last, so Settings covers the hand-off dialog while the extension is told `opened`.
//
// The renderer specs run in a node environment with no DOM, so this spec reads the sources (App.tsx, the two dialogs, styles.css)
// and decides the paint order from them, with the helper below. Its own cases (at the end) feed it small synthetic sources, so a green
// run on the real files means the helper is able to say red.
//
// TEST CONTRACT. The form the implementer MUST meet is RENDER ORDER, not an explicit z-index:
//   1. src/renderer/src/App.tsx renders `<AddDialog` and `<SettingsDialog` once each, as siblings of one parent (no element opened or
//      closed between their tags), with the `<AddDialog` element AFTER the `<SettingsDialog` element in the source.
//   2. The root element of AddDialog.tsx and of SettingsDialog.tsx stays `<div className="backdrop" ...>` with that exact static class
//      string, so nothing but the order separates them.
//   3. src/renderer/src/styles.css styles backdrops through exactly one rule, `.backdrop`, which is `position: fixed` (a z-index in
//      that one rule is allowed: both dialogs share it). No other rule names `backdrop`, and no rule whose selector is anything but
//      plain class names sets a z-index (so no attribute, tag or universal selector can single a dialog out).
//   Why not "an explicit stacking rule for the hand-off backdrop": that needs a new class on the hand-off dialog's root and a rule for
//   it, and the class name cannot be known from here; accepting any rule would let a rule that does not apply pass. With no z-index
//   on either backdrop the source order is the whole truth, and it can be read exactly.
//   The own add dialog (a pasted link) also paints above Settings after this; it cannot be open together with Settings, because its
//   backdrop covers the bar that opens Settings.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', '..', 'src', 'renderer', 'src');
const read = (rel: string): string => readFileSync(join(SRC, rel), 'utf8').replace(/\r\n/gu, '\n');

/** The source without comments, so a word in a comment is not read as markup or as a rule. */
const withoutComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^[ \t]*\/\/.*$/gmu, '');

const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;

interface Sources {
  app: string;
  add: string;
  settings: string;
  css: string;
}

/** What keeps the hand-off dialog from painting above Settings, from the sources alone; an empty list means it paints above. */
function stackingProblems(sources: Sources): string[] {
  const problems: string[] = [];
  const app = withoutComments(sources.app);
  const css = withoutComments(sources.css);

  // 1. The order in which App renders the two dialogs.
  const adds = count(app, /<AddDialog\b/gu);
  const settings = count(app, /<SettingsDialog\b/gu);
  if (adds !== 1) problems.push(`App.tsx must render <AddDialog exactly once, it renders it ${adds} times`);
  if (settings !== 1) problems.push(`App.tsx must render <SettingsDialog exactly once, it renders it ${settings} times`);
  if (adds === 1 && settings === 1) {
    const at = app.search(/<AddDialog\b/u);
    const sat = app.search(/<SettingsDialog\b/u);
    if (at < sat) problems.push('Settings is rendered after the hand-off dialog, so it paints over it: render <AddDialog after <SettingsDialog');
    const between = app.slice(Math.min(at, sat), Math.max(at, sat));
    if (/<\/|<[a-z>]/u.test(between)) problems.push('the two dialogs must be siblings of one parent, with no element opened or closed between their tags');
  }

  // 2. Both roots are the same static `backdrop` element.
  const roots: [string, string][] = [
    ['AddDialog.tsx', sources.add],
    ['SettingsDialog.tsx', sources.settings],
  ];
  for (const [name, src] of roots) {
    if (count(withoutComments(src), /return \(\s*<div className="backdrop"\s/gu) !== 1) {
      problems.push(`${name} must return a root <div className="backdrop" ...> with exactly that static class string`);
    }
  }

  // 3. The stylesheet: one fixed `.backdrop` rule, and no z-index a dialog could be singled out by.
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map((m) => ({ selector: (m[1] ?? '').trim(), body: m[2] ?? '' }));
  const named = rules.filter((r) => r.selector.includes('backdrop'));
  const only = named[0];
  if (named.length !== 1 || only === undefined || only.selector !== '.backdrop') {
    problems.push('styles.css must style backdrops through one `.backdrop` rule and no other rule that names backdrop (an explicit stacking class is not what this spec accepts)');
  } else if (!/position:\s*fixed/u.test(only.body)) {
    problems.push('.backdrop must be position: fixed');
  }
  for (const r of rules) {
    if (!r.body.includes('z-index') || r.selector === '.backdrop') continue;
    // One named exception: the C4 lane bracket, `.group-members::before`, generated content inside the playlist body,
    // which `.jobs { isolation: isolate }` keeps inside the list (Lanes merge review N1: a general pseudo-element pass
    // would let `.app::after` cover both dialogs).
    const plainClasses = r.selector.split(',').every((part) => /^\.[A-Za-z_][\w-]*$/u.test(part.trim()) || part.trim() === '.group-members::before');
    if (!plainClasses) problems.push(`a z-index on \`${r.selector}\` could reach a dialog backdrop`);
  }
  return problems;
}

describe('the hand-off dialog opens above Settings (A3b-B1, plan 4.5 row 7)', () => {
  it('App renders the hand-off dialog after Settings, and both are one fixed .backdrop with no rule to separate them: the later one paints on top', () => {
    const problems = stackingProblems({
      app: read('App.tsx'),
      add: read(join('components', 'AddDialog.tsx')),
      settings: read(join('components', 'SettingsDialog.tsx')),
      css: read('styles.css'),
    });
    expect(problems).toEqual([]);
  });

  it('the one place App renders a hand-off dialog is the AddDialog that carries its handoffId (so the order above is the hand-off dialog\'s)', () => {
    const app = withoutComments(read('App.tsx'));
    const tag = /<AddDialog\b[\s\S]*?\/>/u.exec(app)?.[0] ?? '';
    expect(tag).toContain('handoffId={adding.handoffId}');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// The helper itself: each case is a small synthetic source, so the real-file case above can only be green when the helper can say red.
describe('stackingProblems (the helper of this spec)', () => {
  const TAGS = {
    add: '{adding && (\n  <AddDialog\n    // a comment inside the tag, with <SettingsDialog in it\n    key="a"\n    handoffId={adding.handoffId}\n  />\n)}',
    settings: '{showSettings && <SettingsDialog settings={settings} onClose={() => setShowSettings(false)} />}',
  };
  const appOf = (...order: (keyof typeof TAGS)[]): string => `<div className="app">\n<main />\n${order.map((k) => TAGS[k]).join('\n')}\n</div>`;
  const rootOf = (cls: string): string => `export function X() {\n  return (\n    <div className="${cls}" role="dialog">\n      <div className="dialog" />\n    </div>\n  );\n}`;
  const CSS = '.backdrop {\n  position: fixed;\n  inset: 0;\n}\n.dialog {\n  padding: 1px;\n}\n';
  const GOOD: Sources = { app: appOf('settings', 'add'), add: rootOf('backdrop'), settings: rootOf('backdrop'), css: CSS };

  it('accepts Settings rendered first and the hand-off dialog after it', () => {
    expect(stackingProblems(GOOD)).toEqual([]);
  });

  it('refuses the hand-off dialog rendered before Settings (today\'s App), and a word in a comment does not change that', () => {
    const problems = stackingProblems({ ...GOOD, app: appOf('add', 'settings') });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/paints over/u);
  });

  it('refuses a wrapper between the two (a wrapper could make its own stacking context)', () => {
    const app = `<div className="app">\n${TAGS.settings}\n<div className="wrap">\n${TAGS.add}\n</div>\n</div>`;
    expect(stackingProblems({ ...GOOD, app }).join('\n')).toMatch(/siblings/u);
  });

  it('refuses a dialog rendered twice, or not at all', () => {
    expect(stackingProblems({ ...GOOD, app: appOf('settings', 'add', 'settings') }).join('\n')).toMatch(/SettingsDialog exactly once/u);
    expect(stackingProblems({ ...GOOD, app: appOf('settings') }).join('\n')).toMatch(/AddDialog exactly once/u);
  });

  it('refuses a root whose class is not exactly backdrop, in either dialog', () => {
    expect(stackingProblems({ ...GOOD, add: rootOf('backdrop handoff') }).join('\n')).toMatch(/AddDialog\.tsx must return/u);
    expect(stackingProblems({ ...GOOD, settings: rootOf('backdrop settings') }).join('\n')).toMatch(/SettingsDialog\.tsx must return/u);
  });

  it('refuses an explicit stacking class for one backdrop (not the form this spec accepts), and any other rule that names backdrop', () => {
    expect(stackingProblems({ ...GOOD, css: `${CSS}.backdrop.handoff {\n  z-index: 10;\n}\n` }).join('\n')).toMatch(/one `\.backdrop` rule/u);
    expect(stackingProblems({ ...GOOD, css: `${CSS}[dir='rtl'] .backdrop {\n  inset: 0;\n}\n` }).join('\n')).toMatch(/one `\.backdrop` rule/u);
  });

  it('refuses a backdrop rule that is not fixed, and a stylesheet with no backdrop rule', () => {
    expect(stackingProblems({ ...GOOD, css: '.backdrop {\n  inset: 0;\n}\n' }).join('\n')).toMatch(/position: fixed/u);
    expect(stackingProblems({ ...GOOD, css: '.dialog {\n  padding: 1px;\n}\n' }).join('\n')).toMatch(/one `\.backdrop` rule/u);
  });

  it('refuses a z-index that a selector other than plain class names could aim at a dialog', () => {
    for (const selector of ['div[role="dialog"]', '[aria-modal="true"]', '*', 'div', '.app > :last-child', '.a, [role="dialog"]']) {
      expect(stackingProblems({ ...GOOD, css: `${CSS}${selector} {\n  z-index: 5;\n}\n` }).join('\n'), selector).toMatch(/could reach a dialog backdrop/u);
    }
  });

  it('accepts a z-index on an unrelated class, and one on the shared .backdrop rule (both dialogs get it)', () => {
    expect(stackingProblems({ ...GOOD, css: `${CSS}.toast {\n  z-index: 5;\n}\n` })).toEqual([]);
    expect(stackingProblems({ ...GOOD, css: '.backdrop {\n  position: fixed;\n  z-index: 5;\n}\n' })).toEqual([]);
  });

  it('accepts a z-index on .group-members::before only, and refuses one on any other pseudo-element', () => {
    expect(stackingProblems({ ...GOOD, css: `${CSS}.group-members::before {\n  z-index: 1;\n}\n` })).toEqual([]);
    for (const selector of ['.app::after', '.list::before', 'div::before', '.group-members::after', '.group-members::marker']) {
      expect(stackingProblems({ ...GOOD, css: `${CSS}${selector} {\n  z-index: 1;\n}\n` }).join('\n'), selector).toMatch(/could reach a dialog backdrop/u);
    }
  });

  it('reads a CSS comment as nothing: a commented-out rule is not a rule', () => {
    expect(stackingProblems({ ...GOOD, css: `${CSS}/* .backdrop.handoff { z-index: 10; } */\n` })).toEqual([]);
  });
});
