# Smart Folders and Download Scheduler

Local working-tree preview. Test with generated data and a disposable profile. The older public beta does not implement these options.

## Destination checks

1. Add a rule for a bare public host and one for ZIP files. Use two writable directories. Reorder them, disable one, save, reopen and check that the order is unchanged. A new rule must not point to the app's tools, private data or temporary work area.
2. Probe a direct ZIP from the matching host. Only the first enabled rule wins. A host name appearing inside a query or as a suffix of an unrelated site must not match. A video title ending in ZIP must not match a file rule.
3. Check the destination shown in Add. Override it by typing or browsing. Cancel the picker, then reset to the suggestion. With **Ask where to save every time** on, confirm each row. Editing after confirmation must require another confirmation.
4. Delete the target between preview and Add. Expect no new job and no recreated rule folder. Choose another safe destination manually. Repeat for a playlist with a sanitized child name. Check Arabic file names and duplicate titles.
5. Try two Smart Paste rows and an acknowledged browser offer while Settings contains unsaved edits. Only saved rules should apply. When an Add response is lost, inspect the queue before retrying. A changed suggestion requires review.
6. Type a dollar or percent sign into the default folder, a new Smart Folder destination or the Add folder. Check the localized explanation, its accessible description and recovery after correcting the path. An existing default or enabled rule with either symbol must not block unrelated settings changes. Resume a saved direct file and a saved video in a literal folder with both symbols and verify the actual names and bytes.

## Clock and transfer checks

1. Test a 09:00–17:00 daily limit of 2 MB/s with an unlimited base and a lower base of 512 KB/s. Confirm the lesser limit wins. Dock changes the base. Disabling the window restores the latest base.
2. Choose 22:00–06:00 for starting new work. Queued jobs wait at 21:59 and fill available slots at 22:00. At 06:00 running jobs can finish. Paused jobs stay paused. Enabling automatic startup resume conflicts with this schedule.
3. Restart while the window is closed. Confirm waiting rows retain their destinations and no transfer starts early. Change the folder identity behind a waiting job to overlap another destination. Recheck after the schedule is disabled and a busy slot becomes available.
4. Test wake, time zone changes and both daylight-saving transitions on a dedicated Windows device. Never change a user's system clock as part of automated checks.
5. Run both languages at 720 × 480 and 1120 × 650. Include keyboard-only editing, a lost Save response, focus on invalid entries, reduced motion, narrow Dock controls, accessibility announcements and high contrast.

## Automated checks

Use the exclusive lock in [AGENTS.md](../AGENTS.md#commands) for each full suite or browser session separately. The organization scenarios are part of the offline UI suite.

???: `npm run build`

???: `node e2e/ui/pulse-atlas.mjs --case organize`

???: `node e2e/ui/pulse-atlas.mjs --case qa-add`

???: `node e2e/ui/pulse-atlas.mjs --case all`

See [settings compatibility](persistence.md#smart-folders-and-scheduler-settings) and [queue admission](business-rules/job-lifecycle.md#scheduled-admission-and-limits) before rolling back.
