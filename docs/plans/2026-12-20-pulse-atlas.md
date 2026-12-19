# Fetchly Pulse and Atlas Implementation Plan

> Frozen on 2026-12-20 after round 2. Three independent reviewers found no remaining blockers.
> The local Lanes base includes the skipped-row guard in `04d3071`. Recheck on any future base.
> For agentic workers, use superpowers:executing-plans task by task. Track progress outside the frozen copy.

**Goal** — Make Pulse the default download manager and Atlas its optional gallery, with one shared queue,
accessible controls, speed-responsive 3D and optional synthesized sounds.

**Architecture** — Keep App as the sole owner of snapshot receipt and handoff state. Switch layout via a
data attribute on the existing shell. Keep one JobList, one action path, one summary and one finish pipeline.
Use small pure models with injected clocks and adapters for Canvas, DOM focus and Web Audio.

**Tech stack** — Electron, React, strict TypeScript, CSS logical properties, Canvas 2D, Web Audio, Vitest
and the repository's playwright-core. Use the locked dependencies on the implementation base.

**Spec** — See the design brief below. This plan stands alone without the local prototype.

## Global constraints

- Source baseline is Lanes C1–C6 at `25ca852` in PR 18. Check the actual integrated base before coding.
  Keep PRs 18 and 20 unchanged. The local prerequisite applies only the skipped-row guard and its tests.
- Before freeze, verify one integration base contains Lanes and the skipped-row protection in
  PR 20 at `c50c5aa` or an equivalent fix. On that base run
  `npx vitest run tests/jobs/queue.test.ts -t "keeps another playlist partial"`.
  Require two executed, passing cases (direct and group). Missing or skipped tests fail this check.
  Reuse an unclaimed skipped name in a later playlist. Cancelling the original must leave the new
  partial untouched. Handle missing queue protection in the separate queue workstream.
- Never edit this plan after commit. Use a separate amendment for later changes.
- C3 shell exception in task 2 replaces the rail layout with top controls and the Pulse summary.
  Retain keyboard, focus, inertness, localization, filters, banner priority and JobList props.
  C4 in tasks 2–4 allows compact Done and gallery heights, one shell-only scene and an explicit
  motion switch. Keep memoization, live data, row identity, visibility and reduced-motion coverage.
  C6 in task 3 makes file toasts local even on URL reuse. Preserve session bounds, acceptance,
  group fallback, toast timing, cancellation suppression and a single receive pipeline.
- Paths below prefixed with R mean `src/renderer/src/`. T means `tests/renderer/`.
  Existing filenames are edits. New modules and tests are marked new.
- Use English and Arabic strings in R`strings.ts` and R`strings.ar.ts` together in each task.
  Use تنزيل and Western digits. No status by color alone, visible focus, text contrast at least 4.5:1,
  meaningful control boundaries at least 3:1. Preserve forced-colors usability.
- No change to job states, retries, tool arguments, IPC, preload, server, extension, CSP or stored data.
  No new dependency, remote asset provider, telemetry or personal data in examples.
- Review the proposed exceptions to the old shell layout, gallery row heights and a single decorative
  canvas loop. Keep existing source-level guard coverage by replacing only superseded assertions
  with stronger tests of the intended behavior. Preserve the existing reduced-motion rule.
- The offline checks below use fake snapshots and simulated window.fetchly calls. They cannot authorize
  networked or real-tool runs. Each code commit needs all repository gates.

## Parallel execution after approval and the safety gate

One integrator owns App, ViewControls, shared contexts, strings, CSS, source checks and fixture
registration. After task 1 defines command events, work on the Pulse shell, pure scene math and cue
policy can proceed independently. Start Atlas once the shared row contract lands. Integrate in task
order. Each lane runs focused tests and mutation checks. Serialize full runs under the shared lock.

Register interactions, pulse, gallery, motion and audio in tasks 1 through 5 respectively.
During development use only delivered named cases. An unknown case exits nonzero. Release
`--case all` requires all five by name and fails on missing or skipped cases. Preserve JobList props
in `shellSources.test.ts`, probe ordering in `handoffRemount.test.ts` and flash behavior in
`rowSources.test.ts`. Record each replacement layout assertion alongside the superseded one.
Keep Settings, job name and action selectors used by e2e/real.


## Review focus

