# Lanes C5, amendment 1: review fixes (Esc after focus loss, late Save, one scroller)

- Date: 2026-11-29. Branch: `feat/lanes-redesign`. Amends `docs/plans/2026-11-29-lanes-c5-drawer-sheet-install.md` (frozen r3), which is not edited.
- Source: the Codex review of the C5 implementation (commit e79ae27), 3 BLOCKING findings. Decided by the orchestrator for the owner, PROVISIONAL.
- Class: same as C5. No main-process change, no saved-state change.

## A1. Esc after the focused control goes away (4.4)

When the focused control inside a dialog is removed or disabled (Pair browser replaced by the code controls; the Download button disabled while it submits), Chromium moves focus to `document.body`, and the root's `onKeyDown` no longer sees Esc.

Rule added to 4.4: the hook's one mount effect also adds a `keydown` listener on `document` and removes it in the same cleanup. The listener calls `onClose()` (after `preventDefault()`) only when all of these hold: `isCloseKey(e)` is true for the native event, `e.defaultPrevented` is false, `document.activeElement` is `document.body` (or null), and the root is not inside an `[inert]` subtree (`root.current?.closest('[inert]') === null`). So with a sheet over the drawer only the sheet closes. Tab from `body` needs no rule: the background is inert, so the browser's order lands in the open, non-inert dialog.

Text checks of 6.3 #5 are unchanged and must stay green: the root handler (with `isCloseKey(e.nativeEvent)`) is defined above the effect, so it is the file's first `isCloseKey(` call; the effect stays the only `useEffect(` and its dependency list stays `[]`.

## A2. A Save that resolves after its drawer closed (section 10)

`save()` awaits `setSettings`; if the drawer was closed (Esc or Close) and opened again before the result, the old call's `onClose()` closed the new drawer and dropped its edits.

Rule added: `SettingsDialog` keeps a mounted flag (a ref set true in a mount effect body and false in its cleanup, so StrictMode's replay leaves it true). After the await, a saved result still calls `onSaved` and `onNotice` (the settings were saved), but `onClose()` and `setError` run only while the flag is true. That effect comes after the `useDialogFocus(` call (6.3 #4 unchanged).

## A3. One scroller in the Add sheet (4.1, fix toward the plan)

`.entries ul { max-height: 220px; overflow-y: auto }` made the playlist entries a second scroller inside `.dialog-body`, against 4.1. Both declarations are removed; the body scrolls the whole list.

## Non-blocking review notes (recorded in TODO.md, no change)

- A slow pasted-link probe: if focus moves before the sheet opens, the opener is whatever then has focus (for example a rail filter), and focus returns there.
- The focus specs prove source structure, not the rendered lifecycle (manual checks of section 8 cover it).
- The install text check would not notice lanes drawn before the first progress event.

## Tests

No spec changes: A1-A3 have no pure part, and the existing C5 specs stay green. They are covered by manual checks 3, 4 and 7 of the plan, plus: Pair browser by keyboard, then Esc closes the drawer; Esc during an Add submit closes the sheet; Esc during a pending Save, reopen, edit, the drawer stays open when the Save resolves.
