# Phase 2 A3, amendment 3: X19 passes only Fetchly's own fixed texts

- Amends: `docs/plans/2026-11-24-phase2-a3-handoff.md` (frozen; not edited). Where the two differ, this amendment wins. It also supersedes `docs/plans/2026-11-25-phase2-a3-amendment-2.md` where they differ. Amendment 1 is unchanged.
- Owner decision: 2026-11-25. A Codex review of amendment 2 (`.superpowers/sdd/a3/x19-review/run1/final.txt`, BLOCKING 1) showed tool text with no `/` still reaches the page: `mailto:reader@example.invalid`, `javascript:void(0)`, `data:,hello`, and the Windows drive-relative path `C:report.txt`. The owner chose "App texts only": only Fetchly's own fixed texts reach the toast, and any raw tool line becomes the fixed text. This is the alternative frozen for A3-Q17 ("Fixed `RULES` texts only"), widened to every fixed app text.
- Status: FROZEN 2026-11-25 after plan-critique rounds 1-3 (Fable 5.2 medium; round 1: 2 BLOCKING, round 2: 1 BLOCKING, round 3: 0 BLOCKING; every finding applied). Never edited after this line; changes go through the owner.
- Stage: A3b area (`src/main/handoff.ts`), plus exports from `src/main/probe.ts` and `src/main/ytdlp/parse.ts`. The extension is unchanged. The owner reviews the diff line by line before any push.

## 1. Change

**AM3-1. X19 rule (an allowlist).** The `probe_failed` message is the probe's reason only when `isAppReason(reason)` is true (AM3-3). Otherwise it is `UNREADABLE`. The check is strict string equality (`===` on UTF-16 units, with no trim, case fold or Unicode normalisation), done by a `Set` lookup or the one regular expression of AM3-2, never by an object-key lookup.

The amendment 2 checks (not a string, length, `CONTROL`, `BIDI`, `://` and the seven characters) stay in front of the allowlist as defence in depth. They are not observable by behaviour: every string they reject is also rejected by the allowlist, and every app reason passes them. Removing one is caught only by source inspection; a front check that wrongly rejects an app reason is caught by the test that every app reason passes.

**AM3-2. The app reasons.** Exactly these:
- the `RULES` reason texts in `src/main/ytdlp/parse.ts`, derived from `RULES` itself (an exported `RULE_REASONS`, built as `RULES.map(...)`). A new `RULES` row is an app reason by construction. `parse.ts` also exports `PROTECTED` (`protected`) and `LOGIN_REQUIRED` (`login required`) as plain `export const` strings, used in their own `RULES` rows, so other code can construct those reasons by name. (`protected` and `login required` are on the list, though X3 maps them to their own outcomes before X19; `unsupported site` is on the list, though `probeUrl` never throws it.)
- `classifyError`'s generic text when no `ERROR:` line has a message, as an exported constant `GENERIC_FAILURE` (`download failed`), which `classifyError` uses;
- in `src/main/probe.ts`, exported as plain `export const` strings with exactly these names: `STOPPED_EARLY`, `UNREADABLE`, `TIMED_OUT`, `NOT_INSTALLED`, `UNREACHABLE` (`could not reach the server`) and `WEB_PAGE` (`this link is a web page, not a file`). The texts are unchanged. Every construction in `src/main/**` uses the constant, not a literal;
- `server answered N`, built only by an exported `serverAnswered(status: number): string` that `probeFile` calls. `isAppReason` accepts exactly `/^server answered [1-9][0-9]{2}$/` (100 to 999). A status outside that range, if `fetch` ever reports one, gives `UNREADABLE`: the safe side. This is an accepted drift from the architecture plan's "`probeFile` reasons are app-authored and pass through unchanged".

Not app reasons, deliberately: `NO_VIDEO_MESSAGE` (A4, goes with `no_video`), `SIGN_IN_NEEDED` and `HANDOFF_GONE` (their own outcomes), and every `ExtrasError` text. None of them goes through `safeMessage`.

`classifyError`'s other result, the last `ERROR:` line of the tool (cut to 200 units with an ellipsis), is tool text and gives `UNREADABLE`. The one exception is a tool line whose text is exactly an app reason: the check is on the string, so it passes. That is accepted, because what reaches the page is then word for word a fixed Fetchly text.

