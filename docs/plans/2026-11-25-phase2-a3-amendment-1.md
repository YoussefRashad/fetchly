# Phase 2 A3, amendment 1: an X20-throttled poll replies `wait`

- Amends: `docs/plans/2026-11-24-phase2-a3-handoff.md` (frozen; not edited). Where the two differ, this amendment wins.
- Owner decision: 2026-11-25. The owner chose option (a), "Amend: wait reply", for review finding H1 (`.superpowers/sdd/a3/a3c-review/run4/final.txt`, BLOCKING 1). The option was stated as "the loop waits POLL_GAP_MS and polls again without counting a failure, bounded by its own 120 000 ms deadline".
- Status: FROZEN 2026-11-25 after plan-critique rounds 1-3 (Fable 5.2 medium; round 3: 0 BLOCKING). Never edited after this line; changes go through the owner.
- Stage: A3c only. A3a, A3b and the app (`src/`) are unchanged. The owner reviews the `extension/src/**` diff line by line before any push.

## 1. Problem

A navigation gives the tab a fresh content script with no poll history. The worker's X20 entry for that tab still belongs to the old document: either a call still in flight (up to 18 s, section 6), or a call that started under 1 000 ms ago.

Under the frozen rules, the worker answers the new document's polls with no reply (X20). The loop counts each one as a `failed` send (X15, X22), and the fourth ends with `tryAgain`. The app never sees the new `requestId`.

A3-Q19 accepts delivery of `track` to the new document, so this is a supported path that fails.

## 2. Change

**AM1-1. Poll reply `wait` (5.2 message table, row `fetchly:poll`).**
- The reply set becomes `{ state: 'pending' }`, `{ state: 'done', outcome, message }`, `{ state: 'stop', toast }` or `{ state: 'wait' }`.
- `{ state: 'wait' }` has exactly one key. It means "X20 refused this poll; no `call` was made".
- The row's Effect cell, "One `call('/v1/handoff/result')`", now reads "one `call('/v1/handoff/result')`, or none for `wait`".

**AM1-2. Refusal order and reply mode in the worker (5.2, X20).**
1. A `fetchly:poll` is checked first against every sender rule, including `frameId === 0`, the exact key set and `REQUEST_ID_RE`. A message that fails any of these is refused with no reply, no `call`, and a channel that is not held open, as before. This holds whatever the tab's X20 entry is.
2. Only a poll that passes step 1 and is then refused by X20 gets `{ state: 'wait' }`. X20 refuses when a call is in flight for the tab, or when the previous call for the tab started under 1 000 ms ago.
3. The `wait` reply is sent synchronously inside the listener, which then returns `false`. A `wait` makes no `call` and does not change the tab's X20 entry. If `sendResponse` throws (the tab is gone), the error is swallowed, as for the other poll replies.

**AM1-3. Replaced frozen sentences.**
- 5.2 intro, "a refused message gets no reply and causes no work", becomes: "a refused message gets no reply and causes no work. The one exception is a `fetchly:poll` refused only by X20, which gets `{ state: 'wait' }` and causes no work".
- X20, "A refused poll gets no reply. The content loop never reaches this limit.", becomes: "A poll refused by X20 gets `{ state: 'wait' }`. One content loop never reaches this limit; only a fresh document's loop after a navigation can."
- X15's note "(X22: no reply, as when the worker's X20 throttle refused the poll)" becomes "(X22: no reply)".
- X22 is unchanged: a reply of `undefined` is still a `failed` send.
- Frozen plan, section 7, A1↔A3 Rate row: a `wait` poll counts 0 against A1's rate, since it makes no call.
- Frozen plan, section 6, Token handling row: the content script also receives a reply `state`. `wait` holds no data.
- Section 4.6: `wait` is a worker-to-content value only and never crosses the A3b↔A3c boundary. An app reply `200 { state: 'wait' }` from `/v1/handoff/result` is not a poll reply. It still gives `stop` with `mismatch`, as any unknown app reply does.
- Section 11, row 736, "999 ms refused", reads "999 ms answered `wait`".
- Section 12, row 812, is replaced (section 3 below).

