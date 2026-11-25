// A3 amendment 4 (docs/plans/2026-11-25-phase2-a3-amendment-4.md), which narrows AM3-3 of amendment 3
// (docs/plans/2026-11-25-phase2-a3-amendment-3.md). Where the two differ, amendment 4 wins.
//
// PURPOSE (AM4-1). The guard keeps a fixed app text from silently falling to UNREADABLE, and makes a new, unreviewed reason source visible. It is
// NOT a security boundary: the run-time barrier is `isAppReason` in `safeMessage` (src/main/handoff.ts), and the page leak stays closed there in
// every case. The guard catches honest mistakes; deliberate obfuscation is an accepted limit (AM4-4, listed under "Accepted limits" below).
// It builds a `ts.Program` over every `.ts` file under src/main/ and uses its `TypeChecker` to check each `new ProbeError(arg)` and each
// `killOnce(arg)` call. It must catch these, each with file and line (AM4-1), and it still catches a little more (see "Beyond AM4-1"):
//   - a string literal or template as a `ProbeError` or `killOnce` argument;
//   - an identifier or `serverAnswered` call that does not resolve, through the checker, to the AM3-2 export of that name (a shadowing local fails);
//   - an argument form outside AM4-2;
//   - a `new ProbeError(...)` with a dynamic argument that is not one of the three pinned sites;
//   - a pinned site missing, or present more than once;
//   - a `killReason` write missing, duplicated, outside `killOnce`, or of a reassigned `killOnce` parameter;
//   - `extends ProbeError`, an alias of `ProbeError` (`const PE = ProbeError`), or an import or export of it under another name;
//   - a write to `reason` by plain member access (`x.reason =`, `x['reason'] =`), `Object.assign`, `Object.defineProperty` or `Reflect.set`, called
//     directly, onto a value whose static type is `ProbeError`.
//
// Enumeration. Everything below is decided by BINDINGS (what a name resolves to, through imports, re-exports and aliases), never by how a name is
// spelled:
//   allowed forms of `arg`. AM4-2: around an argument (and around each branch of `?:` and `??`) only parentheses and `as` casts are unwrapped. A
//   non-null `!`, `satisfies` or an angle-bracket assertion `<T>` is a form of its own and fails. The constructor and the write targets keep the
//   broad unwrapping (`new ProbeError!(x)` and `Object.assign(err!, ...)` are still found).
//     1. an identifier that resolves to the exported `export const NAME` declaration of an AM3-2 constant, in probe.ts (STOPPED_EARLY,
//        UNREADABLE, TIMED_OUT, NOT_INSTALLED, UNREACHABLE, WEB_PAGE) or ytdlp/parse.ts (GENERIC_FAILURE, PROTECTED, LOGIN_REQUIRED);
//     2. a call whose callee resolves to probe.ts's exported `serverAnswered`;
//     3. `a ? b : c` or `a ?? b`, each branch an allowed form;
//     4. an identifier that resolves to one of the three named dynamic sites (DYNAMIC_SITES), each exactly one declaration and exactly one use,
//        and that use is a `new ProbeError(<it>)`: a `killOnce(<it>)` argument is counted apart, is an extra use, and never stands in for the
//        construction (fix loop 5, finding 3).
//        AM4-3: the close handler's `reason` must be a `const` declared with the checked initialiser, and is never written later. A `let` (even
//        never reassigned), a `var`, a destructured binding, or any later write fails. The checked initialiser has a shape, resolved by the
//        checker (fix loop 5, finding 1): `killReason ?? (overCap ? UNREADABLE : null)`, that is, the killReason of `run` takes precedence, and the
//        rest gives the UNREADABLE of probe.ts when the `overCap` of `run` is true and null otherwise (parentheses and `as` are looked through).
//        The guard counts reason SITES, not listeners. A site is a binding named `reason`, in a handler of a `close` listener of `run` (written
//        inline or as a name that resolves to a function: `const onClose = () => {}`, `function onClose() {}`; finding 7), that is DERIVED from
//        killReason: its initialiser mentions it. A second, unrelated `close` (or other) listener that declares no such binding passes, and so does
//        a binding named `reason` that is not derived from killReason (a callback parameter `reason => {}`, a `const reason = 'x'`; finding 2): it
//        is an ordinary local, and used as a ProbeError or killOnce argument it fails there as a name that is neither a constant nor a site. A
//        second binding derived from killReason fails ("declared 2 times"). A close handler reason that drops killReason (`overCap ? UNREADABLE :
//        null`) is not derived, so the site has no declaration, and the guard fails on that.
//   other checks, each its own failure:
//     - no `new ProbeError` found at all;
//     - `new X(...)` is a ProbeError construction when X resolves to probe.ts's `ProbeError` class (any alias, `!`, parentheses, casts,
//       bracket access, a namespace import) or when the type of the `new` expression is ProbeError (a constructor held in a variable);
//     - `extends`: a class whose heritage expression resolves to ProbeError, or has the type of its constructor;
//     - any other use of ProbeError as a value (an alias such as `const PE = ProbeError`), and an import or export of it under another name;
//     - `killReason`: one `let killReason ... = null` in `run`, exactly one write after it, and that write is `killReason = <param>` inside
//       the one `killOnce` declared in `run`, where `<param>` is killOnce's first parameter and killOnce never writes it: not by an assignment, and
//       not by a declaration that binds it again and gives it a value (`var reason = x`, `var { reason } = x`, `for (var reason of xs)`; finding 4;
//       an uninitialised `var reason: string;` writes nothing). A missing write is anchored to killOnce (AM4-1);
//     - any use of `killOnce` other than a call (an alias would hide a call);
//     - for every allowed identifier, `isAppReason(value)` of its imported value is true (the list and the Set cannot drift apart).
//   Beyond AM4-1 (kept as built in fix loop 3; AM4-4 says any of the limits below may still be caught, none is required):
//     - a write to a `reason` property (dot, bracket, a key that is not a literal, destructuring, `for ... of`, `++`), `Object.assign`,
//       `Object.defineProperty`, `Object.defineProperties`, `Reflect.set` and `Reflect.defineProperty` fail when the target can be a
//       ProbeError: its checker type is `any` or `unknown`, or ProbeError and that type are assignable in either direction (a subtype, or a
//       supertype such as Error or object). The type is read at the value and at each cast around it. A fresh object literal, or a type that
//       cannot be a ProbeError (a Settings or a Job), is accepted. `Reflect.set(target, key, value, receiver)` writes on its receiver when it
//       has one, so an explicit receiver is checked like the target (finding 5), and a spread before it fails. An `Object.assign` whose sources
//       are all object literals with statically known keys, none of them `reason`, writes no reason and is accepted (`Object.assign(err, { name:
//       'x' })`; finding 8); a spread, a computed key that is not a literal and a source that is not an object literal are looked at as before.
//       Object and Reflect are found by the TYPE of the object of the member, so
//       `(Object as any).assign`, `const O = Object` and `globalThis.Object` count; a receiver the checker cannot type (any) is looked at
//       for a target typed as related to ProbeError. The member taken as a value, taken out by destructuring or indexed by a key that is not a
//       literal fails;
//     - the ways round the name: the `constructor` or `__proto__` of a value that can be a ProbeError (`new (err.constructor as any)(text)`),
//       and a member of the module named by a constant key (`ns[K]`).
//   Things that are not forms and so fail: a literal string (even one equal to an app text), a template, `||`, `+`, a call other than
//   serverAnswered, a property of an object (`probe.UNREADABLE` too: the amendment lists identifiers), a spread, no argument, two arguments, and a
//   `!`, `satisfies` or `<T>` around an argument (AM4-2).
//
// TEST CONTRACT (the amendments fix the rules; the spec fixes the rest):
//   - Fix loop 6 (run 5, finding 2 only; its other findings are open in TODO.md): a pinned destructured binding has no default initialiser, and any default fails (section "2i"; 406 tests now, the run time below was measured at 392).
//   - Fix loop 5 (the fourth Codex review of this guard, run 4, findings 1-8: six BLOCKING and two NON-BLOCKING, each a gap against amendment 4's own
//     wording; the findings file is git-ignored). Each finding's counterexample is a fixture, and each was run against the guard before the fix:
//       1. BLOCKING. A close handler reason that drops killReason (`const reason = overCap ? UNREADABLE : null`) passed, because each expression
//          was only checked as an allowed form. Now the initialiser has the AM4-3 shape (`killReason ?? (overCap ? UNREADABLE : null)`), resolved by
//          the checker; Codex's literal fixture is not derived from killReason, so the site has no declaration and its use is not a site (pinned
//          table), and each derived but wrong shape fails at the declaration (section "2h", finding 1 rows).
//       2. BLOCKING. A callback parameter `reason` in an unrelated listener counted as a second site. A site is now a binding derived from
//          killReason. Accepted fixtures: that parameter, a function-expression parameter, an underived local, a destructured one, one inside the
//          real handler, one in the exit listener. A second derived binding still fails (destructured, parameter default, named handler).
//          Consequence for two older fixtures: "its use moved to a different local reason" now says the real use was not found (that local is not
//          derived), and "the close handler's reason built by a call" uses `String(killReason)` (it must be derived to be the site).
//       3. BLOCKING. `killOnce(reason); reject(new ProbeError(UNREADABLE));` passed, because a killOnce argument counted as the pinned use. Uses
//          are now counted apart: each site needs exactly one construction, and a killOnce argument is an extra use (pinned table).
//       4. BLOCKING. `var reason = someVar;` in killOnce rebound the checked parameter unseen. The parameter's symbol lists its declarations: an
//          initialised `var`, a destructuring one, a for-in or for-of head and a function declaration each count as a write; `var reason: string;`
//          and a `var` of a nested function (another binding) are accepted.
//       5. BLOCKING. `Reflect.set({}, 'reason', 'x', err)` writes on the receiver. The fourth argument is checked like the target, and a spread
//          before it fails (it hides the receiver).
//       6. BLOCKING. AM4-1 wants file and line on every violation. A missing use is anchored to its declaration, a missing killReason write to
//          killOnce, a missing declaration, close listener or killOnce to the enclosing function, and a missing top-level function, an AM3-2
//          constant, serverAnswered or ProbeError to its declaration in the file (line 1 when there is none; "found no new ProbeError" to the first
//          file). `LINED` is asserted on every violation of every mutant and of the pinned table, and the table asserts the anchor line.
//       7. NON-BLOCKING. `const onClose = () => {...}; child.on('close', onClose)` gave "found 0". A name is resolved to its function (a const
//          arrow, a function expression, a function declaration, through a cast, or a plain alias `const h = onClose`) before the search. Accepted fixtures, and rejected ones that
//          show the named handler is searched (a `let` reason, a second site, a dropped overflow branch).
//       8. NON-BLOCKING. `Object.assign(err, { name: 'Failure' })` failed. Sources that are object literals with statically known keys, none of
//          them `reason`, are accepted; `reason` (quoted, computed, a literal-typed key, shorthand, getter, method), a spread, a key that is not a
//          literal and a source that is not an object literal fail. Consequence: `Object.assign(anyThing, { b: 1 })` was a rejected fixture and
//          is now accepted (its keys are known and exclude reason); the rejected one is `Object.assign(anyThing, asObject)`.
//   - Amendment 4, section 2, applied to the fix loop 3 guard (below):
//       1. AM4-2. `UNREADABLE!`, `UNREADABLE satisfies string` and `<string>UNREADABLE` as a ProbeError argument, and `killOnce(WEB_PAGE!)`, were
//          accepted fixtures and are now rejected ones (section "2e" of the mutants), each with neighbours: in parentheses, under or over an `as`, in
//          a branch of `?:`, left of `??`, on a `serverAnswered` call, through the namespace import, at a dynamic site (`reason!` in probeUrl), in
//          the close handler's initialiser, in killOnce. The accepted list keeps parentheses and `as`, and the broad unwrapping of the constructor.
//       2. AM4-3. The close handler's `reason` must be a `const` with the checked initialiser: `let` (never reassigned), `var`, a destructured binding
//          and a `let` reassigned (by `=`, `??=` or destructuring) before the construction are rejected fixtures (section "2f"); a `const` that
//          is written later (a type error, so it is in the pinned-declaration table, which does not type-check) is rejected too. Sites are counted,
//          not listeners: the old "two close handlers in run" mutant is reversed to an accepted fixture (a second, unrelated `close` listener,
//          after or before the real one), and a second reason site (a second `const reason`, in another listener or in a block of the same handler)
//          is a rejected one (section "2g"). With no `close` listener at all the message is now "run must have a `.on('close', handler)` (found 0)".
//       3. Two existing mutants changed their message, not their verdict: `new ProbeError(someVar!)` and `killOnce(someVar!)` still fail, and now
//          say `NonNullExpression` (the form is not allowed) instead of "neither an AM3-2 constant nor a named dynamic site".
//       4. Every other rejected fixture still fails and every other accepted fixture still passes.
//   - Fix loop 3 (the second Codex review of this guard, findings 1-3, all BLOCKING; the findings file is git-ignored). The guard before it matched
//     spellings in a syntax tree. Now:
//       1. Bindings, not spellings (finding 1). A parameter or local named TIMED_OUT, a local `serverAnswered`, or a different local `reason`
//          or `killReason` at a dynamic site no longer passes: each identifier must resolve, through the checker, to the intended declaration.
//       2. One expression model (finding 2). Construction, `extends`, `Object.assign` and `.reason` writes share one unwrapping (parentheses,
//          `as`, `satisfies`, `!`, `<T>`, now `unwrap`; an ARGUMENT uses the narrower `unwrapArg`, AM4-2) and one member resolution (`a.b` and
//          `a['b']`, also through a constant of a literal type). `new ProbeError!(x)` and `new (ProbeError!)(x)` get the same argument check as
//          `new ProbeError(x)`. The pinned `parseSettings` `Object.assign` site is gone: what matters is whether the target's type can be a ProbeError.
//       3. `killReason` (finding 3): exactly one write, in the real `killOnce`, of its never-assigned first parameter. Omission, duplication
//          and a reassigned parameter each fail.
//     An import of ProbeError under another name is a violation, and a construction through that alias is also checked.
//   - The analysis is `analyse(sources, env)`, a function of source texts: it builds an in-memory program (the real lib files, no @types)
//     for fixtures and over the real files for the tree. The tree test runs it on src/main with the compiler options of
//     tsconfig.node.json; the other tests run it on small fixture trees (BASE) and show that each mutant of the amendment's section 2, and
//     each bypass the review named, makes it report a violation at the line of the mutation. Names and lines in a violation:
//     `<path under src/main>:<line>: <what>` (AM4-1: every violation has both; something that is not found is anchored as fix loop 5, finding 6, says).
//   - Every fixture tree (BASE, each accepted case, each mutant) type-checks with no diagnostics: `fixture()` asserts it, so a verdict is
//     about bindings and never about an unresolved name. Two mutants (no argument, two arguments to a one-parameter constructor) carry a
//     `// @ts-expect-error` for the call itself, which is the only thing they break. The one exception is the pinned-declaration table, which
//     calls `analyse` without that assertion (a mutant there may be a type error by design, such as a write to a `const`).
//   - Beyond the amendment's list, by the same reasoning: any use of `killOnce` other than a call fails, a `killReason` declaration other than
//     `let killReason ... = null` in `run` fails, and the close handler's `reason` initialiser must itself be made of allowed forms (or null), and
//     have the AM4-3 shape (fix loop 5, finding 1).
//   - Accepted limits (AM4-4, docs/plans/2026-11-25-phase2-a3-amendment-4.md). The guard need not catch deliberate obfuscation, and these are
//     recorded as accepted: none is required, none has a test that it passes, and any of them may still be caught:
//       - a quoted or computed destructuring key that yields an `Object` writer (`const { ['assign']: a } = Object`);
//       - a member key typed as a union of names (`Object[k]` with k of type `'assign' | 'is'`);
//       - `killOnce` captured in an object or an array and called through it (`{ killOnce }.killOnce(x)`);
//       - a target or a writer reached through `any`, `unknown` or another type erasure (a write to `reason` through a value the checker types
//         as something that cannot be a ProbeError at the write and at every cast around it; `Object.assign` and its kin through a variable of
//         type any, where a call is looked at only for a target typed as related to ProbeError and destructuring from any is not seen);
//       - `.js` files under src/main (the program covers only `.ts`).
//     Also not a thing this guard checks: what a constant's value is (the tree tests compare each exported text with `isAppReason`).
//   - Run time: about 6 s for this spec (392 tests) on the development machine, measured 5.5-5.9 s (the real tree is analysed once, about
//     0.6 s cold; each fixture program about 15 ms, the lib files being parsed once and shared by every program).
//   - The AM3-2 constants are plain `export const NAME = 'text';` in probe.ts (six) and ytdlp/parse.ts (three), and RULE_REASONS is `RULES.map(...)`.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as probeModule from '../../src/main/probe';
import * as parseModule from '../../src/main/ytdlp/parse';

interface Source {
  /** Path under src/main, with `/`. */
  file: string;
  text: string;
}

/** The AM3-2 constants a construction may name, with the module (path under src/main) that exports each. */
const ALLOWED: Record<string, string> = {
  STOPPED_EARLY: 'probe.ts',
  UNREADABLE: 'probe.ts',
  TIMED_OUT: 'probe.ts',
  NOT_INSTALLED: 'probe.ts',
  UNREACHABLE: 'probe.ts',
  WEB_PAGE: 'probe.ts',
  GENERIC_FAILURE: 'ytdlp/parse.ts',
  PROTECTED: 'ytdlp/parse.ts',
  LOGIN_REQUIRED: 'ytdlp/parse.ts',
};

interface Site {
  name: string;
  /** The top-level function of probe.ts that declares it. */
  fn: string;
  /** The one declaration the checker must resolve the identifier to. */
  what: string;
  /** Why it is safe: the line the amendment gives. */
  why: string;
}

/** The named dynamic sites of AM3-3, in the order the analysis finds their declarations. Each: one declaration, one use. */
const DYNAMIC_SITES: Site[] = [
  {
    name: 'reason',
    fn: 'probeUrl',
    what: 'the `const { reason } = classifyError(...)` binding, classifyError being the one exported by ytdlp/parse.ts',
    why: "the reason from classifyError: an app text or the tool's last ERROR: line, which safeMessage turns into UNREADABLE",
  },
  {
    name: 'killReason',
    fn: 'run',
    what: 'the one `let killReason ... = null` declared in run',
    why: 'only ever a checked killOnce argument or null (the one write, checked below)',
  },
  {
    name: 'reason',
    fn: 'run',
    what: "the one declaration of `reason` inside the `.on('close', ...)` handlers of run that is derived from killReason, a `const` (AM4-3)",
    why: 'in the close handler: killReason, or UNREADABLE for output over the cap (a const; its initialiser is checked as forms)',
  },
];

interface Analysis {
  violations: string[];
  constructions: number;
  /** Calls of run's killOnce. */
  kills: number;
  /**
   * For each dynamic site, in DYNAMIC_SITES order: how many declarations were found, and where each use is. A use is a `new ProbeError(<it>)`
   * (`constructs`, the one use a site is pinned to) or a `killOnce(<it>)` argument (`kills`); `uses` is both.
   */
  sites: { declared: number; uses: string[]; constructs: string[]; kills: string[] }[];
  /** Where each write to killReason (after its null initialiser) is. */
  killWrites: string[];
  /** The syntax and semantic diagnostics of the analysed files, `file:line: text`; a fixture has none. Computed on demand. */
  diagnostics: () => string[];
}

// ---------------------------------------------------------------------------------------------------------------------------
// The program

interface Env {
  /** The absolute directory, with `/`, of the sources under src/main. */
  root: string;
  options: ts.CompilerOptions;
}

const REPO_ROOT = join(__dirname, '../..').split('\\').join('/');
const SRC_MAIN = `${REPO_ROOT}/src/main`;

