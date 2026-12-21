# Smart Paste and Fetchly Dock verification

## Follow in Dock (local preview)

Use a scratch profile and generated files. Follow mode is a temporary selection in the same window. The toolbar still opens the aggregate Dock. No media player, new IPC, permissions or persisted preference is required.

1. Start three files and queue a fourth. In Pulse, Atlas and Library, open More actions with Shift+F10 and select Follow in Dock. Repeat with one item in a playlist. Entry must send no transfer command.
2. At 320 × 94 DIP check the selected transfer's speed. Inspect the compact view and its accessible names for private titles, URLs and paths. For a stream with unknown size, expect its type without a percentage. Compare a completed sibling with the selected item.
3. Hover directly over Pause in compact mode. The window must stay compact. Expand and hover over Pause for two seconds. It must stay expanded. Use Space while another control changes state. Releasing Space must never reverse that change.
4. Pause one download. Check that the next queued item can start. Resume the selected item, allow it to finish and check that the final state replaces the action and percentage. Remove a selected item and expect Transfer unavailable without a substitute.
5. At 424 × 416 DIP check the name, stream, schedule, global speed limit and confirmation. Turn on Keep expanded, then Stop following. The list stays expanded. Open Fetchly restores the full view and, when still available, the originating More actions button.
6. Reject a resize and simulate a lost speed reply followed by a failed read. Check that Library exposes recovery. Delay a browser offer and check that it takes priority over compact entry. Restart and confirm the full window opens without a remembered selection.
7. Repeat in Arabic and English. On suitable hardware, check dragging between monitors with different scale factors, display removal, tray restore, keyboard focus and Narrator speech.

## Original Dock smoke test

