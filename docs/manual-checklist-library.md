# Media tools and batch checks

Use an isolated Windows profile with the installed support tools, an empty local NTFS download folder and sample content you are allowed to save. Run real-app checks with prior approval and the exclusive suite lock from [AGENTS.md](../AGENTS.md#commands). Release only your own lock. Keep credentials, personal paths and full tool output out of test reports.

## Queue and group review

1. In the field, paste two direct ZIP links, the same link twice, invalid text and a playlist. Repeat with Add several links in the Tools menu. Park the editor with Escape and resume it. Check the file list, deselect one entry and verify total bytes. Clear all eligible files, select one, then select all. A playlist, conflict or individually prompted destination stays in review. While the engine starts, selection stays intact and submission stays disabled.
2. Use four eligible files and a concurrency setting of three. One confirmation should create four jobs. At most three run concurrently. Compare output hashes against the originals. Check simultaneous range-capable and non-range origins. The latter should use one connection.
3. Try Stop while checking, an interrupted Add reply and changing a folder rule before confirmation. Check that an accepted job is never added twice. Keep unknown results for explicit inspection.
4. Switch between List and Grid. Search by name in the field, choose the row that shows all matches, clear the search and verify the filters and Dock. Pause all is hidden while a filter or a search is on. It acts on eligible jobs across the queue. Resume all also resumes previously paused eligible jobs. A playlist's Pause, Resume, Retry and Cancel are in its More actions menu.
5. Confirm 50 direct files with three available slots. While the first three are active, pause all. Check that no queued file starts in the pause sequence. Quit normally, restart with automatic resume disabled and resume all. All 50 should finish once and match the input bytes.

## Video operations

1. Use a public, seekable, non-protected MP4 (HTTP or HTTPS on its default port) of known duration. In the Tools menu, choose Clip from link and check the video. Enter 10:00 through 18:00 for a 20-minute source and verify the eight-minute result with a decoder. Compare the boundary frames, audio and transferred bytes. Reject a full-length selection, unsupported server, changed validator, reversed interval, live stream, invalid host and Windows-internal address.
2. For a completed MP4, use its menu to clip 1 to 300 seconds, or convert to a separate MP4. Test 360p, 480p and 720p ceilings, no enlargement, portrait rotation, odd dimensions, silent video, Arabic names and a file that disappeared. Confirm cancellation and failure leave the original unchanged. Check collisions with both files and pending jobs.
3. Remote clips use the configured default download folder or the per-download folder picker. Local copies go beside the original. Use Open folder on the result. No path can be supplied by the renderer. These are one-at-a-time, session-only operations. Exports have no persisted queue entry or restart recovery. Quitting cancels active work.
4. Test inputs up to 2 GiB, finite duration up to 24 hours, SDR video and optional audio. The output limit is 512 MiB. Allow scratch space for a snapshot of the input and output. Results use H.264, optional AAC, no subtitle or metadata copy. Check same-name videos from different folders, then compare the measured input and output sizes against the files. The change can be positive, negative or zero. Conversion does not guarantee a particular byte size. A large or non-seekable source may be refused. A remote server can send more than the requested range before a connection is closed.
5. Check a 1.5 second direct MP4. The initial selection must be one second. Remote videos of one second or less and local videos under one second have no valid clip. Keep conversion available.
6. Test a video with a damaged frame. Verify a failed decode leaves no final copy and the message suggests another range or source. Editing either boundary should clear the error. Check a 24-hour endpoint stays at 24-00-00 in the output name.

## Page selection

1. Enter a public static HTML page containing direct image and video links. Check relative paths, two matching links with different fragments, a data URI and unsupported types. Include picture sources, srcset, data-src and data-srcset. Commas in URL query strings must survive. The scanner ignores scripts, nested frames and template content. It does not crawl a site or fetch thumbnails.
2. Use at least 15 results including similar long names. For equal filenames check the result numbers and the page's width or density hints when supplied. Check that the name suffixes remain visible and Review links stays clickable even when scrolled to the final row. Pick an image and video across filters. Review links must recheck only the selection and show it in Smart Paste with zero auto-added jobs. Select shown and Clear shown must retain choices in the other filter. Make one selected URL return the wrong media type. Only that row should be marked. Retry or clear unavailable items before reviewing again. No partial group should be handed off silently. An earlier parked review must stay recoverable.
3. Reject credentials, local hosts, redirects to private destinations and changed peers. HTML is limited to 1 MiB, 12 candidate hosts and 50 results within the 64 KiB Smart Paste budget. Only public HTTP(S) default ports are supported. The page and selection checks have no user cookies. Subsequent user-confirmed checks and downloads follow normal Smart Paste rules.
4. Repeat in Arabic and English at 720 × 480 and 1120 × 760. Include keyboard-only, reduced motion, visible focus, cancellation and return focus.

## P0 regression checks

1. Show all matches of a search that hides a finished item. Use Show on its notification. Confirm that the item or its playlist is visible. Repeat with a filter that excludes it.
2. Park a Smart Paste review. Choose Find media. Confirm that resuming preserves every choice. With a long scan, verify a failed selection is visible without scrolling back.
3. Occupy every slot and try checking a direct MP4. Confirm a busy message. Free a slot and check again. While saving, queue another file, lower the speed, then lift the limit. Cancel and verify the waiting job can start. Repeat across a schedule boundary.
4. Replace the checked MP4 or change the remote validator before saving. Require another check. Verify that an unrelated replacement in the export staging directory survives failure. The encoder writes to an exclusively opened file descriptor. Publication requires the same file, a successful decode and a free name.
5. Check first-run recovery for a checksum mismatch, low disk space, insufficient access and a failed engine start. A complete check with no newer files must report current. A partial check must not announce an update when no file was replaced.

## Automated coverage

Run the following in separate lock acquisitions after building the renderer. The offline cases use fixture responses. Its checks cover interface behavior and are separate from native transfer checks.

```powershell
node e2e/ui/pulse-atlas.mjs --case all
npx vitest run --maxWorkers=2
```

The opt-in batch check requires Windows, the built app and the three support tools installed in the real-test fixture under `.e2e-real/profile/bin`. Obtain real-app approval and hold the same exclusive lock for the entire run, including the restart. It serves 50 generated files over loopback, copies just the support binaries to a fresh profile, checks all hashes and reports peak connections.

The driver writes a separate `.e2e-real/library-batch-*.json` report with the stage, verified file count, peak connections and any error types. It removes its private profile, copied tools and downloads only after shutdown is confirmed. Append `--keep-scratch` to retain the entire scenario for inspection. An uncertain shutdown leaves scratch in place and fails the check.

```powershell
node e2e/real/library-batch.mjs
```