**AM3-3. Where the list lives, and the guard test.**
- `probe.ts` exports `isAppReason(s: unknown): boolean`: `typeof s === 'string'` and (`s` is in a `Set` built from the AM3-2 constants and `RULE_REASONS`, or `s` matches the `server answered` form). `safeMessage` calls it.
- A guard test walks every `.ts` file under `src/main/` with the TypeScript compiler API (the `typescript` package already in devDependencies). For every `new ProbeError(arg)` and every `killOnce(arg)` call, `arg` must be one of:
  - an identifier that names an AM3-2 constant (`STOPPED_EARLY`, `UNREADABLE`, `TIMED_OUT`, `NOT_INSTALLED`, `UNREACHABLE`, `WEB_PAGE`, `GENERIC_FAILURE`, `PROTECTED`, `LOGIN_REQUIRED`);
  - a call to `serverAnswered(...)`;
  - a conditional (`a ? b : c`) or nullish (`a ?? b`) expression whose branches are each an allowed form;
  - a named dynamic site. Each is pinned by file, enclosing top-level function declaration (`run`, `probeUrl`; nested arrow callbacks count as inside it) and an exact count of one, and listed in the test with the reason it is safe: the `reason` from `classifyError` (`probe.ts`, `probeUrl`); `killReason` (`probe.ts`, `run`); the `reason` in the `close` handler (`probe.ts`, `run`: `killReason` or `UNREADABLE`). A third construction with the same identifier fails.
  Parentheses and `as` casts are unwrapped before matching. Any other form fails the test, naming the file and line. A literal string fails, even one equal to an app text. The test also fails when it finds no `new ProbeError` at all (a guard that it parsed the files).
- The test also asserts that every assignment to `killReason`, apart from its `null` initialiser, is the one inside `killOnce`, so `killReason` only ever holds a checked `killOnce` argument.
- The test also fails on: any `extends ProbeError`; any use of the identifier `ProbeError` outside `new`, `instanceof`, an import or export, or a type position (so an alias such as `const PE = ProbeError` fails); and any assignment to a `.reason` property, or `Object.assign` onto a value, under `src/main/` where the target can be a `ProbeError` (the test may forbid every `.reason =` write under `src/main/` if none exists today).
- For every allowed identifier, the test imports its value and asserts `isAppReason(value)` is true, so the guard's list and the `Set` cannot drift apart.
- A rethrow of an existing `ProbeError` object (`throw e`) is not a construction and is not checked. The barrier is the run-time check in `safeMessage`, which every `probe_failed` message passes whatever was thrown; the guard test only keeps app texts from silently falling to `UNREADABLE`.
- Scope is `src/main/**`, so A4's `fallback.ts` and A5's `safeReason` constructions are covered when they land.

**AM3-4. Not changed.**
- `ProbeError.reason` itself, `classifyError`'s results, and the app's own UI: `ipc.ts` still shows `e.reason` (tool text included) in the app's add dialog (`linkProblem`). Only the hand-off message to the page is filtered.
- X3's mapping, `protected`, `login required`, a throw that is not a `ProbeError` (`UNREADABLE`), `MESSAGE_MAX`, `CONTROL`, `BIDI`, and the extension's own filter (X16, T11), where the `MESSAGE_MAX` boundary stays observable.

**AM3-5. Replaced frozen sentences.**
- X19 (frozen plan) and AM2-1: the rule becomes AM3-1.
- X19: "a host name or a video id from the tool's text still can (G3, A3-Q17)" is withdrawn. No tool text leaves the app in a message.
- Section 6, "What leaves the app": "A `probe_failed` message can still hold a host name or a video id from the tool's own text (A3-Q17)" is withdrawn. A `probe_failed` message is `UNREADABLE` or one of the AM3-2 texts. The one value in it chosen outside Fetchly is the status number in `server answered N` (an accepted residual: the page learns which status the app got for its link).
- A3-Q17 is answered with its alternative, widened: fixed app texts only.
- A3-Q19: "a `probe_failed` message there can hold a host name or a video id of the earlier page's link" is withdrawn.
- Task **T5** (frozen plan, X19 bullet): "a clean reason passes; a reason of 300 units passes and 301 gives `UNREADABLE`" becomes "each app reason passes; a clean tool line (`HTTP Error 404: Not Found`, `ERROR: [youtube] abc: Video unavailable`) and a 300-unit string give `UNREADABLE`". The control, bidi and link cases stay. T6's "a `probe_failed` body holds only the X19 message" stays true.
- Section 11, the limits row for `MESSAGE_MAX` ("each value passes; one more fails"): for `MESSAGE_MAX` it now holds only in the extension's toast filter, not in the app's `safeMessage`.
- Section 7, X19 boundary row ("A5's `safeReason` text passes X19 unchanged"): A5's `safeReason` texts pass only once A5 adds them to AM3-2's constants. A5's plan must do so, and the AM3-3 guard test enforces it. A4's frozen texts (`NOT_INSTALLED`, `TIMED_OUT`, `STOPPED_EARLY`, `could not reach the server`, the `RULES` page reasons) are all in AM3-2, so A4's X19 row stays true. The guard test constrains A4's constructions, as the A4 boundary:
  - Y19 must use `UNREACHABLE`, not the literal.
  - Y23 row 3 must use `PROTECTED`, not the literal `'protected'`.
  - Y23 row 4 ("`ProbeError` with the page reason") must rethrow the page step's own `ProbeError` object, which is not a construction. If A4 instead builds a new `ProbeError` from the page reason, A4 adds one named dynamic site (file, function, count one) with the reason it is safe: the page reason is one of `private`, `removed` or `unavailable in region`, all `RULES` texts.
  - Rows 2, 5 and 5a use `NOT_INSTALLED`, `TIMED_OUT` and `STOPPED_EARLY` by name, as A4 already plans.
