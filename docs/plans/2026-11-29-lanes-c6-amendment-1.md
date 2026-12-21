# Lanes C6, amendment 1: the cap applies when nothing is added

- Date: 2026-11-29. Branch: `feat/lanes-redesign`. Amends `docs/plans/2026-11-29-lanes-c6-thumbnails-toasts.md` (frozen r2, 3ea4de7), which is not edited.
- Source: the C6 tests lane stopped on a contradiction in 6.1. Decided by the orchestrator for the owner, PROVISIONAL.

## The contradiction

6.1's `holdHidden` row "`h` (any), `[]`, 5, 20 → a list equal to `h`" disagrees with architecture 7.11 ("keeping only the newest `cap`") when `h` holds more than 20 entries (reachable through an earlier call with a larger cap). The `holdWaiting` row "`[x seen 50]`, `[]`, 20 → a list equal to `held`" has the same gap in principle.

## Rule

Architecture 7.11 governs. `holdHidden(held, [], seenAt, cap)` and `holdWaiting(held, [], cap)` return the newest `cap` entries of `held` (its last `cap` entries, in order), each with its `seenAt` unchanged. That equals `held` exactly when `held.length ≤ cap`. An invalid cap still counts as 20.

The two rows read:

| Function | `held` | added | `cap` | Expected |
|---|---|---|---|---|
| `holdHidden` | `h` with `h.length ≤ 20` | `events` `[]`, `seenAt` 5 | 20 | a list equal to `h` (a new array) |
| `holdHidden` | 21 entries seen 1 … 21 | `events` `[]`, `seenAt` 5 | 20 | 20 entries: seen 2 … 21 |
| `holdWaiting` | `[x seen 50]` | `waiting` `[]` | 20 | a list equal to `held` (a new array) |
| `holdWaiting` | 21 entries seen 1 … 21 | `waiting` `[]` | 20 | 20 entries: seen 2 … 21 |

No other row, rule or consumer changes. The toast reducer passes lists that never exceed the cap, so no behaviour in the app changes.