| Scenario | Observable requirement | Task |
|---|---|---|
| Paste B while probe A is outstanding, including an IPC rejection | B survives, stale errors stay off B, busy state clears | 1 |
| Done filter shows one of four playlist members | Confirm lists affected hidden members, Back sends zero actions | 1 |
| Toggle view during progress, then pause by keyboard | One command, stable row identity and a usable next focus | 2–3 |
| 200 jobs, mixed scripts, unavailable images and unknown sizes | No new URL source, missing extensions or false completion | 3 |
| OS motion change, lost canvas, hidden window, repeated completion | Static readable fallback, no orphan loop or duplicate sound | 4–5 |

## 1. Protect the interaction paths before the layout changes

Edit R`App.tsx`, R`components/UrlBar.tsx`, R`components/GroupRow.tsx`, R`components/JobRow.tsx`
and R`components/JobList.tsx`. Add R`model/queueInteraction.ts`, T`queueInteraction.test.ts`
and an offline browser fixture `e2e/ui/pulse-atlas.mjs` with synthetic jobs.
Keep existing R`handoffModel.ts`, R`rows.ts` and group cancel context authoritative.

- [ ] Test `groupImpact(members: Job[], matches: Job[], expanded: boolean)` on one snapshot.
  Return total, matched, displayed, hiddenUnfinished, cleanupCandidates, hiddenCleanupCandidates,
  skipped and completed counts. Collapsing a group hides all members. Count hidden by ID outside
  the displayed set. Unfinished covers queued, probing, downloading, merging and paused. Potential
  cleanup also includes failed members. Done and skipped are row-only on the verified integration base.
  Use group semantics independently of individual verbs. Partial cleanup is best effort.
  In Done with [done, failed, skipped, paused], expect 4 total, 1 matched, 1 displayed when expanded
  or 0 when collapsed, 1 hidden unfinished and 2 hidden cleanup candidates in both cases.
  Also collapse All to distinguish matches from displayed rows. Test failed-only and skipped-only.
- [ ] Make the offline fixture load only built local renderer assets in a temporary browser context,
  install the mock bridge before startup and reject every external request. Simulate A resolving after
  B is typed, A rejecting, A after a handoff, and A after a language remount. Confirm the current Add
  contract still holds and B remains editable. Test one submit with one probe and one end callback.
- [ ] Run `npx vitest run tests/renderer/queueInteraction.test.ts tests/renderer/handoffRace.test.ts`.
  Build and run `npm run build` followed by `node e2e/ui/pulse-atlas.mjs --case interactions`.
  Confirm failures identify the missing behavior.
- [ ] Keep an edit revision for the URL draft and the existing paste token for requests. Use finally
  around the probe await only. Release busy and call onProbeEnd(token) exactly once before handling
  the outcome or calling onProbed. Keep draft and edit revision above the language key. Suppress stale
  errors and clear only the unchanged draft after onProbed accepts the result.
  Preserve the current arbitration for opening a dialog. Translate rejections without exposing raw errors.
- [ ] Present playlist scope even when collapsed. Mention hidden unfinished count, row removal,
  finished files kept and possible partial deletion including hidden failed members. Back sends zero
  commands. Confirm invokes cancelGroup once. Show a failed stop and reflect the next actual snapshot.
  Exercise both layouts in EN and AR.
  Preserve keyboard-accessible complete error details. Use aria-describedby for isolated names,
  keeping the exact accessible action names. Verify descriptions in Narrator.
  Show eligible and interrupted counts for group resume. Disable when all paused members are
  interrupted. Keep individual recovery and test both mixed and fully blocked groups.
  Wrap job, group and open calls in one error boundary for commands. Test rejected promises
  separately from structured failures. Keep cancellation marks balanced, drop pending focus and
  sound intents and show a translated notice with no raw exception. Emit command identity,
  subject IDs and verb at dispatch and the matching result at settlement for task 5.
- [ ] Implement a focus intent using job ID, action and visible order. On a user-triggered state change,
  focus the replacement action, next row, preceding row or Show all for an empty filter. If the queue
  is empty, focus the URL input. Test the last job and last playlist. Never steal focus from
  the URL input, a dialog or a newer user action. Verify blocked stop and failed retry leave actions usable.
  Restore displaced focus on automatic transitions too. Test Pause disappearing at merge and a job
  leaving Downloading. Prefer Open Folder or a safe row target over a destructive control.
- [ ] Rerun both checks green in EN and AR. Include T`handoffRemount.test.ts`, T`dialogFocus.test.ts`
  and T`strings.test.ts`. Run release gates and commit the interaction fixes separately.

