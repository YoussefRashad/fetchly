# Command palette

## Entry points

| Window | Find an action | Other shortcuts |
| --- | --- | --- |
| Pulse or Atlas | Search icon in the top bar, Ctrl+K or Ctrl+Shift+K | Ctrl+L focuses the link field |
| Library | Search icon in the top bar or Ctrl+Shift+K | Ctrl+K keeps searching the Library |
| Dock or Mini Player | Return to the main window first | Escape returns to Fetchly |

With an Arabic keyboard layout active, try the physical K key with the same modifiers.
Check that Library search and the command picker still open separately. The empty picker
follows the interface direction. Enter English and Arabic queries in turn to check that
the input follows the typed text.

Search in English or Arabic in either interface. Partial words, mixed languages and
Arabic with or without vowel marks work. For example, search for `schedule`,
`studio`, `atlas` or `smart paste`. The picker searches actions. It does not search
file contents, send queries to a server or keep a query history.

Use Up and Down to change the selection, Enter to choose it and Escape to cancel.
Clicking outside closes the picker. An empty result leaves Enter inactive. Selecting
an action opens its usual controls. The picker has no shortcut to remove a file,
confirm an update or start a transfer.

## Checks

Use a disposable profile and repeat these checks in both interface languages.

1. Type an unfinished link, open Commands, type an unknown action and press Enter.
   The picker stays open. Press Escape and check the draft and focus.
2. Find Atlas while Pulse is open, switch, then use Enter a link. Check that the
   existing draft is selected without a request to the site.
3. Choose Smart Paste. Park a group of links, reopen Commands and resume that same
   group. A link whose Add outcome is uncertain must still require queue inspection.
4. Select a saved playlist from Library. The main link bar reappears with the saved
   picker open. The first network request requires an explicit check.
5. Open Smart folders, Speed & limits, Schedule and Video & audio. Check the
   matching heading receives focus without changing a setting. Updates must leave
   installation to the user.
6. Open Download insights from Library and close it with Escape. Try the keyboard
   commands while a Settings sheet or Dock is open. No second dialog should appear.
7. Simulate an incoming browser offer while Commands is open. The offer has priority.
   Confirm only the Add sheet remains, with no automatic queue action.
8. Check the smallest window at 720 × 480. Verify both ends of the results list,
   the top bar and the close control stay reachable. Repeat with Arabic text and
   high contrast. Confirm keyboard navigation scrolls the selected action into view.

## Automated coverage

The unit suite covers matching, modifier keys, composition and wraparound. The
offline renderer cases cover focus, filtering, hand-off, viewport widths and
Library shortcut ownership. Build first and use the repository suite lock for UI runs.

???: `node node_modules/vitest/vitest.mjs run tests/renderer/commandPalette.test.ts`

???: `npm run build`

???: `node e2e/ui/pulse-atlas.mjs --case commands`
