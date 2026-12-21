# Fetchly product ideas

Living backlog · Drafts for discussion · No release commitment

[Interactive preview](prototypes/index.html) · [Design critique](prototypes/critique.md) · [Implementation plan](../plans/2026-12-20-smart-paste-dock.md)

[Smart Paste](smart-paste.md) and [Fetchly Dock](fetchly-dock.md) share a link review flow in the local implementation. See [verification and remaining hardware checks](../manual-checklist-smart-paste-dock.md). [Smart Folders and Download Scheduler](../manual-checklist-organization.md) are now in local testing. Other ideas remain open for discussion.

| Idea | First useful experience | Decision to test |
| --- | --- | --- |
| [Smart Paste](smart-paste.md) | Paste a list, review duplicates and choose which links to prepare. | Can a large list be reviewed without losing the current URL draft or adding anything twice? |
| [Fetchly Dock](fetchly-dock.md) | A compact floating transfer wave expands into controls and accepts dropped links. | Can users return to exactly the same queue position from any monitor? |
| Playlist Sync | Save a playlist and review newly published entries on demand. | Distinguish new entries from reordered, removed or renamed videos by stable identities. |
| Smart Folders | Preview ordered exact-site and direct-file extension rules before adding. Channel matching remains future work. | Explain which rule won and keep existing partial files in place. |
| Download Scheduler | Schedule transfer windows and speed limits by local time. | Handle sleep, clock changes and manual pauses without unexpected resumes. |
| Floating Mini Player | Keep one transfer's progress, speed and controls visible while working. | Try a pinned transfer inside Dock first. Media playback would need a separate scope. |
| Video Clipping | Select a time range on a timeline and preview the output duration. | Test precision and temporary disk usage on supported unprotected media. |
| Command Palette | Use Ctrl+K to find actions in English or Arabic. | Match visible control availability and preserve confirmations for destructive actions. |
| Download Insights | Inspect local speed history, transferred bytes and disk usage. | Explain estimates, bound local retention and avoid recording URLs. |
| Sound Packs | Preview and choose a set of short transfer cues. | Keep sound opt-in, respect mute and avoid overlapping cues. |
| Themes Studio | Customize colors, background and the transfer visualizer. | Preserve contrast, readable RTL layouts and reduced motion with a reset action. |

## How to evaluate the first two drafts

Use a synthetic queue with a playlist, a direct file, a failed item and a job with unknown size. Paste a mixed list, then switch into Dock during a transfer. Check that users can identify exactly what will be added, pause the intended transfer and return to the same row. Repeat in Arabic with the keyboard and motion disabled. Record friction before expanding scope.

Each draft needs design review and approval before a frozen implementation plan. Existing frozen plans remain unchanged.

## Verification for both drafts

Run the targeted regressions first, then the repository gates below. The new UI cases must also run under `all`.

```powershell
npm run typecheck
npm run lint
npm run build
npm run build:ext
node e2e/ui/pulse-atlas.mjs --case all
```

Run `npx vitest run --maxWorkers=2` under the exclusive shared suite lock described in [AGENTS.md](../../AGENTS.md#commands). Wait for any other run to finish and release only the lock created for this run, including on failure. Keep real-app runs separate, with prior approval and the same lock. Record automated and native results separately.