## 2. Make Pulse the default shell

Edit R`App.tsx`, R`frame.ts`, R`components/Rail.tsx`, R`components/SummaryStrip.tsx`,
R`styles.css`, R`format.ts` and R`components/JobRow.tsx`. Add R`model/presentation.ts`,
R`components/ViewControls.tsx` and T`presentation.test.ts`.

- [ ] Test `type View = 'pulse' | 'atlas'` and `type Presentation = { view: View, motion: boolean, sound: boolean }`.
  Default to Pulse, allow motion only if OS permits, sound off. Keep state in App above the language key.
  Do not enable the Atlas button until task 3. View changes leave the active filter intact.
- [ ] Run `npx vitest run tests/renderer/presentation.test.ts tests/renderer/strip.test.ts tests/renderer/shellSources.test.ts`
  and confirm the missing shell behavior. Add a Pulse fixture case with queued, probing, stalled,
  downloading, merging, paused, failed, skipped and done rows.
- [ ] Build the top controls, URL entry, filters, live totals and compact queue. Preserve Settings,
  browser handoff, banners, toast pause behavior, Ctrl+L, modal inertness and Show all focus.
  Keep the existing logo, theme selection and language control. Keep global pause and resume in the tray.
- [ ] Render `stripFigures(summary(snapshot.jobs))` with global scope, stable figure widths and existing
  unknown and estimated semantics. Reuse laneModel and laneView. Suppress duplicate percentages only
  when that percentage is visible in the lane. Keep current phase, warnings and available metadata.
- [ ] Compact only the Done filter by removing empty lane space. Measure actual content height for each
  language and update contain-intrinsic-size accordingly. Keep All steady when a transfer finishes.
  Preserve file extension visibility and expose the full filename to keyboard users.
  Confirm deletion using the isolated directory and actual fileName. Test matching names across
  directories. If done media lacks fileName, keep Remove and Open Folder, suppress Open, double-click
  and Delete file. Test in both languages. Test identical titles with different suffixes
  and extensions. For an incomplete group cap the rounded percentage at 99 in text and aria-valuenow.
  Test 199/200, 200/200 and an all-skipped group (0%).
- [ ] Run the same specs and `node e2e/ui/pulse-atlas.mjs --case pulse` after building. Compare
  `tests/renderer/columns.test.ts`, `tests/renderer/rowSources.test.ts`, palette and contrast checks.
  Verify 706 px Arabic and 1150 px English at minimum. Run release gates and commit Pulse.

## 3. Add Atlas using the same jobs and actions

Edit R`App.tsx`, R`components/ViewControls.tsx`, R`components/JobList.tsx`,
R`components/GroupRow.tsx`, R`components/JobRow.tsx`, R`rows.ts` and R`styles.css`.
Reuse R`components/Thumb.tsx` and R`model/thumbnail.ts`. Add T`gallery.test.ts`.
Edit R`model/thumbTile.ts` and T`thumbTile.test.ts`. Resolve file toasts to a local icon before URL
lookup. Replace the old C6 same-URL expectation and check both gallery and toast with the original
media row gone and its URL still in the session map.

- [ ] Test stable job order and group membership at 0, 1, 2, 3 and 200 jobs, including odd final rows,
  collapsed groups, filtering, a changed thumbnail with unchanged job data, failed images and no image.
  Test that view switching cannot call probe, add, job, group or any file action.
- [ ] Run `npx vitest run tests/renderer/gallery.test.ts tests/renderer/rows.test.ts tests/renderer/thumbnail.test.ts`
  and the browser case `--case gallery`. Observe the missing layout and identity behavior.
- [ ] Keep the existing `listItems(snapshot, filter)` pass. Use CSS grid and stable keys with distinct
  job and group namespaces. Make playlist headers span the gallery. Never mount two action trees.
  Keep every current command available in both layouts including Open Folder and Remove with File.
  Double-clicks on controls and descendants never trigger the row shortcut. Double-clicking Open
  Folder must not call openFile. The completed row body opens once.
- [ ] Resolve `thumbFor(thumbs.current, job)` only for ungrouped media. Always render a local type
  tile for direct files and playlist entries, including same-URL matches. Test zero image requests
  from those tiles. Use a dedicated context to keep JobList props intact. Refresh its immutable
  snapshot on change and eviction. Resolve a primitive source for each row and include the source in
  sameRowProps. Preserve Thumb as the only remote image element with lazy loading and no referrer.
  Fetchly adds no disk cache. Chromium's existing HTTP cache may retain responses.
