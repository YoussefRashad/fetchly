# Fetchly Dock

Design reviewed · Owner-approved dimensions · Implementation planning

## Experience

While another app has focus, a small always-on-top window shows transfer speed, active count and a wave with depth. Hover, click or keyboard activation expands it into a short transfer list. Users can pause or resume a specific job, change the speed cap, drop a link for review or return to the full queue. Completion briefly changes the wave and shows a check mark. A static equivalent carries the same information with motion off.

Start with a compact mode for the existing window. This keeps one queue subscription, one sound controller and one owner of Add and browser handoffs. The main tradeoff is that the full queue and Dock cannot appear side by side. A second window would require separate focus, lifecycle, event ownership and preload decisions. Revisit that option only if simultaneous use matters.

## Window and interaction contract

| State | Visible content | Transitions |
| --- | --- | --- |
| Full | Current Pulse or Atlas view and a labelled Dock action | Enter only after startup succeeds and dialogs close. Remember focus, queue anchor, current view and normal window bounds. |
| Compact | 320 × 94 logical pixels, aggregate speed, active count, wave and expand button | Hover briefly, activate with keyboard or click, or drag a supported link over the surface. Provide a dedicated draggable region away from controls. |
| Expanded | 424 × 416 logical pixels, up to three active or paused jobs, more count, speed control and Open Fetchly | Collapse after a proposed 1.5 seconds outside the surface. Suspend collapse during focus, drag, commands and error handling. Escape collapses. Open Fetchly restores the main window. |
| Hidden or recovering | Existing tray and recovery behavior | Tray Open always restores a reachable full window. Quit retains existing shutdown semantics. Restart in full mode. |

- Keep expansion anchored to the nearest work-area edge so the pointer stays on the surface. Clamp both sizes to the current display. Handle scaling, unplugging a monitor, negative coordinates and moving the taskbar. If controls cannot fit, return to full mode.
- Entering Dock snapshots normal bounds, maximized state, minimum size and always-on-top state in the main process. Unmaximize before shrinking. Temporarily adjust the current 720 × 480 minimum. Restore the original minimum, reachable bounds, topmost state and maximization on exit or partial failure. Serialize transitions and reject obsolete requests from replaced windows. A failed transition must leave an accessible route back.
- Limit IPC to allowlisted mode requests from the current trusted main frame. Validate unknown arguments and sender in main. Keep geometry and topmost decisions in main. Expose no generic window control or additional preload surface beyond the typed mode operation and state needed by the renderer.
- Hover and completions leave keyboard focus in the working application. Support keyboard-only expansion, collapse and return. Restore the original control or queue heading if the item disappeared. Avoid hiding a focused control. Use English and Arabic, RTL layouts, clear accessible names and a text status independent of color.
- Keep titles out of compact mode and conceal URLs, paths and thumbnails. Show only necessary job labels expanded. Reuse the adaptive Canvas transfer scene for the 3D effect. Stop continuous drawing while idle or hidden. Follow reduced-motion settings and play a completion cue at most once through the existing opt-in sound controller.
- Show unknown progress as indeterminate. Bind each control to a job ID and recheck current eligibility before dispatch. Keep pending actions disabled and surface localized errors. Use the existing global speed setting and its semantics, including zero for unlimited. Apply changes to fresh settings, prevent concurrent saves and display the confirmed value or warning. Avoid promising immediate speed changes for running tools.
- On a supported plain-text or URI-list drop, prevent navigation, remove URI-list comment lines and restore the full window for [Smart Paste review](smart-paste.md). Reject files and HTML-only payloads. Preserve any existing draft. A browser handoff requiring Add also restores the full window through existing ownership rules. No automatic downloads, extra queue, media playback or persistent Dock preferences.

## Prototype findings to preserve

The [interactive study](prototypes/index.html) opens expanded for comparison. It uses 424 × 416 expanded and 320 × 94 compact. The owner approved these dimensions after comparing the 384 × 300 alternative, where the third transfer required scrolling. These sizes refer to the usable content area in device-independent pixels. Keep the speed and return actions fixed while only the list scrolls. Test the pointer response of the wave and expose a drop hint on hover and keyboard focus. The [critique](prototypes/critique.md) records the checks and remaining native verification.

## Implementation sequence after approval

| Slice | Files to change or create | First failing check |
| --- | --- | --- |
| Native state and recovery | `src/main/dockWindow.ts`, `src/main/index.ts`, `src/main/windowRecovery.ts`, `src/main/shell.ts`, `tests/dockWindow.test.ts` | A maximized window enters Dock, loses a monitor and restores on a visible display with its minimum size and topmost flag restored. |
| Narrow bridge | `src/shared/types.ts`, `src/preload/index.ts`, `src/main/ipc.ts`, `src/main/index.ts`, `tests/dockIpc.test.ts` | Invalid modes, extra arguments and stale senders cause zero window mutations. |
| Renderer and motion | Under `src/renderer/src/`, add `model/dock.ts` and `components/FetchlyDock.tsx`. Integrate `App.tsx`, `components/TransferScene.tsx`, `queueCommand.ts`, `useSound.ts`, `styles.css`, `strings.ts` and `strings.ar.ts`. | A focused Pause stays usable across updates. One completion produces one event even while switching modes. |
| Integration | `tests/renderer/dock.test.ts`, `e2e/ui/dock.mjs`, `e2e/ui/synthetic.mjs`, `e2e/ui/pulse-atlas.mjs` | Drop opens review once. No probe occurs before approval. Returning restores the correct Pulse or Atlas anchor. |

The pure native geometry tests and renderer interaction tests can start in parallel after agreeing on the mode contract. Drop integration depends on the review entry point.

## Acceptance and rollback

Proposed test files and case names become runnable with the slices above.

```powershell
npx vitest run tests/dockWindow.test.ts tests/dockIpc.test.ts tests/renderer/dock.test.ts
npm run build
node e2e/ui/pulse-atlas.mjs --case dock
```

Exercise empty, paused, merging, unknown-size and failed jobs, fast repeated toggles, close while expanded, rejected speed changes, a removed job and a drop during a handoff. Follow the [shared gates](README.md#verification-for-both-drafts). With approval, use real Electron on a scratch profile under the shared lock to verify topmost behavior, external focus, tray recovery, DPI changes, maximization and monitor removal. Record unavailable hardware scenarios as unverified.

Rollback restores full-window mode before removing the entry point, bridge and mode controller. Keep tray Open and crash recovery independent of Dock. No storage migration is proposed. Any future persistence needs a separate compatibility review and fixtures.
