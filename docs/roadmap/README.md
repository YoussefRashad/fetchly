# Fetchly product ideas

Living feature index · Local preview status · No release commitment

[Pending owner review](../../TODO.md#pending-owner-review--2026-12-21) · [A6 Stored Logins draft amendment](a6-stored-logins-amendment-draft.md) — Awaiting owner discussion and critique. No A6 implementation is included.

[Interactive preview](prototypes/index.html) · [Design critique](prototypes/critique.md) · [Implementation plan](../plans/2026-12-20-smart-paste-dock.md)

[One Downloads view](prototypes/one-downloads-view/README.md), approved on 2026-12-30 · [Implementation plan](../plans/2026-12-30-one-downloads-view.md)

[Library and media workflows](media-workflows-draft.md) · [Interactive Library prototype](prototypes/library.html) · [Local clipping](video-clipping-draft.md) · [Floating Mini Player](floating-mini-player-draft.md)

[Smart Paste](smart-paste.md) and [Fetchly Dock](fetchly-dock.md) share a link review flow in the local implementation. See [verification and remaining hardware checks](../manual-checklist-smart-paste-dock.md). [Smart Folders and Download Scheduler](../manual-checklist-organization.md) are now in local testing. The [Library preview checks](../manual-checklist-library.md) cover direct-file batches, link clips, local copies and public page scans. The [workspace preview](../releases/workspace-preview.md) adds the remaining five workflows below. [Video button movement](../manual-checklist-video-button.md) ships separately in the local extension build.

| Idea | First useful experience | Decision to test |
| --- | --- | --- |
| [Smart Paste](smart-paste.md) | Paste a list, review duplicates and choose which links to prepare. | Can a large list be reviewed without losing the current URL draft or adding anything twice? |
| [Fetchly Dock](fetchly-dock.md) | A compact floating transfer wave expands into controls and accepts dropped links. | Can users return to exactly the same queue position from any monitor? |
| [Add selected files](media-workflows-draft.md#1-add-selected-files) | Confirm ordinary direct files together. | Keep unresolved choices and avoid adding any file twice. |
| [Clip from link](media-workflows-draft.md#2-clip-from-a-link) | Request just minutes 10 through 18 of a video. | Detect full-transfer fallback before committing bandwidth. |
| [Make a smaller copy](media-workflows-draft.md#3-make-a-smaller-copy) | Export a shareable MP4 beside a completed video. | Preserve the source and avoid upscaling. |
| [Find media](media-workflows-draft.md#4-find-media-on-one-page) | Select images and videos from a public page. | Limit requests to explicitly reviewed, safe sources. |
| [Playlist Sync](../manual-checklist-playlist-sync.md) | Save a standard YouTube playlist and review unseen entries on demand. | Distinguish new entries from reordered, removed or renamed videos by stable identities. |
| Smart Folders | Preview ordered exact-site, direct-file extension and [YouTube channel rules](../manual-checklist-organization.md) before adding. | Explain which rule won and keep existing partial files in place. |
| Download Scheduler | Schedule transfer windows and speed limits by local time. | Handle sleep, clock changes and manual pauses without unexpected resumes. |
| Floating Mini Player | Keep one transfer's progress, speed and controls visible while working. | [Follow in Dock](../manual-checklist-smart-paste-dock.md#follow-in-dock-local-preview) is available in the local preview. The [local player](../releases/mini-player.md) now plays completed videos in the expanded window. |
| Video Clipping | Select a time range on a timeline and preview the output duration. | Test precision and temporary disk usage on supported unprotected media. |
| [Command Palette](../manual-checklist-command-palette.md) | Use Ctrl+Shift+K in all main views or Ctrl+K outside Library to find actions in English or Arabic. | Match visible control availability and preserve confirmations for destructive actions. |
| [Download Insights](../manual-checklist-insights.md) | Inspect the last minute of speed, queue progress and estimated space. | Explain estimates, bound local retention and avoid recording URLs. |
| [Sound Packs](../manual-checklist-studio.md) | Preview and choose a set of short transfer cues. | Keep sound opt-in, respect mute and avoid overlapping cues. |
| [Themes Studio](../manual-checklist-studio.md) | Customize colors, background and the transfer visualizer. | Preserve contrast, readable RTL layouts and reduced motion with a reset action. |

## Evaluating Smart Paste and Dock

Use a synthetic queue with a playlist, a direct file, a failed item and a job with unknown size. Paste a mixed list, then switch into Dock during a transfer. Check that users can identify exactly what will be added, pause the intended transfer and return to the same row. Repeat in Arabic with the keyboard and motion disabled. Record friction before expanding scope.

Each draft needs design review and approval before a frozen implementation plan. Existing frozen plans remain unchanged.

## Preview verification

Run the targeted regressions first, then the repository gates below. The new UI cases must also run under `all`.

```powershell
npm run typecheck
npm run lint
npm run build
npm run build:ext
node e2e/ui/pulse-atlas.mjs --case all
```

Run `npx vitest run --maxWorkers=2` under the exclusive shared suite lock described in [AGENTS.md](../../AGENTS.md#commands). Wait for any other run to finish and release only the lock created for this run, including on failure. Keep real-app runs separate, with prior approval and the same lock. Record automated and native results separately.
