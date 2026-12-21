// A3 amendment 5 (docs/plans/2026-11-29-phase2-a3-amendment-5.md, AM5-6 and section 3). It replaces the guard of amendments 3 and 4, whose
// hand-written analyser is retired (deleted with this spec): the reason types are now branded (src/main/appReason.ts, AM5-1), and `tsc` rejects a
// construction of `ProbeError` from a plain string (AM5-7; tests/types/appReason.types.ts). This guard checks the few things `tsc` cannot.
//
// PURPOSE (AM4-1, unchanged): keep a fixed app text from silently falling to UNREADABLE at the hand-off, and make a new reason source visible in
// review. It is NOT a security boundary: the run-time barrier is `isAppReason` in `safeMessage` (src/main/handoff.ts).
//
// How it reads the code: each file is parsed with `ts.createSourceFile` alone (no Program, no checker), so a comment or a string never matches;
// the script kind comes from the extension (`.tsx` is parsed as TSX); the tree is walked with `ts.forEachChild`, so JSDoc is not visited. The scan
// covers every `.ts` and `.tsx` file under src/ (not `.d.ts`). The check is one function, `checkBrand`, from a map of path (from the repository
// root, with `/`) to source text to a list of failures, each `<path>:<line>: rule <n>: <what>`. The fixtures below are synthetic maps; the real
// tree under src/ is one more input, read from disk.
//
// Rules (AM5-6):
//   1. toolReason. A reference is any Identifier whose text is `toolReason` (an import or export specifier, `import type` included, a call, a
//      property name, an alias). Outside src/main/appReason.ts it is referenced only in src/main/probe.ts, as exactly one import specifier (not
//      renamed) and exactly one call expression (the identifier is the callee, through any parentheses: `(toolReason)(reason)` is that one
//      call). Any other reference fails, at its line. Zero calls fails at src/main/probe.ts:1; so does a count of import specifiers other than
//      one, when there is no specifier to point at.
//   2. No brand assertion. Outside src/main/appReason.ts: no `as` expression or angle-bracket assertion whose type node contains the identifier
//      AppReason or ToolReason at any depth, and no type predicate (`x is ...`, `asserts x is ...`) whose type contains one of them.
//      `satisfies`, an annotation and a type argument are not assertions and pass.
//   3. No subclass. No class (declaration or expression) under src/ has ProbeError (at any depth of the expression) in its `extends` clause.
//   4. The accepted set is built once. In src/main/appReason.ts: no import declaration; TEXTS is one `as const` object literal whose property
//      values are all string literals (no spread, no computed key), with any `satisfies` around it unwrapped first (`} as const satisfies
//      Record<string, string>` passes); exactly one `new Set(...)`, it is `new Set(Object.values(TEXTS))`, and it is the initialiser of a
//      module-level `const` declaration (not in a function, a class or a block; not `let` or `var`), through any parentheses, `as` and
//      `satisfies` around it, so it is built once when the module loads; no call whose callee is a property access named `add`, `delete` or
//      `clear`.
//   5. Not vacuous. The scan fails when it has no file, or no src/main/appReason.ts, or no src/main/probe.ts; anchored to src/main/appReason.ts:1
//      (to src/main/probe.ts:1 when only probe.ts is missing).
//
// Accepted limits (AM5-6; also in TODO.md). The guard and `tsc` do not catch these, and no review loop is spent on them; the run-time barrier in
// safeMessage covers each, as in AM4-4: an `any` value as a ProbeError or killOnce argument; an assertion that reaches the brand without naming it
// (`as typeof UNREADABLE`, a type alias of AppReason, `as never`); a write to `reason` through Object.assign, Object.defineProperty or Reflect.set;
// a value narrowed by isAppReason and changed before use; a write through a wider view of a branded container (a `string[]` view of an
// `AppReason[]`); an overload that declares AppReason over an implementation returning `string`; a subclass of an alias of ProbeError; `.js` files.
//
// Not carried over from amendment 4, on purpose (AM5-6): the pinned shape of the close handler's initialiser (tests/probe.test.ts catches a
// killed run that resolves), the count of killReason writes (the binding is typed AppReason | null), the ban on aliases of ProbeError (an alias
// keeps the branded constructor), and AM4-1's last bullet about Object.assign and the like (an accepted limit above).
//
// TEST CONTRACT: `checkBrand(files: ReadonlyMap<string, string>): string[]`, defined in this spec. It reads what the real scan reads: keys that do
// not start with `src/`, that do not end in `.ts` or `.tsx`, or that end in `.d.ts`, are ignored. An empty list means the tree passes.
//
// Review fixes (Codex review of amendment 5, findings 3 to 5): rule 4 requires the one Set to be a module-level `const` initialiser (a Set moved
// into isAppReason, or a module-level `let`, failed nothing before); rule 1 finds the callee through parentheses and rule 4 unwraps `satisfies`
// (both were rejected before, though the plan allows them); checkBrand ignores paths outside src/ (a spec that calls toolReason failed before).
// Codex closure review (NON-BLOCKING): rule 4 walks up through parentheses, `as` and `satisfies` before it asks whether the one Set initialises a
// module-level `const` (`const ACCEPTED = (new Set(Object.values(TEXTS)));` failed before).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const APP_REASON = 'src/main/appReason.ts';
const PROBE = 'src/main/probe.ts';
const BRANDS = new Set(['AppReason', 'ToolReason']);

/** A `.ts` or `.tsx` file under src/ (not `.d.ts`): the same scope as the real scan. A path outside src/ (a spec, a script) is never read. */
const isScanned = (path: string): boolean => path.startsWith('src/') && (path.endsWith('.ts') || path.endsWith('.tsx')) && !path.endsWith('.d.ts');

interface Parsed {
  path: string;
  sf: ts.SourceFile;
}

