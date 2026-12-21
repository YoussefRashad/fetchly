import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { SETTINGS_SECTIONS } from '../../src/renderer/src/model/settingsSection';
import { EN } from '../../src/renderer/src/strings';
import { AR } from '../../src/renderer/src/strings.ar';

const SRC = new URL('../../src/renderer/src/', import.meta.url);
const read = (relative: string): string => {
  const file = fileURLToPath(new URL(relative, SRC));
  expect(existsSync(file), relative + ' exists').toBe(true);
  return readFileSync(file, 'utf8');
};

// Same normalization as shellSources.test.ts and rowSources.test.ts.
const stripJs = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const stripCss = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '');
const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();
const code = (relative: string): string => squash(stripJs(read(relative)));
const css = (): string => squash(stripCss(read('styles.css')));

function parsed(relative: string): ts.SourceFile {
  return ts.createSourceFile(relative, code(relative), ts.ScriptTarget.Latest, true);
}

function nodes<T extends ts.Node>(root: ts.Node, matches: (node: ts.Node) => node is T): T[] {
  const found: T[] = [];
  function visit(node: ts.Node): void {
    if (matches(node)) found.push(node);
    ts.forEachChild(node, visit);
  }
  visit(root);
  return found;
}

function component(file: ts.SourceFile, name: string): ts.FunctionDeclaration {
  const fn = file.statements.filter(ts.isFunctionDeclaration).find((decl) => decl.name?.text === name);
  expect(fn, name + ' function').toBeDefined();
  return fn!;
}

const calls = (root: ts.Node, name: string): ts.CallExpression[] =>
  nodes(root, ts.isCallExpression).filter(({ expression }) =>
    (ts.isPropertyAccessExpression(expression) ? expression.name : expression).getText() === name);

// Resolve locally named fallback lists and effect callbacks as well as inline ones.
function definition(file: ts.SourceFile, expr?: ts.Node): ts.Node | undefined {
  if (!expr) return undefined;
  if (ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr) || ts.isParenthesizedExpression(expr)) return definition(file, expr.expression);
  if (!ts.isIdentifier(expr)) return expr;
  const variable = nodes(file, ts.isVariableDeclaration).find((v) => v.name.getText() === expr.text);
  return variable?.initializer ?? nodes(file, ts.isFunctionDeclaration).find((fn) => fn.name?.text === expr.text);
}

const isTag = (node: ts.Node): node is ts.JsxOpeningElement | ts.JsxSelfClosingElement =>
  ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node);
const tags = (root: ts.Node, name: string) => nodes(root, isTag).filter((tag) => tag.tagName.getText() === name);
type Tag = ReturnType<typeof tags>[number];

function attribute(tag: Tag | undefined, name: string): string | undefined {
  const prop = tag?.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name);
  if (!prop || !ts.isJsxAttribute(prop) || !prop.initializer) return undefined;
  return ts.isStringLiteral(prop.initializer) ? prop.initializer.text : prop.initializer.getText().replace(/\s+/g, '');
}