- [ ] Restore scroll by visible anchor ID and offset after layout. Keep keyboard focus on the switch
  when activated there. Preserve collapse and selected filter. Recheck a job moving out of the filter.
- [ ] Rerun green, including T`rowEqual.test.ts`, T`listModels.test.ts` and T`thumbTile.test.ts`.
  Test 20 toggles on a 200-job queue. Verify one handler per click and one DOM entry per visible item.
  Run release gates and commit the gallery.

## 4. Add one adaptive 3D scene and restrained transitions

Add R`model/scene.ts`, R`components/TransferScene.tsx`, R`scenePainter.ts`, T`scene.test.ts`.
Edit R`components/SummaryStrip.tsx`, R`App.tsx`, R`components/ViewControls.tsx` and R`styles.css`.
Also edit R`components/JobRow.tsx`, R`model/flash.ts`, T`flash.test.ts` and T`rowSources.test.ts`.

- [ ] Pass `effectiveReduced = osReduced || !presentation.motion` through a context to memoized rows
  and apply it to state changes, visibility, DOM styling and the scene. Explicitly clear playing and
  held flashes on app motion-off without waiting for animationend. Suppress new holds while the user
  has disabled motion. Pass appMotionEnabled separately and test equal effective values with
  different sources of reduction. Keep Lanes OS-only late-return behavior when app motion remains enabled.
  Test disabling before completion, mid-flash, while hidden and during view change. Require idle state,
  no overlay or dangling listeners, and no replay after enabling motion again.
- [ ] Specify `sceneMode(input): 'off' | 'static' | 'animate'` from page visibility, window focus,
  viewport intersection, modal state, OS preference, user motion toggle, context availability and speed.
  Use a fake clock and frame scheduler. Test NaN, negative, extreme and zero speed, repeated mount,
  rapid resize, hiding during animation and unmount with an outstanding callback.
- [ ] Run `npx vitest run tests/renderer/scene.test.ts tests/renderer/flash.test.ts tests/renderer/laneView.test.ts`.
  Confirm the lifecycle tests fail before implementing the scheduler.
- [ ] Feed only view, normalized speed, theme and motion state to the canvas. Project a sampled surface
  for Pulse and depth-sort the faces of four layers for Atlas. Use a bounded pointer tilt and a stationary
  keyboard experience. Smooth speed changes without changing the displayed numbers. Keep geometry
  separate from translated text, with an aria-hidden noninteractive canvas.
- [ ] Maintain at most one pending frame and no frame callbacks while static or hidden. Store time
  and geometry in refs. Clamp elapsed time after backgrounding. Dispose listeners, observers and frames
  on unmount. Avoid React renders on animation ticks. Cap drawing at 30 fps and DPR at 2.
  Reduce line density when over budget. If drawing fails, leave CSS and text in place.
- [ ] Keep row motion within Lanes rules. Use a short transform or opacity reveal for view changes.
  Respect OS and application motion stops across the scene, rows, transitions and flash.
- [ ] Rerun green and use `node e2e/ui/pulse-atlas.mjs --case motion` after build. Record a 30-second
  trace with 200 rows and four progress updates per second. Target p95 scene draw under 8 ms on the
  reference machine. Compare with motion off, record hardware class without personal identifiers,
  and fall back to a static scene if the reduced sampling budget still fails. Run gates and commit.

## 5. Add opt-in sound without duplicate completion cues

Add R`model/sound.ts`, R`soundPlayer.ts`, T`sound.test.ts`. Edit R`App.tsx`,
R`components/ViewControls.tsx` and the shared action path from task 1.

- [ ] Test a pure cue policy with an injected clock and audio sink. Cover muted startup, gesture
  unlock failure, duplicate snapshot, language remount, hidden finish, cancelled group, partial failure,
  blocked pause, a burst of 20 completions, muted during playback and teardown.
- [ ] Run `npx vitest run tests/renderer/sound.test.ts tests/renderer/finished.test.ts tests/renderer/lateToasts.test.ts`
  and confirm missing policy behavior.
- [ ] Use the existing receiveStep result once in App.receive before updating the previous snapshot.
  Preserve all toasts. For a lone job require a successful finish event. For a group require both an
  unsuppressed group event with zero failed members and a member of the same group changing from
  non-done to done by ID across the two snapshots. Pre-existing skipped members are allowed.
  Verify [done, paused] → [done] (toast only), [done, downloading] → [done, skipped] (silent),
  [skipped, downloading] → [skipped, done] (one chime) and duplicate snapshots (silent).