type Fail = (path: string, line: number, rule: number, what: string) => void;

const lineOf = (sf: ts.SourceFile, node: ts.Node): number => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

/** Every node under `root`, through ts.forEachChild (JSDoc is not a child, so it is never visited). */
function nodes(root: ts.Node): ts.Node[] {
  const out: ts.Node[] = [];
  const go = (n: ts.Node): void => {
    out.push(n);
    ts.forEachChild(n, go);
  };
  go(root);
  return out;
}

/** Whether an identifier named one of `names` is anywhere under `node` (itself included). */
const mentions = (node: ts.Node, names: ReadonlySet<string>): boolean => nodes(node).some((n) => ts.isIdentifier(n) && names.has(n.text));

/** Rule 1: toolReason is referenced only in probe.ts, as one import specifier (not renamed) and one call. */
function ruleToolReason(files: readonly Parsed[], fail: Fail): void {
  for (const { path, sf } of files) {
    if (path === APP_REASON) continue;
    const refs = nodes(sf).filter((n): n is ts.Identifier => ts.isIdentifier(n) && n.text === 'toolReason');
    if (path !== PROBE) {
      for (const id of refs) fail(path, lineOf(sf, id), 1, 'toolReason is referenced outside src/main/probe.ts (and appReason.ts)');
      continue;
    }
    const imports: ts.Identifier[] = [];
    const calls: ts.Identifier[] = [];
    for (const id of refs) {
      const p = id.parent;
      // The callee of a call, through any parentheses: `(toolReason)(reason)` is the same one call.
      let callee: ts.Node = id;
      while (ts.isParenthesizedExpression(callee.parent)) callee = callee.parent;
      if (ts.isImportSpecifier(p) && p.name === id && p.propertyName === undefined) imports.push(id);
      else if (ts.isCallExpression(callee.parent) && callee.parent.expression === callee) calls.push(id);
      else fail(path, lineOf(sf, id), 1, `toolReason is referenced other than by its one import specifier and its one call (${ts.SyntaxKind[p.kind]})`);
    }
    if (imports.length === 0) fail(path, 1, 1, 'toolReason is not imported by one import specifier under its own name');
    if (imports.length > 1) for (const id of imports) fail(path, lineOf(sf, id), 1, `toolReason is imported ${imports.length} times; exactly one import specifier is allowed`);
    if (calls.length === 0) fail(path, 1, 1, 'toolReason is never called in src/main/probe.ts; exactly one call is required (AM5-5)');
    if (calls.length > 1) for (const id of calls) fail(path, lineOf(sf, id), 1, `toolReason is called ${calls.length} times; exactly one call is allowed (AM5-5)`);
  }
}

/** Rule 2: no assertion or type predicate that names a brand, outside appReason.ts. */
function ruleNoBrandAssertion(files: readonly Parsed[], fail: Fail): void {
  for (const { path, sf } of files) {
    if (path === APP_REASON) continue;
    for (const n of nodes(sf)) {
      if ((ts.isAsExpression(n) || ts.isTypeAssertionExpression(n)) && mentions(n.type, BRANDS)) {
        fail(path, lineOf(sf, n), 2, `an assertion to a type that names AppReason or ToolReason: ${n.type.getText(sf)}`);
      } else if (ts.isTypePredicateNode(n) && n.type !== undefined && mentions(n.type, BRANDS)) {
        fail(path, lineOf(sf, n), 2, `a type predicate that names AppReason or ToolReason: ${n.getText(sf)}`);
      }
    }
  }
}

/** Rule 3: no class extends ProbeError. */
function ruleNoSubclass(files: readonly Parsed[], fail: Fail): void {
  const name = new Set(['ProbeError']);
  for (const { path, sf } of files) {
    for (const n of nodes(sf)) {
      if (!ts.isClassDeclaration(n) && !ts.isClassExpression(n)) continue;
      for (const clause of n.heritageClauses ?? []) {
        if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
        for (const t of clause.types) if (mentions(t.expression, name)) fail(path, lineOf(sf, n), 3, 'a class extends ProbeError');
      }
    }
  }
}

const isConstType = (t: ts.TypeNode): boolean => ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName) && t.typeName.text === 'const';

/** Whether `e` is `new Set(Object.values(TEXTS))` (type arguments allowed). */
function isTextsSet(e: ts.NewExpression): boolean {
  const args = e.arguments ?? [];
  const only = args.length === 1 ? args[0] : undefined;
  if (only === undefined || !ts.isCallExpression(only) || only.arguments.length !== 1) return false;
  const callee = only.expression;
  const arg = only.arguments[0];
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === 'Object' &&
    callee.name.text === 'values' &&
    arg !== undefined &&
    ts.isIdentifier(arg) &&
    arg.text === 'TEXTS'
  );
}

/**
 * Whether `e` is the initialiser of a `const` declaration in a variable statement at the top level of `sf`: not inside a function, a class or a
 * block, and not `let`, `var` or `using`. A set built in a function body would be built again on every call. Parentheses, `as` and `satisfies`
 * around `e` are walked up first: `(new Set(...))`, `new Set(...) as ReadonlySet<string>` and `... satisfies ReadonlySet<string>` still build the
 * one set once, when the module loads.
 */
function isModuleConstInitialiser(e: ts.NewExpression, sf: ts.SourceFile): boolean {
  let init: ts.Expression = e;
  while (ts.isParenthesizedExpression(init.parent) || ts.isAsExpression(init.parent) || ts.isSatisfiesExpression(init.parent)) init = init.parent;
  const decl = init.parent;
  if (!ts.isVariableDeclaration(decl) || decl.initializer !== init) return false;
  const list = decl.parent;
  if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) return false;
  const statement = list.parent;
  return ts.isVariableStatement(statement) && statement.parent === sf;
}