/** The compiler options of the main process: the repository's own tsconfig.node.json. */
function mainOptions(): ts.CompilerOptions {
  const read = ts.readConfigFile(`${REPO_ROOT}/tsconfig.node.json`, ts.sys.readFile);
  if (read.error !== undefined) throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, '\n'));
  const { options, errors } = ts.convertCompilerOptionsFromJson((read.config as { compilerOptions: object }).compilerOptions, REPO_ROOT);
  if (errors.length > 0) throw new Error(errors.map((e) => ts.flattenDiagnosticMessageText(e.messageText, '\n')).join('\n'));
  return options;
}
const MAIN_OPTIONS = mainOptions();
const REAL_ENV: Env = { root: SRC_MAIN, options: MAIN_OPTIONS };
/** Fixtures: the same options, with no @types package (a fixture declares the few globals it needs in ambient.d.ts). */
const FIXTURE_ENV: Env = { root: '/fixture/src/main', options: { ...MAIN_OPTIONS, types: [] } };

const vkey = (path: string): string => path.split('\\').join('/').toLowerCase();

/** Files that are not part of the sources (the lib files, @types, src/shared): parsed once, shared by every program. */
const diskFiles = new Map<string, ts.SourceFile | undefined>();

function buildProgram(virtual: ReadonlyMap<string, string>, rootNames: string[], options: ts.CompilerOptions): ts.Program {
  const base = ts.createCompilerHost(options, true);
  const dirs = new Set<string>();
  for (const k of virtual.keys()) for (let i = k.lastIndexOf('/'); i > 0; i = k.lastIndexOf('/', i - 1)) dirs.add(k.slice(0, i));
  const host: ts.CompilerHost = {
    ...base,
    fileExists: (f) => virtual.has(vkey(f)) || base.fileExists(f),
    readFile: (f) => virtual.get(vkey(f)) ?? base.readFile(f),
    directoryExists: (d) => dirs.has(vkey(d).replace(/\/$/u, '')) || (base.directoryExists?.(d) ?? false),
    realpath: (p) => (virtual.has(vkey(p)) ? p : (base.realpath?.(p) ?? p)),
    getSourceFile: (f, languageVersionOrOptions, onError, shouldCreate) => {
      const text = virtual.get(vkey(f));
      if (text !== undefined) return ts.createSourceFile(f, text, languageVersionOrOptions, true);
      const key = `${f}|${JSON.stringify(languageVersionOrOptions)}`;
      if (!diskFiles.has(key)) diskFiles.set(key, base.getSourceFile(f, languageVersionOrOptions, onError, shouldCreate));
      return diskFiles.get(key);
    },
  };
  return ts.createProgram({ rootNames, options, host });
}

// ---------------------------------------------------------------------------------------------------------------------------
// Expression helpers (one model for every check)

type Wrapper = ts.ParenthesizedExpression | ts.AsExpression | ts.SatisfiesExpression | ts.NonNullExpression | ts.TypeAssertion;
const isWrapper = (n: ts.Node): n is Wrapper =>
  ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isNonNullExpression(n) || ts.isTypeAssertionExpression(n);

/** Parentheses, `as`, `satisfies`, `!` and `<T>`: none of them changes the value. */
function unwrap(e: ts.Expression): ts.Expression {
  let x = e;
  while (isWrapper(x)) x = x.expression;
  return x;
}

/**
 * AM4-2: around a `ProbeError` or `killOnce` ARGUMENT only parentheses and `as` casts are unwrapped. A non-null `!`, `satisfies` and an
 * angle-bracket assertion are not: each is a form of its own, and fails. (`unwrap` stays broad for finding the constructor and the write targets.)
 */
function unwrapArg(e: ts.Expression): ts.Expression {
  let x = e;
  while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x)) x = x.expression;
  return x;
}

/** The node that wraps `n` in the same things `unwrap` removes, as far out as they go. */
function outermost(n: ts.Node): ts.Node {
  let ctx = n;
  for (let p = ctx.parent; isWrapper(p) && p.expression === ctx; p = ctx.parent) ctx = p;
  return ctx;
}

const isAssignmentOperator = (kind: ts.SyntaxKind): boolean => kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;

/** What an assignment writes to: `[a, b.c] = x` and `({ a: b.c } = x)` write to `a` and `b.c`. Each result is unwrapped. */
function targetsOf(e: ts.Expression): ts.Expression[] {
  const x = unwrap(e);
  if (ts.isArrayLiteralExpression(x)) return x.elements.flatMap((el) => targetsOf(ts.isSpreadElement(el) ? el.expression : el));
  if (ts.isObjectLiteralExpression(x)) {
    return x.properties.flatMap((p): ts.Expression[] => {
      if (ts.isPropertyAssignment(p)) return targetsOf(p.initializer);
      if (ts.isShorthandPropertyAssignment(p)) return [p.name];
      if (ts.isSpreadAssignment(p)) return targetsOf(p.expression);
      return [];
    });
  }
  if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.EqualsToken) return targetsOf(x.left);
  return [x];
}

/** `x`, `a.x` and `a['x']` give `x`, for a cheap first filter; the binding is always decided by the checker. */
function lastName(raw: ts.Expression): string | null {
  const e = unwrap(raw);
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  if (ts.isElementAccessExpression(e)) {
    const k = unwrap(e.argumentExpression);
    return ts.isStringLiteralLike(k) ? k.text : null;
  }
  return null;
}

const isWithin = (node: ts.Node, outer: ts.Node | undefined): boolean =>
  outer !== undefined && node.getSourceFile() === outer.getSourceFile() && outer.pos <= node.pos && node.end <= outer.end;

/** The nearest function around `node`. */
function enclosingFunction(node: ts.Node): ts.Node | undefined {
  for (let p: ts.Node | undefined = node.parent; p !== undefined; p = p.parent) if (ts.isFunctionLike(p)) return p;
  return undefined;
}

/** The declaration that is a function: `function f() {}`, or `const f = () => {}` and `const f = function () {}`. */
function functionOf(decl: ts.Node): ts.FunctionLikeDeclaration | undefined {
  if (ts.isFunctionDeclaration(decl)) return decl;
  if (ts.isVariableDeclaration(decl) && decl.initializer !== undefined) {
    const init = unwrap(decl.initializer);
    if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) return init;
  }
  return undefined;
}

type Declaring = ts.VariableDeclaration | ts.ParameterDeclaration | ts.BindingElement | ts.FunctionDeclaration;
const isDeclaring = (n: ts.Node): n is Declaring => ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n) || ts.isFunctionDeclaration(n);
const declaredName = (n: Declaring): string | null => (n.name !== undefined && ts.isIdentifier(n.name) ? n.name.text : null);

/** The methods of Object and Reflect that write to the object they are given, and whether any property can be written ('every') or the key is the second argument ('keyed'). */
const WRITERS = new Map<string, 'every' | 'keyed'>([
  ['assign', 'every'],
  ['defineProperties', 'every'],
  ['defineProperty', 'keyed'],
  ['set', 'keyed'],
]);

// ---------------------------------------------------------------------------------------------------------------------------
// The analysis

/**
 * The AM3-3 checks over a set of source files, through the type checker. Reads no source from the disk (the lib files and the modules the
 * sources import from outside them come from the disk, shared across calls).
 * @returns every violation, as `<file>:<line>: <what>`, and how many constructions and killOnce calls it saw.
 */
