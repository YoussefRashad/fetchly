# Moving the Fetchly video button

The Fetchly mark starts 8 px above a regular player. If there is no room, check the
bottom, the sides and finally the inside corner, in that order. In a supported
YouTube thumbnail preview, the GitHub build starts it halfway down the side.
The Store build continues to exclude YouTube.

- Drag the logo anywhere inside the visible player. A click still offers the
  current video to the desktop app. The first 5 CSS pixels distinguish a drag
  from small movements during a click.
- With keyboard focus on the mark, use the arrow keys to move it by 12 CSS
  pixels. Home returns it to its starting position. Enter or Space activates it.
- The position follows the visible portion of the video on scroll and resize.
  Each player keeps its own position until it is removed or the page reloads.
  The extension neither stores coordinates on disk nor sends them to Fetchly.

## Browser checks

Use a disposable profile and a paired test build. Repeat in both text directions.

1. Drag at several speeds. Release far outside the player and then within it.
   The mark stays visible over the video. No Add sheet, busy label or hand-off
   appears on release. Drag away and back to the starting point before releasing.
   This still counts as a drag.
2. Click the moved logo. Expect exactly one hand-off. The next small movement
   of 3 pixels during a click should still let a click through.
3. Resize the player, scroll partway off the screen and restore the window.
   Check the mark stays at the same relative location. Enter fullscreen and
   check that the mark disappears. Exit fullscreen and confirm it returns.
4. On a supported playing YouTube preview, move the mark from one side to
   the other. Check that the preview remains active over the mark and that
   a click identifies the correct video. A card whose destination changed
   mid-gesture must not send a stale hand-off.
5. Move the control with the keyboard, reset it and activate it. Confirm
   keyboard navigation still works after pointer cancellation or a drag.
6. Check loss of capture, a page change during the gesture and a new player.
   The old host should not react and a fresh click must work on the new host.
7. With Full, open two side-by-side MP4 players on an ordinary page.
   Check that both marks sit above their own pictures. Click the right one
   first and check its file name in Add. Dismiss Add, wait at least three
   seconds between clicks and repeat on the left. Drag one mark without
   moving the other. Remove a player and verify its control disappears.
8. A missing or stale media match must never offer another video. With the
   paired app closed, check that the toast gives desktop startup guidance.
   Start the app and retry. Store should continue to use a single page action.
9. Stack two players vertically without a gap, then leave one button-height
   gap plus the two insets. Both buttons must remain reachable and outside
   the other picture. Overlay one player completely on the other, including
   a 1 px size difference. Neither source should be offered while ambiguous.
10. Insert a second player immediately before clicking the first. The stale
    click must not send a page-wide request. After the rescan, check the
    specific source. Reuse the remaining element for a new single-player
    page and check that it can use the regular page action again.
11. In Full, test a grid and an embedded player with synthetic HTTP sources.
    At 4096 UTF-16 units an observed match can be offered. From 4097 to
    8192, check the unsupported-link notice. At 8193, the exact-player
    control disappears. Shorten the source and verify the control returns.
    No over-limit choice should offer the parent page.
12. Start with the second full-size player offscreen or entirely covered.
    Remove the first, expose the second without changing its source and
    click its new mark. Only the second file should be offered. Repeat after
    a seek and a reload that briefly clears the media source. Drag its
    mark, overlap both players and separate them. The same element must
    keep its position. A new element starts at the default.
13. In a Full grid, a blob URL or excluded local host must show the
    unsupported-link notice. An eligible HTTP source without a recent
    match should instead suggest playing the video and retrying. Verify
    English and Arabic. Neither case sends a page handoff.

14. In a Full grid with two same-sized videos, swap their positions using CSS
    order between press and release. Keep both videos visible with unchanged
    sources. The first click must send nothing. After the marks move, a fresh
    click must offer the video now underneath the selected mark.

## Regression commands

Use the shared suite lock for browser runs. The offline Chrome script loads the
compiled content script in controlled documents with a synthetic runtime. It
verifies trusted mouse input, geometry and messages independently of pairing.

???: `node node_modules/vitest/vitest.mjs run tests/extension/content.test.ts tests/extension/contentModel.test.ts tests/extension/strings.test.ts tests/extension/manifest.test.ts`

???: `npm run build:ext`

???: `npm run build:ext:store`

???: `node e2e/ui/video-button.mjs`