/** Rule 4: in appReason.ts, the accepted set is built once from the literal table. */
function ruleBuiltOnce(files: readonly Parsed[], fail: Fail): void {
  const file = files.find((f) => f.path === APP_REASON);
  if (file === undefined) return; // rule 5
  const { path, sf } = file;
  const all = nodes(sf);
  for (const n of all) {
    if (ts.isImportDeclaration(n) || ts.isImportEqualsDeclaration(n)) fail(path, lineOf(sf, n), 4, 'appReason.ts imports nothing (an import declaration)');
  }
  const texts = all.filter((n): n is ts.VariableDeclaration => ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'TEXTS');
  if (texts.length === 0) fail(path, 1, 4, 'there is no TEXTS table');
  if (texts.length > 1) for (const d of texts) fail(path, lineOf(sf, d), 4, `TEXTS is declared ${texts.length} times; exactly one table is allowed`);
  for (const d of texts) {
    // Parentheses and satisfies may alternate outside the required as const assertion.
    let init = d.initializer;
    while (init && (ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init))) init = init.expression;
    if (init === undefined || !ts.isAsExpression(init) || !isConstType(init.type) || !ts.isObjectLiteralExpression(init.expression)) {
      fail(path, lineOf(sf, d), 4, 'TEXTS is not one `as const` object literal');
      continue;
    }
    for (const p of init.expression.properties) {
      if (!ts.isPropertyAssignment(p)) fail(path, lineOf(sf, p), 4, `a TEXTS entry is not a plain property (${ts.SyntaxKind[p.kind]})`);
      else if (ts.isComputedPropertyName(p.name)) fail(path, lineOf(sf, p), 4, 'a TEXTS entry has a computed key');
      else if (!ts.isStringLiteralLike(p.initializer)) fail(path, lineOf(sf, p), 4, `a TEXTS value is not a string literal (${ts.SyntaxKind[p.initializer.kind]})`);
    }
  }
  const sets = all.filter((n): n is ts.NewExpression => ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'Set');
  if (sets.length === 0) fail(path, 1, 4, 'there is no `new Set(Object.values(TEXTS))`');
  if (sets.length > 1) for (const s of sets) fail(path, lineOf(sf, s), 4, `\`new Set\` appears ${sets.length} times; exactly one is allowed`);
  for (const s of sets) if (!isTextsSet(s)) fail(path, lineOf(sf, s), 4, `the set is not \`new Set(Object.values(TEXTS))\`: ${s.getText(sf).slice(0, 80)}`);
  for (const s of sets) if (!isModuleConstInitialiser(s, sf)) fail(path, lineOf(sf, s), 4, 'the set is not the initialiser of a module-level `const` declaration (built once, when the module loads)');
  for (const n of all) {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ['add', 'delete', 'clear'].includes(n.expression.name.text)) {
      fail(path, lineOf(sf, n), 4, `a call to .${n.expression.name.text}( in appReason.ts`);
    }
  }
}

/** Rule 5: the scan is not vacuous. */
function ruleNotVacuous(files: readonly Parsed[], fail: Fail): void {
  const has = (p: string): boolean => files.some((f) => f.path === p);
  if (files.length === 0) fail(APP_REASON, 1, 5, 'the scan has no file');
  else if (!has(APP_REASON)) fail(APP_REASON, 1, 5, `the scan has no ${APP_REASON}${has(PROBE) ? '' : ` and no ${PROBE}`}`);
  else if (!has(PROBE)) fail(PROBE, 1, 5, `the scan has no ${PROBE}`);
}

/** AM5-6: every failure of the five rules over `files` (path from the repository root, with `/`, to source text). */
export function checkBrand(files: ReadonlyMap<string, string>): string[] {
  const failures: string[] = [];
  const fail: Fail = (path, line, rule, what) => void failures.push(`${path}:${line}: rule ${rule}: ${what}`);
  const parsed: Parsed[] = [...files]
    .filter(([path]) => isScanned(path))
    .map(([path, text]) => ({ path, sf: ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS) }));
  ruleToolReason(parsed, fail);
  ruleNoBrandAssertion(parsed, fail);
  ruleNoSubclass(parsed, fail);
  ruleBuiltOnce(parsed, fail);
  ruleNotVacuous(parsed, fail);
  return failures;
}

// ---------------------------------------------------------------------------------------------------------------------------
// The real tree

const REPO_ROOT = join(__dirname, '../..');

/** Every `.ts` and `.tsx` file under src/ (not `.d.ts`), read from disk, keyed `src/<path>` with `/`. */
function realTree(): Map<string, string> {
  const files = new Map<string, string>();
  for (const rel of readdirSync(join(REPO_ROOT, 'src'), { recursive: true, encoding: 'utf8' })) {
    const path = `src/${rel.split('\\').join('/')}`;
    if (isScanned(path)) files.set(path, readFileSync(join(REPO_ROOT, path), 'utf8'));
  }
  return files;
}

