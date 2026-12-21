# A6 Stored Logins Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status** — Draft amendment, 21 December 2026. Planning only. The proposals below await owner approval and critique. No release commitment.

**Owner review** — Pending in the [review checklist](../../TODO.md#pending-owner-review--2026-12-21). Committing or merging this document preserves the draft and leaves D1–D4 open. It does not freeze the amendment.

**Goal** — Let someone explicitly save a website session from the paired Full extension, reuse it for eligible media in Fetchly after a restart, and revoke it from the desktop.

**Architecture** — The Full popup owns consent. The existing authenticated loopback service accepts saves. Electron main owns encrypted storage, use and revocation. The desktop renderer sees management metadata only. A5 remains the one-use path. A6 adds one conditional probe and a separate decision at media job start.

**Tech stack** — Windows, Electron 45.4.1, React 19, strict TypeScript, Chrome/Edge MV3, Vitest and opt-in Playwright.

**Spec** — Read the [Phase 2 architecture](../superpowers/plans/2026-11-22-phase2-architecture.md) and [frozen A6 contract at f0a3a83](https://github.com/YoussefRashad/fetchly/blob/f0a3a83282524aeea98018e968cd622e43057c46/docs/plans/2026-11-29-phase2-a6-stored-logins.md) together. The latter lives on `feat/phase2-a6`. Its E1–E26 and §9 test cases carry forward except where amended below. Leave both originals intact. This draft targets the local `codex/settings-update` tree at `1e85603` plus pending workspace changes, including the newer Scheduler, Library and Settings flows. Record the exact implementation baseline before starting.

## What changes for the user

1. Pair the **Full** extension, open an eligible site and choose **Save sign-in** in Compact. Existing one-use downloads work as before. Nothing is saved by pairing, viewing a preview, or opening the popup.
2. A second view shows the exact website in isolated left-to-right text. Suggested copy follows.

   > Save your sign-in for **video.example**? Fetchly will keep a local copy of this site's session cookies and use it for matching media downloads, including scheduled downloads and links from other sources. Saving again replaces the previous sign-in. You can remove it in Settings → Browser.

   Focus **Cancel** first. Only **Save sign-in** confirms. Show a durable success, an actionable failure or an uncertain outcome directing the user to Settings. Never imply the account has been verified by the website.
3. A link that requires sign-in gets one extra eligible check. For an expired sign-in, explain how to sign in on the website and save again. The desktop never asks for a password.
4. **Settings → Browser → Saved sign-ins** shows the website, saved date, status, and **Remove**. Removal is immediate and separate from Settings Save. Explain that disconnecting the browser leaves saved sign-ins in place and that removal does not sign the user out of the website. A process already running can finish with its existing session.

## Global Constraints

- Scope is one explicitly authorized session per eligible host per desktop profile. No password collection, profile imports, account switching, cloud sync, DRM handling, new telemetry, silent refresh or change to A4-Q10. No public release, extension deployment or migration of jobs, settings or pairing in this work.
- Use only synthetic sessions in automated tests. Keep secrets out of logs, exception messages, fixtures copied from users, job JSON, Settings, renderer IPC, previews, diagnostics, crash reports under app control and review materials. Expose only fixed error codes and approved metadata.
- Respect [server rules](../../src/main/server/AGENTS.md), [queue rules](../../src/main/jobs/AGENTS.md), [extension rules](../../extension/AGENTS.md) and [critical modules](../../.ai/context/critical-modules.md). No direct changes to frozen plans. Owner reviews sensitive and persistence diffs before any commit. No publication or Git integration is authorized by this plan.
- Preserve signed hello, pairing, A5 cleanup and safe error handling. No new extension permissions. The [Chrome Web Store data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) treats authentication cookies as sensitive. Keep Store permission, bundle, disclosure and behavior tests separate from Full.
- Use the [Electron safeStorage async API](https://www.electronjs.org/docs/latest/api/safe-storage) after app readiness. Windows protection has a same-user trust boundary. Site metadata remains visible on disk. The existing A5 tool path can temporarily materialize session data on disk. Explain these limits without claiming complete protection from local software.
- English and Arabic parity throughout, including pending, disabled, uncertain and failure states. Use Western digits, the project download terminology and bidirectional isolation. Maintain Compact sizing and Settings navigation.

## Decisions to settle before freeze

| ID and frozen references | Recommended contract | Trade-off to approve |
| --- | --- | --- |
| D1 · E1, E3–4, E6–7, E13, Q8–10 | Require an exact public HTTPS host on the standard port. Keep `www` distinct. No parent, sibling or subdomain inheritance. Reject ambiguous, out-of-scope or incomplete inputs as a whole. | Separate saves for aliases. Some sites using shared-domain sessions will remain unsupported. This narrows the November suffix rule. |
| D2 · E14–22, Q7, Q12–14 | Keep E20 automatic use at each eligible media start, even if discovery was public, the job was already queued, or the link came from Store. Show this explicitly at consent. Retain A5 precedence. | Broader than using only sign-in-gated links. A per-job opt-in design would need a separate persistence and UX decision. |
| D3 · E9–13, Q1–5, Q11 | Keep inaccessible ciphertext disabled. Require a successful atomic write before acknowledging a save. Disable deleted sessions immediately, show pending removal until durable. | An inaccessible record can occupy a slot. Disk failures need visible recovery. No silent loss on a temporary crypto failure. |
| D4 · E2, E5–8, E24–26, Q15 | Enable saving only in the paired Full popup. Use two explicit steps, a bounded confirmation lifetime and a fresh context check. Unpairing prevents new saves and leaves existing desktop grants intact. | Store users can manage a desktop grant created elsewhere. Store never requests or receives one. |

**D1 release condition** — Exact host matching controls the initial decision to use a grant. A tool can follow redirects or make secondary requests. Require host-only, secure session scope at the tool boundary and preserve path restrictions. Never widen a cookie's original scope. Prove the behavior with controlled redirects to a sibling, a child host, HTTP and an unrelated origin, including a case where the tool tries another port. Port isolation and browser SameSite behavior cannot be inferred from a cookie file. Block the affected flow if the agreed isolation cannot be enforced. Report incompatible sites without replacing a working session.

**D2 release condition** — Review the possibility of a signed-in probe revealing private metadata before the user confirms Add. A browser handoff gives the page a generic result only. Keep private titles and playlist details inside the trusted desktop review surface. Test cancellation before Add, handoff expiry and revocation separately from removal of existing download history.

## Review Focus

1. Wrong-site or stale consent after navigation, popup closure, pairing rotation or a partial read — T1, T3, T4.
2. False success, stale deletes, file collisions and corrupt or newer storage — T2, T6, T7.
3. Private metadata returned from a public cache, candidate probe or stale handoff — T5, T7.
4. Late child launch after revocation, cancellation, shutdown or one-shot loss — T5, T6.
5. Store bundle exposure, bilingual recovery and unintended disclosure through IPC or tools — T3, T4, T7, T8.

## Execution order

T1 fixes interfaces and red tests. T2, T3, T4 and T5 can then use fakes in parallel. One integration owner maintains shared types, errors, wiring and bootstrap. T6 joins storage and probing to the queue. T7 joins storage to Settings and startup. T8 runs on the integrated tree. For each task, add the failing case first, verify the failure reason, implement the smallest change, rerun the same command, then check the neighboring regressions. Keep the frozen §9 mutation checks unless replaced by a named test of an approved delta.

### T1 · Pin compatibility and host policy

**Files** — `src/shared/protocol.ts`, new `src/shared/loginSite.ts`, `src/shared/types.ts`, `src/shared/errors.ts`, `tests/server/protocol.test.ts`, new `tests/logins/site.test.ts`, `tests/errorTable.ts`.

- [ ] Record the selected base and pending dependencies. Verify A5, both extension builds, current queue extras, Scheduler, Library, Settings and the literal-name fix are present. Map every frozen §9 row to a test or an explicitly approved replacement before implementation.
- [ ] Write a shared table for mixed case, normalized ASCII host, IDN display, exact `www`, subdomain, suffix lookalikes, public suffix only, trailing dot, IP, single label, local names, credentials, port and scheme. Both ends must produce the same result. Treat the host as a selector, never as proof of network safety.
- [ ] Define `siteOf(unknown): string | null` and validate the canonical site again in main. Use a reviewed offline public-suffix data source including private suffixes for eligibility. Record dependency, license and update policy at critique. Fail closed if eligibility cannot be established. No DNS lookup or handwritten suffix guesses.
- [ ] Pin the success metadata, fixed errors and management view. Keep `login_expired` on the existing wire. Preserve old-client compatibility and test an older desktop refusing the save without changing pairing.

???: `npx vitest run tests/server/protocol.test.ts tests/logins/site.test.ts tests/errorCodes.test.ts`

### T2 · Build the local store and protect its files

**Files** — new `src/main/logins/store.ts` and `electronSealer.ts`, `src/main/reservedDir.ts`, `src/main/atomicFile.ts`, `src/main/fileSafety.ts`, `src/main/mediaTasks.ts`, `src/main/videoPlayback.ts`, new `tests/logins/store.test.ts` and synthetic fixtures, `tests/reservedDir.test.ts`.

- [ ] Start with missing, valid, malformed, duplicate, oversize, unavailable-key, swapped-site, interrupted-write and unknown-version fixtures. Prove that a failed replace preserves the previous record and a stale delete cannot remove its replacement.
- [ ] Specify v1 `logins.json` with version and at most 64 unique entries. Each entry contains `site`, integer `savedAt` in 0–8640000000000000, `count` in 1–300 and canonical base64 `blob` of 4–1048576 characters. Cap reads at 65 MiB before parsing. Validate the decrypted envelope version, site, timestamp, count and contents against the outside record. Never cache plaintext.
- [ ] Implement an injectable adapter for `isAsyncEncryptionAvailable()`, `encryptStringAsync()` and `decryptStringAsync()`. Consume the decrypted result explicitly. Honor a re-encryption recommendation only for the same live revision through the serialized writer. No plaintext fallback. Bound outstanding operations and ignore late results after invalidation.
- [ ] Keep `view()` metadata-only. Serialize `save`, `remove`, `verify` and `flush`. Give each entry a fresh opaque revision across replacements and re-creation. An async `match(url, signal)` returns a short-lived internal grant or no match. A revision check must still pass at use time. Honor E9a's nonthrowing public contract.
- [ ] A failed save returns unavailable and leaves the prior entry unchanged. Remove invalidates the revision immediately. On write failure keep a visible tombstone and retry the current complete snapshot every 30 seconds and on quit. A crash before durable removal can restore the old disk entry. Never replay a stale snapshot over a later save.
- [ ] Quarantine malformed v1 only by a safe, non-overwriting move with notice. For unreadable files, failed quarantine, unsafe paths and future versions, enter read-only mode without clobbering anything. Disable individual unverifiable entries and offer removal or re-verification on restart. No automatic purge or new age rule.
- [ ] Reserve the store, temporary sibling and quarantine namespace against new and restored targets, aliases and links. Cover Add, playlist, Smart Folders, media output, playback, open and destructive actions. Allow history-only removal. Validate the private write target and parent before write and replace. Exercise reparse points, collisions and parent retargeting. Preserve existing atomic writer callers.

???: `npx vitest run tests/logins/store.test.ts tests/reservedDir.test.ts tests/ipc.test.ts tests/jobs/queue.test.ts`

### T3 · Accept authorized saves in main

**Files** — `src/main/server/routes.ts`, `server.ts`, new `loginRoutes.ts` in the same directory, new `tests/server/loginRoutes.test.ts`, existing server rig and endpoint specs.

- [ ] Prove every rejected request leaves the store untouched. Cover wrong origin or token, method, preflight, invalid content type, oversized and malformed bodies, unknown fields, invalid scope, duplicate input, saturation, rate limit, unpair and shutdown while saving.
- [ ] Register only `POST /v1/logins` in the existing authenticated route table. Preserve the existing host, origin, method, content type, bounded body, token and rate checks. No web-page CORS or HTTP list, read or delete endpoint. Keep signed hello and protocol negotiation unchanged.
- [ ] Accept only the two fields `site` and `cookies` under the existing 512 KiB large-body limit. Apply the shared validators, exact-host policy and 1–300 count again in main. Reject the whole request on invalid scope. No truncation. Ensure the async route handler is awaited and all failures map to a fixed response.
- [ ] Bind the request to a live pairing generation. Recheck at the serialized commit boundary after asynchronous preparation. An unpair before that boundary cancels the save. An unpair after commit retains it under D4. Return only `site`, `savedAt` and `count` after durable success. Use fixed `400 bad_request`, `400 bad_site` and `503 storage_unavailable` outcomes as appropriate. Never echo input. No automatic retry on ambiguous completion.

???: `npx vitest run tests/server/loginRoutes.test.ts tests/server/server.test.ts tests/server/endpoints.test.ts tests/server/protocol.test.ts`

### T4 · Add the Compact consent flow to Full

**Files** — `extension/popup.html`, `extension/popup.css`, `extension/src/popup.ts`, `extension/src/service-worker.ts`, `extension/src/lib/{view,messages,popupModel,client,strings}.ts`, new `extension/src/lib/loginInput.ts`, `extension/vite.config.mjs`, `tests/extension/`.

- [ ] Test the Full flow from offer to confirmation, pending, saved, failed and uncertain. Test keyboard cancel, duplicate clicks, closure, navigation, switched tabs or browser profiles, worker restart, stale pairing, private browsing, malformed messages and a forged content-script sender. No website session access on offer, cancellation or timeout.
- [ ] Bind confirmation in memory to the trusted popup, tab, origin and pairing generation for at most 60 seconds. Revalidate before session access and submission. A change or expired context requires a fresh choice. Closing before submission cancels the request. A lost response after submission must advise checking Settings before another attempt.
- [ ] Keep access inside the authorized Full worker. Exclude private and partitioned contexts. Apply D1 consistently to the existing validated data model. A missing, invalid, rejected or late input from either E6 source fails the entire operation. Test both failure orders, empty, over-limit and racing results. A genuine empty result gets different copy from a browser read failure. Preserve the previous record on every pre-submit failure.
- [ ] Verify EN/AR copy, focus return, a long host, readable disabled state and no raw error text. Preserve pairing, recheck, unpair, preview drag and one-shot controls. Use `__FETCHLY_STORE__` to exclude this capability from Store at build time. Inspect both built manifests and bundles for new permissions, reachable save handlers, route literals and consent UI. The Store build must contain none of the new capability. Keep token and pairing logic in the worker and render popup text through `textContent`. The current protocol authenticates pairing. It cannot attest the distribution channel.

???: `npx vitest run tests/extension`

### T5 · Resolve eligible links without cross-session reuse

**Files** — `src/main/logins/{passes,wiring,safeReason}.ts`, `src/main/{probe,fallback,handoff,linkChecks,appReason,ipc}.ts`, `src/renderer/src/usePasteBatch.tsx`, `src/renderer/src/model/directBatch.ts`, `src/renderer/src/components/{UrlBar,PlaylistSync}.tsx`, `tests/logins/passes.test.ts`, `tests/{probe,fallback,handoff,linkChecks,ipcHandoff}.test.ts`.

| Entry point | Probe policy | Later start |
| --- | --- | --- |
| URL bar, individually reviewed Smart Paste link | Public first, eligible saved fallback | D2 for media |
| Full menu | Preserve public then eligible A5 one-use, then eligible saved fallback | Only pass 2 owns the one-use handoff |
| Browser button, Store handoff | Public page then eligible desktop fallback. No new Store session access | D2 for media |
| Candidate discovery, direct-file batch discovery, Playlist Sync refresh | Anonymous only | D2 only for an explicitly queued media item using its own URL |
| Plain files, aria2, Find Media, remote clipping, conversion, playback | Keep existing independent paths | No saved sign-in |

- [ ] Write a decision table test for every row. Split the current shared desktop probe entry points where needed. Restrict policy in main. Renderer-provided flags cannot widen it. Preserve anonymous desktop direct-file detection by omitting browser headers, sign-in and cookie-file options in the public pass. Keep pasted ZIP, preview and cancellation regressions.
- [ ] Preserve A5 ordering. Only a non-file `ProbeError(LOGIN_REQUIRED)` from the last attempted public or one-use pass, or a pass-2 playlist, can trigger one saved attempt. No trigger on a bare 401/403, unsupported input, file handover, timeout or cancellation. With no usable grant preserve the prior error or `PLAYLIST_SIGN_IN` for the playlist case.
- [ ] Use the existing media-only tool path for pass 3. Block generic/direct and file fallback with that grant. Resolve media or playlist. Map a second login requirement to `LOGIN_EXPIRED` through the safe classifier. Preserve other fixed reasons. Never retry expired sessions automatically. Keep the existing wire status and generic page-facing guidance without exposing saved-site membership.
- [ ] Extend `Resolution.pass` to `1 | 2 | 3`. Only 2 retains an A5 handoff. Preview is non-consuming until Add. Invalidate pending saved results on revocation. Keep the 60-second foreground cache anonymous-only and generation-aware. A new generation must discard stale in-flight writes. Test independent handoff expiry and no cross-context reuse of authenticated titles, URLs or playlist contents.
- [ ] Apply one deadline including tool-gate waits, crypto, all passes and cleanup scheduling. Keep button at 100 seconds total, with existing candidate limits of 20 seconds and 5 seconds minimum to start. Cap menu resolution at 110 seconds within the 120-second poll window including 10 seconds for acknowledgement. Use fake clocks for waiting, abort, late completion and cleanup. Do not assume three subprocess limits alone bound the operation.

???: `npx vitest run tests/logins/passes.test.ts tests/logins/wiring.test.ts tests/probe.test.ts tests/fallback.test.ts tests/handoff.test.ts tests/linkChecks.test.ts tests/ipcHandoff.test.ts`

### T6 · Revalidate each media run

**Files** — new `src/main/logins/storedSignIn.ts`, `src/main/logins/{oneShot,wiring,cookieFile}.ts`, `src/main/extras.ts`, `src/main/engines/{engine,media}.ts`, `src/main/jobs/queue.ts`, `src/main/queueLifecycle.ts`, `src/main/toolGate.ts`, `tests/logins/` and `tests/guards/`.

- [ ] Prove one-shot precedence at start, resume, retry, scheduled wake, restored jobs and playlist children. A missing marked one-shot after restart keeps its existing failure and cannot silently switch to a saved account. A media item without that marker evaluates its own current URL every start. Files never ask for a grant.
- [ ] Preserve synchronous `composeExtras` and queue admission. Supply a lazy, cancellable main-only loader after the run is registered and before child launch. Keep work-folder guards, dynamic folder lookup, shared tool gating, retry rules and slot accounting. No persisted session reference or renderer-controlled identity.
- [ ] Recheck the live run identity, cancellation and grant revision after waits and immediately before each spawn. If changed between quality selection and transfer, stop the run with safe guidance. Never mix two sessions within a run. A started child may finish. The next start re-evaluates from scratch. On stop, late failure, timeout and quit release the slot once and clean temporary files using A5 ownership rules.
- [ ] Cover stored and one-use origins in both classifier paths. Preserve `killThenSweep` ordering after confirmed stray cleanup. Seed tests with synthetic canaries and assert absence from application output, argv values, jobs, renderer snapshots and error messages. Exercise child startup failure, unavailable tool, pause during decryption and simultaneous scheduled starts. Keep A5 guard strength and add A6 composition mutants.

???: `npx vitest run tests/logins tests/guards tests/jobs/queue.test.ts tests/engines/media.test.ts tests/engines/file.test.ts tests/queueLifecycle.test.ts tests/toolGate.test.ts`

### T7 · Wire lifecycle, Settings and revocation

**Files** — `src/main/{index,ipc,shellStrings,shellText}.ts`, `src/preload/index.ts`, `src/shared/{types,errors}.ts`, `src/renderer/src/components/SettingsDialog.tsx`, new `SavedSignIns.tsx` beside it, `src/renderer/src/{styles.css,strings.ts,strings.ar.ts}`, new `tests/ipcLogins.test.ts` and `e2e/ui/saved-sign-ins.mjs`.

- [ ] Test a cold start with a pending scheduled job. After Electron readiness load and verify the store before serving requests, opening the window or dispatching restored jobs. Bound verification and keep ordinary startup usable on failure. Preserve existing startup notices. During quit block new work, stop the server and retries, invalidate late operations and flush within the current five-second shutdown budget.
- [ ] Add `logins()` and `deleteLogin(site, revision)` through the explicit main-window IPC allowlist. Check sender identity, current top frame, arity and every value. Reject Dock, stale windows, subframes, unknown sites and stale revisions. Return only approved management metadata, an opaque change identifier and recovery flags. No cookies, ciphertext, account names, paths or raw exceptions.
- [ ] Put the list under paired browsers, visible even when disconnected. Refresh while visible with one outstanding poll at most every second. Ignore older responses after removal, replacement and unmount. Preserve unsaved Settings drafts. Confirm the isolated site and focus Cancel. Restore focus to the next row or heading and announce state changes once.
- [ ] Test failed deletion with a persistent warning that a restart may restore the sign-in. Retry until durable, distinguish already removed from replaced, and never let an old dialog remove the newer record. Check disabled storage, unreadable entries, unknown future versions, empty list, maximum list and recovery. Preserve Settings section scrolling, overlays and theme preview.

???: `npx vitest run tests/ipcLogins.test.ts tests/ipc.test.ts tests/ipcPairing.test.ts tests/dockIpc.test.ts tests/renderer tests/shell.test.ts tests/appReason.test.ts tests/errorCodes.test.ts`

### T8 · Demonstrate acceptance and document release boundaries

**Files** — `README.md`, `docs/persistence.md`, `docs/api-conventions.md`, `docs/chrome-store-privacy.md`, `docs/manual-checklist-phase2.md`, `.ai/context/critical-modules.md`, `TODO.md`, `tests/extension/build.test.ts`, `e2e/ui/saved-sign-ins.mjs`.

- [ ] Record EN Light and Arabic Dark results at 1120×650 and 720×480, keyboard-only, long host, pending and recovery states. Reverse the themes for a smoke pass. Verify no clipping, repeated live announcements or lost Settings changes. Check real browser popup focus and tab identity separately from mocks.
- [ ] On a disposable Windows profile with synthetic sessions, demonstrate Full consent → save → cold restart → eligible link → media → remove → restart → anonymous behavior. Repeat with an existing A5 one-shot, a replaced session, expired session, failed deletion, scheduled wake, a mismatched playlist child and a direct file. Check the Store artifact separately. Record browser and OS versions, outcomes and sanitized counts only. Do not install over a personal extension.
- [ ] Verify temporary-file cleanup on success, failure, cancellation and crash recovery. Validate that the release artifact contains no fixture, session material or test-only capability. No evidence from synthetic runs should be described as live site acceptance.
- [ ] Document consent, exact-host limitations, the local data lifecycle, browser unpairing, expiry, desktop reuse from Store links, temporary tool storage, restart behavior, uninstall and rollback. Keep user-facing copy short. Document the Full / Store distinction in both distribution guides. Record remaining manual checks and non-blocking findings in TODO.
- [ ] Run all gates from the primary clone. Stop on any failure. Require a fresh independent sensitive review of approved deltas, redaction boundaries and frozen §9 coverage. Resolve blockers and re-run affected checks. Owner reviews sensitive diffs and the new file format before commit.

???: `npm run typecheck`

???: `npm run lint`

???: `npm run build`

???: `npm run build:ext`

???: `npm run build:ext:store`

???: `npx vitest run tests/extension/build.test.ts tests/extension/manifest.test.ts`

**Serialized verification** — From the primary clone root in PowerShell, acquire the machine-wide lock exclusively before the full suite or an authorized app run. If acquisition fails, wait and retry later. An existing lock always belongs to another run. Run the following only after the new offline harness exists and real-app permission applies.

???: `& { $ErrorActionPreference = 'Stop'; $path = Join-Path (Split-Path -Parent (Get-Location).Path) '.fetchly-suite.lock'; $lock = [IO.File]::Open($path, 'CreateNew', 'Write', 'None'); try { npx vitest run --maxWorkers=2; if ($LASTEXITCODE) { throw 'Vitest failed' }; node e2e/ui/pulse-atlas.mjs --case all; if ($LASTEXITCODE) { throw 'UI failed' }; node e2e/ui/saved-sign-ins.mjs; if ($LASTEXITCODE) { throw 'A6 failed' } } finally { $lock.Dispose(); Remove-Item -LiteralPath $path } }`

The manual browser and native Windows checks use the same exclusive lock for their complete lifetime. Use a separate run and leave no child process running when releasing it. Mark hardware or browser cases unverified if unavailable.

## Migration and rollback

- A missing file means an empty store. Create it only at first durable save. No implicit conversion from A5, no changes to existing pairing, jobs or Settings schemas. Verify fixtures for a previous installation with no store and a newer unsupported store. A same-user restart must retain an intact record.
- Before a planned downgrade, remove all grants in Settings, verify durable completion after restart and close Fetchly. Older builds can ignore the file and lack the new reserved-path guards. Reverting code alone leaves encrypted state on disk.
- If Settings cannot confirm deletion, warn the owner. With the app stopped, identify only the verified profile's store, temporary and quarantine files for owner-directed cleanup. Never delete or overwrite unknown data automatically. Revocation of the website session remains a separate action at the website.
- Roll the extension and desktop back independently in a disposable profile. Test old extension with new desktop, new extension with old desktop, fresh profile and re-upgrade. Verify A5, queue recovery and ordinary downloads remain usable.

## Exit criteria

The implementation is ready for owner review only when D1–D4 have recorded decisions, all accepted frozen and amended tests pass, both distribution artifacts meet their privacy contracts, no blocker remains, and the checklist separates observed results from unverified scenarios. A draft, a passing mock or a successful build alone cannot establish readiness.