**AM1-4. Content loop (X15).**
- A `wait` reply is not a failed poll. It does not add to the failure counter and does not reset it. Only `pending` resets it.
- A `wait` reply settles the send like any other reply. The next poll goes out at E, which is the settle's `monoNow` + POLL_GAP_MS (2 000 ms), the fix-loop-3 G1 rule. Wall-clock steps do not move it.
- The 120 000 ms stop timer and the N16 wall-clock check are unchanged, and they bound a run that only ever gets `wait`. Such a run ends with `stillWorking`.
- A `wait` after any stop is ignored, like every late reply.
- A `wait` that settles a replaced run's outstanding send is discarded, like any discarded reply. The waiting run polls at E.

**AM1-5. Reply parsing (contentModel).**
- `{ state: 'wait' }` is accepted only with that exact key set.
- `{ state: 'wait', x: 1 }` is an unknown reply, which ends the run with `mismatch` (existing handling).
- `pending` and `done` keep their current, non-strict parsing; this amendment does not change them.

**AM1-6. Unchanged.**
- X20's limits: one call in flight per tab, with starts at least 1 000 ms apart.
- The X12 throttle, the single slot and A1's rate limit.
- The worker-memory rule (PA3-3): `wait` adds no state.
- The `track` and `toast` messages.
- The worker's reply to `fetchly:handoff`.
- The click gate.
- Secrecy (section 6): `wait` carries no data.

**AM1-7. Tolerances (section 11 row, PROVISIONAL, A3-Q30).**
- A run tolerates `wait` replies for its whole 120 000 ms and then shows `stillWorking`.
- The gap after a `wait` is 2 000 ms.
- Both follow the owner's option (a).
- The alternative, not chosen, is a cap of about 20 s (18 s plus 1 s plus a margin) that ends with `tryAgain`.
- Since the real client's call is bounded at 18 s, a run of only `wait` replies is theoretical.

## 3. Edge cases (amends the section-12 table)

X20 counts from a call's **start**. For example, a call that started 1 100 ms ago and settled 200 ms ago gets no `wait`.

| Case | Result |
|---|---|
| A poll that X20 refuses (row 812, replaced) | `{ state: 'wait' }`. The loop polls again 2 000 ms after the reply and counts no failure. |
| A poll with no reply: a sender-rule, key-set or `requestId` refusal, a worker that died mid-message, a rejected send | Unchanged. X22 decides between `failed` (counted) and `teardown`. |
| A sender-rule, key-set or `requestId` refusal while the tab's X20 entry is refusing | No reply and no `call`, never `wait`. |
| New document; old call held open up to 18 s | The new run gets `wait` about every 2 s, then polls after the old call settles. It reaches `done` within its own 120 000 ms with its full failure budget. |
| New document; old call started 200 ms before (and already settled) | Exactly one `wait`, then a poll 2 000 ms later that X20 accepts. |
| New document; old call started 900 ms before (and already settled) | Exactly one `wait`, then the same. |
| New document; old call started 1 100 ms before | No `wait`. |
| New document; old call started 300 ms before and failed (a not-ok result, or a rejected call) | Exactly one `wait`, then a poll 2 000 ms later that X20 accepts. The old failure never counts for the new run. |
| One content loop (no navigation) | Never receives `wait` (X15 and the G1 rule keep it inside X20). |
| A run that only gets `wait` | Ends at 120 000 ms with `stillWorking`. |
| Counter with `wait` mixed in | `wait` neither adds to nor resets it. Fail ×3, `wait`, fail stops the run. Fail, `wait`, `pending` resets it. |
| A worker restart between the old poll and the new document's first poll | X20 resets (A3-Q21). The first poll gets any reply but `wait` and makes a `call` at once, even with the old call still in flight. The spacing limit holds per worker lifetime only (A3-Q21, `handoff.test.ts:927`). |

## 4. Tasks and tests (amend T10 and T11)

