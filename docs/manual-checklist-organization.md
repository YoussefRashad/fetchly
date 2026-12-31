# Smart Folders and Download Scheduler

Local working-tree preview. Test with generated data and a disposable profile. The older public beta does not implement these options.

## Destination checks

1. Add a rule for a bare public host and one for ZIP files. Use two writable directories. Reorder them, disable one, save, reopen and check that the order is unchanged. A new rule must not point to the app's tools, private data or temporary work area.
2. Probe a direct ZIP from the matching host. Only the first enabled rule wins. A host name appearing inside a query or as a suffix of an unrelated site must not match. A video title ending in ZIP must not match a file rule.
3. Check the destination shown in Add. Override it by typing or browsing. Cancel the picker, then reset to the suggestion. With **Ask where to save every time** on, confirm each row. Editing after confirmation must require another confirmation.
4. Delete the target between preview and Add. Expect no new job and no recreated rule folder. Choose another safe destination manually. Repeat for a playlist with a sanitized child name. Check Arabic file names and duplicate titles.
5. Try two Smart Paste rows and an acknowledged browser offer while Settings contains unsaved edits. Only saved rules should apply. When an Add response is lost, inspect the queue before retrying. A changed suggestion requires review.
6. In a disposable directory, use a new folder named `100% $HOME %TEMP%` in the default, Smart Folder and Add fields. Save, restart and verify the literal spelling. Check names and file hashes for direct, media and playlist jobs. No variable expansion is expected. The sequence `${` must still block confirmation with an accessible explanation. Verify recovery after correction.
7. Create a playlist with a dollar sign and percent sign in its title. Verify the literal child directory, existing group paths and the displayed destination. For a title containing `${`, verify `_{` in the suggested child. Never rename existing groups.

Check the sidebar separately. Open Smart folders directly from the field at the top (Ctrl+K).
Keyboard focus and the current item must both indicate Smart folders. Scroll to the top and then to
the end of the Settings body. Appearance and Browser should become current in that order.

## Channel rules in the local preview

1. Review a single YouTube video and choose **Copy channel ID**. If clipboard access fails, select and copy the displayed ID manually. Close the sheet without downloading.
2. Open **Settings → Smart folders**. Add a **YouTube channel** rule using that ID or a canonical `https://www.youtube.com/channel/UC…` page. Choose a writable folder. Handles, display names, video links and channel links with extra paths or parameters should fail validation.
3. Place the rule above a matching site rule and save. Repeat the check. Verify the channel suggestion, a manual override, and **Use suggestion**. Reverse the rules and expect the site rule. Test both text directions in the compact window.
4. Check an owned playlist and one with missing owner metadata. Only the owner can match a channel rule. Individual entries never choose different directories. For missing metadata expect another enabled match or the default folder.
5. Verify a non-YouTube URL cannot match even if its extractor reports a YouTube-looking ID. Check a missing drive and **Ask where to save every time**. Restart and verify the normalized ID, case and order. Read the [downgrade instructions](persistence.md#rollback) before switching builds.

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
