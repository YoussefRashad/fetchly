# Phase 2 A3, amendment 5: app reasons are a branded type; the hand-written guard is retired

- Amends: `docs/plans/2026-11-25-phase2-a3-amendment-3.md` and `docs/plans/2026-11-25-phase2-a3-amendment-4.md` (all of it). Both are frozen and not edited. Where they differ from this amendment, this amendment wins. Amended in amendment 3: AM3-2's construction (where the texts live); AM3-3 (where `isAppReason` and its set are built, and the whole guard); section 2's guard mutants; and two sentences of AM3-5: "the AM3-3 guard test enforces it" (for A5) and the alternative that A4's Y23 row 4 "adds one named dynamic site" (both replaced by section 4 below). AM3-1 (what the page receives), AM3-4 and the rest of AM3-5 are unchanged.
- Owner decision: 2026-11-26, "finish the decisions". The two open items in `TODO.md` (five open guard gaps, three of them left to the owner; the advisor's `AppReason` follow-up) are settled together: the analyser in `tests/guards/probeReasons.test.ts` is replaced by types that `tsc` checks, so its open gaps stop existing.
- Status: FROZEN 2026-11-29, after two critique rounds. Never edited after this line; changes go through the owner.
- Stage: `src/main/appReason.ts` (new), `src/main/probe.ts`, `src/main/ytdlp/parse.ts`, tests, living docs. `src/main/handoff.ts` and `src/main/ipc.ts` do not change.

## 1. Purpose and what does not change

The purpose is AM4-1's: keep a fixed app text from silently falling to `UNREADABLE` at the hand-off, and make a new reason source visible in review. It is not a security boundary.

These stay as they are:

- The run-time barrier: `safeMessage` in `src/main/handoff.ts` (front checks, then `isAppReason(reason) ? reason : UNREADABLE`). The file is not edited.
- `isAppReason(s)` is true for the same strings as today, compared with `===`: the six probe constants, `GENERIC_FAILURE`, every `RULES` reason, and `server answered N` for N from 100 to 999. Nothing else, at any time in the process: the accepted set is built once from a literal table and no code can add to it.
- Every reason text, word for word.
- `ProbeError.reason` is a `string`, and the app's add dialog (`ipc.ts`, `linkProblem`) still shows it raw, tool text included.
- `classifyError` and its `Classified` type.
- Every name `probe.ts` and `ytdlp/parse.ts` export today is still exported from the same module with the same run-time value.

## 2. Change

**AM5-1. New module `src/main/appReason.ts`.** It imports nothing from the project. Its shape:

```ts
declare const brand: unique symbol;
/** One of Fetchly's own fixed reason texts. */
export type AppReason = string & { readonly [brand]: 'app' };
/** A text that may be a tool's own line. Never an AppReason. */
export type ToolReason = string & { readonly [brand]: 'tool' };

const TEXTS = {
  STOPPED_EARLY: 'yt-dlp stopped before it could read the link. Try again.',
  // ... every text of today's APP_REASONS, one key each, the RULES reasons included
} as const;

const ACCEPTED: ReadonlySet<string> = new Set(Object.values(TEXTS));
const SERVER_ANSWERED = /^server answered [1-9][0-9]{2}$/;
const mint = (key: keyof typeof TEXTS): AppReason => TEXTS[key] as string as AppReason;

export const STOPPED_EARLY = mint('STOPPED_EARLY');
// ... one export per key

export function serverAnswered(status: number): AppReason { return `server answered ${status}` as AppReason; }
export function isAppReason(s: unknown): s is AppReason { return typeof s === 'string' && (ACCEPTED.has(s) || SERVER_ANSWERED.test(s)); }
export function toolReason(text: string): ToolReason { return text as ToolReason; }
```

- `TEXTS`, `ACCEPTED`, `SERVER_ANSWERED` and `mint` are not exported. No minting function is exported.
- The table has one key per text of today's `APP_REASONS`: the six probe constants, `GENERIC_FAILURE`, `PROTECTED`, `LOGIN_REQUIRED`, and the six other `RULES` reasons under new names (`REGION_BLOCKED` 'unavailable in region', `PRIVATE` 'private', `REMOVED` 'removed', `DISK_FULL` 'disk full', `CANNOT_WRITE` 'cannot write to folder', `UNSUPPORTED_SITE` 'unsupported site').
- `toolReason` is a pure identity at run time: no coercion, no check, no throw. `serverAnswered` keeps its text for every number; outside 100 to 999 the result is typed `AppReason` but `isAppReason` is false for it, as today.
- The regular expression's source is unchanged.

**AM5-2. `probe.ts` and `ytdlp/parse.ts` use the exports.** `probe.ts` re-exports `STOPPED_EARLY`, `UNREADABLE`, `TIMED_OUT`, `NOT_INSTALLED`, `UNREACHABLE`, `WEB_PAGE`, `serverAnswered` and `isAppReason`, and no longer holds the texts, `APP_REASONS` or the regular expression. `ytdlp/parse.ts` re-exports `PROTECTED`, `LOGIN_REQUIRED` and `GENERIC_FAILURE`; the third column of `RULES` is typed `AppReason` and every row names an export (`[/private video/i, 'skipped', PRIVATE],`); `RULE_REASONS` is `readonly AppReason[]`, still `RULES.map(...)`. Each `RULES` row stays on one line that starts with two spaces, and the array still ends with `];` at column 0. `tests/ytdlp/parse.test.ts` edits that text, so `RULES` stays a module-level array literal, its closing `];` is the first `];` at column 0 in the file, and no text before `RULES` contains `[/private video/i,`. A new `RULES` row cannot compile with a text that is not in the table, so the list and the accepted set cannot drift.

**AM5-3. `ProbeError`.**

```ts
export class ProbeError extends Error {
  readonly reason: string;
  constructor(reason: AppReason | ToolReason) {
    super(reason);
    this.reason = reason;
    this.name = 'ProbeError';
  }
}
```

**AM5-4. `run` in `probe.ts`.** `killOnce(reason: AppReason)`; `killReason: AppReason | null`. No other change to `run`.

**AM5-5. The one tool-text site.** In `probeUrl`, the `classifyError` site becomes `throw new ProbeError(toolReason(reason))`. It is the only use of `toolReason` under `src/`. Its comment says: this text may be a tool's own line; it reaches the add dialog raw; at the hand-off `safeMessage` lets it through only when it is an app text (`isAppReason`), so a tool line never reaches the page. The comparison `reason === 'unsupported site'` before it is unchanged.

**AM5-6. The guard is replaced.** `tests/guards/probeReasons.test.ts` is deleted. `tests/guards/appReasonBrand.test.ts` replaces it. It parses each file with `ts.createSourceFile` only (no `Program`, no checker; `tests/ytdlp/parse.test.ts` already parses this way), so comments and strings never match. It scans every `.ts` and `.tsx` file under `src/` (not `.d.ts`). Its check is one exported-in-spec function from a map of file path to source text to a list of failures, so fixtures are synthetic maps and the real tree is one more input. Each failure is `<path>:<line>: rule <n>: <what>`. The script kind comes from the file extension (`.tsx` is parsed as TSX). The tree is walked with `ts.forEachChild`, so JSDoc is not visited. Rules:

1. **`toolReason`.** A reference is any `Identifier` node whose text is `toolReason`: an import or export specifier (`import type` included), a call, a property name, an alias. Outside `src/main/appReason.ts`, `toolReason` is referenced only in `src/main/probe.ts`, as exactly one import specifier (not renamed) and exactly one call expression. Any other reference fails (a second call, an alias, a use in another file, an import under another name). Zero calls fails, anchored to line 1 of `probe.ts`.
2. **No brand assertion.** Outside `src/main/appReason.ts`: no `as` expression or angle-bracket assertion whose type node contains the identifier `AppReason` or `ToolReason` at any depth, and no type predicate (`x is ...`, `asserts x is ...`) whose type contains one of them.
3. **No subclass.** No class under `src/` has `ProbeError` in its `extends` clause.
4. **The accepted set is built once.** In `src/main/appReason.ts`: no import declaration; `TEXTS` is one `as const` object literal whose property values are all string literals (no spread, no computed key); exactly one `new Set(...)` expression, and it is `new Set(Object.values(TEXTS))`; no call whose callee is a property access named `add`, `delete` or `clear`.
5. **Not vacuous.** The scan fails when it has no file, or no `src/main/appReason.ts`, or no `src/main/probe.ts`. The failure is anchored to `src/main/appReason.ts:1` (to `src/main/probe.ts:1` when only `probe.ts` is missing).

Accepted limits, stated in the spec header and in `TODO.md` in one bullet: an `any` value as a `ProbeError` or `killOnce` argument; an assertion that reaches the brand without naming it (`as typeof UNREADABLE`, a type alias of `AppReason`, `as never`); a write to `reason` through `Object.assign`, `Object.defineProperty` or `Reflect.set`; a value narrowed by `isAppReason` and changed before use; a write through a wider view of a branded container (a `string[]` view of an `AppReason[]`); an overload that declares `AppReason` over an implementation returning `string`; a subclass of an alias of `ProbeError`; `.js` files. The run-time barrier in `safeMessage` covers each, as in AM4-4. No review loop is spent on bypass forms.

**AM5-7. What `tsc` now rejects.** Each is a compile error in `npm run typecheck`, which CI runs. As a `ProbeError` argument (and, inside `run`, as a `killOnce` argument): a string literal, a template, a `string` variable, a `string` property such as `res.statusText`, `s || UNREADABLE` with a `string` `s`, a value of type `AppReason | null`, `undefined`. Also: `const a: AppReason = 'x'`; `const a: AppReason = toolReason(s)`; `const t: ToolReason = UNREADABLE`; a `string` as the third column of a `RULES` row; a write `e.reason = ...` (it is `readonly`).

Not carried over from AM4, on purpose: the pinned shape of the close handler's initialiser (dropping `killReason` there lets a killed run resolve; no tool text gets in, and `tests/probe.test.ts` catches it), the count of `killReason` writes (the binding is typed `AppReason | null`), the ban on aliases of `ProbeError` (an alias keeps the branded constructor; a subclass of an alias is an accepted limit above), and AM4-1's last bullet about `Object.assign` and the like (an accepted limit above).

## 3. Tests (tests lane, before the implementation)

The lane works against a scratch reference implementation outside the repository, built from AM5-1 to AM5-5. If the guard or the types file fails on an implementation that follows this amendment, the implementer stops and reports; the fix goes to the tests lane.

- `tests/guards/probeReasons.test.ts` is deleted in this step.
- `tests/guards/appReasonBrand.test.ts` (AM5-6): passes on the reference tree. Rejected fixtures, each with path and line: rule 1 (a second call; a call in another file; an import with no call; an alias `const t = toolReason`; `import { toolReason as t }`; zero calls); rule 2 (`x as AppReason`, `x as ToolReason`, `<AppReason>x`, `x as readonly AppReason[]`, `function f(s: string): s is AppReason`, `asserts s is AppReason`); rule 3 (`class X extends ProbeError`); rule 4 (a second `new Set`, `new Set([...Object.values(TEXTS), x])`, a spread or a non-literal value in `TEXTS`, an import declaration, `.add(`, `.delete(`, `.clear(`); rule 5 (an empty map; a map without `appReason.ts`; a map without `probe.ts`). Accepted fixtures: `x satisfies Record<string, AppReason>`, `Set<AppReason>`, `Promise<AppReason>`, `: AppReason | null`, a comment and a string that contain `x as AppReason` and `toolReason(`, a `.tsx` file with JSX. Mutants: delete each rule in turn from a scratch copy of the guard; its fixtures must go red; report K of 5.
- `tests/types/appReason.types.ts` (new; type-checked by `tsc -p tsconfig.node.json`, never run by Vitest, whose include is `tests/**/*.test.ts`): one `// @ts-expect-error <description>` per AM5-7 item that can be written from outside (the `killOnce` half and the `RULES` row cannot: `tsc` on `probe.ts` and `parse.ts` and the mutants below cover them), and these accepted forms with no directive, each as a `ProbeError` argument: a constant; `serverAnswered(404)`; `c ? X : Y`; `k ?? X` with `k: AppReason | null`; a `const` local narrowed by `isAppReason`; `toolReason(s)`; and two standalone forms: `const str: string = UNREADABLE` and `e.reason === 'protected'`. Bindings are exported or passed to `void` so lint passes. Mutants on the scratch reference, each must turn `tsc` red: the constructor parameter back to `string`; `ToolReason` an alias of `AppReason`; `isAppReason` returning `boolean`; the `RULES` third column back to `string`. The brands were probed on TypeScript 6.0.3 (the version in `package.json`) on 2026-11-26 in a scratch file outside the repository.
- `tests/appReason.test.ts`: every existing expectation stays. Its header's TEST CONTRACT lines are updated to the new signatures. It adds: every export of `appReason.ts` that is a string, and every `RULE_REASONS` entry, satisfies `isAppReason`; `isAppReason(toolReason('x'))` is false and `isAppReason` answers the same before and after `toolReason` calls; `toolReason` returns its argument unchanged, a non-string included; `serverAnswered(99)` and `serverAnswered(1000)` are not app reasons; `new ProbeError(X).reason === X` for an app reason and for a tool reason; and, after `vi.resetModules()` and `await import('../src/main/appReason')` with nothing else imported in that case, `isAppReason` is true for `UNREADABLE` (no load-order dependence).
- `tests/helpers.ts` gains `appText(s: string): AppReason`: returns `s` when `isAppReason(s)`, else throws an `Error` naming the text. Specs that build `new ProbeError('<app text>')` use the exported constant or `appText`; a tool, attacker or non-string value goes through `toolReason` (`toolReason(reason as string)` where a spec injects a non-string: `as string` is allowed in specs, a brand assertion is not). A table that mixes both kinds is split or gets a column. Expectations do not change. Specs: `tests/handoff.test.ts`, `tests/server/handoffRoutes.test.ts`, `tests/ipc.test.ts`, `tests/ipcHandoff.test.ts`. The lane also updates the header comments in `tests/handoff.test.ts` and `tests/server/handoffRoutes.test.ts` that name the old guard or say the texts are in `probe.ts`.
- `tests/renderer/status.test.ts` ("every fixed reason the link probe throws is a key"): it reads the constants from `probe.ts` text today. It iterates every string export of `src/main/appReason.ts` instead (each must be a key, in both languages) and keeps the `NEW_REASONS` check.
- `tests/ytdlp/parse.test.ts`: unchanged; it must stay green (AM5-2's layout rule).
- The X19 slot, route and ipc regression cases are unchanged and stay green.

## 4. Acceptance

- `npm run typecheck`, `npm run lint`, the full suite (alone, under the suite lock), `npm run build`.
- After the local commit: `node .ai/tools/git-safe.mjs diff adc767c..HEAD -- src/main/handoff.ts src/main/ipc.ts` is empty.
- After section 5: `tests/guards/probeReasons.test.ts` does not exist, and no file outside `docs/plans/` and `.superpowers/` names it.
- Review (review-sensitive): `handoff.ts` unchanged; the accepted set equals today's `APP_REASONS` text for text; the regular expression's source is identical; the boundary below holds.

**Boundary with A4 and A5.** A4's frozen plan (`docs/plans/2026-11-25-phase2-a4-media-fallback.md`, on its own branch) is not changed and fits: `toolFailure(e)` compares `e.reason` with exported constants; Y23 row 3 throws `ProbeError(PROTECTED)` (AM3-5); rows 2, 5 and 5a throw exported constants; row 4 ("`ProbeError` with the page reason", one of `private`, `removed`, `unavailable in region`) rethrows the page step's error or narrows the reason with `isAppReason`, never `toolReason`; Y19 throws `ProbeError(UNREACHABLE)` and Y20's page-step rejection `ProbeError(TIMED_OUT)`; a literal there no longer compiles. A4's specs build a `ProbeError` from a constant, `appText` or `toolReason`. A second `toolReason` use under `src/` needs an amendment. The marker A4 asks A5 and A6 to keep when `safeReason` rewrites a reason is a field or a further constructor parameter of `ProbeError` itself, with the branded first parameter kept, not a subclass (rule 3). A5 adds its fixed texts as keys of `TEXTS` in `appReason.ts` and exports them from there (`src/main/logins/safeReason.ts` imports them); this is where AM3-5's "A5 adds them to AM3-2's constants" now lands. It is recorded in `TODO.md` as a provisional decision for the owner.

## 5. Docs (living docs only; no frozen plan is edited)

- `TODO.md`: rewrite the A5 and A4 bullets that name the old guard, "plain `export const` strings" and "one named dynamic site" (around lines 90 to 96) to the rules above; remove the "accepted limits (amendment 4)" bullet, the "open pending the owner" bullet and the "follow-up with its own plan" bullet; add AM5-6's accepted limits in one bullet; add the A5 provisional decision under "Provisional decisions".
- `.ai/context/error-contract.md`, `.ai/context/critical-modules.md`, `.ai/context/project-tree.md`: the new module, the new guard, the types file; the old guard removed.
- `.ai/context/code-patterns.md`: types-only files under `tests/types/*.types.ts` are checked by `tsc` and not run by Vitest; the branded-type pattern.
- `.ai/context/project-tree.md` also: the `tests/helpers.ts` row (`appText`) and the `probe.ts` row (the texts now live in `appReason.ts`).

## 6. Edge cases and failure modes

- No load-order dependence: the accepted set is complete as soon as `appReason.ts` has loaded.
- Failing closed: a mistake that makes `isAppReason` false for an app text shows `UNREADABLE` on the page (caught by `tests/appReason.test.ts`), never a leak. A text can enter the accepted set only by an edit of the `TEXTS` literal, which is one reviewed place.
- A table key with no export, or an export never used, is harmless.

## 7. Out of scope

Any change to what the page or the add dialog shows; `classifyError`; job failure reasons in the engines; A4 and A5 themselves; a type-aware lint rule (`no-unsafe-argument`) for the `any` limit.

## 8. Rollback

Revert the one commit. No data, settings or protocol change.