describe('the real tree under src/', () => {
  it('passes every rule', () => {
    expect(checkBrand(realTree())).toEqual([]);
  });

  it('is read whole: appReason.ts, probe.ts and ytdlp/parse.ts, at least one .tsx file, and no .d.ts file', () => {
    const paths = [...realTree().keys()];
    for (const p of [APP_REASON, PROBE, 'src/main/ytdlp/parse.ts', 'src/main/handoff.ts']) expect(paths, p).toContain(p);
    expect(paths.some((p) => p.endsWith('.tsx'))).toBe(true);
    expect(paths.filter((p) => p.endsWith('.d.ts'))).toEqual([]);
    expect(paths.length).toBeGreaterThan(20);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// Fixtures

const lines = (...ls: string[]): string => ls.join('\n');

/** A minimal appReason.ts of the AM5-1 shape. */
const BASE_APP = lines(
  'declare const brand: unique symbol;',
  "export type AppReason = string & { readonly [brand]: 'app' };",
  "export type ToolReason = string & { readonly [brand]: 'tool' };",
  '',
  'const TEXTS = {',
  "  UNREADABLE: 'could not read the video information',",
  "  PROTECTED: 'protected',",
  '} as const;',
  '',
  'const ACCEPTED: ReadonlySet<string> = new Set(Object.values(TEXTS));',
  'const SERVER_ANSWERED = /^server answered [1-9][0-9]{2}$/;',
  'const mint = (key: keyof typeof TEXTS): AppReason => TEXTS[key] as string as AppReason;',
  '',
  "export const UNREADABLE = mint('UNREADABLE');",
  "export const PROTECTED = mint('PROTECTED');",
  'export function serverAnswered(status: number): AppReason { return `server answered ${status}` as AppReason; }',
  "export function isAppReason(s: unknown): s is AppReason { return typeof s === 'string' && (ACCEPTED.has(s) || SERVER_ANSWERED.test(s)); }",
  'export function toolReason(text: string): ToolReason { return text as ToolReason; }',
);

/** A minimal probe.ts: one import specifier and one call of toolReason. */
const BASE_PROBE = lines(
  "import { toolReason, UNREADABLE, type AppReason, type ToolReason } from './appReason';",
  '',
  'export class ProbeError extends Error {',
  '  readonly reason: string;',
  '  constructor(reason: AppReason | ToolReason) {',
  '    super(reason);',
  '    this.reason = reason;',
  "    this.name = 'ProbeError';",
  '  }',
  '}',
  '',
  'export function fail(reason: string, killReason: AppReason | null): never {',
  '  if (killReason !== null) throw new ProbeError(killReason ?? UNREADABLE);',
  '  // This text may be a tool line; safeMessage lets it through only when it is an app text.',
  '  throw new ProbeError(toolReason(reason));',
  '}',
);

/** A minimal handoff.ts: narrows by isAppReason, the run-time barrier. */
const BASE_HANDOFF = lines(
  "import { isAppReason, UNREADABLE } from './appReason';",
  "import { ProbeError } from './probe';",
  '',
  'export function safeMessage(e: unknown): string {',
  '  return e instanceof ProbeError && isAppReason(e.reason) ? e.reason : UNREADABLE;',
  '}',
);

const BASE: ReadonlyMap<string, string> = new Map([
  [APP_REASON, BASE_APP],
  [PROBE, BASE_PROBE],
  ['src/main/handoff.ts', BASE_HANDOFF],
]);

/** BASE with files replaced, added, or (null) removed. */
function tree(changes: Record<string, string | null> = {}): Map<string, string> {
  const files = new Map(BASE);
  for (const [path, text] of Object.entries(changes)) {
    if (text === null) files.delete(path);
    else files.set(path, text);
  }
  return files;
}

/** The 1-based line of the one line of `text` that contains `needle`. */
function lineWith(text: string, needle: string): number {
  const found = text.split('\n').flatMap((l, i) => (l.includes(needle) ? [i + 1] : []));
  if (found.length !== 1) throw new Error(`the fixture has ${found.length} lines with ${JSON.stringify(needle)}`);
  return found[0] as number;
}

/** BASE_PROBE with one line replaced (the line must exist once). */
const probeWith = (from: string, to: string): string => {
  if (BASE_PROBE.split(from).length !== 2) throw new Error(`BASE_PROBE has no single ${JSON.stringify(from)}`);
  return BASE_PROBE.replace(from, to);
};
const appWith = (from: string, to: string): string => {
  if (BASE_APP.split(from).length !== 2) throw new Error(`BASE_APP has no single ${JSON.stringify(from)}`);
  return BASE_APP.replace(from, to);
};

const FORMAT = /^src\/[^:]+\.tsx?:[1-9][0-9]*: rule [1-5]: \S.*$/u;

/** Asserts that `files` fails with `<path>:<line>: rule <rule>:` (line: a needle of that file's text, or a number), and that every failure has the format. */
function expectRejected(files: ReadonlyMap<string, string>, path: string, at: string | number, rule: number): string[] {
  const failures = checkBrand(files);
  const line = typeof at === 'number' ? at : lineWith(files.get(path) ?? '', at);
  const prefix = `${path}:${line}: rule ${rule}:`;
  expect(failures.filter((f) => f.startsWith(prefix)), `${prefix} in\n${failures.join('\n')}`).not.toEqual([]);
  for (const f of failures) expect(f).toMatch(FORMAT);
  return failures;
}

describe('the fixtures', () => {
  it('BASE passes: the shape of AM5-1 and AM5-5 is accepted', () => {
    expect(checkBrand(BASE)).toEqual([]);
  });

  it('a failure is `<path>:<line>: rule <n>: <what>`', () => {
    const files = tree({ 'src/main/other.ts': lines('export const a = 1;', "export const x = 'y' as AppReason;") });
    expect(checkBrand(files)).toEqual([expect.stringMatching(/^src\/main\/other\.ts:2: rule 2: \S/u)]);
  });
});

describe('rule 1: toolReason only in probe.ts, one import specifier and one call', () => {
  const OTHER = 'src/main/other.ts';

  it('rejects a second call in probe.ts, at its line', () => {
    const probe = probeWith('  throw new ProbeError(toolReason(reason));', "  if (reason === '') throw new ProbeError(toolReason('second'));\n  throw new ProbeError(toolReason(reason));");
    expectRejected(tree({ [PROBE]: probe }), PROBE, "toolReason('second')", 1);
  });

  it('rejects a call in another file, at the call and at its import', () => {
    const other = lines("import { toolReason } from './appReason';", "export const t = toolReason('x');");
    const files = tree({ [OTHER]: other });
    expectRejected(files, OTHER, "toolReason('x')", 1);
    expectRejected(files, OTHER, 'import { toolReason }', 1);
  });

  it('rejects an import with no call: in another file at the import, and in probe.ts (no call) at line 1', () => {
    expectRejected(tree({ [OTHER]: "import { toolReason } from './appReason';\nexport const a = 1;" }), OTHER, 'import { toolReason }', 1);
    expectRejected(tree({ [PROBE]: probeWith('  throw new ProbeError(toolReason(reason));', '  throw new ProbeError(UNREADABLE);') }), PROBE, 1, 1);
  });

  it('rejects an alias `const t = toolReason` in probe.ts, at its line', () => {
    const probe = probeWith('  throw new ProbeError(toolReason(reason));', '  const t = toolReason;\n  throw new ProbeError(toolReason(reason));\n  void t;');
    expectRejected(tree({ [PROBE]: probe }), PROBE, 'const t = toolReason', 1);
  });

  it('rejects `import { toolReason as t }` in probe.ts, at the import (and the missing call at line 1)', () => {
    let probe = probeWith("import { toolReason, UNREADABLE, type AppReason, type ToolReason } from './appReason';", "import { toolReason as t, UNREADABLE, type AppReason, type ToolReason } from './appReason';");
    probe = probe.replace('throw new ProbeError(toolReason(reason));', 'throw new ProbeError(t(reason));');
    const files = tree({ [PROBE]: probe });
    expectRejected(files, PROBE, 'toolReason as t', 1);
    expectRejected(files, PROBE, 1, 1);
  });

  it('rejects zero calls: probe.ts with no toolReason at all fails at line 1', () => {
    const probe = probeWith("import { toolReason, UNREADABLE, type AppReason, type ToolReason } from './appReason';", "import { UNREADABLE, type AppReason, type ToolReason } from './appReason';").replace('toolReason(reason)', 'UNREADABLE');
    const failures = expectRejected(tree({ [PROBE]: probe }), PROBE, 1, 1);
    expect(failures.some((f) => f.includes('never called'))).toBe(true);
  });

  it('rejects the other forms of a reference: an export specifier, `import type`, a renamed import into the name, a property name, `typeof`, a second import', () => {
    expectRejected(tree({ [OTHER]: "export { toolReason } from './appReason';" }), OTHER, 1, 1);
    expectRejected(tree({ [OTHER]: "import type { toolReason } from './appReason';\nexport type T = typeof toolReason;" }), OTHER, 'import type', 1);
    expectRejected(tree({ [OTHER]: "export type T = typeof import('./appReason').toolReason;" }), OTHER, 1, 1);
    expectRejected(tree({ [OTHER]: "export const o = { toolReason: 1 };\nexport const n = o.toolReason;" }), OTHER, 2, 1);
    expectRejected(tree({ [PROBE]: `${BASE_PROBE}\nexport { toolReason };` }), PROBE, 'export { toolReason }', 1);
    const twoImports = `import { toolReason } from './appReason';\n${BASE_PROBE}`;
    expectRejected(tree({ [PROBE]: twoImports }), PROBE, 1, 1);
    const intoName = probeWith("import { toolReason, UNREADABLE, type AppReason, type ToolReason } from './appReason';", "import { serverAnswered as toolReason, UNREADABLE, type AppReason, type ToolReason } from './appReason';");
    expectRejected(tree({ [PROBE]: intoName }), PROBE, 1, 1);
  });

  it('rejects a reference in probe.ts that is neither the import nor the call: `new`, a parenthesised reference that is not called', () => {
    expectRejected(tree({ [PROBE]: `${BASE_PROBE}\nfunction toolReason2(): void { void new toolReason('x'); }` }), PROBE, "new toolReason('x')", 1);
    const parenAlias = probeWith('  throw new ProbeError(toolReason(reason));', '  const t = (toolReason);\n  throw new ProbeError(toolReason(reason));\n  void t;');
    expectRejected(tree({ [PROBE]: parenAlias }), PROBE, 'const t = (toolReason)', 1);
  });

  it('accepts the one call through parentheses: `(toolReason)(reason)` and `((toolReason))(reason)` are the one call (finding 4)', () => {
    expect(checkBrand(tree({ [PROBE]: probeWith('  throw new ProbeError(toolReason(reason));', '  throw new ProbeError((toolReason)(reason));') }))).toEqual([]);
    expect(checkBrand(tree({ [PROBE]: probeWith('  throw new ProbeError(toolReason(reason));', '  throw new ProbeError(((toolReason))(reason));') }))).toEqual([]);
  });

  it('rejects a second call through parentheses, at its line', () => {
    const probe = probeWith('  throw new ProbeError(toolReason(reason));', "  if (reason === '') throw new ProbeError((toolReason)('second'));\n  throw new ProbeError(toolReason(reason));");
    expectRejected(tree({ [PROBE]: probe }), PROBE, "(toolReason)('second')", 1);
  });

  it('accepts toolReason inside appReason.ts itself, and in a comment, a string, a template and JSDoc anywhere', () => {
    const other = lines(
      '// toolReason(x) in a line comment, and x as AppReason',
      '/* toolReason(y) in a block comment */',
      '/** @param r toolReason(r) and x as AppReason, in JSDoc */',
      "export const s = 'toolReason(z) and x as AppReason';",
      'export const t = `toolReason(w) and x as ToolReason`;',
    );
    expect(checkBrand(tree({ [OTHER]: other, [PROBE]: `// toolReason(again) in probe.ts\n${BASE_PROBE}` }))).toEqual([]);
  });

  it('accepts toolReason in a file outside src/ (a spec): the check reads only what the real scan reads (finding 5)', () => {
    const spec = lines("import { toolReason } from '../src/main/appReason';", "export const t = toolReason('x');", "export const u = toolReason('y') as unknown as string;");
    expect(checkBrand(tree({ 'tests/example.test.ts': spec }))).toEqual([]);
    expect(checkBrand(tree({ 'scripts/tool.ts': "import { toolReason } from '../src/main/appReason';\nexport const a = toolReason('x') as AppReason;" }))).toEqual([]);
    // The same text under src/ is read and fails.
    expectRejected(tree({ 'src/main/example.ts': spec }), 'src/main/example.ts', "toolReason('x')", 1);
  });
});

describe('rule 2: no assertion or type predicate that names a brand, outside appReason.ts', () => {
  const OTHER = 'src/main/other.ts';
  const head = "import type { AppReason, ToolReason } from './appReason';\nimport * as ns from './appReason';\ndeclare const x: string;\n";
  const rejected: [string, string][] = [
    ['x as AppReason', 'export const a = x as AppReason;'],
    ['x as ToolReason', 'export const a = x as ToolReason;'],
    ['<AppReason>x', 'export const a = <AppReason>x;'],
    ['x as readonly AppReason[]', 'export const a = [x] as readonly AppReason[];'],
    ['function f(s: string): s is AppReason', 'export function f(s: string): s is AppReason { return s.length > 0; }'],
    ['asserts s is AppReason', 'export function f(s: string): asserts s is AppReason { if (s === "") throw new Error("x"); }'],
    ['x as unknown as AppReason (the outer one names it)', 'export const a = x as unknown as AppReason;'],
    ['x as ns.AppReason (a qualified name)', 'export const a = x as ns.AppReason;'],
    ["x as import('./appReason').ToolReason", "export const a = x as import('./appReason').ToolReason;"],
    ['x as Promise<AppReason> (a type argument of the asserted type)', 'export const a = Promise.resolve(x) as Promise<AppReason>;'],
    ['x as AppReason | null', 'export const a = x as AppReason | null;'],
    ['an arrow with a predicate on ToolReason', 'export const g = (s: unknown): s is ToolReason => typeof s === "string";'],
    ['a method with a predicate', 'export class C { is(s: string): s is AppReason { return s !== ""; } }'],
  ];
  it.each(rejected)('rejects %s, at its line', (_name, line) => {
    const text = `${head}${line}`;
    expectRejected(tree({ [OTHER]: text }), OTHER, line, 2);
  });

  it('rejects a brand assertion in probe.ts too', () => {
    const probe = probeWith('  throw new ProbeError(toolReason(reason));', '  if (reason) throw new ProbeError(reason as AppReason);\n  throw new ProbeError(toolReason(reason));');
    expectRejected(tree({ [PROBE]: probe }), PROBE, 'reason as AppReason', 2);
  });

  it('accepts what is not an assertion: satisfies, Set<AppReason>, Promise<AppReason>, `: AppReason | null`, an `as` to another type', () => {
    const other = lines(
      "import { UNREADABLE, type AppReason } from './appReason';",
      'declare const x: string;',
      'export const m = { a: UNREADABLE } satisfies Record<string, AppReason>;',
      'export const s: Set<AppReason> = new Set<AppReason>([UNREADABLE]);',
      'export async function f(): Promise<AppReason> { return UNREADABLE; }',
      'export let k: AppReason | null = null;',
      'export const n = x as string;',
      'export const c = { a: 1 } as const;',
      'export function g(v: unknown): v is string { return typeof v === "string"; }',
      'export type R = AppReason[];',
    );
    expect(checkBrand(tree({ 'src/main/other.ts': other }))).toEqual([]);
  });

  it('accepts a .tsx file with JSX, parsed as TSX: `<AppReason>{x}</AppReason>` there is an element, not an assertion', () => {
    const view = lines(
      "import type { AppReason } from '../../main/appReason';",
      'declare const x: string;',
      'declare function AppReason(props: { children: string }): null;',
      'export const a = <div title="x as AppReason">{"toolReason(y)"}</div>;',
      'export const b = <AppReason>{x}</AppReason>;',
      'export const c = (r: AppReason | null): string => r ?? "";',
    );
    expect(checkBrand(tree({ 'src/renderer/src/View.tsx': view }))).toEqual([]);
    // The same text as .ts is read as an assertion: the extension decides the script kind.
    expect(checkBrand(tree({ 'src/renderer/src/View.ts': view })).some((f) => f.startsWith('src/renderer/src/View.ts:5: rule 2:'))).toBe(true);
  });

  it('accepts appReason.ts asserting its own brands (mint, serverAnswered, toolReason, the predicate of isAppReason)', () => {
    expect(BASE_APP).toContain('as AppReason');
    expect(BASE_APP).toContain('s is AppReason');
    expect(checkBrand(BASE)).toEqual([]);
  });
});

describe('rule 3: no class extends ProbeError', () => {
  const OTHER = 'src/main/other.ts';
  it.each([
    ['class X extends ProbeError', 'export class X extends ProbeError {}'],
    ['a class expression', 'export const C = class extends ProbeError {};'],
    ['through a namespace', 'export class X extends probe.ProbeError {}'],
    ['through parentheses and a cast', 'export class X extends (ProbeError as typeof Error) {}'],
  ])('rejects %s, at its line', (_name, line) => {
    const text = `import * as probe from './probe';\nimport { ProbeError } from './probe';\n${line}`;
    expectRejected(tree({ [OTHER]: text }), OTHER, line, 3);
  });

  it('rejects a subclass inside probe.ts', () => {
    expectRejected(tree({ [PROBE]: `${BASE_PROBE}\nexport class Late extends ProbeError {}` }), PROBE, 'class Late', 3);
  });

  it('accepts ProbeError extending Error, instanceof, and an interface that extends it', () => {
    const other = lines("import { ProbeError } from './probe';", 'export const is = (e: unknown): boolean => e instanceof ProbeError;', 'export interface Shaped extends ProbeError { extra: 1 }');
    expect(checkBrand(tree({ [OTHER]: other }))).toEqual([]);
  });
});

describe('rule 4: the accepted set is built once, in appReason.ts', () => {
  it('rejects a second `new Set`, at its line', () => {
    const app = appWith('const SERVER_ANSWERED', "const OTHER = new Set(['x']);\nconst SERVER_ANSWERED");
    expectRejected(tree({ [APP_REASON]: app }), APP_REASON, "new Set(['x'])", 4);
  });

  it('rejects `new Set([...Object.values(TEXTS), x])`', () => {
    const app = appWith('new Set(Object.values(TEXTS))', "new Set([...Object.values(TEXTS), 'x'])");
    expectRejected(tree({ [APP_REASON]: app }), APP_REASON, 'new Set([', 4);
  });

  it('rejects another argument to the one Set: Object.values of another object, Object.keys(TEXTS), no argument', () => {
    expectRejected(tree({ [APP_REASON]: appWith('Object.values(TEXTS)', 'Object.values({ ...TEXTS })') }), APP_REASON, 'new Set(', 4);
    expectRejected(tree({ [APP_REASON]: appWith('Object.values(TEXTS)', 'Object.keys(TEXTS)') }), APP_REASON, 'new Set(', 4);
    expectRejected(tree({ [APP_REASON]: appWith('new Set(Object.values(TEXTS))', 'new Set<string>()') }), APP_REASON, 'new Set<string>()', 4);
  });

  it('rejects the one `new Set(Object.values(TEXTS))` moved into isAppReason (built again on every call), at its line (finding 3)', () => {
    let app = appWith('const ACCEPTED: ReadonlySet<string> = new Set(Object.values(TEXTS));\n', '');
    app = app.replace(
      "export function isAppReason(s: unknown): s is AppReason { return typeof s === 'string' && (ACCEPTED.has(s) || SERVER_ANSWERED.test(s)); }",
      "export function isAppReason(s: unknown): s is AppReason { const ACCEPTED: ReadonlySet<string> = new Set(Object.values(TEXTS)); return typeof s === 'string' && (ACCEPTED.has(s) || SERVER_ANSWERED.test(s)); }",
    );
    expect(app.split('new Set(').length - 1, 'the check of this spec: one Set, inside isAppReason').toBe(1);
    const failures = expectRejected(tree({ [APP_REASON]: app }), APP_REASON, 'export function isAppReason', 4);
    expect(failures.some((f) => f.includes('module-level `const`'))).toBe(true);
  });

  it.each([
    ['a module-level `let`', 'let ACCEPTED: ReadonlySet<string> = new Set(Object.values(TEXTS));'],
    ['a module-level `var`', 'var ACCEPTED: ReadonlySet<string> = new Set(Object.values(TEXTS));'],
    ['a `const` in a block', '{ const ACCEPTED: ReadonlySet<string> = new Set(Object.values(TEXTS)); void ACCEPTED; }'],
    ['a `const` in an arrow function', 'const build = (): ReadonlySet<string> => { const ACCEPTED: ReadonlySet<string> = new Set(Object.values(TEXTS)); return ACCEPTED; };'],
    ['a static field of a class', 'class Holder { static readonly ACCEPTED: ReadonlySet<string> = new Set(Object.values(TEXTS)); }'],
    ['a parenthesised initialiser of a module-level `let`', 'let ACCEPTED = (new Set(Object.values(TEXTS)));'],
    ['a parenthesised `const` in a function', 'function build(): ReadonlySet<string> { const ACCEPTED = (new Set(Object.values(TEXTS))) satisfies ReadonlySet<string>; return ACCEPTED; }'],
  ])('rejects the one Set as %s, at its line (finding 3)', (_name, line) => {
    const app = appWith('const ACCEPTED: ReadonlySet<string> = new Set(Object.values(TEXTS));', line);
    expectRejected(tree({ [APP_REASON]: app }), APP_REASON, line, 4);
  });

  it('accepts the one Set with a type argument, still the initialiser of a module-level `const`', () => {
    expect(checkBrand(tree({ [APP_REASON]: appWith('new Set(Object.values(TEXTS))', 'new Set<string>(Object.values(TEXTS))') }))).toEqual([]);
  });

  // Codex closure review of amendment 5 (NON-BLOCKING): parentheses, `as` and `satisfies` around the one Set are walked up before the check;
  // the set is still built once, when the module loads. (Until this fix the `as` form was a rejected fixture.)
  it.each([
    ['in parentheses', 'const ACCEPTED = (new Set(Object.values(TEXTS)));'],
    ['in parentheses, then `satisfies`', 'const ACCEPTED = (new Set(Object.values(TEXTS))) satisfies ReadonlySet<string>;'],
    ['wrapped in an assertion', 'const ACCEPTED = new Set(Object.values(TEXTS)) as ReadonlySet<string>;'],
    ['in nested parentheses, `as` and `satisfies`', 'const ACCEPTED = ((new Set(Object.values(TEXTS)) as ReadonlySet<string>)) satisfies ReadonlySet<string>;'],
  ])('accepts the one Set as the initialiser of a module-level `const` %s', (_name, line) => {
    expect(checkBrand(tree({ [APP_REASON]: appWith('const ACCEPTED: ReadonlySet<string> = new Set(Object.values(TEXTS));', line) }))).toEqual([]);
  });

  it('rejects no `new Set` at all, at line 1', () => {
    expectRejected(tree({ [APP_REASON]: appWith('new Set(Object.values(TEXTS))', "new Map([['a', 'b']]) as unknown as ReadonlySet<string>") }), APP_REASON, 1, 4);
  });

  it.each([
    ['a spread', "  ...{ EXTRA: 'x' },"],
    ['a non-literal value (an identifier)', '  EXTRA: String(1),'],
    ['a template with a substitution', '  EXTRA: `server ${1}`,'],
    ['a concatenation', "  EXTRA: 'a' + 'b',"],
    ['a computed key', "  ['EXTRA']: 'x',"],
    ['a shorthand property', '  SERVER_ANSWERED,'],
    ['a method', "  EXTRA() { return 'x'; },"],
  ])('rejects %s in TEXTS, at its line', (_name, entry) => {
    const app = appWith("  PROTECTED: 'protected',", `  PROTECTED: 'protected',\n${entry}`);
    expectRejected(tree({ [APP_REASON]: app }), APP_REASON, entry, 4);
  });

  it('rejects a TEXTS that is not `as const`, or not an object literal, or declared twice, or missing', () => {
    expectRejected(tree({ [APP_REASON]: appWith('} as const;', '};') }), APP_REASON, 'const TEXTS', 4);
    const twice = appWith('const ACCEPTED', "const TEXTS2 = 1;\nfunction later(): void { const TEXTS = { A: 'a' } as const; void TEXTS; }\nconst ACCEPTED");
    expectRejected(tree({ [APP_REASON]: twice }), APP_REASON, 'function later', 4);
    const renamed = BASE_APP.split('TEXTS').join('TABLE');
    expectRejected(tree({ [APP_REASON]: renamed }), APP_REASON, 1, 4);
  });

  it('accepts `} as const satisfies Record<string, string>`: the same `as const` object literal (finding 4)', () => {
    expect(checkBrand(tree({ [APP_REASON]: appWith('} as const;', '} as const satisfies Record<string, string>;') }))).toEqual([]);
  });

  it('accepts a parenthesized const table under satisfies and still checks the literal entries', () => {
    const app = appWith('const TEXTS = {', 'const TEXTS = (({')
      .replace('} as const;', '} as const) satisfies Record<string, string>);');
    expect(checkBrand(tree({ [APP_REASON]: app }))).toEqual([]);
    const invalid = app.replace("  PROTECTED: 'protected',", '  PROTECTED: String(1),');
    expectRejected(tree({ [APP_REASON]: invalid }), APP_REASON, 'PROTECTED: String(1)', 4);
    expectRejected(tree({ [APP_REASON]: app.replace('} as const)', '})') }), APP_REASON, 'const TEXTS', 4);
  });

  it('rejects a non-literal TEXTS value under `as const satisfies`, at its line, and `satisfies` with no `as const`', () => {
    const entry = '  EXTRA: String(1),';
    const app = appWith('} as const;', '} as const satisfies Record<string, string>;').replace("  PROTECTED: 'protected',", `  PROTECTED: 'protected',\n${entry}`);
    expectRejected(tree({ [APP_REASON]: app }), APP_REASON, entry, 4);
    expectRejected(tree({ [APP_REASON]: appWith('} as const;', '} satisfies Record<string, string>;') }), APP_REASON, 'const TEXTS', 4);
  });

  it.each([
    ['an import declaration', "import { x } from './x';"],
    ['an import type declaration', "import type { Y } from './y';"],
    ['a side-effect import', "import './z';"],
  ])('rejects %s, at its line', (_name, line) => {
    expectRejected(tree({ [APP_REASON]: `${line}\n${BASE_APP}` }), APP_REASON, 1, 4);
  });

  it.each([
    ['.add(', "(ACCEPTED as Set<string>).add('x');"],
    ['.delete(', "(ACCEPTED as Set<string>).delete('protected');"],
    ['.clear(', '(ACCEPTED as Set<string>).clear();'],
    ['.add( on another receiver', "const o = { add: (s: string) => s }; o.add('x');"],
  ])('rejects a call to %s, at its line', (_name, line) => {
    expectRejected(tree({ [APP_REASON]: `${BASE_APP}\n${line}` }), APP_REASON, line, 4);
  });

  it('accepts .has( and .test( (reads), and a non-literal or a second Set outside appReason.ts', () => {
    expect(BASE_APP).toContain('ACCEPTED.has(s)');
    const other = lines("export const s = new Set<string>(['a']);", "s.add('b');", 's.clear();');
    expect(checkBrand(tree({ 'src/main/other.ts': other }))).toEqual([]);
  });
});

describe('rule 5: not vacuous', () => {
  it('rejects an empty map, at appReason.ts:1', () => {
    expect(checkBrand(new Map())).toEqual([expect.stringMatching(/^src\/main\/appReason\.ts:1: rule 5: /u)]);
  });

  it('rejects a map with only files that are not scanned (.js, .d.ts, .json), at appReason.ts:1', () => {
    const files = new Map([
      ['src/main/a.js', 'export const a = 1;'],
      ['src/main/env.d.ts', 'declare const x: 1;'],
      ['src/main/x.json', '{}'],
    ]);
    expect(checkBrand(files)).toEqual([expect.stringMatching(/^src\/main\/appReason\.ts:1: rule 5: /u)]);
  });

  it('rejects a map without appReason.ts, at appReason.ts:1', () => {
    expectRejected(tree({ [APP_REASON]: null }), APP_REASON, 1, 5);
    expectRejected(tree({ [APP_REASON]: null, [PROBE]: null }), APP_REASON, 1, 5);
  });

  it('rejects a map without probe.ts, at probe.ts:1', () => {
    expectRejected(tree({ [PROBE]: null }), PROBE, 1, 5);
  });

  it('does not read a .js file (an accepted limit): toolReason in one is not seen', () => {
    expect(checkBrand(tree({ 'src/main/late.js': "export const t = toolReason('x');" }))).toEqual([]);
  });
});
