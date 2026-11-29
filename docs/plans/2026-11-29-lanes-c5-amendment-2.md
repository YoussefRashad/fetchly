# Lanes C5, amendment 2: the drawer stays open while a Save is pending

- Date: 2026-11-29. Branch: `feat/lanes-redesign`. Amends `docs/plans/2026-11-29-lanes-c5-drawer-sheet-install.md` (frozen r3) and replaces the close-after-Save part of amendment 1's A2. Neither file is edited.
- Source: the Codex re-review of commit 8dec553, 2 BLOCKING findings. Decided by the orchestrator for the owner, PROVISIONAL.

## Why A2 was not enough

Amendment 1's A2 let a Save that resolved after its drawer closed still apply its result. Two failures followed when the drawer was reopened while that Save was pending: a language change from the late Save remounted the reopened drawer and dropped its edits, and saving the reopened drawer wrote its stale draft over the first Save's values.

## A4. No close while a Save is pending (replaces A2's close rule)

- `SettingsDialog` keeps a `saving` flag (state for the UI, plus a ref read by the close function). `save()` sets it before the await and clears it when the call settles (while mounted).
- The dialog's own close function ignores calls while `saving` is set. Esc (both the root handler and amendment 1's document fallback) and the Close button all go through it, so the drawer cannot close, and so cannot be reopened, while a Save is pending.
- While saving, the Save and Close buttons are `disabled`.
- Text check 6.3 #4 is unchanged: the hook is still called with an identifier named `onClose`. The prop from `App` is renamed when it is destructured (for example `onClose: closeDrawer`), and the local `onClose` is the guarded function. The `Props` interface still names the prop `onClose` (shellSources prop list unchanged).
- Amendment 1's mounted flag stays as a guard: after the await, `onSaved` and `onNotice` run for a saved result, and `onClose()` and `setError` run only while mounted. With A4 an unmount during a pending Save is not reachable from the UI (the background is inert and the drawer refuses to close).

## Edge cases

| Case | Behaviour |
|---|---|
| Esc or Close while a Save is pending | Ignored; the drawer stays open until the Save settles. |
| The Save fails | `saving` clears, `p.error` shows, Esc and Close work again. |
| The Save hangs (main never answers) | The drawer cannot be closed. Accepted: `setSettings` is a local IPC call that answers or rejects; a rejection clears `saving` (a `finally`). |
| A hand-off sheet opens over the drawer during a Save | The drawer is inert; the sheet works as before. |

## Tests

No spec changes (no pure part). Manual check added: Save, press Esc at once: the drawer stays open until the Save settles, then closes; a failing Save leaves it open with the error, and Esc then closes it.