**T10 (`handoff.test.ts`, fake chrome).**
- **Superseded X20 cases.** Each now asserts one `{ state: 'wait' }` reply, sent synchronously, the listener returning `false`, and no `call`:
  - `handoff.test.ts:846`, `:861`, `:874`, `:896`, `:1401`, `:1444` and `:1797`;
  - the X20-refused poll in `:2062`.
  The tests lane lists any further case it finds.
- **Refusal under X20.** Every sender-rule refusal (each failing property and `frameId !== 0`), a wrong key set, and a `requestId` failing `REQUEST_ID_RE` are each repeated in two X20 states: a call in flight, and a call started under 1 000 ms ago. Each asserts:
  - no reply;
  - no `call`;
  - the listener does not return `true`.
- **Single-loop pins.** The R2, F1 and G1 integration cases (the counting helper near `:1518`) count a refusal as "no reply, or a `wait` reply", and still assert zero refusals. This keeps them the cross-component proof of E.
- **Two loops on one tab.** Two independent content loops (old document and new document, each the real `createPollLoop`) run on one `registerHandoff` (two in the restart variant) and one tab. There are five variants, each with explicit start and settle times:
  - the old call held open;
  - the old call started 200 ms before;
  - the old call started 900 ms before;
  - the old call started 300 ms before and failed, once with a not-ok result and once with a rejected call;
  - a fresh `registerHandoff` (worker restart) between the old poll and the new first poll, with the old call still in flight.

  Each of the first four variants has three cases:
  - **Case A:** asserts the exact number of `wait` replies, that the new run reaches `done`, and that the app sees at most one call in flight per tab, with starts at least 1 000 ms apart.
  - **Case B1 (full budget):** after the waits, three failed polls, then `done`.
  - **Case B2:** after the waits, four failed polls stop the run with `tryAgain`.

  The restart variant is exempt from the spacing assertion. It asserts zero `wait` replies, that the new poll makes a `call` at once, and that the run reaches `done`. The spacing limit holds per worker lifetime (A3-Q21).
- **Throwing `sendResponse`.** One case where `sendResponse` throws for a `wait`: the error is swallowed and no `call` is made.
- **App reply.** An app reply `200 { state: 'wait' }` gives `stop` with `mismatch`.
- **Secrecy.** No `wait` reply holds the marker token, `pairingId` or port.

**T11 (`contentModel.test.ts`, injected clocks).**
- `wait` is not counted and does not reset the counter. Cover the named sequences in section 3.
- The next poll goes out at the settle's `monoNow` + 2 000 ms. A wall-clock step during a `wait` gap does not move it.
- A forward wall-clock jump of 120 000 ms during a `wait` gap stops the run at the next tick.
- A run of only `wait` replies ends at 120 000 ms with `stillWorking`.
- A late `wait` after stop changes nothing.
- A `wait` that settles a replaced run's outstanding send is discarded, and the waiting run polls at E.
- `{ state: 'wait', x: 1 }` ends the run with `mismatch`.

**`content.test.ts` (fake DOM).** A track, several `wait` replies, then `done`. Assert that:
- the `working` toast stays up;
- nothing else is shown until `done`;
- the track acknowledgement is unchanged.

**T13 (docs).** The manual checklist "A3: hand-off" gains a smoke row: send a link, navigate the tab, and send another link. Expect no `tryAgain`. `busy` is fine while the first dialog is open, and X12 drops a second hand-off inside 3 s. The X20 timing is covered by T10 only.

## 5. Files touched

- `extension/src/lib/handoff.ts`: `PollReply`, the poll listener, and the header comment.
- `extension/src/lib/contentModel.ts`: the reply parsing, `onReply`, and the loop comment.
- `tests/extension/handoff.test.ts`, `contentModel.test.ts` and `content.test.ts`, including their TEST CONTRACT headers.
- `docs/manual-checklist-phase2.md` (T13).

## 6. Acceptance

- `npm run typecheck`, `npm run lint`, `npm run build`, `npm run build:ext` and `npx vitest run` pass.
- T10, T11 and the `content.test.ts` case pass as above.
- Rollback: revert the A3c commit. There is no data migration.

## 7. Open questions

A3-Q30 (AM1-7), PROVISIONAL. The default follows the owner's option (a). No other rule here rejects stale or future data.