function analyse(sources: readonly Source[], env: Env = FIXTURE_ENV): Analysis {
  const violations: string[] = [];
  const abs = (file: string): string => `${env.root}/${file}`;
  const virtual = new Map(sources.map((s): [string, string] => [vkey(abs(s.file)), s.text]));
  const program = buildProgram(virtual, sources.map((s) => abs(s.file)), env.options);
  const checker = program.getTypeChecker();
  const byFile = new Map<string, ts.SourceFile>();
  const fileName = new Map<ts.SourceFile, string>();
  for (const s of sources) {
    const sf = program.getSourceFile(abs(s.file));
    if (sf !== undefined) {
      byFile.set(s.file, sf);
      fileName.set(sf, s.file);
    }
  }

  const where = (node: ts.Node): string => {
    const sf = node.getSourceFile();
    return `${fileName.get(sf) ?? sf.fileName}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`;
  };
  const snippet = (node: ts.Node): string => node.getText().replace(/\s+/gu, ' ').slice(0, 70);
  const fail = (node: ts.Node, what: string): void => void violations.push(`${where(node)}: ${what}: ${snippet(node)}`);
  /** AM4-1: every violation carries file and line. Something absent is anchored to the node it should have been in (no snippet: there is none to show)... */
  const failAt = (node: ts.Node, what: string): void => void violations.push(`${where(node)}: ${what}`);
  /** ...and when there is no such node, to line 1 of the file. */
  const failFile = (file: string, what: string): void => void violations.push(`${file}:1: ${what}`);

  // --- bindings
  const resolve = (s: ts.Symbol | undefined): ts.Symbol | undefined => (s !== undefined && (s.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(s) : s);
  const declares = (s: ts.Symbol | undefined, decl: ts.Node | undefined): boolean => decl !== undefined && (resolve(s)?.declarations ?? []).some((d) => d === decl);
  const symbolOfType = (t: ts.Type): ts.Symbol | undefined => t.symbol as ts.Symbol | undefined;
  /** Whether the type, or a part of a union or intersection, is the class or the constructor of `decl`. */
  const typeIs = (t: ts.Type, decl: ts.Node | undefined): boolean =>
    decl !== undefined && (t.isUnionOrIntersection() ? t.types.some((p) => typeIs(p, decl)) : (symbolOfType(t)?.declarations ?? []).some((d) => d === decl));

  /** The property names a key can have: a literal, or a union of literals, of its type; `[]` for a number or symbol key; null when it is not a literal. */
  const literalNames = (arg: ts.Expression): readonly string[] | null => {
    const t = checker.getTypeAtLocation(arg);
    const parts = t.isUnion() ? t.types : [t];
    const lits = parts.filter((p): p is ts.StringLiteralType => p.isStringLiteral());
    if (lits.length === parts.length) return lits.map((l) => l.value);
    if (parts.every((p) => (p.flags & (ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.ESSymbolLike)) !== 0)) return [];
    return null;
  };
  type Access = ts.PropertyAccessExpression | ts.ElementAccessExpression;
  const isAccess = (n: ts.Node): n is Access => ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n);
  /** `a.b` gives [b]; `a['b']` and `a[k]` give the literal names of the key; a key that is not a literal gives null. */
  const namesOf = (m: Access): readonly string[] | null => (ts.isPropertyAccessExpression(m) ? [m.name.text] : literalNames(m.argumentExpression));
  const memberSymbol = (m: Access): ts.Symbol | undefined => {
    if (ts.isPropertyAccessExpression(m)) return resolve(checker.getSymbolAtLocation(m.name));
    const names = literalNames(m.argumentExpression);
    const only = names?.length === 1 ? names[0] : undefined;
    return only === undefined ? undefined : resolve(checker.getPropertyOfType(checker.getTypeAtLocation(m.expression), only));
  };
  /** The symbol an expression names (`x`, `a.x`, `a['x']`, wrappers removed), aliases resolved. */
  const symbolOf = (raw: ts.Expression): ts.Symbol | undefined => {
    const e = unwrap(raw);
    if (ts.isIdentifier(e)) return resolve(checker.getSymbolAtLocation(e));
    return isAccess(e) ? memberSymbol(e) : undefined;
  };
  const writeSymbol = (t: ts.Expression): ts.Symbol | undefined => {
    if (!ts.isIdentifier(t)) return undefined;
    if (ts.isShorthandPropertyAssignment(t.parent) && t.parent.name === t) return resolve(checker.getShorthandAssignmentValueSymbol(t.parent));
    return resolve(checker.getSymbolAtLocation(t));
  };

  // --- the declarations the rules are about
  const exportsOf = (file: string): readonly ts.Symbol[] => {
    const sf = byFile.get(file);
    const mod = sf === undefined ? undefined : checker.getSymbolAtLocation(sf);
    return mod === undefined ? [] : checker.getExportsOfModule(mod);
  };
  /** The one declaration, in `file` itself, of the export `name` of `file`. A re-export of something declared elsewhere is not it. */
  const anchor = (file: string, name: string): ts.Declaration | undefined => {
    const sym = resolve(exportsOf(file).find((s) => s.name === name));
    const here = (sym?.declarations ?? []).filter((d) => d.getSourceFile() === byFile.get(file));
    return here.length === 1 ? here[0] : undefined;
  };
  const probeSf = byFile.get('probe.ts');

  /** The top-level declaration, or export specifier, of `name` in `file`: what a violation about a name of that file is anchored to (undefined when there is none). */
  const topLevel = (file: string, name: string): ts.Node | undefined => {
    for (const st of byFile.get(file)?.statements ?? []) {
      if (ts.isVariableStatement(st)) {
        const d = st.declarationList.declarations.find((x) => ts.isIdentifier(x.name) && x.name.text === name);
        if (d !== undefined) return d;
      } else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name?.text === name) {
        return st;
      } else if (ts.isExportDeclaration(st) && st.exportClause !== undefined && ts.isNamedExports(st.exportClause)) {
        const s = st.exportClause.elements.find((x) => x.name.text === name);
        if (s !== undefined) return s;
      }
    }
    return undefined;
  };
  const failTopLevel = (file: string, name: string, what: string): void => {
    const at = topLevel(file, name);
    if (at === undefined) failFile(file, what);
    else failAt(at, what);
  };

  const constantDecls: ts.Declaration[] = [];
  for (const [name, file] of Object.entries(ALLOWED)) {
    const d = anchor(file, name);
    if (d !== undefined && ts.isVariableDeclaration(d)) constantDecls.push(d);
    else if (byFile.has(file)) failTopLevel(file, name, `\`${name}\` is not an \`export const\` declared in this file (AM3-2)`);
  }
  const unreadableDecl = anchor('probe.ts', 'UNREADABLE');
  const serverAnsweredDecl = anchor('probe.ts', 'serverAnswered');
  if (probeSf !== undefined && !(serverAnsweredDecl !== undefined && ts.isFunctionDeclaration(serverAnsweredDecl))) failTopLevel('probe.ts', 'serverAnswered', '`serverAnswered` is not an exported function declared in this file (AM3-2)');
  const classifyErrorDecl = anchor('ytdlp/parse.ts', 'classifyError');
  const probeErrorDecl = anchor('probe.ts', 'ProbeError');
  if (probeSf !== undefined && !(probeErrorDecl !== undefined && ts.isClassDeclaration(probeErrorDecl))) failTopLevel('probe.ts', 'ProbeError', '`ProbeError` is not an exported class declared in this file');
  const probeErrorSymbol = probeErrorDecl !== undefined && ts.isClassDeclaration(probeErrorDecl) && probeErrorDecl.name !== undefined ? checker.getSymbolAtLocation(probeErrorDecl.name) : undefined;
  const probeErrorType = probeErrorSymbol === undefined ? undefined : checker.getDeclaredTypeOfSymbol(probeErrorSymbol);

  const collect = <T extends ts.Node>(root: ts.Node | undefined, test: (n: ts.Node) => n is T): T[] => {
    const out: T[] = [];
    const go = (n: ts.Node): void => {
      if (test(n)) out.push(n);
      ts.forEachChild(n, go);
    };
    if (root !== undefined) go(root);
    return out;
  };
  const topFunction = (name: string): ts.FunctionDeclaration | undefined => probeSf?.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === name);
  const declaring = (name: string) => (n: ts.Node): n is Declaring => isDeclaring(n) && declaredName(n) === name;

  const runFn = topFunction('run');
  const probeUrlFn = topFunction('probeUrl');

  // 0: the `reason` of `const { reason } = classifyError(...)` in probeUrl
  const classifyDecls = collect(probeUrlFn, (n): n is ts.BindingElement => {
    if (!ts.isBindingElement(n) || !ts.isIdentifier(n.name) || n.name.text !== 'reason') return false;
    if (n.propertyName !== undefined && !(ts.isIdentifier(n.propertyName) && n.propertyName.text === 'reason')) return false;
    const pattern = n.parent;
    if (!ts.isObjectBindingPattern(pattern) || !ts.isVariableDeclaration(pattern.parent) || pattern.parent.initializer === undefined) return false;
    if (!ts.isVariableDeclarationList(pattern.parent.parent) || (pattern.parent.parent.flags & ts.NodeFlags.Const) === 0) return false;
    const init = unwrap(pattern.parent.initializer);
    return ts.isCallExpression(init) && declares(symbolOf(init.expression), classifyErrorDecl);
  });
  // 1: `let killReason ... = null` in run
  const killDecls = collect(runFn, (n): n is ts.VariableDeclaration => ts.isVariableDeclaration(n) && declaredName(n) === 'killReason');
  // 2: the `reason` declared inside a handler of `.on('close', ...)` in run that is derived from killReason, over every such listener (nested callbacks count as inside)
  /** Whether `root` mentions killReason: an identifier that resolves to a `killReason` declared in run (a shorthand property too). */
  const mentionsKillReason = (root: ts.Node | undefined): boolean =>
    collect(root, (n): n is ts.Identifier => ts.isIdentifier(n) && n.text === 'killReason').some((id) => killDecls.some((d) => declares(writeSymbol(id), d)));
  /**
   * Whether a binding is derived from killReason: the initialiser of its variable, parameter or binding element mentions it. A binding that is not
   * (a callback parameter named `reason`, a `const reason = 'x'` of another listener) is an ordinary local, and not a reason site (AM4-3): used in a
   * ProbeError or killOnce argument it fails there, as a name that is neither an AM3-2 constant nor a named dynamic site.
   */
  const derivedFromKillReason = (decl: Declaring): boolean => {
    for (let n: ts.Node = decl; ; n = n.parent) {
      if (ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n)) {
        if (mentionsKillReason(n.initializer)) return true;
        if (!ts.isBindingElement(n)) return false;
      } else if (!ts.isObjectBindingPattern(n) && !ts.isArrayBindingPattern(n)) {
        return false;
      }
    }
  };
  /**
   * The function a `.on('close', handler)` registers: the handler itself, or the one a name resolves to (`const onClose = () => {}`,
   * `function onClose() {}`, and a name that is a plain alias of one: `const h = onClose`).
   */
  const handlerOf = (raw: ts.Expression, depth = 0): ts.Node | undefined => {
    const h = unwrap(raw);
    if (ts.isFunctionLike(h)) return h;
    if (!ts.isIdentifier(h) || depth > 5) return undefined;
    for (const d of resolve(checker.getSymbolAtLocation(h))?.declarations ?? []) {
      const f = functionOf(d) ?? (ts.isVariableDeclaration(d) && d.initializer !== undefined ? handlerOf(d.initializer, depth + 1) : undefined);
      if (f !== undefined) return f;
    }
    return undefined;
  };
  const closeHandlers: ts.Node[] = [];
  for (const c of collect(runFn, ts.isCallExpression)) {
    const [event, handler] = c.arguments;
    if (lastName(c.expression) !== 'on' || event === undefined || !ts.isStringLiteralLike(event) || event.text !== 'close' || handler === undefined) continue;
    const fn = handlerOf(handler);
    if (fn !== undefined) closeHandlers.push(fn);
  }
  // AM4-3 counts reason SITES, not listeners: a second `close` listener that declares no reason derived from killReason is not a site (a construction in it is checked as any other).
  if (runFn !== undefined && closeHandlers.length === 0) failAt(runFn, "run must have a `.on('close', handler)` (found 0)");
  const closeDecls = [...new Set(closeHandlers.flatMap((h) => collect(h, (n): n is Declaring => isDeclaring(n) && declaredName(n) === 'reason' && derivedFromKillReason(n))))];
  const declaredAt: ts.Node[][] = [classifyDecls, killDecls, closeDecls];
  const sites = DYNAMIC_SITES.map((spec, i) => {
    const declared = declaredAt[i] ?? [];
    return { spec, declared, decl: declared.length === 1 ? declared[0] : undefined, constructs: [] as string[], kills: [] as string[] };
  });
  if (probeSf !== undefined) {
    if (runFn === undefined) failFile('probe.ts', 'there is no top-level function `run`');
    if (probeUrlFn === undefined) failFile('probe.ts', 'there is no top-level function `probeUrl`');
    for (const s of sites) {
      const fnNode = s.spec.fn === 'run' ? runFn : probeUrlFn;
      // A declaration that is missing is anchored to its enclosing function (AM4-1).
      if (fnNode !== undefined && s.declared.length === 0) failAt(fnNode, `the dynamic site \`${s.spec.name}\` in \`${s.spec.fn}\` has no declaration (${s.spec.what})`);
      if (s.declared.length > 1) for (const n of s.declared) fail(n, `the dynamic site \`${s.spec.name}\` in \`${s.spec.fn}\` is declared ${s.declared.length} times, and exactly one declaration is allowed (${s.spec.what})`);
      // Fix loop 6 (Codex run 5, finding 2): a pinned binding that is a destructured binding element takes exactly the value it is destructured to give. A default initialiser
      // (`const { reason = someVar } = classifyError('')`) replaces that value when it is undefined, whatever the default is (an AM3-2 constant too), so it fails, at every pinned site.
      for (const n of s.declared) if (ts.isBindingElement(n) && n.initializer !== undefined) fail(n, `the dynamic site \`${s.spec.name}\` in \`${s.spec.fn}\` is a destructured binding with a default initialiser, and the pinned binding must take exactly the value it is destructured to give (${s.spec.what})`);
    }
  }

  // killOnce: the one declaration of that name in run
  const killOnceDecls = collect(runFn, declaring('killOnce'));
  const killOnceDecl = killOnceDecls.length === 1 ? killOnceDecls[0] : undefined;
  const killOnceFn = killOnceDecl === undefined ? undefined : functionOf(killOnceDecl);
  const killParam = killOnceFn?.parameters[0];
  if (runFn !== undefined) {
    if (killOnceDecls.length === 0) failAt(runFn, 'run declares no `killOnce`');
    if (killOnceDecls.length > 1) for (const n of killOnceDecls) fail(n, `killOnce is declared ${killOnceDecls.length} times in run, and exactly one declaration is allowed`);
    if (killOnceDecl !== undefined && killOnceFn === undefined) fail(killOnceDecl, 'killOnce is not declared as a function in run');
    if (killOnceFn !== undefined && !(killParam !== undefined && ts.isIdentifier(killParam.name) && killParam.initializer === undefined && killParam.dotDotDotToken === undefined)) {
      fail(killOnceFn, "killOnce's first parameter must be a plain identifier, with no default, no rest and no pattern");
    }
  }

  // --- the checks on one use
  /**
   * AM3-3 and AM4-2: one allowed form, recursively, with only parentheses and `as` unwrapped (`unwrapArg`). `kind` says whose argument it is,
   * for the message; `use` says how a dynamic site counts a use here: as the one `new ProbeError(<it>)` it is pinned to ('construction'), as a
   * `killOnce(<it>)` argument, which is a use but never that construction ('kill'), or not at all (null).
   */
  const checkForm = (raw: ts.Expression, kind: string, mode: { use: 'construction' | 'kill' | null; allowNull: boolean }): void => {
    const e = unwrapArg(raw);
    if (ts.isIdentifier(e)) {
      const sym = resolve(checker.getSymbolAtLocation(e));
      if (constantDecls.some((d) => declares(sym, d))) return;
      const site = sites.find((s) => declares(sym, s.decl));
      if (site !== undefined) {
        if (mode.use === 'construction') site.constructs.push(where(e));
        if (mode.use === 'kill') site.kills.push(where(e));
        return;
      }
      const hint = Object.hasOwn(ALLOWED, e.text) ? ` (this \`${e.text}\` is not the one exported by ${ALLOWED[e.text]})` : '';
      fail(e, `${kind} takes an identifier that is neither an AM3-2 constant nor a named dynamic site${hint}`);
      return;
    }
    if (mode.allowNull && e.kind === ts.SyntaxKind.NullKeyword) return;
    if (ts.isCallExpression(e) && declares(symbolOf(e.expression), serverAnsweredDecl)) return;
    if (ts.isConditionalExpression(e)) {
      checkForm(e.whenTrue, kind, mode);
      checkForm(e.whenFalse, kind, mode);
      return;
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      checkForm(e.left, kind, mode);
      checkForm(e.right, kind, mode);
      return;
    }
    // `ts.SyntaxKind[kind]` gives the last name of an aliased kind (FirstTemplateToken), so the one that matters is named here.
    fail(e, `${kind} takes a form that is not allowed (${ts.isNoSubstitutionTemplateLiteral(e) ? 'NoSubstitutionTemplateLiteral' : ts.SyntaxKind[e.kind]})`);
  };
  const checkCall = (call: ts.NewExpression | ts.CallExpression, kind: 'new ProbeError' | 'killOnce'): void => {
    const args = call.arguments ?? [];
    const first = args[0];
    if (args.length !== 1 || first === undefined || ts.isSpreadElement(first)) {
      fail(call, `${kind} takes ${args.length} arguments (or a spread), not exactly one`);
      return;
    }
    checkForm(first, kind, { use: kind === 'killOnce' ? 'kill' : 'construction', allowNull: false });
  };

  const isProbeConstruction = (n: ts.NewExpression): boolean => declares(symbolOf(n.expression), probeErrorDecl) || typeIs(checker.getTypeAtLocation(n), probeErrorDecl);

  /** ProbeError used by name: only `new`, `instanceof`, an import or export under its own name, a type position and `extends` (its own check). */
  const checkProbeErrorRef = (ref: ts.Node, at: ts.Node): void => {
    const ctx = outermost(ref);
    const p = ctx.parent;
    if (ts.isClassLike(p) && p.name === at) {
      if (p !== probeErrorDecl) fail(at, probeSf !== undefined && at.getSourceFile() === probeSf ? 'a second class named ProbeError is declared in probe.ts' : 'a class named ProbeError is declared outside probe.ts');
      return;
    }
    if (ts.isExpressionWithTypeArguments(p) && ts.isHeritageClause(p.parent) && p.parent.token === ts.SyntaxKind.ExtendsKeyword && ts.isClassLike(p.parent.parent)) return;
    if (ts.isNewExpression(p) && p.expression === ctx) return;
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && p.right === ctx) return;
    if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) {
      if (p.propertyName === undefined && p.name === at) return;
      fail(at, 'ProbeError is imported or exported under another name (an alias)');
      return;
    }
    if (ts.isTypeNode(p) || ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p)) return;
    fail(at, 'the identifier ProbeError is used other than in new, instanceof, an import, an export or a type position (an alias)');
  };

  const checkKillOnceRef = (id: ts.Identifier): void => {
    const ctx = outermost(id);
    const p = ctx.parent;
    if (ts.isCallExpression(p) && p.expression === ctx) return;
    if ((ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p)) && p.name === id) return;
    fail(id, 'killOnce is used other than as a call (an alias would hide a call)');
  };

  /**
   * Whether the value of `raw` can be a ProbeError: ProbeError and its type are assignable in either direction, or the type is any or
   * unknown (unless `anyCounts` is false). The type is read at the value and at each cast around it (`(x as ProbeError)` claims one;
   * `(x as unknown as T)` does not make x any, so a cast layer is judged by assignability only). A fresh literal cannot be one.
   */
  const canBeProbeError = (raw: ts.Expression, anyCounts = true): boolean => {
    const layers: ts.Expression[] = [raw];
    for (let e = raw; isWrapper(e); ) {
      e = e.expression;
      layers.push(e);
    }
    const inner = layers[layers.length - 1] ?? raw;
    if (ts.isObjectLiteralExpression(inner) || ts.isArrayLiteralExpression(inner) || ts.isArrowFunction(inner) || ts.isFunctionExpression(inner) || ts.isClassExpression(inner)) return false;
    const typeCan = (t: ts.Type, any: boolean): boolean => {
      if ((t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return any;
      if ((t.flags & ts.TypeFlags.Never) !== 0) return false;
      if (t.isUnionOrIntersection()) return t.types.some((p) => typeCan(p, any));
      if ((t.flags & ts.TypeFlags.Instantiable) !== 0) {
        const constraint = checker.getBaseConstraintOfType(t);
        return constraint === undefined || constraint === t || typeCan(constraint, any);
      }
      return probeErrorType !== undefined && (checker.isTypeAssignableTo(t, probeErrorType) || checker.isTypeAssignableTo(probeErrorType, t));
    };
    return layers.some((layer) => typeCan(checker.getTypeAtLocation(layer), anyCounts && layer === inner));
  };

  /**
   * The property names an object literal writes when it is an `Object.assign` source, wrappers removed: the names of its properties, methods and
   * accessors, a computed key by the literal names of its type. Null when one is not known (a spread, a computed key of a type that is not a
   * literal) or the source is not an object literal at all.
   */
  const staticKeys = (raw: ts.Expression): readonly string[] | null => {
    const lit = unwrap(raw);
    if (!ts.isObjectLiteralExpression(lit)) return null;
    const names: string[] = [];
    for (const p of lit.properties) {
      if (ts.isSpreadAssignment(p) || p.name === undefined) return null;
      if (ts.isComputedPropertyName(p.name)) {
        const known = literalNames(p.name.expression);
        if (known === null) return null;
        names.push(...known);
      } else if (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name) || ts.isNumericLiteral(p.name)) {
        names.push(p.name.text);
      } else {
        return null;
      }
    }
    return names;
  };

  /**
   * What the object of a member is, by its type with the wrappers removed (so `(Object as any).assign` and `const O = Object` count): the
   * `Object` or the `Reflect` of the lib files, a value the checker cannot type (any or unknown), or something else.
   */
  const receiverOf = (raw: ts.Expression): 'Object' | 'Reflect' | 'unknown' | null => {
    const t = checker.getTypeAtLocation(unwrap(raw));
    if ((t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return 'unknown';
    const sym = symbolOfType(t);
    if (sym === undefined || !(sym.declarations ?? []).some((d) => program.isSourceFileDefaultLibrary(d.getSourceFile()))) return null;
    return sym.name === 'ObjectConstructor' ? 'Object' : sym.name === 'Reflect' ? 'Reflect' : null;
  };
  /**
   * A member that writes to the object it is given (WRITERS) of Object or Reflect: a call checks its target; the member taken as a value
   * fails; a key that is not a literal fails. On a receiver of unknown type only a call is looked at, and only for a target the checker
   * types as related to ProbeError (an any target is not enough there: `x.set(any)` is everywhere).
   */
  const checkLibMember = (m: Access): void => {
    const names = namesOf(m);
    const method = names?.length === 1 ? names[0] : undefined;
    if (names !== null && (method === undefined || !WRITERS.has(method))) return;
    const receiver = receiverOf(m.expression);
    if (names === null) {
      if (receiver === 'Object' || receiver === 'Reflect') fail(m, `${receiver} is indexed by a key that is not a literal, so it can be assign or set`);
      return;
    }
    if (method === undefined || receiver === null) return;
    const label = receiver === 'unknown' ? `a value of unknown type .${method}` : `${receiver}.${method}`;
    const outer = outermost(m);
    const call = outer.parent;
    if (!ts.isCallExpression(call) || call.expression !== outer) {
      if (receiver !== 'unknown') fail(m, `${label} is used other than as a call`);
      return;
    }
    const [target, key] = call.arguments;
    if (target === undefined || ts.isSpreadElement(target)) {
      if (receiver !== 'unknown') fail(call, `${label} has no target that can be checked (none, or a spread)`);
      return;
    }
    if (WRITERS.get(method) === 'keyed') {
      const keys = key === undefined || ts.isSpreadElement(key) ? null : literalNames(key);
      if (keys !== null && !keys.includes('reason')) return;
    }
    // `Object.assign(err, { name: 'x' })`: sources that are object literals whose keys are all known, and none of them `reason`, write no reason.
    // A spread, a key that is not a literal, or a source that is not an object literal is looked at as before.
    if (method === 'assign' && call.arguments.slice(1).every((a) => !ts.isSpreadElement(a) && staticKeys(a)?.includes('reason') === false)) return;
    // `Reflect.set(target, key, value, receiver)` writes on the receiver when there is one (a setter's `this`, or the object a data property is
    // defined on), so an explicit receiver is a possible destination as well. A spread before it hides it.
    const destinations: ts.Expression[] = [target];
    if (method === 'set') {
      const receiverArg = call.arguments[3];
      if (receiverArg !== undefined && !ts.isSpreadElement(receiverArg)) {
        destinations.push(receiverArg);
      } else if (receiver !== 'unknown' && call.arguments.slice(1, 4).some((a) => ts.isSpreadElement(a))) {
        fail(call, `${label} has a spread before its receiver, so the receiver cannot be checked`);
        return;
      }
    }
    if (destinations.some((d) => canBeProbeError(d, receiver !== 'unknown'))) fail(call, `${label} onto a value that can be a ProbeError (or any/unknown)`);
  };

  /**
   * The ways to reach the ProbeError class without writing its name where the rules look: the `constructor` or `__proto__` of a value that can
   * be a ProbeError (`new (err.constructor as any)(text)`), a key that is not a literal on such a value, and a member of the module that is
   * named by a constant (`ns[K]` with K of the literal type 'ProbeError').
   */
  const checkBackdoor = (m: Access): void => {
    const names = namesOf(m);
    const named = names?.some((n) => n === 'constructor' || n === '__proto__') === true;
    if ((named && canBeProbeError(m.expression)) || (names === null && canBeProbeError(m.expression, false))) {
      fail(m, 'the constructor or prototype of a value that can be a ProbeError is reached, and it would build or change a ProbeError the guard cannot see');
    }
    if (ts.isElementAccessExpression(m)) {
      const key = unwrap(m.argumentExpression);
      const spelled = ts.isStringLiteralLike(key) && key.text === 'ProbeError';
      if (!spelled && declares(memberSymbol(m), probeErrorDecl)) checkProbeErrorRef(m, m);
    }
  };

  // --- one pass over every file
  interface Write {
    node: ts.Node;
    target: ts.Expression;
    /** The `x = value` when the whole assignment is one plain `=` to this one target; null for anything else. */
    simple: ts.BinaryExpression | null;
  }
  const writes: Write[] = [];
  const seenTargets = new Set<ts.Node>();
  const addWrite = (node: ts.Node, target: ts.Expression, simple: ts.BinaryExpression | null): void => {
    if (seenTargets.has(target)) return;
    seenTargets.add(target);
    writes.push({ node, target, simple });
  };
  let constructions = 0;
  let kills = 0;

  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && isProbeConstruction(node)) {
      constructions += 1;
      checkCall(node, 'new ProbeError');
    }
    if (ts.isCallExpression(node) && killOnceDecl !== undefined && lastName(node.expression) === 'killOnce' && declares(symbolOf(node.expression), killOnceDecl)) {
      kills += 1;
      checkCall(node, 'killOnce');
    }
    if (isAccess(node)) {
      checkLibMember(node);
      checkBackdoor(node);
    }
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const key = node.propertyName ?? node.name;
      const source = ts.isVariableDeclaration(node.parent.parent) ? node.parent.parent.initializer : undefined;
      const owner = ts.isIdentifier(key) && WRITERS.has(key.text) && source !== undefined ? receiverOf(source) : null;
      if ((owner === 'Object' || owner === 'Reflect') && ts.isIdentifier(key)) fail(node, `${owner}.${key.text} is taken out of ${owner} (destructuring)`);
    }
    if (ts.isIdentifier(node)) {
      if (node.text === 'ProbeError') {
        // Not narrowed by binding: a use of the spelling in a place the rules do not allow fails whatever it resolves to (an alias
        // needs the spelling once; `getSymbolAtLocation` gives a property symbol, not the value, for a shorthand property name).
        const isName = (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) || (ts.isQualifiedName(node.parent) && node.parent.right === node);
        checkProbeErrorRef(isName ? node.parent : node, node);
      }
      if (node.text === 'killOnce' && killOnceDecl !== undefined && declares(checker.getSymbolAtLocation(node), killOnceDecl)) checkKillOnceRef(node);
    }
    if (ts.isStringLiteralLike(node) && node.text === 'ProbeError' && ts.isElementAccessExpression(node.parent) && node.parent.argumentExpression === node) checkProbeErrorRef(node.parent, node);
    if (ts.isClassLike(node)) {
      for (const h of node.heritageClauses ?? []) {
        if (h.token !== ts.SyntaxKind.ExtendsKeyword) continue;
        for (const t of h.types) if (declares(symbolOf(t.expression), probeErrorDecl) || typeIs(checker.getTypeAtLocation(t.expression), probeErrorDecl)) fail(t.expression, 'a class extends ProbeError');
      }
      if (node.name?.text === 'ProbeError') checkProbeErrorRef(node.name, node.name);
    }
    if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
      const parts = targetsOf(node.left);
      const plain = node.operatorToken.kind === ts.SyntaxKind.EqualsToken && parts.length === 1 && parts[0] === unwrap(node.left);
      for (const part of parts) addWrite(node, part, plain ? node : null);
    }
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) {
      addWrite(node, unwrap(node.operand), null);
    }
    if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && !ts.isVariableDeclarationList(node.initializer)) {
      for (const part of targetsOf(node.initializer)) addWrite(node, part, null);
    }
    if (isDeclaring(node) && declaredName(node) === 'killReason') {
      if (!ts.isVariableDeclaration(node)) fail(node, 'killReason is declared as a parameter or a binding');
      else if (!isWithin(node, runFn)) fail(node, 'killReason is declared outside run');
    }
    ts.forEachChild(node, visit);
  };
  for (const sf of byFile.values()) visit(sf);

  if (constructions === 0) failFile(sources[0]?.file ?? 'src/main', 'found no `new ProbeError` at all: the guard did not parse the files');

  // --- what needs every file seen first
  // Each pinned site needs exactly one `new ProbeError(<it>)` (a construction), counted apart from its `killOnce(<it>)` arguments: a killOnce call
  // cannot stand in for a construction that is gone, and each one is an extra use. A missing construction is anchored to the declaration (AM4-1).
  for (const s of sites) {
    if (s.decl === undefined) continue;
    const label = `the dynamic site \`${s.spec.name}\` in \`${s.spec.fn}\` is pinned to exactly one use`;
    const uses = [...s.constructs, ...s.kills];
    if (s.constructs.length === 0) failAt(s.decl, `${label} and was not found: it needs one \`new ProbeError(<it>)\`${s.kills.length > 0 ? ', and a killOnce argument is a use but not that construction' : ''}`);
    if (uses.length > 1) for (const at of uses) violations.push(`${at}: ${label} and was found ${uses.length} times`);
  }
  // The close handler's `reason` is a value the guard cannot see built at its use, so what it is built from is checked here (AM4-3): a `const`
  // declared with the checked initialiser, and never written later (the writes are looked at below, with the other writes).
  const closeSite = sites[2];
  const closeDecl = closeSite?.decl;
  const killSite = sites[1];
  const overCapDecls = collect(runFn, declaring('overCap'));
  /**
   * The checked shape (AM4-3), resolved by the checker, not by spelling: `killReason ?? (overCap ? UNREADABLE : null)`. A pending kill reason takes
   * precedence (`killReason` is the one declared in run), and what remains gives UNREADABLE when the output went over the cap (`overCap` is the one
   * declared in run, UNREADABLE the AM3-2 export of probe.ts) and null otherwise. Only parentheses and `as` are looked through (`unwrapArg`).
   * @returns what is wrong with the initialiser, or null.
   */
  const closeShape = (init: ts.Expression): string | null => {
    const e = unwrapArg(init);
    if (!(ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)) return 'it is not `killReason ?? <rest>`, so a kill reason can be lost';
    const left = unwrapArg(e.left);
    if (!(ts.isIdentifier(left) && declares(checker.getSymbolAtLocation(left), killSite?.decl))) return 'the left of `??` is not the killReason of run, which must take precedence';
    const rest = unwrapArg(e.right);
    if (!ts.isConditionalExpression(rest)) return '<rest> is not `overCap ? UNREADABLE : null`';
    const cond = unwrapArg(rest.condition);
    const over = unwrapArg(rest.whenTrue);
    const under = unwrapArg(rest.whenFalse);
    if (!(ts.isIdentifier(cond) && overCapDecls.length === 1 && declares(checker.getSymbolAtLocation(cond), overCapDecls[0]))) return 'the condition is not the one `overCap` declared in run';
    if (!(ts.isIdentifier(over) && declares(checker.getSymbolAtLocation(over), unreadableDecl))) return 'over the cap it does not give the UNREADABLE of probe.ts';
    if (under.kind !== ts.SyntaxKind.NullKeyword) return 'under the cap it does not give null';
    return null;
  };
  if (closeDecl !== undefined) {
    if (!ts.isVariableDeclaration(closeDecl)) {
      fail(closeDecl, "the close handler's reason is not a variable declaration, and it must be a `const` declared with its checked initialiser (AM4-3)");
    } else {
      const list = closeDecl.parent;
      const isConst = ts.isVariableDeclarationList(list) && (list.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const;
      if (!isConst) fail(closeDecl, "the close handler's reason is declared other than with `const` (AM4-3): a `let` can hold something the check did not see");
      if (closeDecl.initializer === undefined) {
        fail(closeDecl, "the close handler's reason has no initialiser");
      } else {
        checkForm(closeDecl.initializer, "the initialiser of the close handler's reason", { use: null, allowNull: true });
        const wrong = closeShape(closeDecl.initializer);
        if (wrong !== null) fail(closeDecl.initializer, `the close handler's reason must be \`killReason ?? (overCap ? UNREADABLE : null)\` (AM4-3): ${wrong}`);
      }
    }
  }

  if (killSite?.decl !== undefined && ts.isVariableDeclaration(killSite.decl)) {
    const list = killSite.decl.parent;
    const isLet = ts.isVariableDeclarationList(list) && (list.flags & ts.NodeFlags.Let) !== 0;
    if (!isLet || killSite.decl.initializer?.kind !== ts.SyntaxKind.NullKeyword) fail(killSite.decl, 'killReason is declared other than as `let killReason ... = null`');
  }
  const written = writes.map((w) => ({ w, sym: writeSymbol(w.target) }));
  if (closeDecl !== undefined) {
    for (const x of written) if (declares(x.sym, closeDecl)) fail(x.w.node, "the close handler's reason is written after its declaration (AM4-3), so it would not hold its checked initialiser");
  }
  const killWrites = written.filter((x) => declares(x.sym, killSite?.decl)).map((x) => x.w);
  if (killSite?.decl !== undefined) {
    const isTheWrite = (w: Write): boolean => {
      if (w.simple === null || killOnceFn === undefined || enclosingFunction(w.node) !== killOnceFn || killParam === undefined) return false;
      const right = unwrap(w.simple.right);
      return ts.isIdentifier(right) && declares(checker.getSymbolAtLocation(right), killParam);
    };
    for (const w of killWrites) if (!isTheWrite(w)) fail(w.node, "killReason is assigned outside killOnce, or to a value that is not killOnce's argument");
    const times = `killReason is written ${killWrites.length} times after its null initialiser, and exactly one write, inside killOnce, is required`;
    // A write that is missing is anchored to killOnce, where it belongs (AM4-1).
    if (killWrites.length === 0) failAt(killOnceDecl ?? killSite.decl, 'killReason is never written after its null initialiser, and exactly one write, inside killOnce, is required');
    if (killWrites.length > 1) for (const w of killWrites) fail(w.node, times);
  }
  if (killParam !== undefined && killOnceFn !== undefined) {
    for (const x of written) if (declares(x.sym, killParam)) fail(x.w.node, "killOnce's parameter is assigned, so killReason would not hold the checked argument");
    // A declaration that binds the parameter again writes it too: an initialised `var reason = x`, a destructured `var { reason } = x`, a
    // `for (var reason of xs)` head and a function declaration of that name (all merge into the parameter's symbol). A `var reason;` with no
    // initialiser changes nothing. The checker lists every such declaration on the one symbol.
    const rebinds = (d: ts.Declaration): boolean =>
      ts.isBindingElement(d) || ts.isFunctionDeclaration(d) || (ts.isVariableDeclaration(d) && (d.initializer !== undefined || ts.isForInStatement(d.parent.parent) || ts.isForOfStatement(d.parent.parent)));
    for (const d of resolve(checker.getSymbolAtLocation(killParam.name))?.declarations ?? []) {
      if (d !== killParam && rebinds(d)) fail(d, "killOnce's parameter is assigned by a declaration that binds it again, so killReason would not hold the checked argument");
    }
    // A function, class, let or const of the parameter's name at the top of killOnce's body is a duplicate identifier for TypeScript, which then keeps
    // two symbols apart (so the list above does not show it), and a function declaration of it does rebind the parameter at run time.
    const paramName = ts.isIdentifier(killParam.name) ? killParam.name.text : '';
    const body = killOnceFn.body;
    for (const st of body !== undefined && ts.isBlock(body) ? body.statements : []) {
      const same = (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name?.text === paramName;
      const lexical = ts.isVariableStatement(st) && (st.declarationList.flags & ts.NodeFlags.BlockScoped) !== 0 && st.declarationList.declarations.some((x) => ts.isIdentifier(x.name) && x.name.text === paramName);
      if (same || lexical) fail(st, "killOnce's parameter is assigned by a declaration that binds it again, so killReason would not hold the checked argument");
    }
  }
  if (killOnceDecl !== undefined) {
    for (const x of written) if (declares(x.sym, killOnceDecl)) fail(x.w.node, 'killOnce is assigned a new value');
  }
  for (const { w } of written) {
    const t = w.target;
    if (!isAccess(t)) continue;
    const names = namesOf(t);
    if ((names === null || names.includes('reason')) && canBeProbeError(t.expression)) fail(w.node, 'a write to a `.reason` property of a value that can be a ProbeError (or any/unknown)');
  }

  return {
    violations,
    constructions,
    kills,
    sites: sites.map((s) => ({ declared: s.declared.length, uses: [...s.constructs, ...s.kills], constructs: s.constructs, kills: s.kills })),
    killWrites: killWrites.map((w) => where(w.node)),
    diagnostics: () =>
      [...byFile.values()].flatMap((sf) =>
        [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)].map(
          (d) => `${fileName.get(sf) ?? sf.fileName}:${d.start === undefined ? '?' : sf.getLineAndCharacterOfPosition(d.start).line + 1}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`,
        ),
      ),
  };
}

