# Video Clipping Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Select a range in a finished local video, inspect both ends and save a separate MP4 beside the original.

**Architecture:** The main process owns a single temporary editing session, validates the job and file, runs the installed FFmpeg and publishes a verified copy. Pulse and Atlas use the same editor. Floating Mini Player can ship independently.

**Tech Stack:** Electron 45, TypeScript, React 19, Node filesystem and child process APIs, installed FFmpeg, Vitest and the existing Playwright harness.

**Spec:** [Product backlog, Video Clipping](README.md) and the proposed experience below. Draft for design review, 2026-12-21. No freeze or implementation authorization.

## Proposed experience

1. In a completed MP4 row, tile or individual playlist entry choose **More → Create clip**. Show the filename, a cancellable preparation state and the temporary space required. Leave the source selected when the editor closes.
2. Display first and last selected frames over one horizontal timeline. Drag either boundary or enter start and end as `HH:MM:SS.mmm`. Arrow keys move 100 ms, Page Up and Page Down move one second. Show the selected duration immediately, including while the frame previews update. Start with the first 30 seconds or the whole video if shorter.
3. Show **Save clip** and the proposed sibling name, for example `رحلة - clip 00-01-15.250–00-01-23.750.mp4`. Explain that video and audio are re-encoded and the original remains intact. Cancel before publication leaves the original alone. A successful export shows the actual name and **Show in folder**. Leave the row's Open action bound to the original.

**Proposed first-release limits.** Local fixed NTFS drives, one unprotected MP4 video with optional audio, at most 1080p SDR, input up to 2 GiB, a selection of 1 to 300 seconds and output up to 512 MiB. Confirm the limits, adjacent destination and still-frame preview in design review. No URL ingestion, additional binary download, browser extension changes, full playback, audio-only export, batch processing, preset persistence or new queue states. Do not bypass content protection. No schedule change or network access for a local export.

## Global constraints