function divEnd(text: string, opening: number): number {
  let depth = 0;
  for (const tag of text.slice(opening).matchAll(/<div\b|<\/div\s*>/g)) {
    depth += tag[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return opening + tag.index + tag[0].length;
  }
  throw new Error('dialog-body needs a closing div');
}

const settingsFile = 'components/SettingsDialog.tsx';
const hookFile = 'components/useDialogFocus.ts';
const dialogs = [
  { name: 'SettingsDialog', panel: 'dialog drawer', close: 'onClose', fallbacks: ['nav.rail .rail-settings'] },
  { name: 'AddDialog', panel: 'dialog sheet', close: 'close', fallbacks: ['.dialog.drawer h2', 'header.urlbar input'] },
];

describe.each(dialogs)('$name', ({ name, panel, close, fallbacks }) => {
  const path = 'components/' + name + '.tsx';

  it('keeps the dialog root and places the error and actions outside the scrolling body (6.3.1)', () => {
    const file = parsed(path);
    const dialog = component(file, name);
    const roots = [...file.text.matchAll(/return \(\s*(<div className="backdrop")\s/g)];
    expect(roots).toHaveLength(1);
    const root = tags(dialog, 'div').find((tag) => tag.getStart() === file.text.indexOf('<div', roots[0]!.index));
    expect(attribute(root, 'tabIndex')).toBe('{-1}');
    expect(attribute(root, 'ref')).toBeDefined();
    expect(attribute(root, 'onKeyDown')).toBeDefined();
    if (name === 'SettingsDialog') expect(attribute(root, 'inert')).toBe('{inert}');

    const panelTag = tags(root!.parent, 'div').find((tag) => attribute(tag, 'className') === panel);
    expect(panelTag, panel).toBeDefined();
    const content = panelTag!.parent;
    expect(tags(content, 'h2').some((tag) => attribute(tag, 'tabIndex') === '{-1}')).toBe(true);
    const body = tags(content, 'div').find((tag) => attribute(tag, 'className') === 'dialog-body');
    expect(body, 'dialog-body').toBeDefined();
    const end = divEnd(file.text, body!.getStart());
    for (const cls of ['dialog-actions', 'error']) {
      const matches = nodes(content, isTag).filter((tag) => attribute(tag, 'className') === cls);
      expect(matches.length, cls).toBeGreaterThan(0);
      for (const tag of matches) expect(tag.getStart(), cls).toBeGreaterThanOrEqual(end);
    }
  });

  it('installs focus handling with the close callback and ordered fallbacks before its first effect (6.3.4)', () => {
    const file = parsed(path);
    const dialog = component(file, name);
    const hooks = calls(dialog, 'useDialogFocus');
    expect(hooks).toHaveLength(1);
    const hook = hooks[0]!;
    expect(hook.arguments[1]?.getText()).toBe(close);
    const list = definition(file, hook.arguments[2]);
    expect(list && nodes(list, ts.isStringLiteralLike).map((s) => s.text)).toEqual(fallbacks);
    const firstEffect = calls(dialog, 'useEffect')[0];
    expect(firstEffect, 'first dialog effect').toBeDefined();
    expect(hook.getStart()).toBeLessThan(firstEffect!.getStart());
  });
});

describe('SettingsDialog', () => {
  it('gives the four focusable section headings their icons in settings order (6.3.2)', () => {
    const headings = tags(parsed(settingsFile), 'h3');
    expect(headings.map((tag) => attribute(tag, 'data-section'))).toEqual([...SETTINGS_SECTIONS]);
    const icons = headings.map((tag) => {
      expect(attribute(tag, 'tabIndex')).toBe('{-1}');
      return tags(tag.parent, 'Icon').map((icon) => attribute(icon, 'name'));
    });
    expect(icons).toEqual([['palette'], ['download'], ['globe'], ['wrench']]);
  });

  it('places the port field between the browser heading and BrowserPanel, which has no heading (6.3.3)', () => {
    const file = parsed(settingsFile);
    expect(tags(component(file, 'BrowserPanel'), 'h3')).toHaveLength(0);
    const dialog = component(file, 'SettingsDialog');
    const heading = tags(dialog, 'h3').find((tag) => attribute(tag, 'data-section') === 'browser');
    const port = calls(dialog, 'set').find((call) => {
      const field = call.arguments[0];
      return field && ts.isStringLiteral(field) && field.text === 'serverPort';
    });
    const panel = tags(dialog, 'BrowserPanel')[0];
    expect(heading && port && panel, 'browser heading, serverPort field and BrowserPanel').toBeDefined();
    expect(port!.getStart()).toBeGreaterThan(heading!.getStart());
    expect(port!.getStart()).toBeLessThan(panel!.getStart());
  });

  it('formats paired-at times in the selected date locale (6.3.10)', () => {
    const text = code(settingsFile);
    expect(text).toMatch(/\.toLocaleString\s*\(\s*S\.dateLocale\s*\)/);
    expect(text).not.toMatch(/\.toLocaleString\s*\(\s*\)/);
  });
});

describe('useDialogFocus (6.3.5)', () => {
  it('reads the opener inside a lazy useState arrow initializer', () => {
    expect(calls(parsed(hookFile), 'useState').some(({ arguments: [init] }) =>
      init && ts.isArrowFunction(init) && /\bdocument\.activeElement\b/.test(init.body.getText()))).toBe(true);
  });

  it('uses one passive mount effect whose returned cleanup selects the return target', () => {
    const file = parsed(hookFile);
    expect(file.text).not.toMatch(/\buseLayoutEffect\b/);
    const effects = calls(file, 'useEffect');
    expect(effects).toHaveLength(1);
    const effect = effects[0]!;
    expect(effect.arguments[1]?.getText()).toMatch(/^\[\s*\]$/);
    const callback = definition(file, effect.arguments[0]);
    expect(callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback) || ts.isFunctionDeclaration(callback))).toBe(true);
    const body = (callback as ts.FunctionLikeDeclaration).body!;
    const returned = ts.isBlock(body) ? nodes(body, ts.isReturnStatement).map((r) => r.expression) : [body];
    expect(returned.some((expr) => {
      const cleanup = definition(file, expr);
      return cleanup && (ts.isArrowFunction(cleanup) || ts.isFunctionExpression(cleanup) || ts.isFunctionDeclaration(cleanup)) && calls(cleanup, 'pickReturnTarget').length > 0;
    }), 'returned cleanup calls pickReturnTarget').toBe(true);
  });

  it('prevents the default before closing or moving focus and checks return-target eligibility', () => {
    const file = parsed(hookFile);
    const event = calls(file, 'isCloseKey')[0]?.arguments[0];
    expect(event && ts.isPropertyAccessExpression(event) && event.name.text === 'nativeEvent').toBe(true);
    for (const [start, finish] of [['isCloseKey', 'onClose'], ['trapStep', 'focus']] as const) {
      const decision = calls(file, start)[0];
      expect(decision, start).toBeDefined();
      const action = calls(file, finish).find((call) => call.getStart() >= decision!.end);
      expect(action, finish + ' follows ' + start).toBeDefined();
      const prevented = calls(file, 'preventDefault').some((call) => call.getStart() >= decision!.end && call.end <= action!.getStart());
      expect(prevented, 'preventDefault before ' + finish).toBe(true);
    }
    const text = file.text;
    expect(text).toMatch(/\bquerySelectorAll\s*<\s*HTMLElement\s*>\s*\(\s*FOCUSABLE\s*\)/);
    expect(text).toMatch(/\.closest\s*\(\s*(['"])\[inert\]\1\s*\)/);
    expect(text).toMatch(/\.isConnected\b/);
  });
});

it('makes the rail and frame inert while either dialog is open and the drawer inert under Add (6.3.6)', () => {
  const file = parsed('App.tsx');
  expect(file.text).toMatch(/\bdialogOpen\s*=\s*settingsAt\s*!==\s*null\s*\|\|\s*adding\s*!==\s*null\b/);
  expect(attribute(tags(file, 'Rail')[0], 'inert')).toBe('{dialogOpen}');
  const frame = tags(file, 'div').find((tag) => attribute(tag, 'className') === 'frame');
  expect(attribute(frame, 'inert')).toBe('{dialogOpen}');
  const drawer = tags(file, 'SettingsDialog')[0];
  expect(attribute(drawer, 'inert')).toBe('{adding!==null}');
  const sheet = tags(file, 'AddDialog')[0];
  expect(sheet, 'AddDialog').toBeDefined();
  expect(drawer!.getStart()).toBeLessThan(sheet!.getStart());
});

it('forwards inert to nav.rail (6.3.7)', () => {
  const rail = tags(parsed('components/Rail.tsx'), 'nav').find((tag) => attribute(tag, 'className') === 'rail');
  expect(attribute(rail, 'inert')).toBe('{inert}');
});

it('shows one setup action and accessible progress without a tool list or technical details', () => {
  const file = parsed('components/InstallScreen.tsx');
  expect(attribute(tags(file, 'main')[0], 'className')).toBe('install');
  const card = nodes(file, isTag).find((tag) => attribute(tag, 'className') === 'install-card');
  expect(card, 'install-card').toBeDefined();
  const content = card!.parent;
  expect(tags(content, 'LogoMark').length).toBeGreaterThan(0);
  expect(tags(content, 'button')).toHaveLength(1);
  expect(tags(content, 'details')).toHaveLength(0);
  expect(tags(content, 'ul')).toHaveLength(0);
  expect(content.getText()).not.toMatch(/technicalDetails|installDetails|yt-dlp|ffmpeg|aria2c|GitHub/);
  const children = nodes(content, isTag);
  expect(children.some((tag) => attribute(tag, 'className') === 'pct')).toBe(true);
  const track = children.find((tag) => attribute(tag, 'className') === 'lane-track');
  expect(attribute(track, 'role')).toBe('progressbar');
  expect(attribute(track, 'aria-valuenow')).toMatch(/^\{installPercent\(/);
  expect(calls(content, 'installFill').length).toBeGreaterThan(0);
  expect(content.getText()).toMatch(/\bas CSSProperties\b/);
});

describe('dialog styles (6.3.9)', () => {
  const styles = css();
  const rules = [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1]!.trim().split(/\s*,\s*/), body: m[2]! }));
  it.each([
    ['.dialog.drawer', /inline-size\s*:\s*min\(\s*768px\s*,\s*100vw - 32px\s*\)/, /margin-inline-start\s*:\s*auto\b/],
    ['.dialog.sheet', /inline-size\s*:\s*min\(\s*560px\s*,\s*100vw - 56px\s*\)/, /margin-inline-start\s*:\s*auto\b/],
    ['.dialog-body', /overflow-y\s*:\s*auto\b/, /min-block-size\s*:\s*0\b/],
    ['.backdrop', /color-mix\(\s*in srgb\s*,\s*var\(\s*--chrome\s*\)/, /padding\s*:\s*0\b/],
  ] as const)('%s has the specified layout', (selector, first, second) => {
    expect(rules.some((r) => r.selectors.includes(selector) && first.test(r.body) && second.test(r.body))).toBe(true);
  });

  it('keeps stacking in document order, keeps the shared motion rule and leaves the scrim unanimated', () => {
    expect(styles).not.toMatch(/rgb\(\s*0 0 0\s*\/\s*45%\s*\)/);
    expect(styles.match(/\bisolation\b/g)).toHaveLength(1);
    expect(styles.match(/\bprefers-reduced-motion\b/g)).toHaveLength(1);
    for (const { selectors, body } of rules) {
      if (selectors.some((s) => /\.(?:dialog|drawer|sheet|backdrop)\b/.test(s))) expect(body, selectors.join(', ')).not.toMatch(/\bz-index\s*:/);
      if (selectors.some((s) => /\.backdrop\b/.test(s))) expect(body, selectors.join(', ')).not.toMatch(/\banimation(?:-[\w-]+)?\s*:/);
    }
  });
});

it.each([['English', EN], ['Arabic', AR]] as const)('%s has both C5 strings (6.3.11)', (_language, strings) => {
  expect(strings).toHaveProperty('downloadsSection');
  expect(strings).toHaveProperty('installProgress');
});

describe('module boundaries (section 3)', () => {
  function imports(file: ts.SourceFile): string[] {
    return ts.preProcessFile(file.text, true, true).importedFiles.map((ref) => ref.fileName);
  }

  it('keeps renderer models independent of components, React and window', () => {
    const existing = readdirSync(new URL('model/', SRC)).filter((name) => name.endsWith('.ts'));
    for (const name of new Set([...existing, 'dialogFocus.ts', 'install.ts'])) {
      const file = parsed('model/' + name);
      expect(imports(file).filter((path) => /(?:^|\/)(?:components|react|window)(?:\/|$)/.test(path)), name).toEqual([]);
      expect(nodes(file, ts.isIdentifier).some((id) => id.text === 'window'), name).toBe(false);
    }
  });

  it('imports only React and the focus model in the hook', () => {
    expect([...new Set(imports(parsed(hookFile)))].sort()).toEqual(['../model/dialogFocus', 'react']);
  });
});