Use only disposable links and an isolated profile. The native checks require prior owner approval and the exclusive [suite lock](../AGENTS.md#commands). Never install tools, access saved sign-ins or start a real transfer during this smoke test. The queue and Add responses may be synthetic. Record which calls were simulated.

## Local evidence on Windows · 2026-12-20 (before FR01–FR17)

Playwright launched the built app in Electron with a fresh profile for each forced scale factor. Each run used one native window. The table gives the measured content sizes in device-independent pixels. Exact dimensions are preferred. Windows may skip a logical pixel when rounding both frame edges, so Dock accepts at most two extra DIPs per axis and never accepts fewer.

| Scale | Locale and theme | Compact | Expanded | Normal size after drop |
| --- | --- | --- | --- | --- |
| 100% | English dark | 320 × 94 | 424 × 416 | Unchanged |
| 125% | Arabic light | 320 × 95 | 424 × 416 | Unchanged |
| 150% | English dark | 320 × 94 | 424 × 416 | Unchanged |
| 175% | English dark | 320 × 94 | 424 × 416 | Unchanged |

Verified topmost state in both modes, pinning, the pause control, confirmation and settings readback at 2 MB/s, and a six-line text drop. Review appeared with zero probes. Escape parked the batch and resuming it followed by Prepare made one probe. Close hid the window. Invoking the tray Open handler restored its original constraints, size and flags. A maximized window returned maximized on Open and on renderer reload.

The queue, engine status, job commands, probe and Add replies were synthetic. The drop event and tray invocation were scripted. Window changes, preload, speed persistence and renderer interaction used production code. No actual transfer, physical tray click, multi-monitor move or display disconnect was tested. The checklists below remain reusable for subsequent runs.

## Offline checks

Build once and run the two cases on the production renderer with the synthetic IPC bridge.

```powershell
npm run build
node e2e/ui/pulse-atlas.mjs --case smart-paste
node e2e/ui/pulse-atlas.mjs --case dock
node e2e/ui/pulse-atlas.mjs --case link-checks
node e2e/ui/pulse-atlas.mjs --case qa-settings
```

- [ ] Delay a synthetic public YouTube response. Choose audio, cancel, and start another link. The next link starts with the saved preference. Return the old response late and confirm that only the new link opens Add. Test a ceiling above the reported maximum. The sheet shows Best available and waits for confirmation.
- [ ] Simulate one unreadable tool. Opening Settings performs no version checks. Press Update and verify an incomplete result with no tool names. Other verified offers still work. Repair the fixture and press Update again.
- [ ] In Pulse and Atlas, select part of an existing link and paste several lines. Verify original field content and selection on return. Check a repeat, a playlist already in the queue, an invalid line and two distinct queries on one host. Raw text is visible only when editing.
- [ ] Press Escape. The review parks safely. Resume, deselect a link, edit the same list, and confirm that the selection survives. Try 51 nonempty lines. The previous draft stays intact.
- [ ] Prepare a playlist, deselect an item, close Add and prepare again after replacing another item at its original index. Only matching, available and previously selected entries remain checked.
- [ ] While a probe is pending, send a synthetic browser offer. Check for one dialog, no stale probe result, a recoverable review and no silent addition. Double-click Add while the response is delayed. Only one request is sent.
- [ ] Simulate a lost Add response for both a single link and a batch after a queue insertion. Delay or drop the notification, then reject the first refresh. Retry stays locked until Check queue succeeds. An older refresh must not hide a newer notification. Check that retry opens a dialog and never submits automatically.
- [ ] Prepare a playlist and uncheck one item. Close Add. Simulate a media response and close Add again. Prepare the original playlist and verify that the item remains unchecked.
- [ ] Reject the folder picker from both Settings and Add. Check for localized feedback and preserved folder paths. Reject installation and verify that only a manual retry invokes installation again.
- [ ] Repeat in Arabic with the keyboard. Verify logical navigation, isolated host names and Western digits.

- [ ] At 720 × 480 in English and Arabic, paste three unique direct links, a repeat of the second link and an invalid line. Skip all three in Prepare. Check a skipped row using Space, then use Restore skipped. Exactly three links should be selected. Repeat with Select eligible. Neither action should open Add, start a probe or select the repeat or invalid line.

### Stress check with synthetic responses

Run in English Pulse and Arabic Atlas at 720 × 480. Start with a typed draft, then paste 50 distinct links. Deselect lines 1, 13, 40 and 50, and park the review. Cycle through compact, expanded and full 15 times. Resume and try to apply a 51st link in Edit. After the error, cancel the edit and verify the same 46 selections.

Hold each of ten probes open, stopping and resuming between attempts. Start an eleventh and resolve it first. Deliver the ten stale results in reverse order, alternating successes and rejections. Only the latest title should appear in Add. Escape and resume. Verify the initial draft, selection, 45 window transitions, 11 probes and zero Add requests. Keep all URLs and error details synthetic.

## Windows checks

- [ ] Enter Dock from a scrolled Atlas queue with an expanded playlist. Check a single topmost window and a 320 × 94 content area. The compact view conceals titles.
- [ ] Hover, pin and use the keyboard. Verify the expanded 424 × 416 content area, control visibility, three rows and a stable pointer target. Test Escape and Open Fetchly. Verify the old view, scroll anchor, group expansion and focus.
- [ ] Observe the speed wave, then disable motion and finish a synthetic job. Numeric speed and completion remain visible without continuous motion or duplicate sounds.
- [ ] Change the speed preset. Cancel once, then confirm. Check the saved limit and an unrelated setting. Simulate a missing response and a failed read. Retry the read after returning to the main window.
- [ ] Drop a text URI list. Confirm the restored window shows review before any probe. Reject file drops and HTML-only data. A preexisting edited review requires confirmation to replace.
- [ ] Hover to expand, leave and minimize within 1.5 seconds. Verify that Dock stays minimized until explicitly restored. At fractional scaling, check the bottom and right work area edges after repeated expansion.
- [ ] Simulate a lost return reply and a competing browser handoff during a drop. The review opens once after the handoff, without probing. On return during a speed save, focus falls back to the queue heading and both Settings actions remain disabled until reconciliation.
- [ ] Check tray Open after close, renderer reload, maximized entry and return. Verify original minimum size, resizability and topmost state. Quit the test instance only.
- [ ] Repeat with fractional display scaling. Move between monitors with different work areas, disconnect a display and verify recovery on a remaining monitor. Record any unavailable hardware checks separately.