- Keep renderer isolation, existing CSP, log policy and current single-instance behavior. No source URLs, headers, tool diagnostics, cookies, raw paths or command fragments in the new API. Return fixed error codes translated in English and Arabic, with Western digits and تنزيل for download.
- Retain existing job, settings and pairing schemas. Export is an explicit local action with no automatic retry. A closed or crashed renderer cannot leave a background export running indefinitely.
- Run tests on generated fixtures only. Hold the exclusive shared lock described in [AGENTS.md](../../AGENTS.md#commands) for full Vitest and each actual browser, FFmpeg or app run. Never take over another run's lock. Keep native checks separate from mocks.

## Review focus

| Case | Expected result | Task |
| --- | --- | --- |
| A completed row now points at a replaced or missing file | Refuse before opening or publishing | 1, 3 |
| A preview arrives after a newer drag or modal dismissal | Drop the stale image and discard its work | 2, 5 |
| A non-keyframe cut crosses a scene change | Verify the actual first frame, duration and audio alignment | 2, 6 |
| The output name becomes occupied during export or space runs out | Preserve every prior file and every pending reservation | 3 |
| Quit, renderer reload, cancellation or a lost reply races publication | At most one complete result, no automatic replay | 3, 4 |

## Task 1 · Resolve a completed video from its job

Create `src/main/completedMedia.ts`, `src/shared/clip.ts`, `tests/completedMedia.test.ts` and `tests/clipRange.test.ts`. Reuse `src/main/ownedLeaf.ts`, `reservedDir.ts`, `fileSafety.ts`, `systemTool.ts` and `workFolder.ts`. Extract the existing `unsafeFolder` policy from `src/main/ipc.ts` into a shared main-only helper if necessary, retaining all current Add checks.

- [ ] Add failing cases. A completed `رحلة.mp4` with a stable identity succeeds. Reject absent job IDs, non-done states, missing names, disguised audio, directories, links, short aliases without an exact entry, hard-linked leaves, empty files, alternate data streams, changing identities, reserved folders, UNC and mapped drives. Assert no FFmpeg invocation on rejection.
- [ ] Run `npx vitest run tests/completedMedia.test.ts tests/clipRange.test.ts`. Expect missing contracts first.
- [ ] Define `ClipRange = { startMs: number, endMs: number }` with an exclusive end. Implement `validClipRange(value: unknown, durationMs: number): value is ClipRange`. Require exact keys, safe integers, `0 <= startMs < endMs <= durationMs` and the duration limits. Pin 999, 1000, 300000 and 300001 ms plus NaN, overflow and reversed endpoints.
- [ ] Expose a main-only service method `openCompletedVideo(jobId: string): Promise<CompletedVideo>` using the current queue snapshot. Resolve the exact regular leaf with `finishedLeaf`. Check drive type and format before reading media, using a bounded fixed script through `systemTool('powershell.exe')` with only the validated drive letter as data. Check ancestor and leaf identities, including reparse points. Compare the opened handle against the checked leaf and hold the handle until release. The returned record contains the handle, source name, directory and identity (volume, file ID, size and modification time), `revalidate(): Promise<void>` and idempotent `release(): Promise<void>`. Fail closed if identity is uncertain. A change predating first open cannot be proven against historical jobs that lack stored file IDs.
- [ ] Rerun the focused specs and `npx vitest run tests/ipc.test.ts tests/reservedDir.test.ts`. Require all green and unchanged Add behavior.

## Task 2 · Generate bounded previews and encode the range

Create `src/main/clips/ffmpeg.ts`, `src/main/clips/snapshot.ts`, `tests/clipFfmpeg.test.ts` and `tests/clipSnapshot.test.ts`. Consume Task 1. Use the existing binaries service, tool gate and `killTree`.

- [ ] Inject a fake child and filesystem. Assert argument arrays for an Arabic name containing spaces and punctuation, zero shell invocations, no network protocol, no input path from the renderer, missing encoder, invalid duration, attached artwork without video, overlarge dimensions, huge diagnostics, unexpected exit and a child that exits after cancellation.
- [ ] Run `npx vitest run tests/clipFfmpeg.test.ts tests/clipSnapshot.test.ts` and confirm red.
- [ ] Implement `snapshotVideo(video: CompletedVideo, signal: AbortSignal): Promise<ClipSnapshot>`. Stream the held handle into an exclusive random leaf in the verified app work folder. Revalidate before and after copying, compare byte counts and remove only verified owned leaves. Preflight space on both volumes with `statfs`. Budget input plus one output on the scratch volume, one output on the destination volume, plus 128 MiB headroom per volume. Sum both reservations when volumes match. Handle later disk exhaustion explicitly.
- [ ] Implement `inspect(snapshot, signal)`, `frame(snapshot, atMs, edge, signal)` and `encode(snapshot, range, signal)`. Return promises of validated media facts, RGB bytes and an owned scratch output respectively. Accept only `edge` values `start` or `end`. Use the absolute installed binary, `shell: false`, `windowsHide: true`, separate arguments, no inherited reporting settings and no stdin. Restrict input to the local MOV demuxer with `-protocol_whitelist file -f mov -enable_drefs 0 -use_absolute_path 0` before `-i`. See [FFmpeg MOV input controls](https://ffmpeg.org/ffmpeg-formats.html#mov_002fmp4_002f3gp). No playlists or external tracks.
- [ ] Probe with a one-frame decode to a null sink. Parse only bounded FFmpeg duration and stream fields from the pinned fixture format. Require one ordinary video stream, a finite duration, supported dimensions and SDR. Refuse missing or ambiguous metadata. No dependency on ffprobe. Preview the start and the last decodable frame before the exclusive end. Render fixed 320×180 letterboxed RGB24, exactly 172800 bytes per frame, onto canvas. Limit previews to one child at a time and supersede older requests.
- [ ] Re-encode with input `-ss`, accurate seeking and output `-t` in seconds with three decimal places. Use `-map 0:V:0 -map 0:a:0? -sn -dn -map_metadata -1 -map_chapters -1 -c:v libx264 -preset veryfast -crf 21 -pix_fmt yuv420p -c:a aac -b:a 160k -n -f mp4` and a fresh random scratch output. Pad odd dimensions to even. Refuse missing encoders. Do not silently switch to stream copy. See [FFmpeg seeking and size limits](https://ffmpeg.org/ffmpeg.html#Main-options).
- [ ] Stop at cancellation, a 15-second probe or frame deadline, a 15-minute export deadline, or the size cap. Bound stderr in memory and continuously drain both pipes. Use a size guard in addition to `-fs`, then verify actual size and duration because reaching a file limit can produce a shorter file with exit code zero. Wait for child closure before cleanup. Rerun both specs and require green.

## Task 3 · Verify and publish exactly one sibling

Create `src/main/clips/publish.ts` and `tests/clipPublish.test.ts`. Reuse `src/main/naming.ts`, `folderWrite.ts`, `fileSafety.ts` and `Queue.reservesPath`.

- [ ] Prove failures for a truncated but nonempty encode, an incomplete decode, a colliding Arabic name, pending queue claim, junction swap, permission denial, full disk, cancellation on both sides of publication and a foreign file substituted for a temporary leaf. Run `npx vitest run tests/clipPublish.test.ts` and expect red.
- [ ] Implement `publishClip(video, encoded, range, signal): Promise<PublishedClip>`. Require a regular nonempty MP4 within the cap. Decode the complete staged output with FFmpeg using `-xerror`, check video and expected audio presence and verify duration within 100 ms on supported fixtures. Refuse incomplete results. Copy verified bytes to an exclusively created random sibling `.part` via a held handle, verify byte count and digest against the scratch output, sync, then recheck folder and file identities. Apply the internet zone with a generic `about:internet` origin, without copying private source URLs.
- [ ] Build a length-bounded sanitized stem and time range. Use `freeName` with a 100-candidate budget, `nameConflicts`, disk listings and live queue reservations. Revalidate the source job and both identities. In one synchronous final section check cancellation, check reservations again and use same-directory `linkSync` for exclusive publication. Never overwrite via rename. Only a proven `EEXIST` with no publication may advance the suffix. The link is the commit point. Late cancellation returns the published result.
- [ ] Recheck identity before unlinking each owned staging leaf. Preserve uncertain or locked files and report cleanup pending separately, without withdrawing success. Never recursively delete a staging folder. Rerun the spec and require zero overwrites and zero duplicate publications.

## Task 4 · Keep session ownership and lifecycle in main

Create `src/main/clips/session.ts`, `tests/clipSession.test.ts` and `tests/clipIpc.test.ts`. Update `src/shared/clip.ts`, `src/shared/types.ts`, `src/shared/errors.ts`, `src/main/ipc.ts`, `src/main/index.ts` and `src/preload/index.ts`.

- [ ] Run red tests with `npx vitest run tests/clipSession.test.ts tests/clipIpc.test.ts`. Cover subframes, stale senders, unexpected fields, forged ranges and session IDs, initial preparation cancellation, double Save, lost replies, source removal, simultaneous tool maintenance, reload and quit.
- [ ] Add typed methods returning `Promise<Result<T>>`. Use a renderer-generated UUID for correlation only. Bind the session in main to the live sender frame and job before awaiting any I/O. Reject unknown methods, wrong argument counts, fields or types. Include every clip method in the current main-frame guard in `ipcHandler`.

| Method | Successful result |
| --- | --- |
| `clipPrepare(jobId, sessionId)` | `{ name, durationMs, hasAudio }` |
| `clipFrame(sessionId, atMs, edge)` | `Uint8Array` for `start` or `end` |
| `clipSave(sessionId, range)` | `{ name, durationMs }` after publication |
| `clipStatus(sessionId)` | Phase, bounded percentage if available, published name or fixed failure |
| `clipCancel(sessionId)` | Terminal phase after cleanup or committed result |
| `clipReveal(sessionId)` | `null` after verifying the saved identity and calling `showItem` |

- [ ] Allow one session with phases preparing, editing, encoding, verifying, saved, cancelled and failed. Keep its terminal receipt in memory until replaced. A lost Save reply queries status and never issues another Save. On unknown outcome direct the user to inspect the original folder. Reject removal of the active source or containing group through job and group commands while preparing or exporting. Revalidate even if a competing removal started earlier.
- [ ] An idle Close calls `clipCancel` to release the source handle and owned scratch copy. Closing a successful result leaves the exported file untouched. On a failed preparation or lost cancellation reply, inspect status before enabling another attempt. Include a quota test with one shared volume and with two separate volumes, and verify cleanup after 10 open/close cycles.
- [ ] Wrap child lifetimes in `tools.shared`. Interlock tool installation and updates with session admission in both directions because shared gate users can overlap. Abort on main-frame replacement, renderer loss and quit. Bound stop waits and retain any uncertain staging files. Do not change normal queue recovery, admission or limits. Rerun the two focused specs plus `tests/ipc.test.ts` and require green.

## Task 5 · Put the editor in Pulse and Atlas

Create `src/renderer/src/components/ClipDialog.tsx`, `src/renderer/src/model/clipEditor.ts`, `src/renderer/src/clip.css`, `tests/renderer/clipEditor.test.ts` and `e2e/ui/clip.mjs`. Update `App.tsx`, `components/JobRow.tsx`, `components/FileMenu.tsx`, `model/icons.ts`, `handoffModel.ts`, `strings.ts` and `strings.ar.ts` under `src/renderer/src/`. Register the fixture in `e2e/ui/synthetic.mjs` and the case in `e2e/ui/pulse-atlas.mjs`.

- [ ] Write failing range, localization and stale-response tests. Example selection `00:01:15.250` to `00:01:23.750` yields `00:00:08.500`. Reject crossed limits without silently shifting the other boundary. Run `npx vitest run tests/renderer/clipEditor.test.ts` and confirm red.
- [ ] Share a request context across both views as for Delete. Open only from eligible individual rows. Preserve list scroll and focus. Keep the modal clear of Settings, Add, Smart Paste, Dock transitions and deletion. Decline incoming handoffs while editing through the existing offer state machine. Ignore superseded probes.
- [ ] Implement the proposed experience with two explicitly labeled keyboard-operable ranges and editable times. Keep time increasing left to right in both locales. Mirror surrounding layout, isolate names with `bdi`, respect reduced motion and preserve 720×480 usability. Debounce frame requests by 180 ms, discard stale generations and never announce individual frames. Announce duration on committed edits and export phase changes. Disable duplicate submits synchronously. Escape closes the editor while idle and asks to stop an active export.
- [ ] Run `npx vitest run tests/renderer/clipEditor.test.ts tests/renderer/strings.test.ts`, then build and run `node e2e/ui/pulse-atlas.mjs --case clip` under the lock. Require passing English and Arabic cases at 720×480 and 1120×650, including keyboard-only selection, errors, stale frames, cancellation, lost reply, reveal, row removal and focus restoration.

## Task 6 · Prove real cuts and document limits

- [ ] Create `e2e/real/clip.mjs` using the scratch profile pattern in `e2e/real/lib.mjs`. Generate a 12-second 25 fps color and tone fixture with long GOPs, a silent video and an Arabic filename. Exercise an invalid output fixture first and verify the harness fails.
- [ ] Under the lock run `node e2e/real/clip.mjs` against the built app and installed tools. Export 1.240–8.760 seconds. Require duration 7.520 ± 0.100 seconds, first and last scene markers within one 40 ms frame, tone onset within 100 ms, audio presence preserved, no source digest change and no job creation. Repeat with a name collision, cancellation, a removed source and a suspended or full destination. Measure elapsed time and peak temporary bytes on each volume. Block release on overwrite, corruption, unsupported silent fallback or a failed precision threshold.
- [ ] Update `docs/integrations/yt-dlp.md` to distinguish direct FFmpeg use for clips from the existing download path. Record IPC and native checks in `docs/api-conventions.md` and a new `docs/manual-checklist-clipping.md`. Run `npm run typecheck`, `npm run lint`, `npm run build`, `npm run build:ext`, `npm run build:ext:store`, then separately under the shared lock `npx vitest run --maxWorkers=2` and `node e2e/ui/pulse-atlas.mjs --case all`. Require all green. Review sensitive boundaries and native evidence before a scoped commit.

**Rollback.** Disable the action and handlers together, cancel remaining sessions and wait for child closure. Revert the feature changes without touching published files, existing downloads, job records or settings. No migration or data rollback is required. Preserve any ambiguous orphan for explicit inspection.
