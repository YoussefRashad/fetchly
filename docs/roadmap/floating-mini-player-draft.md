# Floating Mini Player Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Follow one download while using another app, pause or resume it safely and return to the same place in the queue.

**Architecture:** Reuse Fetchly's current window and compact/expanded Dock modes. Keep one selected job ID in React and derive every displayed value and permitted command from the latest queue snapshot. The existing native Dock controller owns sizing, topmost behavior and recovery.

**Tech Stack:** Electron, React, TypeScript, Vitest and the repository's offline Playwright harness. No additional dependency.

**Spec:** [Roadmap, Floating Mini Player](README.md) and [Fetchly Dock](fetchly-dock.md). This is a proposed interaction contract for design review. The feature has no release assignment.

## First experience

From a transfer’s **More actions** menu in Pulse or Atlas choose **Follow in Dock**. The selected download stays visible even when newer downloads jump ahead of it. The compact view shows the transfer state, its own speed, current stream progress when known, and one legal action. Expand to confirm the file name or stop following. **Open Fetchly** restores the queue. The ordinary Dock entry continues to show aggregate speed.

| Surface | Proposed arrangement |
| --- | --- |
| Compact, 320 × 94 DIP | Two text lines in the existing meter area. Line one shows **Following** with the state. Line two shows speed and percent or a short stream label. Reserve the trailing edge for Pause/Resume, Expand and Open. Keep the drag handle above the controls. Keep a subdued wave below the meter. |
| Expanded, 424 × 416 DIP | Replace the three-row list with a single detailed transfer, its track, stream label, scheduler wait time where applicable and **Stop following**. Keep the global speed limit explicitly labelled for all downloads, the existing confirmation, **Keep expanded**, and **Open Fetchly**. |
| Finished or failed | Keep the selected transfer's final state until the user leaves or stops following. Completed files open through the existing full-view file actions. Failures offer return to Fetchly for detail and retry. |
| Removed or unavailable | Show a neutral **Transfer unavailable** message with no job action. Allow **Stop following** and **Open Fetchly**. Never substitute another transfer on the same button. |

**Assumptions to review.** One followed transfer at a time. Returning to full view, including a tray restore, ends following. A browser offer or link drop uses the existing full-view review path. The existing **Keep expanded** switch controls collapse only. The user can follow individual playlist entries. Whole playlists have no Follow action.

**Deferred.** Local audio/video playback, a second window, picture-in-picture, separate volume control, clipping controls, autoplay, partial-file reads, remote media, DRM, automatic selection, persisted pins and cross-restart history. Video Clipping can ship independently. A future playback proposal would need its own completed-file authorization and lifetime review. This plan grants no file access.

## Global Constraints

- Keep the current Dock bounds, mode revisions, queue subscription, scheduler, completion events, tray, handoff policy, speed cap behavior and settings owner. No new preload method, IPC channel, main-process command, origin permission or persistence field.
- Keep URLs, paths, thumbnails and job titles out of compact mode, including accessible names and tooltips. In expanded mode reuse safe display names, falling back to a localized transfer label for paths or URL-like titles. Never display the source URL or raw failure details.
- Use English and Arabic strings in `src/renderer/src/dockStrings.ts`, already included by the locale tables. Arabic uses تنزيل and Western digits. Use logical layout directions, isolated LTR numbers and bidirectional isolation for names. Respect motion and sound preferences, high contrast and keyboard navigation.
- No automatic transfer command, new sound source, command replay or new destructive action. Keep ordinary Open, Show in folder, Retry, Cancel, Remove and Delete confirmation paths intact.

## Review Focus

1. A fourth transfer stays selected through queue reordering, filters, playlist collapse and unrelated completions.
2. A paused transfer marked interrupted cannot resume. A scheduler hold never starts a transfer early.
3. Losing a resize reply or opening a browser offer never leaves a stale Follow control or replaces the pending dialog.
4. A disappearing or finishing transfer never directs a second click or keyboard event to another job.
5. A long Arabic filename, unknown size or video-to-audio transition remains intelligible without exposing private data or claiming a whole-file percentage.

## Task 1 — Derive one transfer independently of the three Dock rows

**Files:** Create `src/renderer/src/model/followTransfer.ts` and `tests/renderer/followTransfer.test.ts`. Consume `Job`, `Snapshot`, `JobLive` and `JobState` from `src/shared/types.ts`, `streamFraction` from `src/shared/progress.ts`, and `allowedVerbs` from `src/renderer/src/format.ts`.

