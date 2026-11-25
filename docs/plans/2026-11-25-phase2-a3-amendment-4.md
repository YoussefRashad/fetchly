# Phase 2 A3, amendment 4: the X19 guard test catches honest mistakes, not obfuscation

- Amends: `docs/plans/2026-11-25-phase2-a3-amendment-3.md`, AM3-3 only (frozen; not edited). Where the two differ, this amendment wins. AM3-1, AM3-2, AM3-4 and AM3-5 are unchanged.
- Owner decision: 2026-11-25. Three Codex review passes of the AM3-3 guard (`.superpowers/sdd/a3/x19-review/run2/` and `run3/final.txt`) each found new ways to write code the static guard misses, every one deliberate (a reassigned `let`, a quoted `'assign'` key, `killOnce` captured in an object shorthand, a union-typed member key, type erasure). The page leak stays closed at run time in every case: `isAppReason` in `safeMessage` is the barrier. The owner chose "Narrow the guard": the guard catches honest mistakes, and deliberate obfuscation is an accepted limit.
- Status: FROZEN 2026-11-25. Never edited after this line; changes go through the owner.
- Stage: `tests/guards/probeReasons.test.ts` only. No production change.

## 1. Change

**AM4-1. Purpose.** The guard keeps a fixed app text from silently falling to `UNREADABLE`, and makes an unreviewed new reason source visible. It is not a security boundary. It must catch these, each with file and line:
- a string literal or template as a `ProbeError` or `killOnce` argument;
- an identifier or `serverAnswered` call that does not resolve, through the TypeScript checker, to the AM3-2 export of that name (a shadowing local fails);
- an argument form outside AM4-2;
- a `new ProbeError(...)` with a dynamic argument that is not one of the three pinned sites;
- a pinned site missing or present more than once;
- a `killReason` write missing, duplicated, outside `killOnce`, or of a reassigned `killOnce` parameter;
- `extends ProbeError`, an alias of `ProbeError` (`const PE = ProbeError`), or an import or export of it under another name;
- a write to `reason` by plain member access (`x.reason =` or `x['reason'] =`), `Object.assign`, `Object.defineProperty` or `Reflect.set`, called directly, onto a value whose static type is `ProbeError`.

**AM4-2. Argument grammar.** Around a `ProbeError` or `killOnce` argument, only parentheses and `as` casts are unwrapped, as AM3-3 says. A non-null `!`, `satisfies` or an angle-bracket assertion around the argument fails. Finding the constructor or a write target may unwrap more broadly (`!`, `satisfies`, `<T>`).

**AM4-3. Pinned sites.**
- The close-handler `reason` must be a `const` declared with the checked initializer (`killReason ?? (overCap ? UNREADABLE : null)` or the current equivalent). A `let`, or any later write to that binding, fails.
- The guard counts reason sites, not listeners: an unrelated `close` (or other) listener in `run` that constructs no `ProbeError` and writes no reason binding passes. A second reason site fails.

**AM4-4. Accepted limits.** The guard need not catch deliberate obfuscation. These are recorded and accepted: a quoted or computed destructuring key that yields an `Object` writer; a member key typed as a union of names; `killOnce` captured in an object or array and called through it; a target or writer reached through `any`, `unknown` or another type erasure; `.js` files under `src/main/`. Any of these may still be caught; none is required.

**AM4-5. Replaced sentences in AM3-3.**
- "Any other form fails the test, naming the file and line" holds for the forms in AM4-1 and AM4-2.
- "any assignment to a `.reason` property, or `Object.assign` onto a value, under `src/main/` where the target can be a `ProbeError`" becomes AM4-1's last bullet (statically typed `ProbeError`, direct writer calls).
- AM3 section 2's guard mutants stay required.

## 2. Acceptance

- The guard passes on the current tree.
- New rejected fixtures: `UNREADABLE!`, `UNREADABLE satisfies string`, `<string>UNREADABLE` as an argument; the close-handler `reason` declared with `let` and reassigned before the construction.
- New accepted fixture: a second, unrelated `close` listener in `run`.
- The fixture that accepted `UNREADABLE!` is reversed.
- Every existing rejected fixture still fails and every existing accepted fixture still passes, unless this amendment reverses it.
- The spec's header lists AM4-4's limits as accepted, citing this amendment.