- [ ] Require visible and focused at receipt, after async unlock and immediately before playback.
  Drop cues on blur, hide, mute or teardown. Invalidate stale resume promises and pending 500 ms
  bursts using a generation counter. Regaining focus cannot replay old cues. Test blur while visible,
  during resume and just before playback. Never sound a held toast on return.
  For pause and resume require an accepted local command and the corresponding observed transition,
  in either order. Check by ID. Pause requires a new paused state. Resume from paused accepts
  queued, probing or downloading, never failed, unchanged or interrupted. Test both arrival orders,
  immediate start failure and mixed groups. Play at most once per command. Commit snapshot and
  toast state before playing. Test a throwing or rejecting sink and one visual finish without replay.
  Expire on rejection, supersession, removal or timeout. Existing native notifications
  are independent. Test OS sound on and off separately in an authorized Windows run.
- [ ] Initialize one AudioContext on explicit enable. Use short generated tones with attack and decay,
  a low master gain and no external files. Mute cancels pending cues and stops active nodes. On rejected
  resume or missing API, remain silent and offer a translated retry. Always keep visual status usable.
- [ ] Run the tests green and `node e2e/ui/pulse-atlas.mjs --case audio` after build. Verify silence
  when muted, a nonzero bounded OfflineAudioContext output when enabled and no duplicated playback
  after view switches. Check perceived volume on an authorized Windows app run. Run gates and commit.

## Release checks and rollback

- [ ] Run `npm run typecheck`, `npm run lint`, `npx vitest run tests/renderer`, `npm run build`
  and `npm run build:ext`. Run the proposed offline harness with `node e2e/ui/pulse-atlas.mjs --case all`.
  Its case commands become available during task 1. They are acceptance targets, not existing results.
- [ ] Exclusively create the shared suite lock in the main clone's parent using the AGENTS.md procedure,
  wait if occupied, run `npx vitest run --maxWorkers=2` and release only the lock acquired by this run.
- [ ] Record screenshots and tab order for both layouts × EN/AR × light/dark × 706/960/1150 px.
  Exercise 125% and 150% scaling, minimum window height, forced colors, keyboard-only use and Narrator.
  At 720 × 480 outer size, shrink decoration first. When the header leaves less than one usable row,
  allow the entire frame to scroll and disable sticky headers. Keep the focused control fully visible
  above any toast. Test Tab and Shift+Tab in Arabic with stacked banners and a toast.
  Use an approved locked real-app run for system behavior. Keep synthetic evidence clearly labeled.
- [ ] Update the Lanes coverage in `docs/manual-checklist-phase2.md` and README after verification. Request an
  independent scoped review. Record non-blocking findings in TODO.md and stop on blockers.
- [ ] Rollback goes in reverse order by reverting the relevant feature commits on a feature branch.
  Sound and scene can be disabled independently. Revert the gallery to retain Pulse. Revert Pulse
  to return to Lanes. The interaction fixes stand alone. No data migration or cleanup is needed.

## Design brief

### Direction

Pulse is the primary download view. Atlas is an optional Gallery View of exactly the same queue.
The owner selected both directions, interactive motion, 3D and sound. Preferences below are session defaults.
Use the local offline prototype if available to compare layouts. Its data, titles,
generated artwork and timers are illustrative. Never ship its script or its simulated download logic.

Design against Lanes C1–C6 in PR 18 at `25ca852`. Recheck the queue guard on any new
integration base. The other changes in PR 20 at `c50c5aa` are outside UI scope.
Record any intentional supersession of the Lanes shell, rows and motion contracts in a new plan.

### One queue with two layouts

| Aspect | Pulse | Atlas |
|---|---|---|
| Main use | Follow active transfers and act quickly | Find a download by its picture or file type |
| Summary | Wide waveform behind an isolated block of global figures | Small 3D stack above the figures in a side panel |
| Queue | Aligned rows, compact completed filter | Responsive gallery with one full-width header per playlist |
| Progress | Native stream and segment lanes | The same lanes inside each tile |
| Narrow window | Compress summary before shrinking names or actions | Move summary above a two-column or single-column grid |