**Interfaces:** Export `canFollow(job: Job): boolean` and `followTransfer(snapshot: Snapshot, id: string): FollowView`. Use a discriminated result of `{ kind: 'missing' }` or `{ kind: 'selected', id: string, state: JobState, interrupted: boolean, speed: number | null, percent: number | null, stream: JobLive['stream'], verb: 'pause' | 'resume' | null }`. Keep names out of this model.

- [ ] **Red.** Add these cases using `makeJob` and `makeLive` from `tests/helpers.ts`. Exercise all eight states and a missing ID.

```ts
const a = makeJob({ id: 'a', state: 'downloading', speed: 4000 });
const b = makeJob({ id: 'b', kind: 'media', state: 'downloading', speed: 512, bytesDone: 55, bytesTotal: 100 });
const view = (jobs: Job[]) => followTransfer({ jobs, groups: [], live: { b: makeLive({ stream: 'video' }) } }, 'b');
expect(view([a, b])).toMatchObject({ id: 'b', speed: 512, percent: 55, stream: 'video', verb: 'pause' });
expect(view([b, a])).toEqual(view([a, b]));
expect(view([a])).toEqual({ kind: 'missing' });
expect(view([{ ...b, state: 'paused', interrupted: true }])).toMatchObject({ verb: null, speed: null });
expect(view([{ ...b, bytesTotal: null }])).toMatchObject({ percent: null });
```

- [ ] Run `npx vitest run tests/renderer/followTransfer.test.ts`. Expect the initial missing-module failure.
- [ ] **Green.** Resolve directly from `snapshot.jobs` by ID before filtering. Allow new selections for queued, probing, downloading, paused and merging only. Preserve an existing selection through done or failed. Treat skipped or missing as unavailable. A table checked with `satisfies Record<JobState, boolean>` pins eligibility.
- [ ] Match existing Dock command rules via `canRun` in `model/dock.ts`. Queued and merging show status only. Interrupted pauses have no Resume. Suppress stale speed outside downloading. Show floored `streamFraction * 100` only for known downloading or paused data. Hide the percent during interrupted checks. Label video, audio, muxed or unknown media parts explicitly. Show a final done state without reusing the last stream’s fraction. Add tests for a fourth job, the stream transition, a completed sibling and scheduled queue holds.
- [ ] Run `npx vitest run tests/renderer/followTransfer.test.ts tests/renderer/dock.test.ts`. Expect both suites green with the unselected three-row order and aggregate counts unchanged.

## Task 2 — Enter from the queue and restore focus safely

**Files:** Modify `src/renderer/src/App.tsx`, `src/renderer/src/useDockWindow.ts`, `src/renderer/src/components/JobRow.tsx`, `src/renderer/src/components/FileMenu.tsx`, `src/renderer/src/components/FetchlyDock.tsx`, `src/renderer/src/dockStrings.ts`, `src/renderer/src/dock.css`, `e2e/ui/file-menu.mjs` and `e2e/ui/dock.mjs`. Create `src/renderer/src/components/followContext.ts`.

**Interfaces:** `FollowContext` carries `((id: string, opener: HTMLButtonElement) => void) | null`. App owns `followedId: string | null`. Extend the existing hook's move function to `move(to: DockMode, opener?: HTMLElement): Promise<boolean>` for focus return. Dock receives `followedId` and `onStopFollowing(): void`.

- [ ] **Red.** Add keyboard and pointer cases with the existing synthetic bridge in both languages. From a paused playlist item outside the first three rows, open More via Shift+F10 and activate `[data-menu-action="follow"]`. Assert `await page.locator('.fd-shell[data-following=true]').count()` equals 1 and `await page.evaluate(() => window.fixture.commands.length)` equals 0. Verify the item is absent for done, failed and skipped jobs. Preserve menu order for existing actions, cancellation confirmation and double-click Open.
- [ ] Run `npm run build`, then `node e2e/ui/pulse-atlas.mjs --case file-menu` under the lock. Expect the new menu-item lookup to fail.
- [ ] **Green.** Provide the context around the job list so grouped rows and both views share one callback. Reuse the current menu's focus and availability checks. Insert `{ id: 'follow', label: S.dock.follow, run: ... }` after Open folder and use the existing `open` icon. Read the latest snapshot when invoked. Set the context to null under the same conditions as the disabled toolbar Dock action. Interrupt pending inspection through the existing App path.
- [ ] Record the intended ID before requesting compact mode, with a synchronous single-flight guard and a generation invalidated by stop, forced restore or a new entry. Reconcile a lost reply through the hook's authoritative Dock revision. Discard the request on failure. Clear selection on a confirmed return to full or ordinary entry. Explicitly handle an item removed during resize using Task 1’s missing state. Keep the existing viewport anchor and use the original More button for focus return when connected and enabled. Preserve the Dock toolbar and queue heading fallbacks. Never steal focus from a newly opened dialog.
- [ ] Render the selected status in the existing meter and expanded list using Task 1. Derive the wave from the selected speed, keep total cap and scheduler indicators separate, and let **Stop following** return to aggregate Dock without resizing. Keep unrelated completion flashes out of this selected view while preserving the global toast, sound and queue event owners. Announce state changes once, never each progress tick.
- [ ] Run the rebuilt `file-menu` and `dock` cases. Assert unchanged scroll, view and filter on return, no focus loss on a removed opener, and safe recovery from rejected transitions, duplicate activations, a pending browser offer and tray Open. Verify hover, Escape and the keep-expanded toggle remain independent.

