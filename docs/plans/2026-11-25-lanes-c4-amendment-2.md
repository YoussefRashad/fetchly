# Fetchly "Lanes" UI redesign — C4 amendment 2: the flash and rows skipped by content-visibility

- Date: 2026-11-25. Branch: `feat/lanes-redesign`. Amends the frozen `docs/plans/2026-11-24-lanes-c4-rows.md` and the frozen `docs/plans/2026-11-25-lanes-c4-amendment-1.md` (neither is edited).
- Source: the orchestrator's built-app probes of 2026-11-25 (Electron 45.4.1, Chrome 156.0.8078.100, Windows, one process per probe, outside the repository), and section 8 of the tests lane's report `.superpowers/design/c4-fix1-tests-report.md`. No other runtime version was probed, and CI covers none of this.
- Decided by: the owner's advisor (Fable 5.2), 2026-11-25. The advisor is read-only and ran nothing.
- Where this amendment differs from the frozen plan or from amendment 1, this amendment wins. Everything not named here stays as frozen. The owner's answers are unchanged: Q-C4-2 = F-B with `FLASH_LATE_MS = 10000`, counted from the finish (A2).
- Files touched: `src/renderer/src/model/flash.ts`, `src/renderer/src/components/JobRow.tsx`, `tests/renderer/flash.test.ts`, `tests/renderer/rowSources.test.ts`. No CSS, no string and no other file changes.

## B1. No flash for a row that content-visibility is skipping (supersedes parts of 4.2, 4.7, 4.8, 8 and 11, and A3's PC-3 outcomes; adds to A4)

Measured (PC-3):
- A `.job-flash` overlay mounted inside a row that `content-visibility: auto` is skipping does not start its animation. After 3 s it is still at time 0, with no `animationstart`.
- When the row is scrolled into view the animation starts then, and the 1.8 s flash plays in full, however long ago the job finished.
- Reproduced with a real finish on the build before amendment 1.

That is a late flash, against section 14 and A2's bound.

**Rule.** "Skipped" means: the row's contents are skipped by `content-visibility` at that moment. `JobRow` reads it as `main.checkVisibility({ contentVisibilityAuto: true }) === false`, where `main` is the row's `.job-main` element, held in a ref. The probe showed that the `li` itself reads true while skipped, and that `checkVisibility()` without the option reads true always.