```text
Pulse                                  Atlas
brand   [Pulse | Atlas]   controls     brand   [Pulse | Atlas]    controls
speed + totals      wave field         stack   paste link             Add
paste link                     Add     totals  filters
filters                                ----    tile     tile     tile
file   status   lanes    actions               playlist and action scope
playlist and action scope                      tile     tile     tile
```

Both layouts follow the existing light, dark and system theme. Mirror inline positions in Arabic.
Keep the Fetchly logo, bundled typefaces and existing language settings. The prototype palette
suggests midnight #0E1019, panel #191C2B, aqua #82DEDD, paper #F3F5FA, ink #172444 and blue #2449BA.
Map these onto existing tokens after contrast tests. Main text remains readable with motion disabled,
high contrast enabled and decorative graphics removed.

At 1150 px, target three cards when their content fits. At 706 px, use two when possible. Start with
a minimum tile width of 252 CSS px and a 16 px gap. Use available container width after padding.
At short heights, especially the 720 × 480 minimum outer window, condense decoration first.
Keep the input, alerts, filters and first actionable row reachable. No horizontal page scrolling.
Menu actions need accessible names, visible focus and keyboard access at every size.

### Interaction rules

- Start in Pulse. Changing view keeps the URL draft, selected filter, open playlists, current operation
  and active dialogs. Preserve the first visible job by ID and restore its relative position after reflow.
  Keep controls inert behind modals. View changes never send queue commands.
- Preserve the existing paste and browser handoff arbitration. A late probe cannot erase a newer edit.
  Submitting in the real app still opens Add to confirm quality, selection, destination and subtitles.
- Label global totals when filtered. Display the current stream name once known, plus real warnings.
  Show the same percentage once. Preserve unknown size, estimated figures, per-stream resets,
  merging and segment counts. The preview's longest-download formula does not match the app's ETA.
- Distinguish matched, displayed and total counts. Collapsed groups display zero rows. Report
  completion and skipped items separately. Reserve 100% for a complete nonempty group.
  All group controls describe whole-playlist scope. Confirmation explains hidden items affected,
  possible partial cleanup including failed jobs, and retention of finished files. Verify that the
  integration base protects skipped rows before freeze. Show the actual filename in delete confirmation.
- Show the full filename and translated recovery instructions on keyboard demand. Isolate bidirectional
  filenames and keep extensions and numbers legible. Return focus to the corresponding action after
  pause or retry, or to the nearest remaining row, then Show all for an empty filter or the URL field
  for an empty queue. Double-clicking a control must never invoke the row shortcut.
- Use accepted session thumbnails through Thumb only for ungrouped media. Use local tiles for direct
  files, playlist members and missing or failed images. Fetchly adds no disk cache or media reads.
  Chromium may use its existing HTTP cache.
- Use the existing Settings and language controls. Demo-only reset and language shortcuts stay in
  the prototype. The tray has Pause all and Resume all, while the renderer API has only job and group
  verbs. Keep the tray actions for v1. A window-wide button needs a separately reviewed IPC contract.

### Motion and audio

One decorative scene per window. Pulse projects sampled wave lines in perspective. Atlas projects
four beveled layers with a downward arrow. Tie amplitude to sanitized actual speed and pointer tilt
to the local scene. Zero speed settles to a still image. The graphic communicates activity without
pretending to be a measured history or a progress percentage. Keep text on a solid quiet area.

Use a single Canvas 2D projection with depth and occlusion. No external renderer library or assets.
Target at most 30 drawn frames per second, cap device pixel ratio at 2 and adapt sampling to cost.
A static composition remains when reduced motion is on. Stop scheduling frames when hidden,
in the background, covered by a modal, offscreen or idle. On context failure, keep the figures.
For DOM changes, use short transform or opacity effects. Preserve the Lanes flash and visibility rules.

Sound starts muted. Enable only after a user gesture. Generate short low-gain tones with Web Audio,
with separate cues for confirmed pause, resume and successful completion. Foreground only.
Coalesce bursts and avoid replaying hidden completions. Keep alerts and status text independent of sound.
No sound on startup, navigation, language or layout switches, cancellation or failed actions.
Require focus and visibility at receipt and playback. A group chime requires a fresh transition to
done for a member and zero failures. Earlier skipped items are allowed. Dropping a member alone is
silent. App mute covers Web Audio only. Windows notifications remain independent.
Turning motion off clears held and playing flashes. Re-enabling it never replays those effects.

Use window-session preferences for v1. Pulse is restored and sound is muted on a fresh start.
Persisting choices would need a separate decision about settings migration and rollback.
