# Moving the Fetchly video button

In a regular player, the Fetchly mark starts in the top corner. In a supported
YouTube thumbnail preview, the GitHub build starts it halfway down the side.
The Store build continues to exclude YouTube.

- Drag the logo anywhere inside the visible player. A click still offers the
  current video to the desktop app. The first 5 CSS pixels distinguish a drag
  from small movements during a click.
- With keyboard focus on the mark, use the arrow keys to move it by 12 CSS
  pixels. Home returns it to its starting position. Enter or Space activates it.
- The position follows the visible portion of the video on scroll and resize.
  Each frame keeps separate positions for previews and regular players for the
  lifetime of that document. Refreshing the page resets both positions.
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

## Regression commands

Use the shared suite lock for browser runs. The offline Chrome script loads the
compiled content script in controlled documents with a synthetic runtime. It
verifies trusted mouse input, geometry and messages independently of pairing.

???: `node node_modules/vitest/vitest.mjs run tests/extension/content.test.ts tests/extension/contentModel.test.ts tests/extension/strings.test.ts tests/extension/manifest.test.ts`

???: `npm run build:ext`

???: `npm run build:ext:store`

???: `node e2e/ui/video-button.mjs`