1. At a moment the overlay would mount (a visible finish, or a held flash's return to visible): if the row is skipped, the overlay is not mounted and the flash settles. Scrolling to the row later shows the done look and no flash.
2. A held flash reads "skipped" at the return, not at the finish, as it does for `reduced` (A3 rule 1).
3. While the overlay is mounted, the row listens to `contentvisibilityautostatechange` on its `li`. An event whose `skipped` is true unmounts the overlay and settles. When that listener starts, it reads "skipped" once and applies the same rule (the FN-2 pattern). This closes the gap between the read of point 1, which reports the last frame's state, and the start of the animation.
4. A return to visible while the overlay is mounted also reads "skipped"; a skipped row settles, whatever the clock says.
5. A row that is off-screen but not skipped (the engine keeps rows near the viewport rendered) mounts the overlay like any other row. Its animation runs and ends unseen, and A3 rule 2 unmounts it.

No option holds the flash for a later scroll: a finish that was not on screen does not flash, as the frozen plan already promised. If remedy 3 of 5.6 ever removes `content-visibility` from `.job`, the read is always false and this rule does nothing.

**Superseded:**
- 4.2: "A row that is off-screen (skipped by `content-visibility`) when its job finishes mounts the overlay like any other row. PC-2: its animation finishes unseen … No code is needed for this". It is replaced by points 1 and 5.
- 4.7: "PC-2: an animation's timeline still advances in a skipped row, so a one-shot animation started there finishes unseen and does not play when the row scrolls in". It does not hold for an animation that is first mounted while the row is skipped. It holds for one that had already started (B2).
- 4.8: the table row "One-shot animation in a skipped row | `finished` after 3s; no flash when scrolled in", for the same case.
- Section 8: "Animation timelines in skipped rows still advance (PC-2)". This now reads "an animation mounted in a skipped row does not start until the row is shown". The merge marker and the sheen are perpetual, so starting when shown is correct for them.
- Section 11: the row "A job finishes while its row is off-screen and the window is visible" now reads "A skipped row mounts no overlay. An off-screen row that is still rendered plays its flash unseen. Either way, scrolling to the row later shows the done look and no flash".
- A3: the PC-3 paragraph's two outcomes, and its sentence "1: accepted and recorded. The finished overlay is invisible and cannot replay (PC-2) …". The measured outcome was neither. With this rule no overlay is left in a skipped row, so the residual A3 accepted (a leftover overlay and its listener) does not exist.
- Section 14's "never a late one" holds again, with FN-4's sleep exception only.

**Controller (adds to A4; `model/flash.ts`).** Two members of `FlashEvent` gain a field and one member is added; no export is added or renamed.

    | { type: 'state'; prev: JobState; next: JobState; hidden: boolean; reduced: boolean; skipped: boolean }
    | { type: 'visibility'; hidden: boolean; reduced: boolean; skipped: boolean }
    /** The row's contents are now skipped by content-visibility, or were when the overlay's listener started. */
    | { type: 'skip' }

Every row of A4's transition table holds as written when `skipped` is false. These rows are added:

| Phase | Event | Next |
|---|---|---|
| idle | `state`, `'play'`, `skipped` true (any `reduced`) | `FLASH_IDLE` (the same object) |
| idle | `state`, `'hold'`, any `skipped` | `{ held, finishAt: now }` |
| held | `visibility`, `hidden` false, `skipped` true (late or not, any `reduced`) | `FLASH_IDLE` |
| playing | `visibility`, `hidden` false, `skipped` true (late or not) | `FLASH_IDLE` |
| any | `visibility`, `hidden` true, any `skipped` | the same object |
| playing | `skip` | `FLASH_IDLE` |
| held | `skip` | the same object (decided at the return) |
| idle | `skip` | the same object |
| held or playing | `state`, any `skipped` | the same object |

`flashStep` still reads no clock and no DOM. `flashOverlay` and `flashListening` are unchanged.

**`JobRow` wiring (adds to A4's wiring):**
- A ref on `.job-main` and a ref on the `li`.
- Every dispatched `state` and `visibility` event carries `skipped`, read at that moment as above. A missing ref reads as not skipped.
- The effect keyed on `flashOverlay(state)` also:
  - adds the `contentvisibilityautostatechange` listener to the `li`;
  - dispatches `skip` when the event's `skipped` is true;
  - makes its one starting read;
  - removes the listener in its cleanup.
- If the project's DOM types lack the event's type or the `contentVisibilityAuto` option, a local narrow type is used; typecheck decides.
- No `IntersectionObserver`, no geometry read and no timer is added.

**Tests, `tests/renderer/flash.test.ts`,** added to A4's sequences. `skipped` is false unless a step says otherwise.

| # | Sequence | Expected |
|---|---|---|
| S22 (point 1) | `state` →done visible with `skipped` true, for each of the five earlier states | `FLASH_IDLE`, the same object; no overlay, no listener |
| S23 (point 2) | `state` →done hidden with `skipped` true at 0; `visibility` visible at 1000 with `skipped` false | held with `finishAt` 0; then playing |
| S24 (point 1, held) | hold at 0; `visibility` visible at 1000 with `skipped` true; then `visibility` visible with `skipped` false, `skip`, `animationEnd` at 2000 | `FLASH_IDLE` at 1000 and after each later event; the overlay never mounts |
| S25 (point 3) | play at 0; `skip` at 100 | `FLASH_IDLE` |
| S26 (point 3, the starting read) | play at 0; `skip` at 0 | `FLASH_IDLE` |
| S27 (point 4) | play at 0; hidden at 50; `visibility` visible at 100 with `skipped` true | `FLASH_IDLE`, though inside the bound |
| S28 | held: `skip` at any time. Idle: `skip` | the same object; `FLASH_IDLE` itself |
| S29 (together) | `skipped` with `reduced` true at a visible finish; `skipped` on a late held return; `skipped` on a late playing return; `visibility` hidden with `skipped` true on held and on playing | `FLASH_IDLE`; `FLASH_IDLE`; `FLASH_IDLE`; the same object twice |
| S30 (never again) | after S25: `visibility` visible, `skip`, `animationEnd`, `animationCancel`, `reduce` at 60000 | `FLASH_IDLE` after each |

- S19's and S20's "every event" lists gain `skip` and the `skipped: true` forms of `state` and `visibility`.
- S18's "every state event is ignored from held and playing" gains `skipped`.

**Source checks, `tests/renderer/rowSources.test.ts`,** added:
- `JobRow.tsx` contains `checkVisibility({ contentVisibilityAuto: true })`.
- It contains `contentvisibilityautostatechange` with a listener added and removed.
- It dispatches `type: 'skip'`.
- It contains no `IntersectionObserver` and no `getBoundingClientRect`.
- Still no `setTimeout` and no `setInterval`.
- `model/flash.ts`, with comments removed, contains no `checkVisibility` and no `contentvisibility`. A4's bans stay.

**Mutants the tests lane reports as caught, at least:**
- `skipped` ignored at a visible finish;
- `skipped` ignored at the held return;
- `skipped` ignored at the playing return;
- `skip` ignored while playing;
- `skip` settles a held flash;
- `skipped` at a hidden finish drops the hold;
- a settle by `skip` returns a new object instead of `FLASH_IDLE`.

**Acceptance on the built app.** This replaces case 7 of A6's check 12 and A3's PC-3. The probe is launched without Playwright (B4). Each case records the count of `.job-flash` elements and any `animationstart`.
1. A real finish while the row is skipped: 0 overlays right after the finish. Scrolled into view 3 s later and, in a second run, 60 s later: 0 overlays, no `animationstart`, the done look.
2. A real finish while the row is just outside the viewport and not skipped (`.job-main`'s `checkVisibility` with the option reads true): 0 overlays 3 s later, and no flash when scrolled in.
3. A finish while the window is hidden and the row is skipped, restored within 10 s: 0 overlays, no flash, also after scrolling to the row.
4. A flash playing, the list scrolled until the row is skipped: 0 overlays at once. Scrolled back: nothing paints.
5. Cases 1, 2, 4 and 5 of A6's check 12 pass as A6 states them, for a row on screen.
6. A case the probe cannot produce is listed as not run, with the reason.

The race of point 3 cannot be produced reliably by hand; S25, S26 and the adversarial read (B3) cover it.

## B2. A flash already playing when its row is skipped (no rule; records fact 3)

Measured: a flash skipped 633 ms into its animation and shown again 3 s later had kept its animation time running; `animationend` fired when it was shown, and nothing more painted. A flash that has started therefore cannot resume late through scrolling, and no rule is needed for it. B1 point 3 removes such an overlay at the skip anyway; the user sees no difference, and the row keeps no listener for a flash that can no longer be seen.

## B3. Amendment 1's test list, corrected and completed (adds to A4; answers the tests lane's doubts 1 and 2)

- **A fifth superseded case.** A4's list of superseded cases in `rowSources.test.ts` (lines 404, 415, 420, 426) omitted the TABLE entry "the flash" (line 186), which required `flashStart(`, `flashLate(` and `FLASH_LATE_MS` in `JobRow.tsx`. The tests lane's replacement needles are confirmed: `flashStep(`, `flashOverlay(`, `flashListening(`, `isDocumentHidden(`, `visibilitychange`, `performance.now()`.
- **Wiring that text cannot prove.** No heuristic check on effect dependency arrays is added: it would reject valid styles. Instead, the orchestrator's adversarial read of `JobRow.tsx` before review checks the points below as separate points, and reports each by name:
  1. the visibility listener's effect sends its one starting `visibility` event (FN-2);
  2. the overlay effect sends its starting `reduce` when the query already matches (A3 rule 3);
  3. the overlay effect sends its starting `skip` when the row is already skipped (B1 point 3);
  4. the visibility effect is keyed on `flashListening(state)` only, so it is not torn down between held and playing;
  5. the overlay effect is keyed on `flashOverlay(state)`;
  6. every listener added in an effect is removed in that effect's cleanup, on settle and on unmount.
- The tests lane's other readings (its doubts 3 to 8) stand as written.

## B4. Measurements recorded (closes A6's check 9; a rule for later hidden-window checks)

- **Check 9 passes (C3 DV-7).** Minimise, hide to tray and full cover by another window each set `visibilityState` to `hidden` and `html[data-hidden]`. An injected `.lane-zip` advanced 0, 0 and 17 ms over 3 s (one frame before the pause applies in the covered case). C3's pause rule holds on the app's perpetual animation; C4 adds no rule (4.7).
- **Method.** A page under Playwright's CDP attach stays "visible" when minimised, so no hidden-window rule can be checked through it. Checks 9, 10 and 12, and any later component's hidden-window check (C6's late toast, C10's checklist), are run by launching the built app directly with a preload hook. `e2e:real` proves nothing about hidden windows.

## What changes for the tests already written from amendment 1

No case written from amendment 1 asserts a behaviour that is now wrong. A second tests lane, for this amendment only, makes these edits:

| File | Edit |
|---|---|
| `tests/renderer/flash.test.ts` | The builders `finish`, `becomeVisible`, `becomeHidden` and every literal `state` or `visibility` event gain `skipped: false`, so S1 to S21 keep their meaning and typecheck. S18, S19 and S20 gain the new event and field (B1). S22 to S30 are added |
| `tests/renderer/rowSources.test.ts` | The derived case "dispatches `state`, `visibility`, `reduce`" gains `skip`. B1's source checks are added. The TABLE entry of B3 is already as confirmed |
| `tests/renderer/rows.test.ts`, `laneView.test.ts` | None |
