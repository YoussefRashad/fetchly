# Project tree

A map of where things live, not a file list. Dangerous modules are marked ⚠ and covered in
`critical-modules.md`.

## Processes

Electron runs three parts. The renderer never touches Node; it sees only the typed `window.fetchly` bridge.

```
renderer (React, sandboxed) --window.fetchly--> preload --IPC "fetchly:<name>"--> main
main --argv--> yt-dlp (+ ffmpeg)        main --JSON-RPC 127.0.0.1--> aria2 daemon
extension --HTTP POST 127.0.0.1:<port>--> main (local server)
```

## `src/main/` (Node, main process)

| Path | Role |
|---|---|
| `index.ts` | App start: data dir, window (sandbox, context isolation), single-instance lock, server start, hand-off slot and window recovery wiring, IPC registration, quit order |
| `ipc.ts` | ⚠ Every IPC handler (`createHandlers`), argument validation, `Result` wrapping, the port-change flow |
| `server/server.ts` | ⚠ Loopback HTTP listener and the request check order |
| `server/routes.ts` | ⚠ Route table and the four A1 `/v1/*` handlers (pair, hello, status, unpair) |
| `server/handoffRoutes.ts` | ⚠ `/v1/handoff` and `/v1/handoff/result`: body checks, then the slot |
| `server/pairing.ts` | ⚠ Pairing codes, token hashes, server proof, rate limit, `pairing.json` |
| `jobs/state.ts` | Job state machine (transition table) |
| `jobs/queue.ts` | Queue: slots, retries, pause/resume, saving, quit |
| `jobs/store.ts` | ⚠ `jobs.json` and `settings.json` load and save |
| `jobs/validate.ts` | ⚠ Strict load-time validation of persisted files and IPC values |
| `atomicFile.ts` | ⚠ Temp file, fsync, rename |
| `queueLifecycle.ts` | Creates, wires and disposes the queue in one owned order; auto-resume |
| `engineHost.ts` | aria2 daemon start, retry and restart (single-flight) |
| `engines/media.ts` | yt-dlp supervision (spawn, progress, stop, cancel) |
| `workFolder.ts` | Verifies and rotates the working folder for yt-dlp and version checks, reserves retired paths and sweeps earlier empty folders |
| `privateFolder.ts` | The private folder of a resumable or media job: names, `ready.json`, publishing without replacing, deletion |
| `oldPartials.ts` | Finds partial files of Beta 1 for the start notice, read-only |
| `ownedLeaf.ts` | Checks listed regular files and case-only variants before completion, removal and partial cleanup |
| `systemTool.ts` | Resolves PowerShell and taskkill under SystemRoot |
| `ytdlp/environment.ts` | Disables yt-dlp plugin loading for each child |
| `engines/file.ts` | aria2 daemon and JSON-RPC client |
| `engines/engine.ts` | Engine interface shared by both |
| `ytdlp/args.ts`, `ytdlp/parse.ts` | yt-dlp argument building and output parsing |
| `probe.ts` | URL validation and "what is this link" probe (takes the hand-off's Referer and User-Agent; a timeout, cap or abort ends it by a tree kill); `ProbeError`, built only from an `AppReason` or a `ToolReason`; re-exports the probe's reason texts, `serverAnswered` and `isAppReason`, which live in `appReason.ts` |
| `appReason.ts` | X19: every fixed reason text (one `as const` table, `TEXTS`), exported as the branded `AppReason`; `isAppReason`, the allowlist of the hand-off's `probe_failed` message, built once from that table; `serverAnswered`; `toolReason`, which marks a text that may be a tool's own line (`ToolReason`). Imports nothing from the project |
| `handoffHttp.ts` | ⚠ Address checks and the one-hop file request of a browser hand-off |
| `fallback.ts` | ⚠ Candidate host checks and ranking, page and candidate resolution, shared button deadline and outcome precedence |
| `handoff.ts` | ⚠ The hand-off slot (one browser hand-off at a time, resolver to dialog) and the result table the extension polls |
| `logins/passes.ts` | Selects the second probe pass and refuses playlists that need one-shot sign-in |
| `logins/cookiesFor.ts` | Filters cookies for a URL and builds the file probe's per-hop Cookie header |
| `logins/cookieFile.ts` | Writes one Netscape cookie file per yt-dlp process, removes it and sweeps leftovers |
| `logins/oneShot.ts` | Holds cookies by job ID in main memory and supplies them at start |
| `logins/safeReason.ts` | Maps cookie-run probe and engine diagnostics to fixed Fetchly reasons |
| `logins/wiring.ts` | Wires the sign-in step, signed-in probe and sweep after successful stray cleanup |
| `windowRecovery.ts` | Shows the window; reloads one whose renderer crashed; `closed` and crash callbacks that ignore a replaced window |
| `extras.ts` | Per-job headers (`headersFor`: Referer and User-Agent) and the sign-in step behind `QueueDeps.extrasFor` |
| `killTree.ts` | Ends a child process and its descendants (`taskkill /T /F`); used by the media engine and the probe |
| `binaries.ts` | ⚠ Fetch and checksum-verify the three tools |
| `toolGate.ts` | Serializes stray cleanup, probes and tool updates |
| `strays.ts` | Ends leftover tool processes from `%APPDATA%\fetchly\bin` at start |
| `fileSafety.ts` | ⚠ Mark-of-the-Web, runnable-file confirmation |
| `naming.ts` | Output file names |
| `shell.ts`, `shellText.ts`, `shellStrings.ts` | Tray, notifications, dialogs; EN/AR main-process strings |
| `appearance.ts` | Language and theme from settings and Windows |

## Other source

| Path | Role |
|---|---|
| `src/preload/index.ts` | `contextBridge` exposure of `window.fetchly` (CommonJS: sandboxed preload) |
| `src/shared/types.ts` | Types used by both sides, including `FetchlyApi` and `Result<T>` |
| `src/shared/protocol.ts` | ⚠ Browser wire protocol: limits, formats, error tokens, proof input |
| `src/shared/i18n.ts`, `text.ts` | Language resolution, direction, isolates, control-character checks |
| `src/renderer/src/` | The window: `App.tsx`, `components/`, `strings.ts` + `strings.ar.ts`, `banners.ts`, `format.ts`, `handoffModel.ts` (pure: what the window does with a hand-off offer, and the pasted-link race rules) |
| `extension/` | ⚠ MV3 extension for Chrome and Edge, built into `extension/dist/` (see below) |

### `extension/` (⚠ sensitive)

| Path | Role |
|---|---|
| `manifest.json` | Permissions (`contextMenus`, `cookies`, non-blocking `webRequest`; http, https and loopback host access) and the content script entry |
| `src/service-worker.ts` | Worker start: builds the client and both stores, registers popup, hand-off and candidate listeners at the top level |
| `src/popup.ts`, `src/lib/{popupModel,view,pairingInput}.ts` | The popup: pairing form and status |
| `src/lib/store.ts`, `client.ts`, `messages.ts` | ⚠ The token store (IndexedDB), the one `call` to the app (hello proof, token, no retry), the popup's message handlers |
| `src/lib/handoff.ts` | ⚠ Worker side of the hand-off: message checks, the X12 and X20 throttles, the context-menu item, the poll reply, result-to-toast mapping |
| `src/lib/handoffInput.ts` | Builds the hand-off and converts eligible browser cookies to the wire format |
| `src/lib/candidateModel.ts` | Classifies responses, validates per-tab records and selects candidates for the clicking document |
| `src/lib/candidateStore.ts` | ⚠ Ordered IndexedDB transactions, per-tab limits, click reads and age sweeps |
| `src/lib/candidates.ts` | ⚠ Observes request headers, correlates Referers, handles navigation and cleanup |
| `src/lib/contentModel.ts` | Pure: poll loop, toast state, click gate, video choice, button placement, worker-message checks |
| `src/content.ts` | ⚠ The content script: DOM glue only (button, toast, observers, teardown); built as a classic script |
| `src/lib/strings.ts` | EN and AR texts for the popup, the button, the menu item and the toasts |
| `vite.config.mjs`, `vite.content.config.mjs` | Build pass 1 (popup and worker) and pass 2 (`content.js`, an IIFE); `npm run build:ext` runs both |

## Tests and tooling

| Path | Role |
|---|---|
| `tests/` | Vitest specs mirroring `src/main` (`jobs/`, `engines/`, `server/`, `ytdlp/`, `renderer/`), and `extension/` for the extension |
| `tests/fakes/` | `fake-ytdlp.mjs` (scripted child process) and `fake-aria2.ts` (in-process RPC stand-in) |
| `tests/fallback.test.ts` | Candidate host rules, ranking, resolver budgets and outcome precedence |
| `tests/handoffResolver.ts` | Controlled resolver for slot and IPC specs, with separate page and resolved values |
| `tests/extension/candidateModel.test.ts` | Response classification, per-tab changes, document selection and aging |
| `tests/extension/candidateStore.test.ts` | IndexedDB transaction order, record limits, deadlines and failures |
| `tests/extension/candidates.test.ts` | Worker listeners, Referer tracking, recent requests and button hand-off |
| `tests/extension/fakeIdb.ts` | A4b store and collector specs opt into `ordered: true` to start overlapping readwrite transactions in creation order. A2 uses the original default |
| `tests/helpers.ts`, `tests/wait.ts` | `makeJob`, `makeSettings`, `appText` (an app text typed `AppReason` for a spec's `ProbeError`; throws on anything `isAppReason` refuses), `waitFor`, `sleep` |
| `tests/appReason.test.ts` | `isAppReason`: only Fetchly's own fixed reasons pass (X19), so the page receives one of the table's values or `server answered N`; a tool line passes only when it is word for word one of them (it is then that text), every other tool text fails; every `RULE_REASONS` entry is accepted (run time, which `tsc` does not prove); `toolReason` and `ProbeError` keep their text |
| `tests/guards/appReasonBrand.test.ts` | Guard spec (amendment 5): parses every `.ts` and `.tsx` file under `src/` with `ts.createSourceFile` and checks what `tsc` cannot: `toolReason` called once, only in `probe.ts`; no assertion or type predicate naming `AppReason` or `ToolReason` outside `appReason.ts`; no subclass of `ProbeError`; the accepted set built once from `TEXTS`. Catches honest mistakes, not a security boundary |
| `tests/types/` | Types-only files (`*.types.ts`), checked by `npm run typecheck` and never run by Vitest; `appReason.types.ts` pins what `tsc` rejects and accepts as a `ProbeError` argument |
| `e2e/real/` | Opt-in Playwright driver for the manual checklist (real sites, real tools) |
| `.github/workflows/ci.yml` | Typecheck, lint, test, build on Windows, Node 22 and 24 |
| `docs/` | Manual checklists (living), screenshots, `superpowers/` design spec and frozen plans |
