# Lanes C6, amendment 2: hide before hold, Dismiss under a dialog, the image cache

- Date: 2026-12-06. Branch: `feat/lanes-redesign`. Amends `docs/plans/2026-11-29-lanes-c6-thumbnails-toasts.md` (frozen r2, 3ea4de7) and its amendment 1, which are not edited.
- Source: the Codex review of the C6 implementation (1031e1c), passes 1 and 2. Decided by the orchestrator for the owner, PROVISIONAL.

## A1. A hidden snapshot applies the pending hide first (review finding 1)

Plan 4.6 says a snapshot that arrives after `visibilityState` became hidden and before the visibility handler runs gives "the same result" as the other order. The code as written in 4.3 does not: `receive` holds the new finish X first, then the handler appends the older waiting entries after it, so the held list is `[X, W…]` instead of `[W…, X]`, and with 20 or more older waiting entries the cap (20) evicts X, the newest.

Rule: in `receive`, when the document is hidden and the toast state still has a shown toast or a waiting entry (the hide has not been applied yet), the hide transition of 4.6 runs first (`toastHide(toastsRef.current)`, then `held.current = holdWaiting(held.current, out.waiting)`, then `updateToasts(out.state)`), and only then `held.current = holdHidden(held.current, step.events, seenAt)`. The hide transition is one function used by both `receive` and the visibility handler, so the texts 6.6 checks (`toastHide(toastsRef.current)`, `holdWaiting(held.current, out.waiting)`, `holdHidden(held.current, step.events, seenAt)`) each still occur. When the handler then runs, it hides an empty state, which changes nothing. Section 10's row "Snapshot between a visibility flip and its handler", "Hidden first: same result", now holds at the cap too. The "Visible first" case (D-C6-13) is unchanged.

## A2. Dismiss is disabled while a dialog is open (review finding 4)

With a toast shown and the Add sheet open, Download disables the focused button while the add request runs, so focus falls to `document.body`. The frame and the rail are inert, the toasts are not (D-C6-1, so they stay announced), and the dialog's Tab trap (`useDialogFocus`) handles Tab only inside the dialog. Tab from the body then reaches a toast's Dismiss button behind the dialog. Section 7 says the dialogs trap focus.

Rule: each toast's Dismiss button carries `disabled={toasts.dialog}`. The `dialog` flag is already in `ToastState` (6.2), so `Toasts`' props do not change (6.6 #3 still holds). A disabled button is not focusable and takes no click; the toast's text stays in the live region and is announced (D-C6-1, D-C6-11). The flag is set by the passive effect of 4.5, so the one-frame gap of CB-6 applies here too: for up to one frame after a dialog opens, Dismiss is still enabled, and no Tab can reach it in that frame because focus is inside the dialog then.

## A3. The thumbnail cache (review finding 5)

Plan 4.1 says "Chromium's own memory cache is the only cache". That is not true: the window uses Electron's default session, whose HTTP cache is on disk (`userData`), so a cacheable thumbnail response can be written there by Chromium. Making the session in-memory, or rewriting response headers, is a main-process change, which C6 excludes (section 2).

Rule: the sentence is replaced by "The main process never fetches the image and Fetchly writes no image file. Chromium's own HTTP cache (memory, and the default session's disk cache under the app's data folder) may keep the response, as it does for any page." The architecture's "nothing is written to disk" is read as "Fetchly writes nothing to disk". Why this is acceptable: the cache sits in the user's own app data folder, next to `jobs.json`, which already holds each job's URL and title; a cached thumbnail tells no more. An in-memory session for the window is recorded in TODO.md as an option for the owner (a main-process change, with its own probe).

## Not changed

- Review finding 2 (a rejected group-cancel IPC call escapes `act`): pre-existing, and kept by plan 4.4 and section 10 ("as today"). TODO.md.
- Review finding 3 (the timer is armed from the state's `left`, not from the time at commit): plan 4.5's text stays; a toast can stay past 6 s by the render latency. TODO.md.
- Findings 4 to 6 of pass 1 (Narrator check, spec gaps, `probeThumb` exhaustiveness): NON-BLOCKING, TODO.md.
