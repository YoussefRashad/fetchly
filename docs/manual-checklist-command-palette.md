# One field for links, downloads and tools

The field at the top of Pulse and Atlas takes a link, finds a download and opens a tool. It replaces the
separate command window. The rules that decide what a text means are in
[amendment 1](plans/2026-12-30-one-downloads-view-amendment-1.md) and
[amendment 2](plans/2026-12-30-one-downloads-view-amendment-2.md) of the plan.

## Entry points

| Window | How to reach the field |
| --- | --- |
| Pulse or Atlas | Click it, or press Ctrl+K, Ctrl+Shift+K or Ctrl+L |
| Library | Ctrl+K or Ctrl+Shift+K opens the queue with the field ready. Library keeps its own search box for a click |
| Dock or Mini Player | Return to the main window first. Escape returns to Fetchly |

With an Arabic keyboard layout active, try the physical K key with the same modifiers.

## What a text does

| Text | Result |
| --- | --- |
| Empty | Suggested actions |
| One http or https link | Enter checks the link. Add does the same |
| Several links | Enter opens them in Smart Paste |
| A link Fetchly cannot open | A message, and no request to any site |
| Anything else | Matching downloads first, then tools and settings |

Search works in English or Arabic in either interface. Partial words, mixed languages and Arabic with or
without vowel marks work, for example `schedule`, `studio` or `atlas`. The search covers names in the queue and
actions. It does not search file contents, send the text to a server or keep a history.

Up and Down change the selection and wrap around. Enter chooses. Escape goes one step at a time: it stops a running
check, then closes the results, then clears the text. Clicking outside closes the results. No row removes a
file, confirms an update or starts a transfer without its usual review.

## Checks

Use a disposable profile and repeat these checks in both interface languages.

1. Type a link and pause. Nothing is requested until Enter or Add. Press Enter, then Escape during the check:
   the check stops and the link stays.
2. Search for part of a download's name and press Enter. The queue shows that row with keyboard focus, even when a
   status filter hid it. Search again and choose Show all. Only the matches remain, with a Clear search button.
3. Check a link that fails, then use Ctrl+K to open Settings and close it. The link and its error are still there.
4. Paste several links. Park them, then resume the same group with Review links. A link whose Add outcome is uncertain must
   still require queue inspection, and the results must not cover its Check queue button.
5. Open Tools. Try Add several links, Find media, Clip from link and Convert video. Saved playlists appears only
   when this profile has saved one. Its first network request requires an explicit check.
6. Find Smart folders, Speed & limits, Schedule and Video & audio. The matching heading receives focus
   without changing a setting. Updates must leave installation to the user.
7. Try the shortcuts while an Add sheet, Settings or Dock is open. No second dialog should appear.
8. Simulate an incoming browser offer while the results are open. Confirm only the Add sheet remains, with
   no automatic queue action.
9. At 720 × 480, verify that the first and last results, the Add button and Tools stay reachable. Repeat with
   Arabic text, a dark theme and high contrast. Keyboard navigation scrolls the selected row into view.
10. With a screen reader, check that the field announces the number of results and the selected row.

## Automated coverage

The unit suite covers what a text means, matching, ranking, modifier keys, composition and wraparound. The
offline renderer cases cover focus, hand-off, kept links, the Tools menu, both languages and window widths.
Build first and use the repository suite lock for UI runs.

- `npx vitest run tests/renderer/omnibox.test.ts tests/renderer/omniboxResults.test.ts tests/renderer/commandPalette.test.ts`
- `npm run build`
- `node e2e/ui/pulse-atlas.mjs --case omnibox`
