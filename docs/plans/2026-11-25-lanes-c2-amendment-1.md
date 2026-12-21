# Fetchly "Lanes" UI redesign — C2 amendment 1: review fixes

- Date: 2026-11-25. Branch: `feat/lanes-redesign`. Amends the frozen `docs/plans/2026-11-24-lanes-c2-view-models.md` (not edited).
- Source: Codex review pass 1 of the C2 implementation (gpt-6.2-astra, high): 3 BLOCKING, 4 NON-BLOCKING (`.superpowers/design/c2-review-r1.md`).
- Decided by: the owner's advisor (Fable 5.2, medium) on the orchestrator's proposals, 2026-11-25. **A2 and A3 change frozen meaning and are flagged for the owner's review before any push.**
- Where this amendment and the frozen plan differ, this amendment wins. Everything not named here stays as frozen.

## A1. Duplicate playlist members (`finishedEvents`, extends Q10 and 5.7)

5.7 names three duplicate cases and is silent on member tallies. Rule added:
- In each snapshot (`prev.jobs` and `next.jobs`), a job id counts towards playlist tallies at most once: at its **first occurrence as a member** (`groupId !== null`), in the playlist that occurrence names. Later member occurrences of the same id, in the same or another playlist, are ignored for tallies and counts.
- This uses its own seen-set of member ids. The lone rules of 5.7 (the first occurrence in `prev.jobs` is the one compared; the first lone occurrence in `next.jobs` is the only one that can give a job event) are unchanged.
- An id that occurs both lone and as a member is handled by each rule separately: its lone occurrence by the lone rules, its first member occurrence by the tally rule.

Tests added (all (+)):
| Case | Expected |
|---|---|
| `prev` members of g1 `[A done, A queued]` (same id twice); `next` `[A done]` | none (A's first member occurrence was already done; nothing was unfinished) |
| `prev` `[A done, B queued]`; `next` `[A done, A done, B done]` | group event, done 2, failed 0, skipped 0 (A counted once) |
| `next` lists A as a member of g1, then as a member of g2 | A counts in g1 only |
| `prev` `[A lone downloading, B member of g1 queued, A member of g1 done]`; `next` `[A lone done, B member of g1 done, A member of g1 done]` | job A (lone rule), then group g1, done 2, failed 0, skipped 0 (A's member occurrence counted once in each snapshot) |

## A2. Group cancel: an over-report handed to C6 (5.7, boundary "With C6")

The renderer cannot tell a group cancel from a member cancel from snapshots alone. 5.7's row "last unfinished member removed (cancel), another member done: `[done, queued]` → `[done]` → group event" stays. Main announces nothing for a group cancel (`queue.ts:334`), so in that case the renderer reports a finish main does not.

- No C2 code change.
- Regression test added: members `[done, paused]` → `[done]` gives one group event (done 1, failed 0, skipped 0); then `[done]` → `[]` gives none.
- The "With C6" row for `finishedEvents(prev, next)` is restated as: **a superset of the finishes main announces with `done ≥ 1`: it also reports a playlist whose last unfinished members were removed by a group cancel while a done member remained.** C6's plan takes this as a **BLOCKING input**: it must suppress a group toast for a playlist whose group cancel the renderer itself sent (or use main's announcement as the source), and must check whether anything other than the renderer can send a group cancel.

## A3. OD-2b: magnitudes that would overflow a sum (`summary`, `groupView`)

Finite but huge inputs overflowed the sums C3 and C4 were promised finite. Rule added to OD-2, for `summary` and `groupView` only:
- A byte count whose magnitude exceeds `Number.MAX_SAFE_INTEGER` (`|bytesDone| > MAX_SAFE_INTEGER`, or `bytesTotal > MAX_SAFE_INTEGER`) is "not known", exactly as a non-finite one: the job has no known size.
- A `speed` above `Number.MAX_SAFE_INTEGER` adds 0, exactly as a non-finite or negative one.
- `eta` is null also when `Math.ceil(B / speed)` exceeds `Number.MAX_SAFE_INTEGER` (a tiny positive speed).
- `streamFraction` and `wholeJobFraction` are ratios and are unchanged. Boundary note: a row can therefore show a fraction for a job whose size `summary` calls not known.

Tests added (both models), at the boundary and past it: a value of exactly `Number.MAX_SAFE_INTEGER` is used; `2 ** 53` is not; `Number.MAX_VALUE` totals and speeds on two jobs give a finite result; `bytesDone = -Number.MAX_VALUE` on two jobs gives no known size; a speed of `1e-300` gives `eta` null. Every output in these tests is finite or null.

Boundary rows restated: "With C3" `summary.speed`, `summary.remaining.bytes` and `summary.eta.seconds` are finite (or null where 5.3 says so) for every input; "With C4" `groupView.speed` is finite and ≥ 0 for every input.

## A4. `sameRow` key union (5.10)

5.10's "the union of their own enumerable keys" means: the **enumerable own string and symbol keys of both sides**; for each such key, both sides are read by their **own** value (a side without that own key reads `undefined`; an inherited value never counts). A key that is non-enumerable on both sides is not compared. The comparison is symmetric.

Tests added: non-enumerable `extra: 1` on one side against enumerable `extra: 2` on the other is unequal in both argument orders; different enumerable symbol-keyed values are unequal; equal symbol-keyed values are equal; `0` against `-0` is unequal (`Object.is`), in a job field and in a segments cell.

## A5. Test gaps (no rule change)

- `summary.test.ts`: rows that state every field compare `summary(jobs)` with `toEqual` on the whole object (as 5.3's last line says); only partial rows project.
- `listModels.test.ts`: `filterCounts([job, job])` counts the same listed job twice (section 9).
- `thumbnail.test.ts`: an invalid `cap` falls back to 200 without any console output (OD-4's "silently").
- `status.test.ts` / `format.test.ts`: OD-5 on one fixture: a paused, not interrupted, non-resumable job reads "paused 25% · cannot resume" and `allowedVerbs` still offers Resume.

## A6. Recorded for C6 (no C2 change)

`acceptThumbnail` checks the parsed host name only. An accepted https name can resolve to a private address, and a redirect can change the destination. If C6 must keep `<img src>` off local services, it enforces that at request time, including redirects.

## Superseded tests

None. The `summary.test.ts` table assertion changes form (A5); no expected value of the frozen plan changes.
