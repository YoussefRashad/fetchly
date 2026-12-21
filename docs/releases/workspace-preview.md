# Fetchly workspace preview

This is an unsigned Windows test build from the local working tree. The original Beta 2
artifacts and the public release are separate. The desktop application and the browser
extension are installed independently. The new features do not require a new pairing.

## Where to start

| Goal | How to use it | What to expect |
| --- | --- | --- |
| [Find an action](../manual-checklist-command-palette.md) | Select the search icon in the top bar or press Ctrl+Shift+K. | Search across English and Arabic. Ctrl+K still searches files in Library. Commands open the normal review or settings controls. |
| [See transfer activity](../manual-checklist-insights.md) | Select the bar chart next to search. | Live throughput and peaks over the last minute. Clearing the graph keeps the queue. Recorded sizes estimate completed file space. |
| [Check a saved playlist](../manual-checklist-playlist-sync.md) | Paste one standard YouTube playlist URL, save the playlist, then select Saved playlists and check for new videos. | The initial list is the baseline. Choose which new items to add. Paste the original URL normally to see all items. |
| [Personalize the window](../manual-checklist-studio.md) | Open Settings → Appearance. Try an accent, background and transfer visualizer. | Changes preview immediately. Save keeps them, Cancel restores the previous style. |
| [Choose transfer sounds](../manual-checklist-studio.md) | In Appearance, turn sound on for this session. Choose Classic, Glass or Wood and preview pause, resume and finish. | Sound starts muted next time. Saving remembers the pack. |
| [Move the extension logo](../manual-checklist-video-button.md) | Drag the mark inside the video or move it with the arrow keys. | Home resets the position. A normal click opens download options. Refreshing the page resets the position. |

For other local changes see [Library and video tools](library-p0.md), [Follow in Dock](follow-dock.md),
[video playback](mini-player.md) and [organization and scheduling](../manual-checklist-organization.md).

## Privacy, recovery and limits

- Playlist checks run on request. They contact YouTube for metadata. Saved lists contain up to 16
  playlist IDs and 2000 known video IDs per list. These identifiers can reveal interests.
  Forget a list to clear its history. The queue is separate. See [persistence](../persistence.md).
- The list picker handles standard HTTPS YouTube playlist pages with a `PL` ID. It does not poll
  channels, download in the background or import login credentials. Some providers or restricted
  videos cannot be checked.
- The Insights graph holds 60 per-second peaks in memory. Queue totals can exclude unknown sizes,
  and a media download can expose only the latest stream's progress. There is no disk scan.
- The GitHub extension supports eligible YouTube previews. The Chrome Web Store build still excludes
  YouTube. Neither edition adds a permission, pairing field or message for movement.
- For an existing unpacked extension, keep its current folder. Reload that extension once and refresh
  open video tabs. To roll back, restore the saved files to that same folder and reload again.
  Avoid running duplicate copies in the same browser profile.

## Verification

The checks below refer to the local preview only. See the linked checklists for steps to repeat them.

| Check | Result |
| --- | --- |
| TypeScript, lint and builds | Typecheck, ESLint on the current checkout excluding nested worktrees, Electron build and both extension builds passed. |
| Vitest | 16,503 tests in 150 files passed under the shared suite lock. |
| Offline renderer | 566 English and Arabic checks passed. The separate video-button runner passed four combinations of player or simulated YouTube preview and LTR or RTL. |
| Motion | With 200 rows and four updates per second, a 30-second trace recorded 900 frames at 0.5 ms p95 for the scene. Disabling motion yielded zero scene paints or frames over the next 30 seconds. This is a local measurement. |
| Portable | The packaged application passed in English at 100% and Arabic at 150% on fresh profiles. Four local transfers matched their file hashes. On a cold start the queue was initially empty while starting and all four completed jobs returned when ready. Command direction, settings navigation, Insights, Studio save, reset, cancel and muted sound preview passed. |
| Playlist Sync | A real public YouTube playlist returned 18 entries. A saved baseline survived restart and produced an empty review. Omitting one known ID in a disposable profile produced exactly one result. Ordinary paste offered all entries. Forget preserved the queue. No playlist media was downloaded. |
| Browser integration | With temporary profiles, Chrome for Testing ran the full and Store builds, and Edge ran the full build. Each paired, unpaired, paired again, dragged on a local video without a hand-off, then clicked to open one matching sheet. This was repeated with navigation. Revocation passed. |
| Live YouTube preview | In Chrome for Testing with the full unpacked build, the logo moved on a playing public search result. The same host stayed visible at the destination and the video ID stayed unchanged across ten samples over 1.6 seconds. Release opened no sheet. Clicking there opened one matching title in the Portable app. Cancelling left the queue empty. |
| Other browser checks | Library flows passed in English and Arabic at 720 and 1120 pixels wide. The local demo page passed offline playback, ten image checks and artifact links at 360 and 1280 pixels wide. |
| Packaging | Extracted files matched the built renderer, preload and main. Package integrity, dependency notices and the Windows Portable content checks passed. Both extension ZIP files matched the respective build outputs. |

## Remaining checks

Physical speaker quality, spoken Narrator output, pen and touchscreen interaction, different monitor
scaling and physical S3 wake remain device checks. The preview has no signing certificate. No public
GitHub release or store submission is part of this verification.
