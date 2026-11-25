# Fetchly "Lanes" UI redesign — C4 amendment 1: review fixes

- Date: 2026-11-25. Branch: `feat/lanes-redesign`. Amends the frozen `docs/plans/2026-11-24-lanes-c4-rows.md` (not edited), its Freeze note included.
- Source: Codex review pass 1 of the C4 implementation (`.superpowers/design/c4-review-r1.md`: 5 BLOCKING, 5 NON-BLOCKING; R1 to R5 and N4 to N10 below are its findings 1 to 10) and the orchestrator's built-app measurements (`.superpowers/design/c4-manual-checks.md`).
- Decided by: the owner's advisor (Fable 5.2) on the orchestrator's proposals, 2026-11-25. The advisor is read-only and ran nothing; every expected value is hand-derived and the tests and the built-app checks decide.
- Where this amendment and the frozen plan differ, this amendment wins. Everything not named here stays as frozen.
- The owner's answers are unchanged: Q-C4-1 = V-M; Q-C4-2 = F-B with `FLASH_LATE_MS = 10000`. `flashStart`, `flashLate` and `FLASH_LATE_MS` in `model/laneView.ts` keep their signatures, meanings and tests (6.3).
- No shared contract changes meaning: `laneModel`, `groupView`, `sameRow`, `matchesFilter`, `etaText`, `isDocumentHidden` and `html[data-hidden]` are as frozen. `format.ts` and `frame.ts` are not edited.
- Files touched by this amendment:
  - created: `src/renderer/src/model/flash.ts`, `tests/renderer/flash.test.ts`;
  - modified: `src/renderer/src/components/JobRow.tsx`, `src/renderer/src/rows.ts`, `src/renderer/src/styles.css`, `tests/renderer/rows.test.ts`, `tests/renderer/rowSources.test.ts`.

## A1. The stuck head is flush with the top of the list (supersedes part of 4.6; closes R1)

Measured (check 15, Arabic): `main` is the scroller and has `padding-top: 8px`. The head (`top: 0`) sticks 8px below the scrollport's top. The scroll margin of 4.6 is measured from the scrollport's top, so the promised 8px gap is 0px, and member text shows in the 8px strip above the head.

The `main` rule outside any media query becomes, and one rule is added after it:

    main { flex: 1; overflow-y: auto; padding: 0 14px 14px; }
    /* The 8px above the list scrolls with the content, so a stuck playlist head is flush with the top of main. */
    main > :first-child { margin-block-start: 8px; }

- Superseded: 4.6 left `main`'s block padding as it was (`padding: 8px 14px 14px`). Section 3's `styles.css` row gains "`main`'s top padding moves onto its first child".
- Not changed:
  - `.group-head { position: sticky; top: 0 }` and `.group-members button { scroll-margin-block-start: calc(var(--head-h) + 8px) }`;
  - `.jobs { isolation: isolate }`;
  - the 800px query's `main { padding-inline: 8px; }`;
  - the inline padding (28px, or 16px at or below 800px), so every figure of section 5 holds;
  - section 12's C3 row "The head sticks to it with `top: 0`", which is now true at the scrollport's top.
- `main` is a scroll container, so the first child's margin does not collapse out of it. At `scrollTop` 0 the layout is the same as before. The first child is `.jobs-head`, or one of C3's two `.empty` blocks; no selector lists them, so a later component's first child gets the same 8px.
- No negative `top` is used. With no top padding the head is flush whichever box the engine sticks to.
- Accepted: the head keeps its 7px top corner radius, so a few pixels of a passing member can show in the two corner notches while it is stuck. If check 15 finds it visible at normal size, report it. The remedy (not taken here) is the list's ground colour behind the head.
- Tests (`tests/renderer/rowSources.test.ts`):
  - the test at line 1140 changes: `main`, outside media, holds `padding: 0 14px 14px` and no longer `padding: 8px 14px 14px`; the 800px assertion stays;
  - added: a rule whose selector is `main > :first-child` holds `margin-block-start: 8px`;
  - added: no rule for `main` in the stylesheet holds `padding-top`, `padding-block` or `scroll-padding`;
  - added: no `.group-head` rule holds a negative `top`;
  - unchanged and still required: the head's `top: 0` (line 643), the scroll margin (line 791) and its single occurrence (line 804).