- Amendment 2: AM2-2 is withdrawn; AM2-3's bullet on section 8's A5 row is replaced by the bullet above; AM2's acceptance line "a clean reason, a host name, a video id, `HTTP Error 404: Not Found` and Arabic text still pass" is superseded: each now gives `UNREADABLE`. AM2-3's superseded cases stay superseded.

## 2. Acceptance

**`isAppReason`, tested directly (it is exported):**
- every AM3-2 text is true, each read from its export, `RULE_REASONS` included;
- `serverAnswered(100)`, `serverAnswered(404)`, `serverAnswered(599)` and `serverAnswered(999)` are true;
- false: `server answered 99`, `server answered 099`, `server answered 1000`, `server answered 4040`, `server answered 404 ` (trailing space), `server answered  404` (two spaces), `Server answered 404`, full-width and Arabic-Indic digits, `server answered 404.0`, `server answered 4e2`, `server answered `, `server answered undefined`;
- false: `''`, a number, `null`, `undefined`, `new String('private')`, `constructor`, `__proto__`, `toString`, `Download failed` (case), an app reason with a homoglyph, an app reason with one extra character before or after it, and two app reasons joined;
- false for every tool-text form: a clean yt-dlp line, `mailto:reader@example.invalid`, `javascript:void(0)`, `data:,hello`, `C:report.txt`, `a.example:8080`, `user@a.example`, a host name alone, a video id alone, Arabic text, the seven full-width forms of `/ \ ? # & = %`, a base64url string, the bare word `preview`, and a 200-unit line ending in the ellipsis.

**Through the slot (`safeMessage`):**
- every app reason that X3 sends to `probe_failed` passes unchanged; a tool line gives `UNREADABLE`;
- a tool `ERROR:` line whose text equals an app reason (for example `ERROR: download failed`, which `classifyError` reduces to `download failed`) passes: the accepted exception;
- X3 still maps `protected` and `login required` to their own outcomes before X19 (regression);
- a throw that is not a `ProbeError` still gives `UNREADABLE`.

**Elsewhere:**
- the AM3-3 guard test passes on the tree, and each of these mutants on a scratch copy makes it fail (the tests lane reports them): a literal `new ProbeError('x')`; `new ProbeError(someVar)` in a new function; `killOnce('x')`; a second assignment to `killReason` outside `killOnce`; a third `new ProbeError(reason)` in `probe.ts`; an allowed identifier removed from the `Set` but kept in the guard list; a class that `extends ProbeError`; an alias `const PE = ProbeError; new PE('x')`; a write to `.reason` on a `ProbeError`;
- `ipc.ts`'s `linkProblem` error still carries the raw reason, tool text included (regression);
- the route-level test: a `probe_failed` body holds `UNREADABLE` for any tool line, and the app reason for an app reason.

## 3. Living docs to update (docs lane)

- `.ai/context/error-contract.md` (the X19 paragraph, about lines 64-68);
- `TODO.md`: close the X19 item (about lines 10-14); add "A5: add `safeReason` texts to AM3-2's constants (X19 allowlist)" and "A4: Y19 uses `UNREACHABLE`, Y23 row 3 uses `PROTECTED`, Y23 row 4 rethrows the page's `ProbeError` (or adds a named guard site); the AM3-3 guard test enforces this";
- `README.md` (the hand-off message wording, about line 256);
- the `safeMessage` JSDoc in `src/main/handoff.ts` (the implement lane, not the docs lane).
