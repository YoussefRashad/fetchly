import { existsSync, readFileSync } from 'node:fs';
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
const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();
const code = (relative: string): string => squash(stripJs(read(relative)));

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

// Keep each needle inside its own callback, condition, or JSX tag.
function nodes<T extends ts.Node>(root: ts.Node, matches: (node: ts.Node) => node is T): T[] {
  const found: T[] = [];
  function visit(node: ts.Node) {
    if (matches(node)) found.push(node);
    ts.forEachChild(node, visit);
  }
  visit(root);
  return found;
}

function parse(path: string) {
  return ts.createSourceFile(path, code(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function definition(app: ts.SourceFile, name: string) {
  const member = nodes(app, ts.isVariableDeclaration).find((decl) => decl.name.getText() === name)
    ?? nodes(app, ts.isFunctionDeclaration).find((fn) => fn.name?.text === name);
  expect(member, name + ' definition').toBeDefined();
  return member!;
}

// Follow only the then-branch of each enclosing if, so a guard on a sibling or the else-branch cannot match.
function guardsAt(call: ts.CallExpression, scope: ts.Node): ts.Expression[] {
  const guards: ts.Expression[] = [];
  for (let node: ts.Node = call; node !== scope; node = node.parent) {
    const parent = node.parent;
    if (ts.isIfStatement(parent) && parent.thenStatement === node) guards.push(parent.expression);
  }
  return guards;
}

// Nested ifs and a single if with && impose the same requirements on the call.
function conjuncts(expr: ts.Expression): ts.Expression[] {
  if (ts.isParenthesizedExpression(expr)) return conjuncts(expr.expression);
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    return [...conjuncts(expr.left), ...conjuncts(expr.right)];
  }
  return [expr];
}

const toasts = 'components/Toasts.tsx';
const transition = 'toastHide(toastsRef.current)';
const hold = 'holdHidden(held.current, step.events, seenAt)';

describe('A1: apply the pending hide before holding a hidden finish', () => {
  it('keeps the only hide transition and its ordered updates in the shared helper', () => {
    const app = parse('App.tsx');
    count(app.text, transition, 1);
    inOrder(definition(app, 'hideToasts').getText(), [
      transition, 'held.current = holdWaiting(held.current, out.waiting)', 'updateToasts(out.state)',
    ]);
  });

  it('calls the shared helper in the hidden branch of the visibility handler', () => {
    const visibility = definition(parse('App.tsx'), 'onVisibility');
    const calls = nodes(visibility, ts.isCallExpression).filter((call) => call.expression.getText() === 'hideToasts');
    expect(calls.some((call) => guardsAt(call, visibility).some((guard) => guard.getText() === 'hidden')),
      'hideToasts call under if (hidden)').toBe(true);
  });

  it('calls the shared helper for a hidden snapshot with shown or waiting toasts before holding its finishes', () => {
    const receive = definition(parse('App.tsx'), 'receive');
    const call = nodes(receive, ts.isCallExpression).find((node) => node.expression.getText() === 'hideToasts');
    expect(call, 'hideToasts call in receive').toBeDefined();
    const guards = guardsAt(call!, receive).flatMap(conjuncts);
    expect(guards.map((guard) => compact(guard.getText()))).toContain('isDocumentHidden(document.visibilityState)');
    const eitherQueue = guards.flatMap((guard) => nodes(guard, ts.isBinaryExpression)).some((expr) => {
      if (expr.operatorToken.kind !== ts.SyntaxKind.BarBarToken) return false;
      const shown = 'toastsRef.current.shown.length';
      const waiting = 'toastsRef.current.waiting.length';
      const left = expr.left.getText();
      const right = expr.right.getText();
      return (left.includes(shown) && right.includes(waiting)) || (left.includes(waiting) && right.includes(shown));
    });
    expect(eitherQueue, 'shown.length or waiting.length guards the hide call').toBe(true);
    inOrder(receive.getText(), [call!.getText(), hold]);
  });
});

describe('A2: Dismiss while a dialog is open', () => {
  it('disables the Dismiss button with the toast state dialog flag', () => {
    const buttons = nodes(parse(toasts), ts.isJsxOpeningElement).filter(
      (tag) => tag.tagName.getText() === 'button' && tag.attributes.getText().includes('aria-label={S.toast.dismiss}'),
    );
    expect(buttons.length, 'Dismiss button').toBeGreaterThan(0);
    for (const tag of buttons) {
      const disabled = tag.attributes.properties.find((prop) => ts.isJsxAttribute(prop) && prop.name.getText() === 'disabled');
      contains(disabled?.getText() ?? '', ['disabled={toasts.dialog}']);
    }
  });

  it('adds a single action callback to the existing Toasts props', () => {
    expect(propNames(toasts).sort()).toEqual(['onAction', 'onDismiss', 'onPause', 'thumbs', 'toasts']);
  });
});