- Acceptance, on the built app, English and Arabic, at 1106 and 706 (manual check 15, re-measured):
  1. With a head stuck, its top equals the top of `main`'s scrollport, within one device pixel.
  2. `elementFromPoint` on the first pixel row of the scrollport, over the head's centre, is the head or a descendant. No member text is visible above the head.
  3. Shift+Tab into a covered member: the focused button's top is 8px below the head's bottom, within one device pixel, and the ring is whole.
  4. The same for a programmatic `focus()`.
  5. Points 3 and 4 again after scrolling far down and back, so the target row was skipped by `content-visibility`.
  6. At `scrollTop` 0 the headings sit 8px below the top of `main`, as before. Both empty states sit as they did; compare a screenshot of each with C3's.
- Section 11's row "Head stuck over a focused member button … 8px clear" is now what the app does. The row after it (a jump of up to 84px, Arabic 88px) is unchanged.

## A2. The flash: one clock, every return (replaces FN-1; adds to 4.2 and 11; closes R4 and N8)

FN-1 as frozen named `playAt` for the `'play'` path only and guarded only the first return. The review found two holes: a held flash that starts late, and a second interruption.

**FN-1, replaced in full by:**

> **FN-1 (amendment 1), a flash and the hidden window.** There is one clock and one bound. `finishAt` is `performance.now()` read in the effect that sees the job become done, on the `'play'` path and on the `'hold'` path alike. From that moment until the flash settles, the row listens to `visibilitychange` on `document`. On **every** change to visible, not only the first:
> - a held flash mounts its overlay when `flashLate(now - finishAt, FLASH_LATE_MS)` is true and motion is not reduced (A3); otherwise it settles without mounting;
> - a mounted overlay stays when `flashLate(now - finishAt, FLASH_LATE_MS)` is true; otherwise the row unmounts it and settles, so the rest of the flash never plays late.
>
> A change to hidden does nothing. A flash settles on `animationend`, on `animationcancel`, on a late return, and on a change to reduced motion (A3). Settled means the overlay is not mounted and the row has no flash listener; nothing can mount the overlay again for that finish. Unmounting the row removes every listener. No `playAt` exists: for a flash that starts visible it would equal `finishAt`, and for a held flash the bound is still counted from the finish. `flashLate` (6.3) is reused, and no timer is used.

- What "late" means, for every case: the window became visible more than 10 s after the row saw the finish. The owner's bound is counted from the finish, never from the start of playback.
- Consequence, accepted: finish at 0 s while hidden, shown at 9 s (the flash starts), hidden at 9.1 s, shown at 10.1 s: the overlay is removed and the row shows the done look. A row therefore never paints a flash frame on a return later than 10 s after its finish. FN-6's C6 sentence ("on a return between 10 s and 30 s after a finish, the toast shows and the row does not flash") stays true without an exception.
- FN-2 holds as frozen and now covers the one listener: when the listener effect starts it resolves the current visibility once, by the same rule as the event. The listener is removed when the flash settles and when the row unmounts; these are two separate points.
- FN-4 (sleep) is unchanged.
- 4.2's bullets for `'play'`, `'hold'` and "While `held`" are replaced by the controller of A4, which implements the rule above. "No timer is used" stays.
- Section 11, rows added:

  | Case | Behaviour |
  |---|---|
  | A flash is playing, the window hides and returns within 10 s of the finish | The flash resumes and ends |
  | The same, returning after more than 10 s | The overlay is removed; no flash |
  | A flash interrupted twice (hidden and shown within the bound, then hidden again and shown after it) | Removed on the late return, whichever interruption it is |
  | A held flash that started on return, then is hidden and shown after 10 s from the finish | Removed |

- Tests: the sequences of A4 (S1 to S9). Manual check 12 gains two cases, run in A6: "hide during the flash, restore within 10 s of the finish: it resumes" and "hide during the flash, restore after 10 s: it does not resume".