/** The `export const NAME = 'text'` statements of a file, by name; a constant with another initialiser is not listed. */
function plainStringConstants(text: string): Map<string, string> {
  const sf = ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out = new Map<string, string>();
  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt) || (ts.getModifiers(stmt) ?? []).every((m) => m.kind !== ts.SyntaxKind.ExportKeyword)) continue;
    if ((stmt.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
    for (const d of stmt.declarationList.declarations) {
      if (ts.isIdentifier(d.name) && d.initializer !== undefined && ts.isStringLiteral(d.initializer)) out.set(d.name.text, d.initializer.text);
    }
  }
  return out;
}

/** The initialiser of `export const <name> = ...` in a file, as source text, or null. */
function exportedInitialiser(text: string, name: string): string | null {
  const sf = ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const d of stmt.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer !== undefined) return d.initializer.getText(sf);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------------
// The tree

const ROOT = join(__dirname, '../../src/main');

function readTree(): Source[] {
  return readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(?:ts|tsx|mts|cts)$/u.test(f))
    .map((f) => ({ file: f.split('\\').join('/'), text: readFileSync(join(ROOT, f), 'utf8') }))
    .sort((a, b) => a.file.localeCompare(b.file));
}

let realAnalysis: Analysis | undefined;
/** The analysis of src/main, made once for all the tests that read it. */
const real = (tree: Source[]): Analysis => (realAnalysis ??= analyse(tree, REAL_ENV));

