# Fetchly Dock and Smart Paste design critique

Draft · Two independent reviewers · Offline browser prototype · Before freeze

[Open the interactive preview](index.html) with the repository dependencies installed. It starts in expanded Dock. Try the speed menu, drag the top handle, pause a transfer and simulate completion. Collapse Dock and hover to restore it. Drop test links or switch to Smart Paste. The sample playlist supports choosing individual entries.

## Assessment

The projected wave responds to transfer speed, leaving numeric speed and job status readable even when motion stops. The first design made it too easy to expose raw links by trying to exit. Several controls also lost the user's previous choices. Those issues took priority over animation polish.

The initial design assessment scored 26/40 on the Nielsen rubric. Visibility, real-world match, control, consistency, prevention, recognition, efficiency, simplicity, recovery and help scored 3, 3, 2, 3, 2, 2, 3, 3, 3 and 2 respectively. This was a heuristic assessment of the first version. No post-fix score or user study is implied.

The second reviewer traced interactions across views. Both reviewers examined source. The first also inspected screenshots. The parent session performed the live browser tests and Impeccable detection. Duplicate reports are combined below. File references point to the revised prototype.

| ID | Severity | Result | Evidence |
| --- | --- | --- | --- |
| DP1 | BLOCKING | FIXED | `paste.js:243`, `studio.js:67`. Escape from review returns to Dock with the draft intact. Only Edit links opens the original text from review. The original reviewer rechecked this fix. |
| DP2 | NON-BLOCKING | FIXED | `paste.js:75`. Unchanged links retain deselection and playlist choices after editing. |
| DP3 | NON-BLOCKING | FIXED | `paste.js:75`. Added and skipped outcomes survive Stop, Edit and Review for unchanged rows. |
| DP4 | NON-BLOCKING | FIXED | `studio.js:6,40`. A session set keeps additions visible in the sample queue. Dropping an added link again marks it in queue, initially unselected. |
| DP5 | NON-BLOCKING | FIXED | `studio.js:71`, `paste.js:52`. Size and line limits run before replacing a draft. A rejected 51-line drop retains the old rows. |
| DP6 | NON-BLOCKING | FIXED | `dock.css:85`. The wave receives pointer movement for perspective changes. Its hover hint is reachable. |
| DP7 | NON-BLOCKING | FIXED | `studio.js:67`. Activating a view moves keyboard focus into it. |
| DP8 | NON-BLOCKING | FIXED | `dock.css:106,129`. Only the transfer list scrolls. The footer remains visible at 384 × 300 in both languages. At the preview's 424 × 416 all three transfers fit. |
| DP9 | NON-BLOCKING | FIXED | `studio.js:16`, `paste.js:103`, `dock.css:158`. Arabic naming matches the heading. The list summarizes exceptions. Wave hover and keyboard focus expose the drop hint. |

## Verification

Six scenarios failed before correction and passed afterwards in headless Chrome with Playwright. They covered Escape, repeated drops, retained selection, retained outcomes, oversized drops and keyboard entry. The standalone HTML passed the same cases. Additional checks covered animation frames, idle and reduced motion, a 2 MB/s cap, pause, completion, replay, hover, rejected replacement, playlist selection, Arabic and the sample queue. The layout pass used 320 × 480, 390 × 844, 720 × 480 and 1024 × 768 viewports. Desktop captures used 1120 × 740.

Source detection initially flagged colored shadows and a radial halo. The revised prototype uses neutral elevation and a restrained linear surface. A repeat Impeccable source scan returned no findings. No detector rules were suppressed.

These are offline interaction studies. Sample progress and playlist data are synthetic. The browser cannot establish native topmost behavior, tray and multi-monitor recovery, IPC safety, real transfer behavior or Narrator speech. The complete app and its frozen plans remain unchanged by this study.
