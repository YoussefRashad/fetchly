import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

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


const thumb = 'components/Thumb.tsx';
const toasts = 'components/Toasts.tsx';
const context = 'components/groupCancelContext.ts';
const compact = (text: string) => text.replace(/\s/g, '');

function contains(source: string, needles: string[], present = true) {
  for (const needle of needles) {
    const [haystack, wanted] = needle.includes('(') ? [compact(source), compact(needle)] : [source, needle];
    expect(haystack.includes(wanted), needle).toBe(present);
  }
}
function inOrder(source: string, needles: string[]) {
  const text = compact(source);
  let previous = -1;
  for (const needle of needles) {
    const position = text.indexOf(compact(needle));
    expect(position, needle).toBeGreaterThan(previous);
    previous = position;
  }
}
function count(source: string, needle: string, times: number) {
  const text = needle.includes('(') ? compact(source) : source;
  expect(text.split(needle.includes('(') ? compact(needle) : needle).length - 1, needle).toBe(times);
}

describe('toast components (6.6 checks 1-5)', () => {
  it('Thumb renders a decorative lazy image or its kind tile', () => {
    const source = code(thumb);
    contains(source, ['<img', 'className="thumb-img"', 'referrerPolicy="no-referrer"', 'loading="lazy"', 'decoding="async"', 'alt=""', 'onError=', 'className="thumb-tile"', '<Icon name={icon}', 'useState', 'export function Thumb(']);
    contains(source, ['useEffect', 'srcSet', 'crossOrigin', 'style='], false);
    const parsed = ts.createSourceFile(thumb, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const component = parsed.statements.filter(ts.isFunctionDeclaration).find((fn) => fn.name?.text === 'Thumb');
    expect(component).toBeDefined();
    expect(component!.type).toBeUndefined();
  });
  it('AddDialog uses the probe tile and remembers successful adds before closing', () => {
    const source = code('components/AddDialog.tsx');
    contains(source, ['<Thumb', 'probeThumb(probe)', "if (res?.ok) { onAdded(known); onClose(); batch?.finish('added'); }"]);
    contains(source, ['<img'], false);
    inOrder(source, ['className="probe-thumb"', '<Thumb']);
  });
  it('Toasts exposes the live region and renders the shown items with their actions', () => {
    const source = code(toasts);
    expect(source).toMatch(/return \( <div className="toasts" role="status" aria-atomic="false"/);
    contains(source, ['interface Props {', 'onMouseEnter=', 'onMouseLeave=', 'onFocus=', 'onBlur=', 'className="toast"', 'className="toast-thumb"', '<Thumb', 'eventThumb(', 'toastTitle(', 'toastParts(', 'dir="auto"', '<bdi>', 'aria-label={S.toast.dismiss}', '<Icon name="close"', 'onDismiss(toast.id)', 'key={toast.id}']);
    contains(source, ['useEffect', 'setTimeout', 'performance', '.live', 'style='], false);
    expect(propNames(toasts).sort()).toEqual(['onAction', 'onDismiss', 'onPause', 'thumbs', 'toasts']);
    contains(source, ['onAction(toast,', 'data-toast-action="show"', 'data-toast-action="dismiss"', 'S.openFile', 'S.openFolder']);
  });
  it('the cancel context provides the default IPC call', () => {
    contains(code(context), ['createContext', 'export const GroupCancelContext', "window.fetchly.group(groupId, 'cancel')"]);
  });
  it('GroupRow confirms before passing cancel through the context', () => {
    const source = code('components/GroupRow.tsx');
    contains(source, ['useContext(GroupCancelContext)', 'cancelGroup(group.id)', 'window.fetchly.group(group.id, verb)', "from './groupCancelContext'"]);
    expect(source).toMatch(/import\s*\{[^}]*\buseContext\b[^}]*\}\s*from\s*['"]react['"]/);
    inOrder(source, ['S.confirmCancelGroup(', 'cancelGroup(group.id)']);
  });
});

describe('App (6.6.6)', () => {
  it('diffs each pushed or refreshed snapshot through the same receiver', () => {
    const app = code('App.tsx');
    count(app, 'setSnapshot(', 1);
    inOrder(app, ['const receive = useCallback(', 'receiveStep(prevSnapshot.current, next, cancelMarks.current)', 'prevSnapshot.current = next', 'setSnapshot(next)']);
    contains(app, ['window.fetchly.onChanged(receive)']);
    inOrder(app, ['const next = await window.fetchly.snapshot()', 'if (prevSnapshot.current === before) receive(next)']);
    contains(app, ['onChanged(setSnapshot)', 'setSnapshot(await'], false);
  });
  it('holds and releases finishes through the single visibility listener', () => {
    const app = code('App.tsx');
    count(app, "addEventListener('visibilitychange'", 1);
    count(app, "removeEventListener('visibilitychange'", 1);
    contains(app, ['performance.now()', 'holdHidden(held.current, step.events, seenAt)', 'holdWaiting(held.current, out.waiting)', 'dueOnVisible(held.current, now)', 'held.current = []', 'toastHide(toastsRef.current)', 'toastArrive(toastsRef.current']);
  });
  it('arms the timer with the rounded-up delay and settles through the toast ref', () => {
    const app = code('App.tsx');
    contains(app, ['toastTick(toastsRef.current, performance.now())', 'toastDelay(toasts, performance.now())', 'setTimeout(', 'Math.ceil(delay)', 'clearTimeout(', "toastPause(toastsRef.current, 'dialog', dialogOpen, performance.now())", 'toastDismiss(toastsRef.current']);
    contains(app, ['setToasts(('], false);
  });
  it('marks before sending cancel and unmarks failed results and rejected calls', () => {
    const app = code('App.tsx');
    const send = "window.fetchly.group(groupId, 'cancel')";
    const unmark = 'unmarkCancel(cancelMarks.current, groupId)';
    inOrder(app, ['cancelMarks.current = markCancel(cancelMarks.current, groupId)', send, unmark]);
    count(app, 'cancelMarks.current = ' + unmark, 2);
    const text = compact(app);
    const sent = text.indexOf(compact(send));
    const caught = text.indexOf(compact('catch (err) {'), sent);
    expect(caught).toBeGreaterThan(sent);
    const second = text.indexOf(compact(unmark), text.indexOf(compact(unmark)) + 1);
    expect(second).toBeGreaterThan(caught);
    expect(text.indexOf('throwerr', caught)).toBeGreaterThan(second);
    contains(app, ['<GroupCancelContext value={cancelGroup}>', 'rememberThumb(thumbs.current, adding.url', 'onAdded=']);
  });
  it('renders Toasts outside the frame before Settings and passes the session map', () => {
    const app = code('App.tsx');
    count(app, '<Toasts', 1);
    inOrder(app, ['<main', '<Toasts', '<SettingsDialog']);
    expect(app).toMatch(/<\/main> <\/div> (?:\{\} )?<Toasts /);
    const tag = app.match(/<Toasts\b[\s\S]*?\/>/)?.[0] ?? '';
    contains(tag, ['toasts={toasts}', 'thumbs={thumbs.current}']);
  });
  it('defines dialogOpen before the early returns', () => {
    const app = code('App.tsx');
    const definition = 'const dialogOpen = settingsAt !== null || adding !== null';
    count(app, definition, 1);
    inOrder(app, [definition, 'if (status === null']);
  });
});

it('restricts the HTML image policy to self and HTTPS (6.6.7)', () => {
  const html = squash(read('../index.html').replace(/<!--[\s\S]*?-->/g, ''));
  const csp = html.match(/<meta\b[^>]*>/gi)?.find((tag) => /http-equiv\s*=\s*["']Content-Security-Policy["']/i.test(tag));
  expect(csp?.match(/\bcontent\s*=\s*(["'])(.*?)\1/i)?.[2]).toBe("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https:; media-src fetchly-video:");
  expect(html).not.toContain('data:');
});

describe('toast and thumbnail styles (6.6.8)', () => {
  it.each([
    { selector: '.toasts', values: ['position: fixed', 'inset-block-end: 16px', 'inset-inline-end: 16px', 'pointer-events: none'] },
    { selector: '.toast', values: ['pointer-events: auto', 'border: 1px solid var(--field)'] },
    { selector: '.toast-thumb', values: ['aspect-ratio: 16 / 9'] },
    { selector: '.thumb-img', values: ['object-fit: cover'] },
  ])('$selector has the required declarations in a rule for that selector', ({ selector, values }) => {
    const matches = rules(css()).filter((rule) => rule.selector === selector);
    expect(matches.some(({ body }) => {
      const declarations = body.split(';').map((s) => s.trim().replace(/\s*:\s*/, ': ').replace(/\s*\/\s*/g, ' / '));
      return values.every((value) => declarations.includes(value))
        && (selector !== '.toast' || declarations.some((s) => s.startsWith('animation: toast-in ')));
    }), selector).toBe(true);
  });
  it('defines the toast enter keyframes', () => expect(css()).toMatch(/@keyframes toast-in\s*\{/));
  it('places toast and thumbnail rules without z-index', () => {
    for (const rule of rules(css()).filter(({ selector }) => /toast|thumb/.test(selector))) {
      expect(rule.body).not.toMatch(/(?:^|;)\s*z-index\s*:/);
    }
  });
});

it.each([thumb, toasts])('%s has no raw literal colors (6.6.10)', (path) => {
  expect(read(path)).not.toMatch(/#[a-f\d]{6}\b|\brgb\(|\bhsl\(/i);
});

// Section 3 distinguishes type imports from runtime dependencies. Read the import declarations so both
// "import type" and inline "type" members work, including split declarations and aliased local names.
interface Imports {
  values?: string[] | 'any';
  types?: string[] | 'any';
}
function checkImports(path: string, allowed: Record<string, Imports>, allowOtherTypes = false) {
  const file = ts.createSourceFile(path, code(path), ts.ScriptTarget.Latest, true);
  const values = new Map<string, Set<string>>();
  const types = new Map<string, Set<string>>();
  for (const decl of file.statements.filter(ts.isImportDeclaration)) {
    expect(ts.isStringLiteral(decl.moduleSpecifier)).toBe(true);
    const from = (decl.moduleSpecifier as ts.StringLiteral).text;
    const rule = allowed[from];
    const clause = decl.importClause;
    expect(clause, from + ' side effect import').toBeDefined();
    function binding(name: string, typeOnly: boolean) {
      if (typeOnly) {
        const seen = types.get(from) ?? new Set<string>();
        seen.add(name);
        types.set(from, seen);
        if (allowOtherTypes || rule?.types === 'any') return;
        expect(rule?.types ?? [], from + ' type').toContain(name);
      } else {
        if (rule?.values !== 'any') expect(rule?.values ?? [], from + ' value').toContain(name);
        const seen = values.get(from) ?? new Set<string>();
        seen.add(name);
        values.set(from, seen);
      }
    }
    if (clause!.name) binding('default', clause!.isTypeOnly);
    const named = clause!.namedBindings;
    if (named && ts.isNamedImports(named)) {
      for (const item of named.elements) binding((item.propertyName ?? item.name).text, clause!.isTypeOnly || item.isTypeOnly);
    } else if (named) binding('*', clause!.isTypeOnly);
  }
  for (const [from, rule] of Object.entries(allowed)) {
    if (rule.values === 'any') expect(values.has(from), from).toBe(true);
    else if (rule.values) expect(values.get(from), from).toEqual(new Set(rule.values));
    if (rule.types === 'any') expect(types.has(from), from).toBe(true);
    else if (rule.types) expect(types.get(from), from).toEqual(new Set(rule.types));
  }
}

describe('module boundaries (section 3 and 6.6.9)', () => {
  it('toasts imports the finish detector and model types', () => {
    const path = 'model/toasts.ts';
    contains(code(path), ['react', 'window', 'document', 'performance'], false);
    checkImports(path, { './finished': { values: ['finishedEvents'], types: ['FinishedEvent', 'HeldFinish'] }, '../../../shared/types': { types: ['Snapshot'] } });
  });
  it('thumbTile uses the thumbnail policy and model types', () => {
    const path = 'model/thumbTile.ts';
    contains(code(path), ['react', 'window', 'document', 'performance'], false);
    checkImports(path, { './thumbnail': { values: ['acceptThumbnail', 'thumbFor'] }, './icons': { types: 'any' }, './finished': { types: 'any' }, '../../../shared/types': { types: 'any' } });
  });
  it('keeps renderer model files independent of React, components and browser globals', () => {
    for (const name of readdirSync(new URL('model/', SRC)).filter((name) => name.endsWith('.ts'))) {
      const source = code('model/' + name);
      expect(source, name).not.toMatch(/(?:from\s*|import\s*)['"](?:react(?:\/[^'"]*)?|[^'"]*\bcomponents\/[^'"]*)['"]|\b(?:window|document|performance)\b/);
    }
  });
  it('toastText reads strings and otherwise imports only types', () => {
    contains(code('toastText.ts'), ['react'], false);
    checkImports('toastText.ts', { './strings': { values: 'any' } }, true);
  });
  it('Thumb depends only on React, Icon and its icon type', () => {
    checkImports(thumb, { react: { values: 'any' }, './Icon': { values: 'any' }, '../model/icons': { types: ['IconName'] } });
  });
  it('Toasts imports its rendering and wording dependencies', () => {
    checkImports(toasts, {
      react: { values: ['Fragment'] }, './Thumb': { values: 'any' }, './Icon': { values: 'any' },
      '../model/thumbTile': { values: 'any' }, '../toastText': { values: 'any' },
      '../strings': { values: 'any' }, '../model/toasts': { types: 'any' },
    });
  });
  it('the cancel context imports React and the Result type', () => {
    checkImports(context, { react: { values: 'any' }, '../../../shared/types': { types: ['Result'] } });
  });
});