## Task 3 — Control the selected job and verify the release boundary

**Files:** Modify `src/renderer/src/components/FetchlyDock.tsx`, `src/renderer/src/dock.css`, `src/renderer/src/dockStrings.ts`, `e2e/ui/dock.mjs` and `docs/manual-checklist-smart-paste-dock.md`. Reuse the existing `run(id, verb)` handler, `canRun`, `runQueueCommand` and `window.fetchly.job`.

- [ ] **Red.** Add a synthetic four-transfer case. Activate Pause twice before the IPC result resolves, reorder jobs, then remove the target. Assert exactly one command for the original ID, zero commands for its replacement and visible Unavailable text. Repeat for rejected commands, interrupted pause, a scheduled wait, a command error across full restore and a transition to merging while focused. Run the rebuilt Dock case and confirm the selected action is initially missing.
- [ ] **Green.** Render a single selected action in the header for compact and expanded views. Bind the command to the rendered ID and verb, recheck against the latest snapshot on activation, and reuse the synchronous pending guard and existing error channel. Ignore the second pointer click of a double-click and key-repeat activations even after a fast reply swaps Pause for Resume. Test both with an immediate resolved command and state update. Preserve the native drag area and at least a 36 × 36 DIP button target. When the action disappears, move focus to Expand or Collapse only if the user had focus inside Dock. Keep Open Fetchly available. Never issue a command when selecting, expanding, collapsing, stopping follow or returning to the queue.
- [ ] **Layout.** At both approved sizes and in both languages, test long mixed-direction titles, a URL-shaped title, unknown sizes, large speed values, scheduler labels, reduced motion and keyboard focus. Assert visible controls fit without overlap, the compact DOM and accessibility tree contain no title or path, and global cap confirmation still suspends collapse. Repeat on Pulse and Atlas. Use the existing inline-end layout and distinct state text when a percentage cannot fit.
- [ ] **Verification.** Run the gates below. In approved real Electron checks on a temporary profile, follow a local download, verify its speed is distinct from the queue total, pause, resume, complete, return and open from the original row. Exercise tray restore, close, restart, high DPI and display removal. Record hardware or screen-reader checks that could not run separately. A synthetic pass cannot certify those checks.

## Gates, review and rollback

Before implementing, request design critique of compact versus expanded controls, privacy, keyboard navigation and the two independent pin behaviors. Freeze only an approved plan in a new file. This draft makes no code or release change.

At each task boundary, review the scoped changes. Before any authorized commit run the touched specs and all repository gates. The shared lock must cover the full suite and UI and real-app runs, one at a time. Follow [AGENTS.md](../../AGENTS.md#commands) and release only the lock created by that run. Keep local profiles and personal paths out of commits.

```powershell
npx vitest run tests/renderer/followTransfer.test.ts tests/renderer/dock.test.ts tests/renderer/queueCommand.test.ts tests/dockWindow.test.ts tests/dockIpc.test.ts tests/renderer/strings.test.ts
npm run typecheck
npm run lint
npm run build
npm run build:ext
npm run build:ext:store
```

Run the following serially under the exclusive lock. Require zero failures, including the new tests in the existing cases.

```powershell
node e2e/ui/pulse-atlas.mjs --case file-menu
node e2e/ui/pulse-atlas.mjs --case dock
node e2e/ui/pulse-atlas.mjs --case all
npx vitest run --maxWorkers=2
```

**Rollback.** Remove the Follow menu entry, clear the in-memory selection and restore the ordinary Dock header and rows. Keep the existing queue, speed controls, file actions and native window controller. No downloaded file, settings schema or job record changes are required.