## A3. Reduced motion, and the overlay leaves the DOM when the flash settles (supersedes one sentence of 4.2; adds to 4.7; closes R5)

With Windows "Animation effects" off, C1's block gives `animation: none`. `animationend` then never fires, the FN-1 listener stays, and turning the effects back on while the overlay is mounted starts a 1.8 s flash long after the finish.

Rules:
1. **No mount under reduced motion.** At the moment a flash would mount (a visible finish, or a held flash's return), if `window.matchMedia('(prefers-reduced-motion: reduce)').matches`, the overlay is not mounted and the flash settles at once. A held flash reads the preference at the return, not at the finish.
2. **The overlay is unmounted when its animation ends or is cancelled** (`animationend`, `animationcancel` on the overlay element).
3. **While the overlay is mounted, a change of the media query to reduce unmounts it and settles.** The media listener exists only while the overlay is mounted. When that listener starts it checks `matches` once, by the same rule (the FN-2 pattern), so a change between render and effect is not missed.

- Superseded: 4.2, "The overlay stays in the DOM after its animation, invisible (4.7)". The overlay is now in the DOM only while its flash is playing or paused.
- Not contradicted, and unchanged:
  - `.job-flash` keeps `opacity: 0` as its resting style (4.6) and 4.7's "the flash invisible"; that is what a mounted overlay shows for the moment before rule 3 removes it. `styles.css` does not change for A3.
  - 4.2's "A row that mounts already done never flashes".
  - 4.2's off-screen bullet (the animation of a skipped row finishes unseen).
- Wiring note: if the project's React types have no `onAnimationCancel` prop, both element events are attached with a ref and `addEventListener` in the overlay's effect and removed in its cleanup. Typecheck decides. No timer is added.
- Measurement, recorded with A6 as PC-3, one process: with the window visible, let a job finish while its row is skipped by `content-visibility`; after 3 s, count `.job-flash` elements without scrolling.
  - 0: `animationend` fires in a skipped row, and nothing more is needed.
  - 1: accepted and recorded. The finished overlay is invisible and cannot replay (PC-2); it and its one listener leave on the next return to visible past the bound, on a change to reduced motion, or with the row.
  - Neither outcome blocks.
- Section 11, the row "Reduced motion | 4.7" becomes: "No flash is mounted and no flash listener is kept; turning animation effects on later never plays an old flash (A3)".
- Tests: the sequences of A4 (S10 to S14) and its source checks.
- Acceptance on the built app (manual check 10, extended; run in A6):
  1. Effects off, a job finishes while visible: 0 `.job-flash` elements; the done look at once.
  2. Then effects on, with no other change: still 0 `.job-flash` elements and no flash.
  3. Effects on, a job finishes, effects turned off within the 1.8 s: 0 `.job-flash` elements straight after, and none after turning them on again. If the toggle cannot be made inside 1.8 s by hand or by the probe (CDP `Emulation.setEmulatedMedia`), record it as covered by S11 and S12 only.
  4. Effects off, a job finishes while the window is hidden, the window returns within 10 s: no flash, 0 `.job-flash` elements.

## A4. The flash controller, a pure module (adds to section 3's file list, 6.3 and 6.9; closes the flash part of N10)

Vitest runs in `node` with no DOM, so the rules of A2 and A3 live in one pure reducer that `JobRow` only wires to React and the DOM.

Created: `src/renderer/src/model/flash.ts` and `tests/renderer/flash.test.ts`. The module is an addition to section 3 (as DV-1 was for `laneView.ts`). It imports the type `JobState` from `../../../shared/types`, and `FLASH_LATE_MS`, `flashLate` and `flashStart` from `./laneView`. It imports nothing else and uses no DOM global and no React. `laneView.ts` is not edited.

    export type FlashPhase = 'idle' | 'held' | 'playing';
    export interface FlashState {
      phase: FlashPhase;
      /** performance.now() when the row saw the finish. Meaningful unless phase is 'idle'. */
      finishAt: number;
    }
    export type FlashEvent =
      /** The job's state changed while the row is mounted. */
      | { type: 'state'; prev: JobState; next: JobState; hidden: boolean; reduced: boolean }
      /** A visibilitychange, or the one check when the listener starts (FN-2). */
      | { type: 'visibility'; hidden: boolean; reduced: boolean }
      | { type: 'animationEnd' }
      | { type: 'animationCancel' }
      /** The reduced-motion query now matches, or matched when its listener started. */
      | { type: 'reduce' };
    export const FLASH_IDLE: FlashState;                      // { phase: 'idle', finishAt: 0 }
    /** The next state. Pure; returns the same object when nothing changes, and FLASH_IDLE itself whenever it settles. */
    export function flashStep(state: FlashState, event: FlashEvent, now: number): FlashState;
    /** The overlay is mounted: phase is 'playing'. */
    export function flashOverlay(state: FlashState): boolean;
    /** The row listens to visibilitychange: phase is not 'idle'. */
    export function flashListening(state: FlashState): boolean;

Transitions. `start` is `flashStart(prev, next, hidden)`; `late` is `!flashLate(now - state.finishAt, FLASH_LATE_MS)`.

| Phase | Event | Next |
|---|---|---|
| idle | `state`, `start` is `'none'` | the same object |
| idle | `state`, `'play'`, `reduced` false | `{ playing, finishAt: now }` |
| idle | `state`, `'play'`, `reduced` true | `FLASH_IDLE` (the same object) |
| idle | `state`, `'hold'`, any `reduced` | `{ held, finishAt: now }` |
| held or playing | `state`, any | the same object (a second finish is not reachable; the row flashes once, section 11) |
| any | `visibility`, `hidden` true | the same object |
| idle | `visibility`, `hidden` false | the same object |
| held | `visibility`, `hidden` false, not `late`, `reduced` false | `{ playing, finishAt: unchanged }` |
| held | `visibility`, `hidden` false, `late` or `reduced` | `FLASH_IDLE` |
| playing | `visibility`, `hidden` false, not `late` | the same object, whatever `reduced` is (`reduce` handles it) |
| playing | `visibility`, `hidden` false, `late` | `FLASH_IDLE` |
| playing | `animationEnd`, `animationCancel`, `reduce` | `FLASH_IDLE` |
| held | `animationEnd`, `animationCancel`, `reduce` | the same object |
| idle | `animationEnd`, `animationCancel`, `reduce` | the same object |

- There is no `unmount` event: unmounting is React's effect cleanup, and the state is discarded with the row. A remounted row starts at `FLASH_IDLE` with `prev` equal to its current state, so it never flashes (4.2, section 11).
- `flashStep` reads no clock. `now` and `reduced` are read by `JobRow` at the moment of the event and travel in the dispatched action, so a re-run of the reducer gives the same result.

`JobRow` wiring (replaces the three flash effects and the `flash`, `held`, `playing` states and `finishedAt` ref of the landed code):
- `useReducer` over `flashStep`, starting at `FLASH_IDLE`. The action carries `{ event, now: performance.now() }`.
- The effect on `job.state` keeps the previous-state ref and dispatches `state` with `isDocumentHidden(document.visibilityState)` and the media query's `matches`.
- One effect keyed on `flashListening(state)`: it adds the `visibilitychange` listener, dispatches one `visibility` event with the current state (FN-2), and removes the listener in its cleanup. The key does not change between `held` and `playing`, so there is one listener for the whole flash.
- One effect keyed on `flashOverlay(state)`: the media-query listener of A3 rule 3, with its one starting check and its cleanup.
- The overlay is rendered exactly when `flashOverlay(state)` is true. Its `animationend` and `animationcancel` dispatch the two events.
- `JobRow.tsx` no longer calls `flashStart` or `flashLate` and no longer names `FLASH_LATE_MS`.

Tests, `tests/renderer/flash.test.ts`. Each sequence gives the phase, `flashOverlay` and `flashListening` after every step. Times are `now` values in ms and `B` is `FLASH_LATE_MS`. Unless a step says otherwise, `reduced` is false.

| # | Sequence | Expected |
|---|---|---|
| S1 | `state` downloading→done visible at 0; `animationEnd` at 1800 | playing; then `FLASH_IDLE` |
| S2 | `state` →done hidden at 0; `visibility` visible at 0, at B − 1, at B (three runs) | held, then playing with `finishAt` 0 |
| S3 | `state` →done hidden at 0; `visibility` visible at B + 1 | `FLASH_IDLE`; the overlay was never mounted |
| S4 (FN-2) | `state` →done with `hidden` true at 0; `visibility` with `hidden` false at 0 (the starting check) | playing |
| S5 (FN-1, first interruption) | play at 0; `visibility` hidden at 50; visible at 100 | playing, the same object |
| S6 (FN-1, late) | play at 0; hidden at 50; visible at B + 1 | `FLASH_IDLE` |
| S7 (N8, second interruption) | play at 0; hidden 50; visible 100; hidden 150; visible 30000 | still listening after 100; `FLASH_IDLE` at 30000 |
| S8 (R4) | hold at 0; visible at 9000 (playing); hidden 9100; visible 10100 | `FLASH_IDLE` at 10100 |
| S9 (R4, inside the bound) | hold at 0; visible 5000; hidden 5100; visible B | playing at B, with `finishAt` 0 |
| S10 (A3 rule 1) | `state` →done visible with `reduced` true | `FLASH_IDLE`, the same object as before |
| S11 (A3 rule 3) | play at 0; `reduce` at 500 | `FLASH_IDLE` |
| S12 (re-enable after settle) | S11, then `visibility` visible, `animationEnd`, `animationCancel` and `reduce` at 60000 | `FLASH_IDLE` after each; the overlay never returns |
| S13 (held, reduced at the return) | hold at 0; `visibility` visible at 1000 with `reduced` true | `FLASH_IDLE` |
| S14 (held, reduced at the finish only) | `state` →done hidden with `reduced` true at 0; `reduce` at 10 (stays held); visible at 1000 with `reduced` false | playing |
| S15 | play at 0; `animationCancel` at 300 | `FLASH_IDLE` |
| S16 (several rows) | three states from `FLASH_IDLE`, held at 0, 4000 and 9500; one `visibility` visible at 12000 applied to each | `FLASH_IDLE`; playing; playing. Each row decides alone |
| S17 (no finish) | every `prev`→`next` pair of 6.3's table that gives `'none'`, hidden and visible | the same object |
| S18 (second finish) | from held and from playing: `state` failed→done at 5000 | the same object; `finishAt` unchanged |
| S19 | every event on `FLASH_IDLE` except a starting `state` | `FLASH_IDLE` itself (`toBe`) |
| S20 (purity) | `flashStep` on a deep-frozen state and event | no throw; the input is unchanged |
| S21 (odd clocks) | hold at 0; visible with `now` `NaN`. Hold at 0; visible with `now` −5 | `FLASH_IDLE`; playing (`flashLate`'s rule, 6.3) |

Source checks, in `tests/renderer/rowSources.test.ts`:
- `model/flash.ts`, with TS comments removed, contains no `document`, no `performance`, no `window`, no `matchMedia` and no `react` import (FN-6's rule, extended to this file). Its imports are exactly the two named above.
- `JobRow.tsx`:
  - imports `flashStep`, `flashOverlay`, `flashListening` and `FLASH_IDLE` from `../model/flash`;
  - does not contain `flashLate(`, `flashStart(` or `FLASH_LATE_MS`;
  - contains `performance.now()`;
  - contains `isDocumentHidden(document.visibilityState)`;
  - contains `addEventListener('visibilitychange'` and `removeEventListener('visibilitychange'`, once each;
  - contains `(prefers-reduced-motion: reduce)`, with a `change` listener added and removed;
  - handles both `animationend` and `animationcancel`, in either the prop form or the listener form;
  - draws `<i className="job-flash" aria-hidden="true"` only under `flashOverlay(`;
  - contains no `setTimeout` and no `setInterval` (kept).
- Superseded tests in `rowSources.test.ts`, which the tests lane rewrites to the list above and reports one by one:
  - line 404 (the overlay "drawn only while flash is set");
  - line 415 (the imports from `../model/laneView`);
  - line 420 (the listener text);
  - line 426 (FN-1 by `animationend` and `setFlash(false)`).
- Kept as they are: line 431 (no timer), line 714 (`.job-flash` rests invisible) and the `flashStart` and `flashLate` tables in `laneView.test.ts`.
- Mutants the tests lane must report as caught, at least:
  - the held return ignores `flashLate`;
  - the playing return ignores `flashLate`;
  - the guard is dropped after the first return;
  - `finishAt` is overwritten when the overlay mounts;
  - `reduced` is ignored at the start;
  - `reduce` is ignored while playing;
  - `animationCancel` is ignored;
  - a settle returns a new object instead of `FLASH_IDLE`.

## A5. `listItems` in one walk (makes section 8 true; restates 6.4; closes R2)

Section 8 promises one pass. The landed `listItems` ran `groups.find` and `jobs.filter` once per playlist: 1,000 one-member playlists gave 1,001,000 job reads and 500,500 group reads.

- `listItems` is rewritten as:
  1. One loop over `snapshot.groups` builds a `Map` from id to record; the first record of an id wins, as `groups.find` did.
  2. One loop over `snapshot.jobs`:
     - a lone job is pushed when it matches the filter;
     - a member is appended to its playlist's `members`, and to `visible` when it matches;
     - the playlist's place in the output is reserved at its first member, even when that member fails the filter.
  3. Playlists whose record is missing or whose `visible` is empty are dropped, with no further read of `jobs` or `groups`.
- A `Map` is used, not an object, so an id such as `__proto__` is an ordinary key.
- The signature and the result are unchanged for every input: 6.4's rules and table hold as frozen, including order, the snapshot's own objects in the items, no read of `snapshot.live`, and no mutation. `matchesFilter` is called exactly once per job.
- Tests added to `tests/renderer/rows.test.ts`, beside the 6.4 tests:
  - Read count. Over `jobs` and `groups` arrays that count indexed reads (a Proxy), with 1,000 one-member playlists plus 1,000 lone jobs: each `jobs` index is read exactly once (2,000 reads) and each `groups` index at most once (at most 1,000). Repeat for each of the five filters.
  - Read count on awkward input: two jobs with the same id, in the same playlist and as lone jobs; duplicate group records for one id; a group record that no job uses; members of a playlist with no record. The same bounds hold.
  - Same result. For every filter, the result equals that of a reference written in the test as the frozen rule reads (`find` and `filter` per playlist), on a fixture that holds:
    - interleaved playlists;
    - a first member that fails the filter;
    - a playlist with no visible member, placed before a lone job;
    - a missing record;
    - duplicate records (the first wins, `toBe`);
    - repeated job ids;
    - an id `__proto__`.
  - `matchesFilter` is called once per job; if it cannot be observed without a mock, a getter count on `job.state` over frozen fixtures takes its place.
- The existing 6.4 tests stay unchanged and green.

## A6. Manual checks 9, 12, 10 and 15 are run on the built app (no plan change; closes R3)

The orchestrator runs these with a probe outside the repository and appends the results to `.superpowers/design/c4-manual-checks.md`. One process per case. The Electron and Chrome versions are recorded.

- **Check 9** (C3 DV-7), as frozen. With a `.lane-zip` running (a real merge, or the frozen check's injected marker on a paused row), read `document.getAnimations()` play state and `currentTime` twice, 2 s apart, in each of four conditions:
  - visible: `running`, and the time advances;
  - minimised: `paused`, and the time does not advance;
  - closed to the tray: the same;
  - fully covered by another window: the same.
  
  It runs again on return. If it keeps running in any hidden case, 4.7 applies: stop and report; C4 adds no rule of its own.
- **Check 12**, with a real finish through a local throttled HTTP download. The finish cue is FN-3's. Each case records the count of `.job-flash` elements and whether its animation's `currentTime` advances.
  1. Visible finish: one flash, then 0 overlays after it ends (A3 rule 2).
  2. Hidden at the finish, restored within 10 s: one flash.
  3. Hidden at the finish, restored after 30 s: no flash, 0 overlays.
  4. Hidden during the flash, restored within 10 s of the finish: it resumes and ends (A2).
  5. Hidden during the flash, restored after 10 s: it does not resume, 0 overlays (A2).
  6. Cases 2 and 3 again with the window closed to the tray, and with it fully covered, as frozen.
  7. The finish while the row is scrolled out of view: no flash when scrolled in; and PC-3 of A3.
- **Check 10**, extended by A3's four acceptance points.
- **Check 15**, re-measured by A1's six acceptance points.
- A case that cannot be produced by the probe is listed as not run, with the reason. It is never reported as passed.

## A7. Wording corrected (sections 10, 11 and 12; closes N4 and N5)

- **Unknown size and the time left (N4).** `etaText` is not C4's to change (section 2), and `tests/renderer/columns.test.ts:15` expects `0:42` for `bytesTotal: null` with `eta: 42`. So:
  - section 11's row "Unknown size" ends: "the time left shows the tool's ETA when it gives one, and is empty when it gives none";
  - manual check 2 reads: "downloading with an unknown size (dashed lane, `—`, no percent; the time left is empty when the tool gives no ETA)".
  
  No code and no test change.
- **C7 boundary (N5).** Section 12, "With C7", third bullet, reads: "An amendment that adds a **form** to `LaneModel` fails the typecheck in `laneView`'s switch. A new **field on an existing form** compiles, and C4 ignores it; C7's plan reviews `laneView`, `Lanes` and their tests whenever it adds a field. C4 adds no key-set assertion."

## A8. Handed on, not closed in C4 (closes N9 and the rest of N10)

- **To C7's plan, as an input (N9).** `.segs` has a 2px gap and `flex: 1 1 0` cells, so `n` cells need `2 × (n − 1)` px for gaps alone. Above about a third of the track's width in cells, a cell is under 1px; 512 cells at a 706px viewport show nothing while the map still announces its counts. Section 11's row ("more than 24 cells … every cell given is drawn") describes the DOM, not what is visible. Map forms are reachable only once C7 supplies segments (section 2), so C4 changes nothing. C7's plan decides the cell count against the track width (a cap, grouping, or a gap that shrinks) and adds the rendered check.
- **To C10's `docs/manual-checklist-ui-lanes.md`, as rows (N10).** These need a rendered DOM, which vitest does not have:
  - per-form `aria-valuenow`, `aria-valuetext` and the hidden labels;
  - `aria-controls` resolving to the members list, and absent when collapsed;
  - keyboard order through a head and its members;
  - left-to-right isolation of numbers in Arabic;
  - a live entry arriving late and being removed, with no height change;
  - the repaint after midnight;
  - the one-member bracket;
  - the Add dialog over a stuck head;
  - long-title and status tooltips;
  - scrolling with 10 active rows;
  - icon weight (check 16);
  - a remount by filter, collapse and language while a flash is held (no flash after);
  - the corner notches of A1.
- Manual checks 1 (beyond what the screenshots show), 2, 3, 5, 7, 8, 11 and 16 stay open for the owner at the C4 commit, as section 10 has them. The seven `e2e:real` checks that did not run are listed by name in the C4 commit report.

## Review findings and where each closes

| Finding | Closed by |
|---|---|
| R1 sticky head and focus gap | A1 |
| R2 `listItems` passes | A5 |
| R3 checks 9 and 12 | A6 |
| N4 unknown-size ETA | A7 |
| N5 C7 boundary wording | A7 |
| R4 held flash clock | A2 (the finish clock is the rule; `playAt` is withdrawn) |
| R5 reduced motion | A3, A4 |
| N8 second interruption | A2, A4 |
| N9 oversized map | A8 (C7) |
| N10 test gaps | A4 (flash lifecycle), A8 (rendered, C10) |