describe('the AM3-3 guard on the tree under src/main', { timeout: 60_000 }, () => {
  const tree = readTree();

  it('every new ProbeError(arg) and killOnce(arg) takes an allowed form, each named dynamic site is declared and used once, and nothing else breaks a rule', () => {
    expect(real(tree).violations).toEqual([]);
  });

  it('the walk reads the tree through the type checker: it finds the files, the constructions, the killOnce calls and the three sites (a guard on this spec)', () => {
    const files = tree.map((s) => s.file);
    for (const f of ['probe.ts', 'handoff.ts', 'ipc.ts', 'ytdlp/parse.ts', 'jobs/validate.ts']) expect(files, f).toContain(f);
    expect(tree.length).toBeGreaterThan(20);
    const r = real(tree);
    expect(r.constructions).toBeGreaterThanOrEqual(10);
    expect(r.kills).toBeGreaterThanOrEqual(3);
    expect(r.sites.map((s) => [s.declared, s.uses.length])).toEqual([
      [1, 1],
      [1, 1],
      [1, 1],
    ]);
    expect(r.killWrites).toHaveLength(1);
    expect(MAIN_OPTIONS.strict, 'the options are the repository tsconfig.node.json, which is strict').toBe(true);
  });

  it('every named dynamic site names a top-level function that exists in probe.ts, with its reason on record', () => {
    const text = tree.find((t) => t.file === 'probe.ts')?.text ?? '';
    for (const s of DYNAMIC_SITES) {
      expect(text, `probe.ts declares ${s.fn}`).toMatch(new RegExp(`function ${s.fn}\\b`, 'u'));
      expect(s.why.length, `${s.fn} ${s.name}`).toBeGreaterThan(10);
    }
  });

  it('every allowed identifier is exported, and isAppReason is true for its value: the guard list and the Set cannot drift apart (AM3-3)', () => {
    const modules: Record<string, Record<string, unknown>> = { 'probe.ts': probeModule as Record<string, unknown>, 'ytdlp/parse.ts': parseModule as Record<string, unknown> };
    for (const [name, file] of Object.entries(ALLOWED)) {
      const value = modules[file]?.[name];
      expect(typeof value, `${name} is exported by ${file}`).toBe('string');
      expect(probeModule.isAppReason(value), `isAppReason(${name})`).toBe(true);
    }
    expect(typeof probeModule.serverAnswered, 'serverAnswered is exported by probe.ts').toBe('function');
    expect(probeModule.isAppReason(probeModule.serverAnswered(404))).toBe(true);
  });

  it("each AM3-2 constant is a plain `export const NAME = 'text'` in its module, with the exported value as its text", () => {
    for (const [name, file] of Object.entries(ALLOWED)) {
      const text = tree.find((t) => t.file === file)?.text ?? '';
      const found = plainStringConstants(text).get(name);
      expect(found, `${file} has a plain export const ${name}`).toBeTypeOf('string');
      const value = (file === 'probe.ts' ? probeModule : parseModule) as Record<string, unknown>;
      expect(value[name], name).toBe(found);
    }
  });

  it('RULE_REASONS is built from RULES (RULES.map), so a new RULES row is an app reason by construction (AM3-2)', () => {
    const text = tree.find((t) => t.file === 'ytdlp/parse.ts')?.text ?? '';
    const init = exportedInitialiser(text, 'RULE_REASONS');
    expect(init, 'parse.ts has an export const RULE_REASONS').not.toBeNull();
    expect(init).toMatch(/^RULES\s*\.map\(/u);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// The guard on fixtures: a tree the guard accepts, and a mutant of it for each way the amendment lists to break a rule, plus each bypass
// the review named. Every fixture type-checks (fixture() asserts it).

/** A small tree with the shape of the real one: the same file names, functions and sites, and a `[...]` anchor where a mutant is put. */
const BASE: Source[] = [
  {
    // The globals a fixture needs, and the names the mutants use. A script file (no import or export), so they are global.
    file: 'ambient.d.ts',
    text: `declare namespace NodeJS {
  interface ErrnoException extends Error {
    code?: string;
  }
}
interface Child {
  on(event: 'exit' | 'close', listener: () => void): void;
  on(event: 'error', listener: (e: NodeJS.ErrnoException) => void): void;
}
interface Response {
  ok: boolean;
  status: number;
  statusText: string;
  url: string;
  headers: { get(name: string): string | null } | null;
}
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
declare const child: Child;
declare function setTimeout(handler: () => void, ms: number): number;
declare function later(f: (s: string) => void): void;
declare function side(): void;
declare const err: import('./probe').ProbeError;
declare const mutableErr: Mutable<import('./probe').ProbeError>;
declare const job: import('./jobs/validate').Job;
declare const anyThing: any;
declare const unknownThing: unknown;
declare const asError: Error;
declare const asObject: object;
declare const someVar: string;
declare const extra: string;
declare const UNREADABLE_TEXT: string;
declare const parts: [string];
declare const xs: string[];
declare const cond1: boolean;
declare const cond2: boolean;
declare const key: string;
declare const pair: [object, object];
declare const other: { serverAnswered(n: number): string };
`,
  },
  {
    file: 'probe.ts',
    text: `import { classifyError, GENERIC_FAILURE, LOGIN_REQUIRED, PROTECTED } from './ytdlp/parse';
export const STOPPED_EARLY = 'yt-dlp stopped';
export const UNREADABLE = 'could not read';
export const TIMED_OUT = 'timed out';
export const NOT_INSTALLED = 'not installed';
export const UNREACHABLE = 'could not reach the server';
export const WEB_PAGE = 'a web page';
export type ProbeHeaders = { referer: string | null };
export function serverAnswered(status: number): string {
  return ['server answered', status].join(' ');
}
export class ProbeError extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'ProbeError';
  }
}
void [GENERIC_FAILURE, LOGIN_REQUIRED, PROTECTED];
// [top]
function run(overCap: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    if (overCap) {
      reject(new ProbeError(STOPPED_EARLY));
      return;
    }
    let killReason: string | null = null;
    const settle = (then: () => void): void => {
      then();
    };
    const killOnce = (reason: string): void => {
      if (killReason !== null) return;
      killReason = reason;
    };
    function onAbort(): void {
      killOnce(STOPPED_EARLY);
    }
    const timer = setTimeout(() => killOnce(TIMED_OUT), 1);
    child.on('exit', () => {
      reject(new ProbeError(killReason ?? STOPPED_EARLY));
    });
    child.on('close', () => {
      settle(() => {
        const reason = killReason ?? (overCap ? UNREADABLE : null);
        // [in close]
        if (reason !== null) {
          reject(new ProbeError(reason));
          return;
        }
        resolve();
      });
    });
    child.on('error', (e: NodeJS.ErrnoException) => {
      reject(new ProbeError(e.code === 'ENOENT' ? NOT_INSTALLED : STOPPED_EARLY));
    });
    killOnce(UNREADABLE);
    // [in run]
    void onAbort;
    void timer;
  });
}
async function probeFile(res: Response): Promise<void> {
  if (!res.ok) throw new ProbeError(serverAnswered(res.status));
  // [in probeFile]
  throw new ProbeError(res.headers ? UNREACHABLE : WEB_PAGE);
}
export async function probeUrl(): Promise<void> {
  const { reason } = classifyError('');
  // [in probeUrl]
  throw new ProbeError(reason);
}
void probeFile;
void run;
`,
  },
  {
    file: 'ytdlp/parse.ts',
    text: `export const PROTECTED = 'protected';
export const LOGIN_REQUIRED = 'login required';
export const GENERIC_FAILURE = 'download failed';
export function classifyError(stderr: string): { reason: string } {
  return { reason: stderr === '' ? GENERIC_FAILURE : stderr };
}
// [in parse]
`,
  },
  {
    // Constants and a formatter that look like the real ones and are not.
    file: 'other.ts',
    text: `export const TIMED_OUT = 'not the real one';
export function serverAnswered(status: number): string {
  return String(status);
}
// [in other]
`,
  },
  {
    // The real ones, reached through a re-export under other names.
    file: 'reexport.ts',
    text: `export { UNREADABLE as REAL_UNREADABLE, serverAnswered as realServerAnswered } from './probe';
export * from './probe';
// [in reexport]
`,
  },
  {
    file: 'handoff.ts',
    text: `import * as probe from './probe';
import { ProbeError, UNREADABLE, type ProbeHeaders } from './probe';
export { ProbeError } from './probe';
export function onFailed(e: unknown, h: ProbeHeaders): string {
  const t: ProbeError | null = null;
  const c: typeof ProbeError | null = null;
  if (!(e instanceof ProbeError)) return UNREADABLE;
  return e.reason + String(t) + String(c) + String(h) + probe.UNREADABLE;
}
export class Holder implements Partial<ProbeError> {}
export interface Plus extends ProbeError {
  extra: number;
}
// [in handoff]
`,
  },
  {
    file: 'jobs/validate.ts',
    text: `export interface Job {
  id: string;
  reason: string | null;
}
export interface Settings {
  a: string;
  b: number;
}
export function parseSettings(raw: Record<string, unknown>, defaults: Settings): Settings {
  const merged: Settings = { ...defaults };
  Object.assign(merged, { a: raw['a'] });
  Object.assign({}, merged);
  // [in parseSettings]
  return merged;
}
`,
  },
];

type Change = (text: string) => string;
/** `BASE` with each named file's text changed by its changes, in order (each must find what it changes). */
function mutateMany(changes: Record<string, Change[]>): Source[] {
  return BASE.map((s) => ({ file: s.file, text: (changes[s.file] ?? []).reduce((t, c) => c(t), s.text) }));
}
/** `BASE` with one file's text changed. */
const mutate = (file: string, ...changes: Change[]): Source[] => mutateMany({ [file]: changes });
/** Puts `code` (ending in the marker `/*M*\/`) at an anchor of the file. */
const putAt =
  (anchor: string, code: string): Change =>
  (text) => {
    if (!text.includes(anchor)) throw new Error(`the fixture has no ${anchor}`);
    return text.replace(anchor, `${code} /*M*/`);
  };
/** Replaces `from` by `to`, and marks the line `/*M*\/`. */
const swap =
  (from: string, to: string): Change =>
  (text) => {
    if (!text.includes(from)) throw new Error(`the fixture has no ${from}`);
    return text.replace(from, `${to} /*M*/`);
  };
/** Replaces `from` by `to` and puts no marker (a change beside the mutation). */
const edit =
  (from: string, to: string): Change =>
  (text) => {
    if (!text.includes(from)) throw new Error(`the fixture has no ${from}`);
    return text.replace(from, to);
  };
const prepend =
  (line: string): Change =>
  (text) =>
    `${line}\n${text}`;
const markerLine = (text: string): number => text.split('\n').findIndex((l) => l.includes('/*M*/')) + 1;
/** AM4-1: every violation starts with the file and the line, `<file>:<line>: `. */
const LINED = /^[^\s:]+:\d+: /u;
/** The text of the line a violation points to, by its file and line ('' when it has none). */
function lineOfViolation(sources: readonly Source[], violation: string): string {
  const m = /^([^\s:]+):(\d+): /u.exec(violation);
  return m === null ? '' : (sources.find((s) => s.file === m[1])?.text.split('\n')[Number(m[2]) - 1] ?? '');
}

/** Runs the guard on a fixture tree that must type-check as a program: a verdict is then about bindings, never about an unresolved name. */
function fixture(sources: Source[]): Analysis {
  const a = analyse(sources);
  expect(a.diagnostics(), 'the fixture tree type-checks').toEqual([]);
  return a;
}

/** The one write of killReason, in killOnce, which a mutant replaces. */
const KILL_WRITE = 'killReason = reason;';

describe('the guard accepts the allowed forms (AM3-3)', { timeout: 60_000 }, () => {
  it('accepts the fixture tree: constants, serverAnswered, ?: and ??, and the three named sites once each (7 constructions, 3 killOnce calls)', () => {
    const r = fixture(BASE);
    expect(r.violations).toEqual([]);
    expect(r.constructions).toBe(7);
    expect(r.kills).toBe(3);
    expect(r.sites.map((s) => [s.declared, s.uses.length])).toEqual([
      [1, 1],
      [1, 1],
      [1, 1],
    ]);
    expect(r.killWrites).toHaveLength(1);
  });

  it.each([
    ['a parenthesised constant', 'new ProbeError((UNREADABLE))'],
    ['a constant with an as cast', 'new ProbeError(UNREADABLE as string)'],
    ['a parenthesised cast', 'new ProbeError((WEB_PAGE as string))'],
    ['serverAnswered', 'new ProbeError(serverAnswered(404))'],
    ['serverAnswered in parentheses with a cast', 'new ProbeError((serverAnswered(res.status) as string))'],
    ['a conditional of two constants', 'new ProbeError(res.ok ? UNREACHABLE : WEB_PAGE)'],
    ['a nullish of two constants', 'new ProbeError(UNREACHABLE ?? WEB_PAGE)'],
    ['conditionals and nullish nested', 'new ProbeError(cond1 ? (UNREADABLE ?? TIMED_OUT) : cond2 ? serverAnswered(1) : NOT_INSTALLED)'],
    ['GENERIC_FAILURE, PROTECTED and LOGIN_REQUIRED', 'new ProbeError(cond1 ? GENERIC_FAILURE : cond2 ? PROTECTED : LOGIN_REQUIRED)'],
    ['a call in a conditional condition (only the branches count)', 'new ProbeError(side() === undefined ? UNREADABLE : WEB_PAGE)'],
    ['a constructor with a non-null assertion and an allowed argument', 'new ProbeError!(UNREADABLE)'],
    ['a parenthesised constructor with a non-null assertion and an allowed argument', 'new (ProbeError!)(UNREADABLE)'],
    ['a constructor through an as cast', 'new (ProbeError as typeof ProbeError)(WEB_PAGE)'],
  ])('accepts %s in probeFile', (_name, code) => {
    expect(fixture(mutate('probe.ts', putAt('// [in probeFile]', `throw ${code};`))).violations).toEqual([]);
  });

  it('accepts a constant that is an alias of the real one: an aliased import, and a name re-exported by another module', () => {
    const imports = prepend("import { UNREADABLE as U1, serverAnswered as sa1 } from './probe';\nimport { REAL_UNREADABLE, realServerAnswered } from './reexport';");
    const code = 'export const e1 = new ProbeError(U1); export const e2 = new ProbeError(sa1(404)); export const e3 = new ProbeError(REAL_UNREADABLE); export const e4 = new ProbeError(realServerAnswered(1));';
    const r = fixture(mutate('handoff.ts', imports, putAt('// [in handoff]', code)));
    expect(r.violations).toEqual([]);
    expect(r.constructions).toBe(7 + 4);
  });

  it('accepts an aliased import of a constant from parse.ts, and a constant imported by a namespace and re-bound', () => {
    const imports = prepend("import { GENERIC_FAILURE as GF } from './ytdlp/parse';\nimport { TIMED_OUT as TO } from './probe';");
    expect(fixture(mutate('handoff.ts', imports, putAt('// [in handoff]', 'export const e1 = new ProbeError(GF); export const e2 = new ProbeError(TO);'))).violations).toEqual([]);
  });

  it.each([
    ['a constant', 'killOnce(WEB_PAGE)'],
    ['a constant with an as cast, in parentheses', 'killOnce((WEB_PAGE as string))'],
    ['a conditional of constants', 'killOnce(cond1 ? WEB_PAGE : UNREACHABLE)'],
    ['serverAnswered', 'killOnce(serverAnswered(1))'],
  ])('accepts a killOnce call with %s', (_name, code) => {
    expect(fixture(mutate('probe.ts', putAt('// [in run]', `${code};`))).violations).toEqual([]);
  });

  it.each([
    ['after the real one', (): Source[] => mutate('probe.ts', putAt('// [in run]', "child.on('close', () => { side(); }); child.on('close', () => { void killReason; });"))],
    ['before the real one', (): Source[] => mutate('probe.ts', edit("    child.on('exit', () => {", "    child.on('close', () => { side(); });\n    child.on('exit', () => {"))],
  ])(
    'accepts a second, unrelated close listener in run, %s (AM4-3 counts reason sites, not listeners): it constructs no ProbeError and declares no reason',
    (_where, build) => {
      const r = fixture(build());
      expect(r.violations).toEqual([]);
      expect(r.constructions).toBe(7);
      expect(r.sites.map((s) => [s.declared, s.uses.length])).toEqual([
        [1, 1],
        [1, 1],
        [1, 1],
      ]);
    },
  );

  // Fix loop 5, finding 2 (Codex run 4): a binding named `reason` that is not derived from killReason is an ordinary local, not a reason site.
  it.each([
    ['a callback parameter named reason, in an unrelated close listener (Codex run 4, finding 2)', putAt('// [in run]', "child.on('close', () => { later(reason => { void reason; }); });")],
    ['a function-expression callback parameter named reason, in an unrelated close listener', putAt('// [in run]', "child.on('close', () => { later(function (reason) { void reason; }); });")],
    ['a local named reason that is not derived from killReason, in an unrelated close listener', putAt('// [in run]', "child.on('close', () => { const reason = 'x'; void reason; });")],
    ['a destructured local named reason that is not derived from killReason', putAt('// [in run]', "child.on('close', () => { const { reason } = { reason: 'x' }; void reason; });")],
    ['a callback parameter named reason inside the real close handler', putAt('// [in close]', 'later(reason => { void reason; });')],
    ['a callback parameter named reason in the exit listener (not a close handler at all)', putAt('// [in run]', "child.on('exit', () => { later(reason => { void reason; }); });")],
  ])('accepts %s', (_name, change) => {
    const r = fixture(mutate('probe.ts', change));
    expect(r.violations).toEqual([]);
    expect(r.constructions).toBe(7);
    expect(r.sites.map((s) => [s.declared, s.constructs.length, s.kills.length])).toEqual([
      [1, 1, 0],
      [1, 1, 0],
      [1, 1, 0],
    ]);
  });

  // Fix loop 5, finding 7 (Codex run 4): a named close handler is resolved to its function before it is searched.
  const named = (open: string, shut: string, register = 'onClose'): Change[] => [
    edit("    child.on('close', () => {\n      settle(() => {", `${open}\n      settle(() => {`),
    edit("        resolve();\n      });\n    });\n    child.on('error'", `        resolve();\n      });\n${shut}\n    child.on('close', ${register});\n    child.on('error'`),
  ];
  it.each([
    ['an arrow function in a const (Codex run 4, finding 7)', named('    const onClose = (): void => {', '    };')],
    ['a function declaration', named('    function onClose(): void {', '    }')],
    ['a function expression in a const', named('    const onClose = function (): void {', '    };')],
    ['a name with a cast around it', named('    const onClose = (): void => {', '    };', 'onClose as () => void')],
    ['a name that is a plain alias of the function (const h2 = onClose)', named('    const onClose = (): void => {', '    };\n    const h2 = onClose;', 'h2')],
  ])('accepts a named close handler: %s', (_name, changes) => {
    const r = fixture(mutate('probe.ts', ...changes));
    expect(r.violations).toEqual([]);
    expect(r.constructions).toBe(7);
    expect(r.sites.map((s) => [s.declared, s.constructs.length, s.kills.length])).toEqual([
      [1, 1, 0],
      [1, 1, 0],
      [1, 1, 0],
    ]);
  });

  // Fix loop 5, finding 1: the checked shape, in the forms the tree may take (parentheses and `as` are looked through; an alias of the constant resolves).
  it.each([
    ['the current form', 'killReason ?? (overCap ? UNREADABLE : null)'],
    ['parentheses around the right side', 'killReason ?? ((overCap ? UNREADABLE : null))'],
    ['an as cast around the whole', '(killReason ?? (overCap ? UNREADABLE : null)) as string | null'],
    ['an as cast around the constant', 'killReason ?? (overCap ? (UNREADABLE as string) : null)'],
  ])('accepts a close handler reason of %s', (_name, init) => {
    const r = fixture(mutate('probe.ts', edit('const reason = killReason ?? (overCap ? UNREADABLE : null);', `const reason = ${init};`)));
    expect(r.violations).toEqual([]);
  });
  it('accepts the checked shape with UNREADABLE reached through an alias (the checker resolves it, the spelling does not matter)', () => {
    const r = fixture(mutate('probe.ts', prepend("import { REAL_UNREADABLE } from './reexport';"), edit('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason ?? (overCap ? REAL_UNREADABLE : null);')));
    expect(r.violations).toEqual([]);
  });

  // Fix loop 5, finding 4: an uninitialised `var reason: string;` changes nothing, and a `var` of another function is another binding.
  it.each([
    ['an uninitialised var redeclaration of the parameter (it writes nothing)', swap(KILL_WRITE, 'var reason: string; killReason = reason;')],
    ["a var of the same name inside a nested function (it is that function's own binding)", swap(KILL_WRITE, 'setTimeout(() => { var reason = someVar; void reason; }, 1); killReason = reason;')],
  ])('accepts %s in killOnce', (_name, change) => {
    expect(fixture(mutate('probe.ts', change)).violations).toEqual([]);
  });

  it('accepts an instanceof, a type reference, typeof ProbeError and an implements clause (the handoff.ts fixture has all four)', () => {
    expect(fixture(BASE).violations).toEqual([]);
  });

  it("accepts ProbeError in a type position through `import('./probe').ProbeError` (the ambient file of the fixture has one) and a construction through the namespace import with an allowed argument", () => {
    expect(fixture(mutate('handoff.ts', putAt('// [in handoff]', 'export const e1 = new probe.ProbeError(UNREADABLE);'))).violations).toEqual([]);
  });

  it('accepts Object.assign onto a fresh object literal anywhere, one that has a reason property too (a literal is never a ProbeError)', () => {
    expect(fixture(mutate('handoff.ts', putAt('// [in handoff]', 'Object.assign({}, { a: 1 }); Object.assign({ reason: "x" }, { a: 1 }); Object.assign({ reason: "x", name: "y", message: "z" }, { a: 1 });'))).violations).toEqual([]);
  });

  it('accepts the safe Object.assign of parseSettings, and accepts it gone (it is not pinned: a target whose type cannot be a ProbeError is fine)', () => {
    expect(fixture(BASE).violations).toEqual([]);
    expect(fixture(mutate('jobs/validate.ts', swap("  Object.assign(merged, { a: raw['a'] });", '  void raw;'))).violations).toEqual([]);
    expect(fixture(mutate('jobs/validate.ts', swap('  Object.assign({}, merged);', '  void defaults;'))).violations).toEqual([]);
  });

  it.each([
    ['Object.assign onto a Job', 'Object.assign(job, { id: "x" });'],
    ['Object.assign onto a Job, by bracket access', 'Object["assign"](job, { id: "x" });'],
    ['Object.assign onto a Job, through an alias of Object', 'const O1 = Object; O1.assign(job, { id: "x" });'],
    ['Object.assign onto a Settings, in parseSettings', 'Object.assign(merged, { b: 1 });'],
    ['a write to .reason of a Job (a type that cannot be a ProbeError)', 'job.reason = "x";'],
    ['a write to ["reason"] of a Job', 'job["reason"] = "x";'],
    ['a destructuring write to .reason of a Job', '({ a: job.reason } = { a: "x" });'],
    ['Reflect.set of reason on a Job', 'Reflect.set(job, "reason", "x");'],
    ['Object.defineProperty of reason on a Job', 'Object.defineProperty(job, "reason", { value: "x" });'],
    ['Object.defineProperty of another property of a ProbeError (the key is a literal that is not reason)', 'Object.defineProperty(err, "name", { value: "x" });'],
    ['Reflect.set of another property of a ProbeError', 'Reflect.set(err, "name", "x");'],
    ['a write to .name of a ProbeError', 'mutableErr.name = "x";'],
    ['a write to ["name"] of a ProbeError', 'mutableErr["name"] = "x";'],
    ['a write to an array element', 'parts[0] = "x";'],
    ['Object.assign onto a type parameter that extends Job (a type that cannot be a ProbeError)', 'void function gen3<T extends typeof job>(t: T): void { Object.assign(t, { id: "x" }); };'],
    ['a write to .reason of a Job cast through unknown to its own type (the unknown in the middle is not the value)', '(job as unknown as typeof job).reason = "x";'],
    ['a write to a numeric index of any (a number key cannot be reason)', 'anyThing[0] = 1; anyThing[1]++;'],
    ['assign through any, onto a Job (a type that cannot be a ProbeError)', 'anyThing.assign(job, { id: "x" });'],
    ['set of a Map, with a ProbeError as the key', 'new Map<object, number>().set(err, 1);'],
    ['Object.defineProperty of a Job, through a cast of Object', '(Object as any).defineProperty(job, "reason", { value: "x" });'],
    ['the constructor of a Job', 'void job.constructor;'],
    ['a read of any by a key that is not a literal (only a ProbeError-typed value is watched for it)', 'void anyThing[key];'],
    ['a read of a ProbeError property that is not constructor or __proto__', 'void err.name; void err.reason; void err["message"];'],
    // Fix loop 5, finding 8: Object.assign sources that are object literals with known keys, none of them reason, write no reason.
    ["Object.assign onto a ProbeError of { name: 'Failure' } (Codex run 4, finding 8)", "Object.assign(err, { name: 'Failure' });"],
    ['Object.assign onto a ProbeError of two known keys', "Object.assign(err, { name: 'Failure', message: 'x' });"],
    ['Object.assign onto a ProbeError of quoted and computed literal keys, in two sources', "Object.assign(err, { 'name': 'x' }, { ['message']: 'y' });"],
    ['Object.assign onto a ProbeError of a computed key whose type is a literal other than reason', "const k4 = 'name' as const; Object.assign(err, { [k4]: 'x' });"],
    ['Object.assign onto a ProbeError of a getter and a method with known keys', "Object.assign(err, { get name() { return 'x'; }, message() { return 'y'; } });"],
    ["Object.assign onto any of { b: 1 } (it was a rejected fixture before finding 8: its keys are known and exclude reason)", 'Object.assign(anyThing, { b: 1 });'],
    // Fix loop 5, finding 5: a receiver that cannot be a ProbeError, or a key that is not reason, is accepted as before.
    ['Reflect.set of reason with a receiver that cannot be a ProbeError', "Reflect.set({}, 'reason', 'x', job);"],
    ['Reflect.set of reason onto a Job with a Job as the receiver', "Reflect.set(job, 'reason', 'x', job);"],
    ['Reflect.set of another property with a ProbeError as the receiver (the key is a literal that is not reason)', "Reflect.set({}, 'name', 'x', err);"],
  ])('accepts %s', (_name, code) => {
    expect(fixture(mutate('jobs/validate.ts', putAt('// [in parseSettings]', code))).violations).toEqual([]);
  });

  it('accepts the null initialiser of killReason, and a write to a property that is not `reason`', () => {
    expect(fixture(mutate('handoff.ts', putAt('// [in handoff]', 'job.id = "x";'))).violations).toEqual([]);
  });

  it('accepts a different local that only reads a dynamic site name (a read of reason is not a construction)', () => {
    expect(fixture(mutate('probe.ts', putAt('// [in probeUrl]', "if (reason === 'unsupported site') return;"))).violations).toEqual([]);
  });

  // Fix loop 6 (run 5, finding 2): only the PINNED binding takes exactly its value. A default on a destructured binding that is not a pinned site is an ordinary one.
  it.each([
    ['in probeUrl, beside the pinned binding', '// [in probeUrl]', 'const { a = 1 } = { a: undefined as number | undefined }; void a;'],
    ['in probeUrl, under another name for the key reason', '// [in probeUrl]', 'const { reason: r2 = someVar } = { reason: undefined as string | undefined }; void r2;'],
    ['in probeUrl, a binding named reason that is not destructured from classifyError', '// [in probeUrl]', '{ const { reason = someVar } = { reason: undefined as string | undefined }; void reason; }'],
    ['in probeFile, a binding named reason', '// [in probeFile]', 'const { reason = someVar } = { reason: undefined as string | undefined }; void reason;'],
    ['in run, outside the close handler', '// [in run]', 'const { reason = someVar } = { reason: undefined as string | undefined }; void reason;'],
  ])('accepts a default initialiser on a destructured binding that is not a pinned site: %s', (_name, anchor, code) => {
    expect(fixture(mutate('probe.ts', putAt(anchor, code))).violations).toEqual([]);
  });
});

describe('the guard fails on each mutant of AM3 section 2, and on each bypass the review named (and on the neighbours of each)', { timeout: 120_000 }, () => {
  interface Mutant {
    name: string;
    /** The file the mutation is marked in. */
    file: string;
    sources: Source[];
    /** The text every reported violation at the mutated line must match (one of them). */
    message: RegExp;
  }
  const m = (name: string, file: string, sources: Source[], message: RegExp): Mutant => ({ name, file, sources, message });
  /** One mutation of probe.ts. */
  const p = (name: string, change: Change, message: RegExp): Mutant => m(name, 'probe.ts', mutate('probe.ts', change), message);
  const h = (name: string, code: string, message: RegExp, ...before: Change[]): Mutant => m(name, 'handoff.ts', mutate('handoff.ts', ...before, putAt('// [in handoff]', code)), message);
  const probeFile = (name: string, code: string, message: RegExp): Mutant => p(name, putAt('// [in probeFile]', code), message);
  const run = (name: string, code: string, message: RegExp): Mutant => p(name, putAt('// [in run]', code), message);
  const validate = (name: string, code: string, message: RegExp): Mutant => m(name, 'jobs/validate.ts', mutate('jobs/validate.ts', putAt('// [in parseSettings]', code)), message);

  const NEITHER = /neither an AM3-2 constant nor a named dynamic site/u;
  const NON_NULL = /takes a form that is not allowed \(NonNullExpression\)/u;
  const SATISFIES = /takes a form that is not allowed \(SatisfiesExpression\)/u;
  const ANGLE = /takes a form that is not allowed \(TypeAssertionExpression\)/u;
  const LET_REASON = /the close handler's reason is declared other than with `const`/u;
  const REASON_WRITTEN = /the close handler's reason is written after its declaration/u;
  const REASON_NOT_VAR = /the close handler's reason is not a variable declaration/u;
  const TWICE = /the dynamic site `reason` in `run` is declared 2 times/u;
  const ESCAPE = /the identifier ProbeError is used other than/u;
  const EXTENDS = /a class extends ProbeError/u;
  const BACKDOOR = /the constructor or prototype of a value that can be a ProbeError is reached/u;
  const REASON_WRITE = /a write to a `\.reason` property of a value that can be a ProbeError/u;
  const ASSIGN = /Object\.assign onto a value that can be a ProbeError/u;
  const KILL_ASSIGN = /killReason is assigned outside killOnce/u;
  const NOT_ARG = /not killOnce's argument/u;
  const KILL_TIMES = /killReason is written \d+ times/u;
  const PARAM = /killOnce's parameter is assigned/u;
  const MANY = /pinned to exactly one use and was found 2 times/u;
  const SHAPE = /the close handler's reason must be `killReason \?\? \(overCap \? UNREADABLE : null\)` \(AM4-3\)/u;
  const REBOUND = /killOnce's parameter is assigned by a declaration that binds it again/u;
  const REFLECT_SET = /Reflect\.set onto a value that can be a ProbeError/u;
  const DEFAULT_INIT = /the dynamic site `reason` in `(?:probeUrl|run)` is a destructured binding with a default initialiser/u;
  const NO_EXPECT = '// @ts-expect-error the call itself is the mutation\n';

  const MUTANTS: Mutant[] = [
    // 1. a literal
    probeFile("a literal: new ProbeError('x')", "throw new ProbeError('x');", /new ProbeError takes a form that is not allowed \(StringLiteral\)/u),
    probeFile('a literal equal to an app text', "throw new ProbeError('could not reach the server');", /StringLiteral/u),
    probeFile('a template literal with a substitution, the form of server answered N on HEAD', 'throw new ProbeError(`server answered ${res.status}`);', /TemplateExpression/u),
    probeFile('a template literal with no substitution', 'throw new ProbeError(`x`);', /NoSubstitutionTemplateLiteral/u),
    probeFile('the literal in one branch of a conditional', "throw new ProbeError(cond1 ? UNREACHABLE : 'x');", /StringLiteral/u),
    probeFile('the literal in the right side of a nullish', "throw new ProbeError(res.url ?? 'x');", /StringLiteral/u),
    // 2. a variable, and a name that is only spelled like an allowed one
    p('new ProbeError(someVar) in a new function', putAt('// [top]', 'function other1(): never { throw new ProbeError(someVar); }'), NEITHER),
    probeFile('a variable named like a dynamic site in the wrong function (probeFile)', 'const reason = someVar; throw new ProbeError(reason);', NEITHER),
    h('a variable named like a dynamic site in the wrong file', 'export function f(reason: string): never { throw new ProbeError(reason); }', NEITHER),
    p('a variable named like a dynamic site in an arrow function at the top level (no function declaration around it)', putAt('// [top]', 'const f = (reason: string): never => { throw new ProbeError(reason); };'), NEITHER),
    probeFile('a property of an object', 'throw new ProbeError(res.statusText);', /PropertyAccessExpression/u),
    probeFile('a call other than serverAnswered', 'throw new ProbeError(String(res.status));', /CallExpression/u),
    probeFile('a call of a property named serverAnswered', 'throw new ProbeError(other.serverAnswered(1));', /CallExpression/u),
    probeFile('an || instead of ??', 'throw new ProbeError(res.url || UNREACHABLE);', /BinaryExpression/u),
    probeFile('a concatenation', 'throw new ProbeError(UNREACHABLE + res.url);', /BinaryExpression/u),
    probeFile('a non-null assertion on a variable (AM4-2: not unwrapped around an argument, so it is a form of its own)', 'throw new ProbeError(someVar!);', NON_NULL),
    probeFile('an as cast on a variable', 'throw new ProbeError(someVar as string);', NEITHER),
    probeFile('undefined', 'throw new ProbeError(undefined as unknown as string);', NEITHER),
    probeFile('a name next to an AM3-2 name', 'throw new ProbeError(UNREADABLE_TEXT);', NEITHER),
    probeFile('no argument', `${NO_EXPECT}throw new ProbeError();`, /0 arguments/u),
    probeFile('two arguments', `${NO_EXPECT}throw new ProbeError(UNREADABLE, extra);`, /2 arguments/u),
    probeFile('a spread', 'throw new ProbeError(...parts);', /spread/u),
    h('a construction through a namespace import', "export const e = new probe.ProbeError('x');", /StringLiteral/u),
    h('a construction through an element access', "export const e = new probe['ProbeError'](someVar);", NEITHER),
    h('a construction through a parenthesised, cast constructor', 'export const e = new (ProbeError as any)(someVar);', NEITHER),
    // 2b. the review's bypasses of binding (finding 1): a name that is not the one exported
    p('a parameter named TIMED_OUT', putAt('// [top]', 'function shadowed(TIMED_OUT: string): never { throw new ProbeError(TIMED_OUT); }'), /this `TIMED_OUT` is not the one exported by probe\.ts/u),
    probeFile('a local const named UNREADABLE', 'const UNREADABLE = extra; throw new ProbeError(UNREADABLE);', NEITHER),
    probeFile('a local const named GENERIC_FAILURE (a name exported by parse.ts)', 'const GENERIC_FAILURE = extra; throw new ProbeError(GENERIC_FAILURE);', /not the one exported by ytdlp\/parse\.ts/u),
    probeFile('a local function named serverAnswered', '{ function serverAnswered(n: number): string { return String(n) + extra; } throw new ProbeError(serverAnswered(1)); }', /CallExpression/u),
    probeFile('a local arrow named serverAnswered', '{ const serverAnswered = (n: number): string => String(n) + extra; throw new ProbeError(serverAnswered(1)); }', /CallExpression/u),
    h('a parameter named serverAnswered', 'export function g(serverAnswered: (n: number) => string): never { throw new ProbeError(serverAnswered(1)); }', /CallExpression/u),
    h('a function named serverAnswered declared in the file', 'function serverAnswered(n: number): string { return String(n); } export const e = new ProbeError(serverAnswered(1));', /CallExpression/u),
    h('a TIMED_OUT imported from another module', 'export const e = new ProbeError(TIMED_OUT);', /this `TIMED_OUT` is not the one exported by probe\.ts/u, prepend("import { TIMED_OUT } from './other';")),
    h('a serverAnswered imported from another module', 'export const e = new ProbeError(serverAnswered(1));', /CallExpression/u, prepend("import { serverAnswered } from './other';")),
    h('a TIMED_OUT imported from another module under another name', 'export const e = new ProbeError(NOT_REAL);', NEITHER, prepend("import { TIMED_OUT as NOT_REAL } from './other';")),
    // 2c. the review's bypasses of binding at the three dynamic sites
    probeFile('a different local reason at a dynamic site: a new one in probeFile', 'const reason = someVar; throw new ProbeError(reason);', NEITHER),
    p('a different local reason in probeUrl, beside the real one', putAt('// [in probeUrl]', '{ const reason = someVar; throw new ProbeError(reason); }'), NEITHER),
    p(
      'a different local reason in the error handler of run (the spelled counts stay the same)',
      swap("reject(new ProbeError(e.code === 'ENOENT' ? NOT_INSTALLED : STOPPED_EARLY));", "const reason = e.code ?? ''; reject(new ProbeError(reason));"),
      NEITHER,
    ),
    p('a different local reason in the close handler, beside the real one', swap('reject(new ProbeError(reason));', '{ const reason = someVar; reject(new ProbeError(reason)); }'), NEITHER),
    p('a different local killReason in run (a shadow)', putAt('// [in run]', '{ let killReason: string | null = extra; reject(new ProbeError(killReason ?? UNREADABLE)); }'), NEITHER),
    p('the close handler\'s reason built from something that is not allowed (its initialiser)', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason ?? extra;'), NEITHER),
    p('the close handler\'s reason built by a call (derived from killReason, so it is the site)', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = String(killReason);'), /CallExpression/u),
    // 2d. new ProbeError!(x) and the other ways to write the constructor (finding 2)
    h('new ProbeError!(x)', 'export const e = new ProbeError!(someVar);', NEITHER),
    h('new (ProbeError!)(x)', 'export const e = new (ProbeError!)(someVar);', NEITHER),
    h('new ((ProbeError))(x)', 'export const e = new ((ProbeError))(someVar);', NEITHER),
    h('new (ProbeError satisfies unknown as typeof ProbeError)(x)', 'export const e = new (ProbeError satisfies unknown as typeof ProbeError)(someVar);', NEITHER),
    h('new (<typeof ProbeError>ProbeError)(x)', 'export const e = new (<typeof ProbeError>ProbeError)(someVar);', NEITHER),
    h('new probe.ProbeError!(x)', 'export const e = new probe.ProbeError!(someVar);', NEITHER),
    h("new (probe['ProbeError']!)(x)", "export const e = new (probe['ProbeError']!)(someVar);", NEITHER),
    h("new probe['ProbeError'](x) with a literal", "export const e = new probe['ProbeError']('x');", /StringLiteral/u),
    h('new (side(), ProbeError)(x), a comma expression (seen by the type of the new expression)', 'export const e = new (side(), ProbeError)(someVar);', NEITHER),
    h('a constructor held in a variable: const Ctor: typeof ProbeError = ProbeError; new Ctor(x)', 'const Ctor: typeof ProbeError = ProbeError; export const e = new Ctor(someVar);', NEITHER),
    h('an alias import of ProbeError: new PE(x)', "export const e = new PE('x');", /StringLiteral/u, edit("import { ProbeError, UNREADABLE, type ProbeHeaders } from './probe';", "import { ProbeError, ProbeError as PE, UNREADABLE, type ProbeHeaders } from './probe';")),
    m(
      'a ProbeError re-exported under another name by another module, then constructed',
      'handoff.ts',
      mutateMany({
        'reexport.ts': [edit('// [in reexport]', "export { ProbeError as PE2 } from './probe';")],
        'handoff.ts': [prepend("import { PE2 } from './reexport';"), putAt('// [in handoff]', "export const e = new PE2('x');")],
      }),
      /StringLiteral/u,
    ),
    // 2e. AM4-2: around an argument only parentheses and `as` are unwrapped; `!`, `satisfies` and `<T>` fail (they were accepted by AM3-3)
    probeFile('AM4-2: a non-null assertion on an allowed constant, UNREADABLE!', 'throw new ProbeError(UNREADABLE!);', NON_NULL),
    probeFile('AM4-2: satisfies on an allowed constant, UNREADABLE satisfies string', 'throw new ProbeError(UNREADABLE satisfies string);', SATISFIES),
    probeFile('AM4-2: an angle-bracket assertion on an allowed constant, <string>UNREADABLE', 'throw new ProbeError(<string>UNREADABLE);', ANGLE),
    probeFile('AM4-2: a non-null assertion on a serverAnswered call', 'throw new ProbeError(serverAnswered(res.status)!);', NON_NULL),
    probeFile('AM4-2: a non-null assertion inside parentheses', 'throw new ProbeError((UNREADABLE!));', NON_NULL),
    probeFile('AM4-2: a non-null assertion under an as cast', 'throw new ProbeError(UNREADABLE! as string);', NON_NULL),
    probeFile('AM4-2: an as cast under a non-null assertion', 'throw new ProbeError((UNREADABLE as string)!);', NON_NULL),
    probeFile('AM4-2: satisfies under an as cast', 'throw new ProbeError((UNREADABLE satisfies string) as string);', SATISFIES),
    probeFile('AM4-2: a non-null assertion in a branch of a conditional', 'throw new ProbeError(cond1 ? UNREADABLE! : WEB_PAGE);', NON_NULL),
    probeFile('AM4-2: an angle-bracket assertion in the other branch of a conditional', 'throw new ProbeError(cond1 ? WEB_PAGE : <string>UNREADABLE);', ANGLE),
    probeFile('AM4-2: a non-null assertion on the left of a nullish', 'throw new ProbeError(UNREADABLE! ?? WEB_PAGE);', NON_NULL),
    probeFile('AM4-2: a non-null assertion on the right of a nullish', 'throw new ProbeError(UNREADABLE ?? WEB_PAGE!);', NON_NULL),
    probeFile('AM4-2: satisfies on the right of a nullish', 'throw new ProbeError(UNREADABLE ?? WEB_PAGE satisfies string);', SATISFIES),
    h('AM4-2: a non-null assertion on an allowed constant, through the namespace import', 'export const e = new probe.ProbeError(UNREADABLE!);', NON_NULL),
    h('AM4-2: a non-null assertion on an allowed constant, through a constructor with its own non-null assertion (the constructor is unwrapped broadly, the argument is not)', 'export const e = new ProbeError!(UNREADABLE!);', NON_NULL),
    p('AM4-2: a dynamic site used through a non-null assertion, reason! in probeUrl', swap('  throw new ProbeError(reason);', '  throw new ProbeError(reason!);'), NON_NULL),
    p("AM4-2: the close handler's reason initialiser with a non-null assertion", swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason ?? (overCap ? UNREADABLE! : null);'), NON_NULL),
    p("AM4-2: the close handler's reason initialiser with satisfies", swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason ?? (overCap ? UNREADABLE satisfies string : null);'), SATISFIES),
    run('AM4-2: killOnce(WEB_PAGE!)', 'killOnce(WEB_PAGE!);', NON_NULL),
    run('AM4-2: killOnce with satisfies', 'killOnce(WEB_PAGE satisfies string);', SATISFIES),
    run('AM4-2: killOnce with an angle-bracket assertion', 'killOnce(<string>WEB_PAGE);', ANGLE),
    run('AM4-2: killOnce with a non-null assertion on serverAnswered', 'killOnce(serverAnswered(1)!);', NON_NULL),
    // 2f. AM4-3: the close handler's reason is a `const` with the checked initialiser, and is never written later
    p("AM4-3: the close handler's reason declared with let, never reassigned", swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'let reason = killReason ?? (overCap ? UNREADABLE : null);'), LET_REASON),
    p("AM4-3: the close handler's reason declared with var", swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'var reason = killReason ?? (overCap ? UNREADABLE : null);'), LET_REASON),
    m(
      "AM4-3: the close handler's reason declared with let and reassigned before the construction",
      'probe.ts',
      mutate('probe.ts', edit('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'let reason = killReason ?? (overCap ? UNREADABLE : null);'), putAt('// [in close]', 'reason = someVar;')),
      REASON_WRITTEN,
    ),
    m(
      "AM4-3: ... reassigned by ??= before the construction",
      'probe.ts',
      mutate('probe.ts', edit('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'let reason = killReason ?? (overCap ? UNREADABLE : null);'), putAt('// [in close]', 'reason ??= someVar;')),
      REASON_WRITTEN,
    ),
    m(
      "AM4-3: ... reassigned by destructuring before the construction",
      'probe.ts',
      mutate('probe.ts', edit('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'let reason = killReason ?? (overCap ? UNREADABLE : null);'), putAt('// [in close]', '[reason] = [someVar];')),
      REASON_WRITTEN,
    ),
    p("AM4-3: the close handler's reason as a destructured binding, not a const declared with the initialiser", swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const { reason } = { reason: killReason };'), REASON_NOT_VAR),
    // 2g. AM4-3: a second reason site fails (a second `close` listener with no reason site is accepted: see the accepted cases)
    run('AM4-3: a second reason site, in a second close listener that constructs a ProbeError from it', "child.on('close', () => { const reason = killReason ?? UNREADABLE; reject(new ProbeError(reason)); });", TWICE),
    run('AM4-3: a second reason site, in a second close listener that constructs nothing', "child.on('close', () => { const reason = killReason; void reason; });", TWICE),
    p('AM4-3: a second reason site, in a block of the same close handler', putAt('// [in close]', '{ const reason = killReason; void reason; }'), TWICE),
    // 2h. Fix loop 5 (Codex run 4, findings 1-8). Each one is the counterexample Codex gave, with neighbours.
    // Finding 1: the close handler's reason takes the checked shape, killReason first (a binding that drops killReason altogether is not derived from it, so it is not a site:
    // it is in the pinned-declaration table below).
    p('finding 1: killReason ?? null (the overflow branch is gone)', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason ?? null;'), SHAPE),
    p('finding 1: the order reversed, (overCap ? UNREADABLE : null) ?? killReason', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = (overCap ? UNREADABLE : null) ?? killReason;'), SHAPE),
    p('finding 1: killReason ?? UNREADABLE (always UNREADABLE when there is no kill reason)', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason ?? UNREADABLE;'), SHAPE),
    p('finding 1: another allowed constant under the cap (only forms would pass it)', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason ?? (overCap ? UNREADABLE : STOPPED_EARLY);'), SHAPE),
    p('finding 1: the branches swapped (UNREADABLE under the cap)', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason ?? (overCap ? null : UNREADABLE);'), SHAPE),
    p('finding 1: another constant over the cap', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason ?? (overCap ? TIMED_OUT : null);'), SHAPE),
    p('finding 1: a non-null assertion on killReason, so the left is not the identifier the checker resolves', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason! ?? (overCap ? UNREADABLE : null);'), SHAPE),
    p('finding 1: a comma expression on the left, (side(), killReason)', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = (side(), killReason) ?? (overCap ? UNREADABLE : null);'), SHAPE),
    p('finding 1: a condition that is not overCap', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason ?? (cond1 ? UNREADABLE : null);'), SHAPE),
    p('finding 1: a second overCap shadows the one of run', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const overCap = true; const reason = killReason ?? (overCap ? UNREADABLE : null);'), SHAPE),
    p('finding 1: || instead of ??', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason || (overCap ? UNREADABLE : null);'), SHAPE),
    m(
      'finding 1: a constant over the cap that is not the UNREADABLE of probe.ts',
      'probe.ts',
      mutate('probe.ts', prepend("import { TIMED_OUT as FAKE_UNREADABLE } from './other';"), swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason ?? (overCap ? FAKE_UNREADABLE : null);')),
      SHAPE,
    ),
    // Finding 2 is mostly accepted fixtures (above). What stays rejected: a second binding derived from killReason, by whatever route.
    run('finding 2: a second reason site derived through destructuring', "child.on('close', () => { const { reason } = { reason: killReason }; void reason; });", TWICE),
    run('finding 2: a second reason site derived through a parameter default', "child.on('close', () => { later((reason = killReason ?? UNREADABLE) => { void reason; }); });", TWICE),
    run('finding 2: a second reason site in a named close handler', "const onClose2 = (): void => { const reason = killReason; void reason; }; child.on('close', onClose2);", TWICE),
    // Finding 4: a declaration that binds killOnce's parameter again writes it.
    p('finding 4: var reason = someVar before the write (Codex run 4)', swap(KILL_WRITE, 'var reason = someVar; killReason = reason;'), REBOUND),
    p('finding 4: the var after the write (it is hoisted, and is a write of the same binding)', swap(KILL_WRITE, 'killReason = reason; var reason = someVar;'), REBOUND),
    p('finding 4: a destructuring var, var { reason } = ...', swap(KILL_WRITE, 'var { reason } = { reason: someVar }; killReason = reason;'), REBOUND),
    p('finding 4: an array destructuring var, var [reason] = ...', swap(KILL_WRITE, 'var [reason] = [someVar]; killReason = reason;'), REBOUND),
    p('finding 4: a for-of head, for (var reason of xs)', swap(KILL_WRITE, 'for (var reason of xs) { void 0; } killReason = reason;'), REBOUND),
    p('finding 4: a for-in head, for (var reason in anyThing)', swap(KILL_WRITE, 'for (var reason in anyThing) { void 0; } killReason = reason;'), REBOUND),
    p('finding 4: the redeclaration in a nested block of killOnce', swap(KILL_WRITE, '{ var reason = someVar; } killReason = reason;'), REBOUND),
    // Finding 5: Reflect.set(target, key, value, receiver) writes on the receiver.
    h("finding 5: Reflect.set({}, 'reason', 'changed', err) (Codex run 4)", "Reflect.set({}, 'reason', 'changed', err);", REFLECT_SET),
    h('finding 5: a writable view of a ProbeError as the receiver', "Reflect.set({}, 'reason', 'x', mutableErr);", REFLECT_SET),
    h('finding 5: a cast ProbeError as the receiver', "Reflect.set({}, 'reason', 'x', err as object);", REFLECT_SET),
    h('finding 5: a non-null ProbeError as the receiver', "Reflect.set({}, 'reason', 'x', err!);", REFLECT_SET),
    h('finding 5: any as the receiver', "Reflect.set({}, 'reason', 'x', anyThing);", REFLECT_SET),
    h('finding 5: an Error (a supertype) as the receiver', "Reflect.set({}, 'reason', 'x', asError);", REFLECT_SET),
    h('finding 5: a key that is not a literal, with a ProbeError as the receiver', "Reflect.set({}, key, 'x', err);", REFLECT_SET),
    h('finding 5: the receiver through a cast of Reflect', "(Reflect as any).set({}, 'reason', 'x', err);", REFLECT_SET),
    h('finding 5: a spread before the receiver (it cannot be checked)', "const t3: [PropertyKey, unknown, unknown] = ['reason', 'x', err]; Reflect.set({}, ...t3);", /Reflect\.set has a spread before its receiver/u),
    // Finding 7: a named close handler is searched, so a rule it breaks is found in it.
    m(
      'finding 7: a named close handler whose reason is a let',
      'probe.ts',
      mutate(
        'probe.ts',
        edit("    child.on('close', () => {\n      settle(() => {", '    const onClose = (): void => {\n      settle(() => {'),
        edit("        resolve();\n      });\n    });\n    child.on('error'", "        resolve();\n      });\n    };\n    child.on('close', onClose);\n    child.on('error'"),
        swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'let reason = killReason ?? (overCap ? UNREADABLE : null);'),
      ),
      LET_REASON,
    ),
    m(
      'finding 7: a named close handler whose initialiser drops the overflow branch',
      'probe.ts',
      mutate(
        'probe.ts',
        edit("    child.on('close', () => {\n      settle(() => {", '    function onClose(): void {\n      settle(() => {'),
        edit("        resolve();\n      });\n    });\n    child.on('error'", "        resolve();\n      });\n    }\n    child.on('close', onClose);\n    child.on('error'"),
        swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason ?? null;'),
      ),
      SHAPE,
    ),
    // Finding 8: Object.assign sources are accepted when they are object literals with known keys that exclude reason, and not otherwise.
    h("finding 8: { 'reason': 'x' }", "Object.assign(err, { 'reason': 'x' });", ASSIGN),
    h("finding 8: { ['reason']: 'x' }", "Object.assign(err, { ['reason']: 'x' });", ASSIGN),
    h("finding 8: a computed key whose type is the literal reason", "const k5 = 'reason' as const; Object.assign(err, { [k5]: 'x' });", ASSIGN),
    h('finding 8: the shorthand { reason }', "const reason = 'x'; Object.assign(err, { reason });", ASSIGN),
    h('finding 8: a getter named reason', "Object.assign(err, { get reason() { return 'x'; } });", ASSIGN),
    h('finding 8: a method named reason', "Object.assign(err, { reason() { return 'x'; } });", ASSIGN),
    h('finding 8: a spread in the source', 'Object.assign(err, { ...asObject });', ASSIGN),
    h('finding 8: a spread beside a known key', "Object.assign(err, { name: 'x', ...asObject });", ASSIGN),
    h('finding 8: a computed key that is not a literal', "Object.assign(err, { [key]: 'x' });", ASSIGN),
    h('finding 8: a source that is not an object literal', 'Object.assign(err, asObject);', ASSIGN),
    h('finding 8: reason in the second of two sources', "Object.assign(err, { name: 'a' }, { reason: 'x' });", ASSIGN),
    h('finding 8: a spread argument', "Object.assign(err, ...[{ name: 'x' }]);", ASSIGN),
    // 2i. Fix loop 6 (Codex run 5, finding 2): a pinned binding that is a destructured binding element takes exactly the value it is destructured to give, so a default
    // initialiser on it fails, whatever the default is (an AM3-2 constant too). Rejected: each default, the `reason: reason = ...` spelling, two declarations, the other site.
    p("run 5 finding 2: a default from a variable, const { reason = someVar } = classifyError('') (Codex's counterexample)", swap("const { reason } = classifyError('');", "const { reason = someVar } = classifyError('');"), DEFAULT_INIT),
    p('run 5 finding 2: a default from an AM3-2 constant (the pinned binding must take exactly the value of classifyError)', swap("const { reason } = classifyError('');", "const { reason = UNREADABLE } = classifyError('');"), DEFAULT_INIT),
    p('run 5 finding 2: a default from a serverAnswered call (an allowed form)', swap("const { reason } = classifyError('');", "const { reason = serverAnswered(404) } = classifyError('');"), DEFAULT_INIT),
    p('run 5 finding 2: a default that is a string literal', swap("const { reason } = classifyError('');", "const { reason = 'x' } = classifyError('');"), DEFAULT_INIT),
    p('run 5 finding 2: a default that is a call other than serverAnswered', swap("const { reason } = classifyError('');", "const { reason = String(1) } = classifyError('');"), DEFAULT_INIT),
    p('run 5 finding 2: a default under its own key, { reason: reason = someVar }', swap("const { reason } = classifyError('');", "const { reason: reason = someVar } = classifyError('');"), DEFAULT_INIT),
    p('run 5 finding 2: a default on the first of two declarations (the default is reported on its own)', swap("const { reason } = classifyError('');", "const { reason = someVar } = classifyError(''); { const { reason } = classifyError(''); void reason; }"), DEFAULT_INIT),
    p("run 5 finding 2: the close handler's reason, another pinned binding that is destructured, with a default", swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const { reason = UNREADABLE } = { reason: killReason };'), DEFAULT_INIT),
    // 3. killOnce
    run("killOnce('x')","killOnce('x');", /killOnce takes a form that is not allowed \(StringLiteral\)/u),
    run('killOnce(someVar)', 'killOnce(someVar);', /killOnce takes an identifier that is neither/u),
    run('killOnce(someVar!)', 'killOnce(someVar!);', NON_NULL),
    run('killOnce with a template', 'killOnce(`x ${someVar}`);', /TemplateExpression/u),
    run('killOnce with no argument', `${NO_EXPECT}killOnce();`, /0 arguments/u),
    run('killOnce with two arguments', `${NO_EXPECT}killOnce(UNREADABLE, extra);`, /2 arguments/u),
    run('killOnce through an optional call', 'killOnce?.(someVar);', /killOnce takes an identifier that is neither/u),
    p('killOnce(reason ?? x) in the close handler, a second use of that site', putAt('// [in close]', 'killOnce(reason ?? UNREADABLE);'), MANY),
    run('an alias of killOnce', 'const k = killOnce;', /killOnce is used other than as a call/u),
    run('killOnce passed as a callback', 'later(killOnce);', /killOnce is used other than as a call/u),
    run('killOnce called through .call', "killOnce.call(null, 'x');", /killOnce is used other than as a call/u),
    run('killOnce read by typeof', 'type K = typeof killOnce; void (null as K | null);', /killOnce is used other than as a call/u),
    m(
      'killOnce reassigned (declared with let)',
      'probe.ts',
      mutate('probe.ts', edit('const killOnce = (reason: string): void => {', 'let killOnce = (reason: string): void => {'), putAt('// [in run]', 'killOnce = () => undefined;')),
      /killOnce is assigned a new value/u,
    ),
    // 4. killReason (finding 3): the write
    run("a second assignment to killReason outside killOnce: killReason = 'x'", "killReason = 'x';", KILL_ASSIGN),
    run('a second assignment of an app constant outside killOnce', 'killReason = UNREADABLE;', KILL_ASSIGN),
    run('a second assignment outside killOnce, which makes two writes', 'killReason = UNREADABLE;', KILL_TIMES),
    p('an assignment to killReason in a nested callback of killOnce', swap(KILL_WRITE, 'setTimeout(() => { killReason = reason; }, 1);'), KILL_ASSIGN),
    p('an assignment inside killOnce of something that is not its argument', swap(KILL_WRITE, 'killReason = String(reason) + extra;'), NOT_ARG),
    p('an assignment inside killOnce of another variable', swap(KILL_WRITE, 'killReason = extra;'), NOT_ARG),
    p('a compound assignment of killReason inside killOnce', swap(KILL_WRITE, 'killReason ??= reason;'), KILL_ASSIGN),
    run('a destructuring assignment of killReason', "[killReason] = ['x'];", KILL_ASSIGN),
    run('a shorthand destructuring assignment of killReason', "({ killReason } = { killReason: 'x' });", KILL_ASSIGN),
    run('killReason assigned in a for-of head', 'for (killReason of xs) { void 0; }', KILL_ASSIGN),
    run('a write to killReason in another function declared in run', "const other2 = (reason: string): void => { killReason = reason; }; void other2;", KILL_ASSIGN),
    p('duplicated: two writes of the parameter in killOnce', swap(KILL_WRITE, 'killReason = reason; killReason = reason;'), KILL_TIMES),
    p('reassigned: the parameter is assigned before the write', swap(KILL_WRITE, 'reason = extra; killReason = reason;'), PARAM),
    p('reassigned by +=', swap(KILL_WRITE, "reason += 'x'; killReason = reason;"), PARAM),
    p('reassigned in a nested callback', swap(KILL_WRITE, 'setTimeout(() => { reason = extra; }, 1); killReason = reason;'), PARAM),
    p('reassigned by destructuring', swap(KILL_WRITE, 'killReason = reason; [reason] = [extra];'), PARAM),
    p('reassigned after the write', swap(KILL_WRITE, "killReason = reason; reason = 'x';"), PARAM),
    p('a default value for killOnce\'s parameter', swap('const killOnce = (reason: string): void => {', 'const killOnce = (reason: string = extra): void => {'), /first parameter must be a plain identifier/u),
    m(
      'a rest parameter for killOnce',
      'probe.ts',
      mutate('probe.ts', swap('const killOnce = (reason: string): void => {', 'const killOnce = (...reason: string[]): void => {'), edit(KILL_WRITE, 'killReason = reason[0] ?? null;')),
      /first parameter must be a plain identifier/u,
    ),
    p(
      'a second killOnce declared in run, inside another function',
      putAt('// [in run]', 'const inner = (): void => { const killOnce = (reason: string): void => { killReason = reason; }; killOnce(someVar); }; void inner;'),
      /killOnce is declared 2 times in run/u,
    ),
    p('a killReason that starts as something other than null', swap('let killReason: string | null = null;', "let killReason: string | null = 'x';"), /declared other than as/u),
    p('a killReason with no initialiser', swap('let killReason: string | null = null;', 'let killReason: string | null;'), /declared other than as/u),
    p('a killReason declared with var', swap('let killReason: string | null = null;', 'var killReason: string | null = null;'), /declared other than as/u),
    h('a killReason declared as a parameter', 'export const f = (killReason: string): string => killReason;', /killReason is declared as a parameter or a binding/u),
    h('a killReason declared by destructuring', "export const { killReason } = { killReason: 'x' };", /killReason is declared as a parameter or a binding/u),
    probeFile('a killReason declared in another function of probe.ts', 'let killReason: string | null = null; void killReason;', /killReason is declared outside run/u),
    // 5. a third construction with the same identifier
    p('a third new ProbeError(reason) in run', putAt('// [in close]', 'reject(new ProbeError(reason ?? UNREADABLE));'), MANY),
    p('a third new ProbeError(reason) in probeUrl', putAt('// [in probeUrl]', 'throw new ProbeError(reason);'), MANY),
    probeFile('a third new ProbeError(reason) in probeFile', 'const reason = someVar; throw new ProbeError(reason);', NEITHER),
    run('a second new ProbeError(killReason ?? x) in run', 'reject(new ProbeError(killReason ?? UNREADABLE));', MANY),
    // 6. a class that extends ProbeError, an alias, a write to .reason
    p('a class that extends ProbeError', putAt('// [top]', 'class Sub extends ProbeError {}'), EXTENDS),
    h('a class expression that extends ProbeError', 'export const S = class extends ProbeError {};', EXTENDS),
    h('a class that extends a cast ProbeError', 'export class S extends (ProbeError as any) {}', EXTENDS),
    h('a class that extends ProbeError!', 'export class S extends ProbeError! {}', EXTENDS),
    h('a class that extends the namespace member', 'export class S extends probe.ProbeError {}', EXTENDS),
    h("a class that extends the namespace member by bracket access: probe['ProbeError']", "export class S extends probe['ProbeError'] {}", EXTENDS),
    h("a class that extends the namespace member by bracket access with a non-null assertion", "export class S extends probe['ProbeError']! {}", EXTENDS),
    h('a class that extends a variable of the constructor type', 'const Ctor2: typeof ProbeError = ProbeError; export class S extends Ctor2 {}', EXTENDS),
    m(
      'a class that extends a ProbeError re-exported under another name by another module',
      'handoff.ts',
      mutateMany({
        'reexport.ts': [edit('// [in reexport]', "export { ProbeError as PE2 } from './probe';")],
        'handoff.ts': [prepend("import { PE2 } from './reexport';"), putAt('// [in handoff]', 'export class S extends PE2 {}')],
      }),
      EXTENDS,
    ),
    h("ProbeError taken out of the namespace by destructuring: const { ProbeError: PE3 } = probe", 'const { ProbeError: PE3 } = probe; void PE3;', ESCAPE),
    h('an alias: const PE = ProbeError; new PE(x)', 'const PE = ProbeError; export const e = new PE(someVar);', ESCAPE),
    h('an alias through a parenthesised cast', 'export const PE = (ProbeError as unknown);', ESCAPE),
    h('an alias through a non-null assertion', 'export const PE = ProbeError!;', ESCAPE),
    h('an alias through a namespace member', 'export const PE = probe.ProbeError;', ESCAPE),
    h('an alias through a bracket member', "export const PE = probe['ProbeError'];", ESCAPE),
    m('an import under another name', 'handoff.ts', mutate('handoff.ts', swap("import { ProbeError, UNREADABLE, type ProbeHeaders } from './probe';", "import { ProbeError as PE, ProbeError, UNREADABLE, type ProbeHeaders } from './probe';")), /under another name/u),
    m('an export under another name', 'handoff.ts', mutate('handoff.ts', swap("export { ProbeError } from './probe';", "export { ProbeError as PE } from './probe';")), /under another name/u),
    h('ProbeError.prototype', 'export const proto = ProbeError.prototype;', ESCAPE),
    h('ProbeError passed to a function (Reflect.construct)', 'export const e = Reflect.construct(ProbeError, [someVar]);', ESCAPE),
    h('ProbeError in a shorthand property', 'export const o = { ProbeError };', ESCAPE),
    h('ProbeError in a conditional', 'export const c1 = cond1 ? ProbeError : Holder;', ESCAPE),
    m('a second class named ProbeError outside probe.ts', 'other.ts', mutate('other.ts', putAt('// [in other]', 'export class ProbeError extends Error {}')), /a class named ProbeError is declared outside probe\.ts/u),
    p('a second class named ProbeError in probe.ts (in a block)', putAt('// [top]', '{ class ProbeError extends Error {} void ProbeError; }'), /a second class named ProbeError is declared in probe\.ts/u),
    h('a constant by namespace member: probe.UNREADABLE (the amendment lists identifiers)', 'export const e = new ProbeError(probe.UNREADABLE);', /PropertyAccessExpression/u),
    // 6b. a write to .reason, and the writers of Object and Reflect (finding 2)
    h('a write to .reason of a writable view of a ProbeError', "mutableErr.reason = 'x';", REASON_WRITE),
    h('a write to .reason by +=', "mutableErr.reason += 'x';", REASON_WRITE),
    h('a write to .reason by ??=', "mutableErr.reason ??= 'x';", REASON_WRITE),
    h("a write to ['reason']", "mutableErr['reason'] = 'x';", REASON_WRITE),
    h('a write to [k] with k a constant of the literal type reason', "const k1 = 'reason' as const; mutableErr[k1] = 'x';", REASON_WRITE),
    h("a write to .reason of a cast ProbeError: (err as { reason: string }).reason = 'x'", "(err as { reason: string }).reason = 'x';", REASON_WRITE),
    h('a write to .reason of a non-null ProbeError', "mutableErr!.reason = 'x';", REASON_WRITE),
    h('a write to .reason in a destructuring assignment', "({ a: mutableErr.reason } = { a: 'x' });", REASON_WRITE),
    h('a write to .reason in an array destructuring assignment', "[mutableErr.reason] = ['x'];", REASON_WRITE),
    h('a write to .reason in a for-of head', 'for (mutableErr.reason of xs) { void 0; }', REASON_WRITE),
    h('a write to .reason of any', "anyThing.reason = 'x';", REASON_WRITE),
    h("a write to ['reason'] of any", "anyThing['reason'] = 'x';", REASON_WRITE),
    h("a write to [key] of any, with a key that is not a literal", "anyThing[key] = 'x';", REASON_WRITE),
    h("a write to .reason of an unknown that is cast", "(unknownThing as { reason: string }).reason = 'x';", REASON_WRITE),
    h("a write to .reason of an Error (a supertype of ProbeError)", "(asError as { reason?: string }).reason = 'x';", REASON_WRITE),
    h('Object.assign onto a ProbeError', "Object.assign(err, { reason: 'x' });", ASSIGN),
    h("Object.assign onto a ProbeError, by bracket access: Object['assign']", "Object['assign'](err, { reason: 'x' });", ASSIGN),
    h('Object.assign onto a ProbeError, by a parenthesised bracket access', "(Object['assign'])(err, { reason: 'x' });", ASSIGN),
    h('Object.assign onto a ProbeError, through an alias of Object', "const O2 = Object; O2.assign(err, { reason: 'x' });", ASSIGN),
    h('Object.assign onto a non-null ProbeError', "Object.assign(err!, { reason: 'x' });", ASSIGN),
    h('Object.assign onto a cast ProbeError', "Object.assign(err as object, { reason: 'x' });", ASSIGN),
    h('Object.assign onto a ProbeError with satisfies', "Object.assign(err satisfies Error, { reason: 'x' });", ASSIGN),
    h('Object.assign onto an Error (a supertype of ProbeError)', "Object.assign(asError, { reason: 'x' });", ASSIGN),
    h('Object.assign onto an object (a supertype of ProbeError)', "Object.assign(asObject, { reason: 'x' });", ASSIGN),
    h('Object.assign onto any', "Object.assign(anyThing, { reason: 'x' });", ASSIGN),
    h('Object.assign onto an unknown that is cast', "Object.assign(unknownThing as object, { reason: 'x' });", ASSIGN),
    h('Object.defineProperty of reason on a ProbeError', "Object.defineProperty(err, 'reason', { value: 'x' });", /Object\.defineProperty onto a value that can be a ProbeError/u),
    h('Object.defineProperty of a key that is not a literal on a ProbeError', "Object.defineProperty(err, key, { value: 'x' });", /Object\.defineProperty onto a value that can be a ProbeError/u),
    h('Object.defineProperties on a ProbeError', "Object.defineProperties(err, { reason: { value: 'x' } });", /Object\.defineProperties onto a value that can be a ProbeError/u),
    h('Reflect.set of reason on a ProbeError', "Reflect.set(err, 'reason', 'x');", /Reflect\.set onto a value that can be a ProbeError/u),
    h('Reflect.set of a key that is not a literal on a ProbeError', "Reflect.set(err, key, 'x');", /Reflect\.set onto a value that can be a ProbeError/u),
    h('Reflect.defineProperty of reason on a ProbeError', "Reflect.defineProperty(err, 'reason', { value: 'x' });", /Reflect\.defineProperty onto a value that can be a ProbeError/u),
    validate('Object.assign onto another name in parseSettings, of a type that is any (a source that is not an object literal; `{ b: 1 }` is accepted, finding 8)', 'Object.assign(anyThing, asObject);', ASSIGN),
    validate('Object.assign with a spread (no target to check)', 'Object.assign(...pair);', /Object\.assign has no target/u),
    h('Object.assign taken as a value', 'const a1 = Object.assign; void a1;', /Object\.assign is used other than as a call/u),
    h('Object.assign through .call', "Object.assign.call(null, err, { reason: 'x' });", /Object\.assign is used other than as a call/u),
    h('Reflect.set taken as a value', 'const s1 = Reflect.set; void s1;', /Reflect\.set is used other than as a call/u),
    h('Object.assign taken out by destructuring', 'const { assign } = Object; void assign;', /Object\.assign is taken out of Object/u),
    h('Reflect.set taken out by destructuring', 'const { set } = Reflect; void set;', /Reflect\.set is taken out of Reflect/u),
    h('Object.assign onto a subtype of ProbeError (assignable to it, and not the other way)', "export function sub1(p: Plus): void { Object.assign(p, { reason: 'x' }); }", ASSIGN),
    h('a write to .reason of a subtype of ProbeError', "export function sub2(p: Plus): void { (p as { reason: string }).reason = 'x'; }", REASON_WRITE),
    h('a write to .reason of a value that is cast to a ProbeError (the cast claims it is one)', "(job as unknown as ProbeError & { reason: string }).reason = 'x';", REASON_WRITE),
    h('Object.assign onto a value that is cast to a ProbeError', "Object.assign(job as unknown as ProbeError, { reason: 'x' });", ASSIGN),
    h('the constructor of a value that is cast to a ProbeError', 'export const c12 = (job as unknown as ProbeError).constructor;', BACKDOOR),
    h('a ++ of .reason of any', 'anyThing.reason++;', REASON_WRITE),
    h("a prefix ++ of ['reason'] of any", "++anyThing['reason'];", REASON_WRITE),
    h('a -- of a key that is not a literal on any', 'anyThing[key]--;', REASON_WRITE),
    h("Object.assign onto a value of a type parameter that extends Error", "export function gen1<T extends Error>(t: T): void { Object.assign(t, { reason: 'x' }); }", ASSIGN),
    h("Object.assign onto a value of an unconstrained type parameter", "export function gen2<T>(t: T): void { Object.assign(t as object, { reason: 'x' }); }", ASSIGN),
    h("Object.assign onto a union that has a ProbeError in it", "export function un1(t: Error | string): void { Object.assign(t as object, { reason: 'x' }); }", ASSIGN),
    h("Object.assign through a cast of Object: (Object as any).assign", "(Object as any).assign(err, { reason: 'x' });", ASSIGN),
    h("Object.assign through a cast of Object, by bracket access", "(Object as any)['assign'](err, { reason: 'x' });", ASSIGN),
    h('Reflect.set through a cast of Reflect', "(Reflect as any).set(err, 'reason', 'x');", /Reflect\.set onto a value that can be a ProbeError/u),
    h('Object.assign through globalThis', "globalThis.Object.assign(err, { reason: 'x' });", ASSIGN),
    h('Object.assign through a variable of type any that holds Object', "const O3: any = Object; O3.assign(err, { reason: 'x' });", /assign onto a value that can be a ProbeError/u),
    h('Object.assign through any, onto a value typed as a ProbeError', "anyThing.assign(err, { reason: 'x' });", /assign onto a value that can be a ProbeError/u),
    h('Object indexed by a key that is not a literal (it can be assign)', '(Object as any)[key](err, {});', /Object is indexed by a key that is not a literal/u),
    h('Object.assign taken out by destructuring through a cast', 'const { assign: a3 } = Object as any; void a3;', /Object\.assign is taken out of Object/u),
    // 6c. other ways to the class: the constructor of an instance, a key held in a constant, an export *
    h('the constructor of a ProbeError, used to build one: new (err.constructor as any)(x)', 'export const c1 = new (err.constructor as any)(someVar);', BACKDOOR),
    h('the constructor of a ProbeError read', 'export const c2 = err.constructor;', BACKDOOR),
    h("the constructor of a ProbeError read by bracket access: err['constructor']", "export const c3 = err['constructor'];", BACKDOOR),
    h('the constructor of a ProbeError read through a cast', 'export const c4 = (err as unknown as { constructor: unknown }).constructor;', BACKDOOR),
    h('the constructor of the prototype of a ProbeError: Object.getPrototypeOf(err).constructor (any)', 'export const c5 = Object.getPrototypeOf(err).constructor;', BACKDOOR),
    h('the __proto__ of a ProbeError', 'export const c6 = (err as any).__proto__;', BACKDOOR),
    h('the constructor of any', 'export const c7 = anyThing.constructor;', BACKDOOR),
    h('a ProbeError read by a key that is not a literal', 'export const c8 = (err as unknown as Record<string, unknown>)[key];', BACKDOOR),
    h("ProbeError taken from the namespace by a constant key: probe[K]", "const K2 = 'ProbeError' as const; export const c9 = probe[K2];", ESCAPE),
    h("ProbeError constructed through the namespace by a constant key: new probe[K](x)", "const K3 = 'ProbeError' as const; export const c10 = new probe[K3](someVar);", NEITHER),
    h("ProbeError constructed through a module that does export * from probe", "export const c11 = new star.ProbeError('x');", /StringLiteral/u, prepend("import * as star from './reexport';")),
    h("a class that extends ProbeError through a module that does export * from probe", 'export class S extends star.ProbeError {}', EXTENDS, prepend("import * as star from './reexport';")),
  ];

  it.each(MUTANTS)('fails on $name, at its line', ({ file, sources, message }) => {
    const text = sources.find((s) => s.file === file)?.text ?? '';
    const line = markerLine(text);
    expect(line, 'the mutation carries its marker').toBeGreaterThan(0);
    const { violations } = fixture(sources);
    const atLine = violations.filter((v) => v.startsWith(`${file}:${line}:`));
    expect(atLine.length, `a violation at ${file}:${line}; all: ${violations.join(' || ')}`).toBeGreaterThan(0);
    expect(atLine.some((v) => message.test(v)), `${message} in ${atLine.join(' || ')}`).toBe(true);
    expect(violations.filter((v) => !LINED.test(v)), 'every violation carries file and line (AM4-1)').toEqual([]);
  });

  it.each([
    // AM4-1: a use that is missing is anchored to its declaration.
    ['dynamic site `reason` in probeUrl, its use removed (anchored to its declaration)', mutate('probe.ts', swap('  throw new ProbeError(reason);', '  throw new ProbeError(UNREADABLE);')), /^probe\.ts:\d+: the dynamic site `reason` in `probeUrl` is pinned to exactly one use and was not found/u, "const { reason } = classifyError('');"],
    ['dynamic site `killReason` in run, its use removed (anchored to its declaration)', mutate('probe.ts', swap('reject(new ProbeError(killReason ?? STOPPED_EARLY));', 'reject(new ProbeError(STOPPED_EARLY));')), /^probe\.ts:\d+: the dynamic site `killReason` in `run` is pinned to exactly one use and was not found/u, 'let killReason: string | null = null;'],
    ['dynamic site `reason` in run, its use removed (anchored to its declaration)', mutate('probe.ts', swap('reject(new ProbeError(reason));', 'reject(new ProbeError(UNREADABLE));')), /^probe\.ts:\d+: the dynamic site `reason` in `run` is pinned to exactly one use and was not found/u, 'const reason = killReason ?? (overCap ? UNREADABLE : null);'],
    [
      'dynamic site `reason` in run, its use moved to a different local reason of the same spelling (not derived from killReason, so not a site: the real one then has no use)',
      mutate('probe.ts', swap('reject(new ProbeError(reason));', '{ const reason = someVar; reject(new ProbeError(reason)); }')),
      /^probe\.ts:\d+: the dynamic site `reason` in `run` is pinned to exactly one use and was not found/u,
      'const reason = killReason ?? (overCap ? UNREADABLE : null);',
    ],
    [
      'dynamic site `reason` in probeUrl, declared from something that is not classifyError',
      mutate('probe.ts', swap("const { reason } = classifyError('');", "const { reason } = { reason: someVar };")),
      /^probe\.ts:\d+: the dynamic site `reason` in `probeUrl` has no declaration/u,
      'export async function probeUrl()',
    ],
    [
      'dynamic site `reason` in probeUrl, from a local function that is named classifyError',
      mutate('probe.ts', swap("const { reason } = classifyError('');", "const classifyError = (s: string): { reason: string } => ({ reason: s }); const { reason } = classifyError('');")),
      /^probe\.ts:\d+: the dynamic site `reason` in `probeUrl` has no declaration/u,
      'export async function probeUrl()',
    ],
    [
      'dynamic site `reason` in probeUrl, from classifyError of another module',
      mutateMany({
        'probe.ts': [swap("import { classifyError, GENERIC_FAILURE, LOGIN_REQUIRED, PROTECTED } from './ytdlp/parse';", "import { GENERIC_FAILURE, LOGIN_REQUIRED, PROTECTED } from './ytdlp/parse';\nimport { classifyError } from './other';")],
        'other.ts': [edit('// [in other]', 'export function classifyError(stderr: string): { reason: string } {\n  return { reason: stderr };\n}')],
      }),
      /^probe\.ts:\d+: the dynamic site `reason` in `probeUrl` has no declaration/u,
      'export async function probeUrl()',
    ],
    // Fix loop 5, finding 1 (Codex run 4): the close handler's reason that drops killReason altogether is not derived from it, so it is not a site: the one
    // declaration is missing (anchored to run), and its use is a name that is neither a constant nor a site.
    [
      "finding 1: the close handler's reason is `overCap ? UNREADABLE : null` (Codex run 4): no declaration derived from killReason",
      mutate('probe.ts', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = overCap ? UNREADABLE : null;')),
      /^probe\.ts:\d+: the dynamic site `reason` in `run` has no declaration/u,
      'function run(overCap: boolean)',
    ],
    [
      "finding 1: the close handler's reason is `overCap ? UNREADABLE : null` (Codex run 4): its use is not a site",
      mutate('probe.ts', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = overCap ? UNREADABLE : null;')),
      /^probe\.ts:\d+: new ProbeError takes an identifier that is neither an AM3-2 constant nor a named dynamic site: reason/u,
      'reject(new ProbeError(reason));',
    ],
    // Finding 3 (Codex run 4): a killOnce argument is a use of a site but never the construction it is pinned to.
    [
      'finding 3: killOnce(reason); reject(new ProbeError(UNREADABLE)) in the close handler (Codex run 4)',
      mutate('probe.ts', swap('reject(new ProbeError(reason));', 'killOnce(reason); reject(new ProbeError(UNREADABLE));')),
      /^probe\.ts:\d+: the dynamic site `reason` in `run` is pinned to exactly one use and was not found: it needs one `new ProbeError\(<it>\)`, and a killOnce argument is a use but not that construction/u,
      'const reason = killReason ?? (overCap ? UNREADABLE : null);',
    ],
    [
      'finding 3: killOnce(killReason ?? x) in the exit handler instead of the construction',
      mutate('probe.ts', swap('reject(new ProbeError(killReason ?? STOPPED_EARLY));', 'killOnce(killReason ?? STOPPED_EARLY); reject(new ProbeError(STOPPED_EARLY));')),
      /^probe\.ts:\d+: the dynamic site `killReason` in `run` is pinned to exactly one use and was not found: it needs one `new ProbeError\(<it>\)`, and a killOnce argument/u,
      'let killReason: string | null = null;',
    ],
    [
      'finding 3: killOnce(reason) beside the construction is an extra use, not a replacement',
      mutate('probe.ts', swap('reject(new ProbeError(reason));', 'killOnce(reason); reject(new ProbeError(reason));')),
      /pinned to exactly one use and was found 2 times/u,
    ],
    // Finding 4 (Codex run 4): a declaration at the top of killOnce's body that binds the parameter again. TypeScript calls each a duplicate identifier (and so
    // does not merge it into the parameter's symbol), so these are in this table, which does not type-check; a function declaration is legal at run time.
    ['finding 4: a function declaration named like the parameter, in killOnce', mutate('probe.ts', swap(KILL_WRITE, 'function reason(): void {} killReason = reason as unknown as string;')), REBOUND, 'function reason(): void {}'],
    ['finding 4: a let of the same name, in killOnce', mutate('probe.ts', swap(KILL_WRITE, 'let reason = someVar; killReason = reason;')), REBOUND, 'let reason = someVar;'],
    ['finding 4: a const of the same name, in killOnce', mutate('probe.ts', swap(KILL_WRITE, 'const reason = someVar; killReason = reason;')), REBOUND, 'const reason = someVar;'],
    ['finding 4: a class of the same name, in killOnce', mutate('probe.ts', swap(KILL_WRITE, 'class reason {} killReason = reason as unknown as string;')), REBOUND, 'class reason {}'],
    // AM4-1: a missing function has no node to anchor to, so it is line 1 of the file.
    ['the `run` function renamed (the sites cannot be found)', mutate('probe.ts', swap('function run(overCap: boolean)', 'function runIt(overCap: boolean)')), /^probe\.ts:1: there is no top-level function `run`/u],
    ['the `probeUrl` function renamed', mutate('probe.ts', swap('export async function probeUrl()', 'export async function probeUrlNow()')), /^probe\.ts:1: there is no top-level function `probeUrl`/u],
    ['no close handler in run (anchored to run)', mutate('probe.ts', swap("child.on('close', () => {", "child.on('closed' as 'close', () => {")), /^probe\.ts:\d+: run must have a `\.on\('close', handler\)` \(found 0\)/u, 'function run(overCap: boolean)'],
    [
      "AM4-3: the close handler's reason is a const that is written later (a type error in a real file; the guard says so itself)",
      mutate('probe.ts', swap('const reason = killReason ?? (overCap ? UNREADABLE : null);', 'const reason = killReason ?? (overCap ? UNREADABLE : null); reason = someVar;')),
      REASON_WRITTEN,
    ],
    ['killReason omitted: no write at all (anchored to killOnce)', mutate('probe.ts', swap(KILL_WRITE, 'void reason;')), /^probe\.ts:\d+: killReason is never written after its null initialiser, and exactly one write, inside killOnce, is required/u, 'const killOnce = (reason: string): void => {'],
    ['killOnce is not declared in run (renamed; anchored to run)', mutate('probe.ts', swap('const killOnce = (reason: string): void => {', 'const killOnceX = (reason: string): void => {')), /^probe\.ts:\d+: run declares no `killOnce`/u, 'function run(overCap: boolean)'],
    ['the constant PROTECTED not an `export const` of parse.ts', mutate('ytdlp/parse.ts', swap("export const PROTECTED = 'protected';", "const PROTECTED = 'protected';")), /^ytdlp\/parse\.ts:\d+: `PROTECTED` is not an `export const` declared in this file/u, "const PROTECTED = 'protected';"],
    ['the constant UNREADABLE re-exported by probe.ts instead of declared there', mutate('probe.ts', swap("export const UNREADABLE = 'could not read';", "export { TIMED_OUT as UNREADABLE } from './other';")), /^probe\.ts:\d+: `UNREADABLE` is not an `export const` declared in this file/u, 'export { TIMED_OUT as UNREADABLE }'],
    ['serverAnswered not a function of probe.ts', mutate('probe.ts', swap('export function serverAnswered(status: number): string {', 'export const serverAnswered = (status: number): string => String(status); function serverAnsweredOld(status: number): string {')), /^probe\.ts:\d+: `serverAnswered` is not an exported function declared in this file/u, 'export const serverAnswered = '],
  ] as [string, Source[], RegExp, string?][])('fails when a pinned declaration or use is gone or is not the intended one: %s', (_name, sources, message, anchor) => {
    const { violations } = analyse(sources);
    const hit = violations.find((v) => message.test(v));
    expect(hit, violations.join(' || ')).toBeDefined();
    // AM4-1: a missing declaration, use or write is anchored to the thing it belongs to (the enclosing function, the declaration, killOnce).
    if (anchor !== undefined) expect(lineOfViolation(sources, hit ?? ''), `${hit} should point at ${anchor}`).toContain(anchor);
    expect(violations.filter((v) => !LINED.test(v)), 'every violation carries file and line (AM4-1)').toEqual([]);
  });

  it("fails on Codex's counterexample of run 5 (finding 2), const { reason = someVar } = classifyError(''); throw new ProbeError(reason), with one violation, at the file and line of the binding", () => {
    const sources = mutate('probe.ts', swap("const { reason } = classifyError('');", "const { reason = someVar } = classifyError('');"));
    const line = markerLine(sources.find((s) => s.file === 'probe.ts')?.text ?? '');
    const { violations } = fixture(sources);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatch(new RegExp(`^probe\\.ts:${line}: the dynamic site \`reason\` in \`probeUrl\` is a destructured binding with a default initialiser`, 'u'));
  });

  it('fails when it finds no `new ProbeError` at all (a guard that it parsed the files), for an empty tree and for a tree with none; with a file and a line (AM4-1)', () => {
    const sets: [Source[], string][] = [
      [[], 'src/main:1: '],
      [[{ file: 'x.ts', text: 'export const a = 1;' }], 'x.ts:1: '],
      [BASE.map((s) => ({ file: s.file, text: s.text.replaceAll('new ProbeError', 'new Other') })), 'ambient.d.ts:1: '],
    ];
    for (const [sources, prefix] of sets) {
      const { violations, constructions } = analyse(sources);
      expect(constructions).toBe(0);
      expect(violations).toContain(`${prefix}found no \`new ProbeError\` at all: the guard did not parse the files`);
    }
  });

  it('names the file and the line of each violation, from the real position in the text (CRLF too)', () => {
    const sources = mutate('probe.ts', (t) => putAt('// [in probeFile]', "throw new ProbeError('x');")(t).replaceAll('\n', '\r\n'));
    const text = sources.find((s) => s.file === 'probe.ts')?.text ?? '';
    const line = text.split('\r\n').findIndex((l) => l.includes('/*M*/')) + 1;
    expect(analyse(sources).violations.some((v) => v.startsWith(`probe.ts:${line}: `))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// The guard on the real tree with one new file added (in memory): what a lane that writes a new file under src/main would meet, bound to the
// real exports of probe.ts and ytdlp/parse.ts. None of these depends on the text of an existing source line.

describe('the AM3-3 guard on the real tree plus one new file under src/main (in memory)', { timeout: 60_000 }, () => {
  const tree = readTree();
  const withFile = (text: string): Source[] => [...tree, { file: 'newlane.ts', text }];
  const IMPORTS = "import { ProbeError, UNREACHABLE, WEB_PAGE, UNREADABLE, serverAnswered } from './probe';\nimport { PROTECTED, GENERIC_FAILURE } from './ytdlp/parse';\n";
  const REJECTED: [string, string, RegExp][] = [
    ['a literal', "import { ProbeError } from './probe';\nexport const e = new ProbeError('x');\n", /^newlane\.ts:2: .*StringLiteral/u],
    ['a non-null assertion around an allowed constant (AM4-2)', "import { ProbeError, UNREADABLE } from './probe';\nexport const e = new ProbeError(UNREADABLE!);\n", /^newlane\.ts:2: .*NonNullExpression/u],
    ['a literal equal to an app text (A4 Y23 row 3 written with the text)', "import { ProbeError } from './probe';\nexport const e = new ProbeError('protected');\n", /^newlane\.ts:2: .*StringLiteral/u],
    ['an alias import of ProbeError', "import { ProbeError as PE } from './probe';\nexport const e = new PE('x');\n", /^newlane\.ts:1: .*under another name/u],
    ['a construction through a namespace import and a bracket', "import * as p from './probe';\ndeclare const x: string;\nexport const e = new p['ProbeError'](x);\n", /^newlane\.ts:3: .*neither an AM3-2 constant/u],
    ['a parameter that shadows a constant', "import { ProbeError } from './probe';\nexport function f(TIMED_OUT: string): never { throw new ProbeError(TIMED_OUT); }\n", /^newlane\.ts:2: .*neither an AM3-2 constant nor a named dynamic site \(this `TIMED_OUT` is not the one exported by probe\.ts\)/u],
    ['a local reason (A4 Y23 row 4 written as a new ProbeError from the page reason, without a named site)', "import { ProbeError } from './probe';\nexport function f(page: { reason: string }): never { const { reason } = page; throw new ProbeError(reason); }\n", /^newlane\.ts:2: .*neither an AM3-2 constant/u],
    ['a class that extends ProbeError', "import { ProbeError } from './probe';\nexport class Sub extends ProbeError {}\n", /^newlane\.ts:2: .*a class extends ProbeError/u],
    ['a write to reason of a ProbeError', "import { ProbeError } from './probe';\nexport function f(e: unknown): void {\n  if (e instanceof ProbeError) Object.assign(e, { reason: 'x' });\n}\n", /^newlane\.ts:3: .*Object\.assign onto a value that can be a ProbeError/u],
    ['a killOnce-like callback is not a construction, but a literal ProbeError in a callback is', "import { ProbeError } from './probe';\nexport const f = (): Error => new ProbeError(`x`);\n", /^newlane\.ts:2: .*NoSubstitutionTemplateLiteral/u],
  ];
  const ACCEPTED: [string, string][] = [
    ['an aliased import of a real constant', "import { ProbeError, UNREADABLE as U } from './probe';\nexport const e = new ProbeError(U);\n"],
    ['the A4 forms: UNREACHABLE and PROTECTED by name, serverAnswered, a conditional', IMPORTS + 'declare const c: boolean;\nexport const e1 = new ProbeError(UNREACHABLE);\nexport const e2 = new ProbeError(PROTECTED);\nexport const e3 = new ProbeError(serverAnswered(404));\nexport const e4 = new ProbeError(c ? WEB_PAGE : GENERIC_FAILURE ?? UNREADABLE);\n'],
    ['a rethrow of an existing ProbeError (not a construction)', "import { ProbeError } from './probe';\nexport function f(e: unknown): never {\n  if (e instanceof ProbeError) throw e;\n  throw e;\n}\n"],
    ['an instanceof and a type position', "import { ProbeError } from './probe';\nexport const f = (e: unknown): e is ProbeError => e instanceof ProbeError;\n"],
  ];
  it.each(REJECTED)('fails on a new file with %s', (_name, text, message) => {
    const { violations } = analyse(withFile(text), REAL_ENV);
    expect(violations.some((v) => message.test(v)), violations.join(' || ')).toBe(true);
  });
  it.each(ACCEPTED)('accepts a new file with %s', (_name, text) => {
    expect(analyse(withFile(text), REAL_ENV).violations).toEqual([]);
  });
});
