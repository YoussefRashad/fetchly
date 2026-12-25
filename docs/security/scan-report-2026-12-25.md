# Fetchly security and codebase audit · 2026-12-25 02:57 EET

## Remediation follow-up

The initial findings, line numbers and decision below are a historical snapshot. This section tracks
the subsequent working tree. A local repair does not authorize signing or distribution.

| AUD-2026 ID | Local repair | Evidence |
| --- | --- | --- |
| 0001 | Quarantine restored queued writers after an inconclusive process check. Defer writer admission on a failed save when the previous snapshot would hide activity. Hold replacement jobs while another ID still owns the same path on disk. | Queue restart, retry, interruption and save-failure tests |
| 0002 | Remember each full-sized grid source before filtering covered or offscreen elements. A fragment-only seek preserves identity. A new single-player source drops the old association. | Content tests and offline Chrome trusted clicks on both transitions |
| 0003 | Inventory may block work but cannot grant permission to stop processes. Use the connected Electron hook and original daemon ChildProcess. | Ownership tests, live busy-profile refusal, daemon termination, scoped Electron crash and idle check |
| 0004 | Pin cross-spawn 7.1.1 and app-builder-lib's tar 8.2.1. Move the rebuild tool to node-gyp 13.2.0 for its native tar 8 support. | Lock comparison, clean install, asynchronous archive round trip, node-gyp argument parsing and Windows package verification |
| 0005 | Override minimatch 9+ with 11.0.23 and app-builder-lib semver with 7.8.6. Retain the older unaffected minimatch lines. | OSV export, npm dependency tree, glob and packaging checks |
| 0006 | Track startup and cancel the pending aria2 child on Quit. | Startup, shutdown and Retry tests |
| 0007 | Abort Portable saves, wait for stream cleanup during shutdown. The existing five-second shutdown ceiling still applies. | Stalled-save and cleanup tests |
| 0008 | Install first for the full real-test order. | Order test and clean-profile setup check |
| 0009 | Handle renderer and Tray startup failures with localized recovery and shutdown. | Simulated Electron failures |
| 0010 | Return the existing localized unsupported-link message for excluded selectors, including permanently excluded media paths, before history lookup. Keep retry guidance for eligible unobserved URLs. | Handoff, content and language tests |
| 0011 | Check missing output folders and their missing ancestors against queued files before recursive creation or slot acquisition. | Direct and ancestor conflict tests |
| 0012 | Coalesce compatible saves for bulk operations without waiting for slow stops. | Queue save and notification counts |
| 0013 | Complete short UTF-8 writes. Abort before rename on zero progress. | Injected short writes and old-file preservation |
| 0014 | Count real spawns in the parent instead of relying on a child log beating the timeout. Retain the actual exit and single-failure assertions. | MediaEngine timeout test |
| 0015 | Keep per-element placement while overlapping controls are removed. | Drag, separation and source-change test |
| 0016 | Return null for rejected previewProbe invocations. | Missing, throwing, foreign and accepted sender tests |
| 0017 | Restrict error categories and destroy sockets even if logging fails. | Throwing getter and logger, zero reply bytes, successful next request |
| 0018 | Keep generated clips inside the attempt's downloads directory. | Keep and discard tests, generated Arabic video and audio fixtures |
| 0019 | Restore active jobs with the shared interrupt transition. | Recovery tests for active states |

The first independent recheck confirmed the original grid and restore transitions and found
three adjacent cases. Regression tests reproduced stale reservations after a failed cancel save,
loss of identity on a fragment-only seek and history reads for excluded paths. The follow-up
changes use the last saved destinations, compare resource identity without fragments and use
the same path exclusions in candidate selection and handoff.

The revised lock has 467 package paths with integrity metadata, including eight runtime entries.
A repeat comparison with the same 234,080-record npm OSV snapshot found zero affected pairs and
zero unresolved fields across 419 unique names. This checks package versions only. The build
uses file-based asynchronous tar operations. A synchronous experiment did not work with the old
API, and node-gyp 12 expects a stream interface no longer supplied by tar 8. The project therefore
uses a compatible node-gyp, keeps native rebuilds off and checks the Windows Portable separately.
Retest these overrides when updating electron-builder. See the [local checks](../releases/beta-2-local-verification.md).

## Independent recheck

The reviewer requested protection for a temporarily empty source and a way to use a
single free slot when the first job has to wait for storage. The grid keeps its last known
resource through a reload and binds an initially unknown resource when it becomes available.
Admission excludes held IDs for the rest of the current commit, so independent downloads
can proceed without retrying the same failed admission in a tight loop. A fresh pass can
start the held job after recovery. Both cases failed before the change and passed afterward.
The final scoped independent review marked both repaired, with no blocking finding left.
Its low-priority request for a separate initially empty player test is covered by
`tests/extension/content.test.ts`. The review was static. The local execution record
and the owner's pre-commit review are separate.

## Original audit

**Decision — hold Beta 2.** Resolve the queue recovery and browser selection issues before distribution. Fix test process ownership before using the shared real-app driver. Review the build dependency advisories before producing release artifacts.

## Scope and evidence

- Full mode, entire working tree, no path or history filter. The input is the local state of `codex/settings-update`, including 39 modified and 10 untracked files before this report. The git-safe base, head and merge-base were `f0df0db9470ba96c780e73f4e2515fdac5928c4b`. Findings describe current behavior and make no attribution to the pending edits.
- Windows, Electron, React, TypeScript, MV3, a loopback server and versioned JSON storage. No SQL, ORM, Redis, hosted service or database migrations. The performance review focused on queue operations, synchronous disk work and UI notifications.
- 636 tracked and non-ignored new paths. 600 included, 470 code, test, script or UI files. 220 production application and extension source or UI files. 36 excluded, comprising 1 policy-control path, 1 generated manifest, 14 visual or binary assets and 20 project metadata or working-note files. Git-ignored directories, builds, dependencies and personal files are outside this count. No secret-file content was read. No history scan. No formal risk suppressions or expired exceptions applied.
- Lanes covered: defensive controls, code quality, performance, tests, dependency advisories and observability. The manual pass was risk-based. It included the desktop queue, media tasks, file ownership, updates, renderer, persistence, server, preload, browser selection, packaging, CI and test harness. The independent audit session and named reviewers contributed findings. This does not certify every line or every runtime state.
- Only audit records changed. No source edits, installation, signing, publication or Git operations that change state. New sensitive extension edits still require owner review line by line.

## Verification

| Check | Result |
| --- | --- |
| Windows typecheck, ESLint, standalone Node tests | Passed, 38 standalone tests |
| Full Vitest under exclusive lock, two workers | First run had one unexpected failure at `tests/engines/media.test.ts:754`. Isolated repeat passed. Unmodified second full run passed all 152 files in 89.92 s with 16,602 passed and one intentional expected failure. Scratch was empty at final teardown. |
| Chrome offline fixture | The actual compiled Full content script ran in an isolated browser against generated HTML and a stub worker. When both players were initially visible and A was removed, B sent its exact selector. When B started offscreen or both players initially overlapped, removing A made B send the page action. A blob source in a grid sent an empty selector. No external page or actual download was used. |
| Docker | Ephemeral containers with no network, read-only root, no host mounts and no added privileges. Node 22.24.0 and 24.24.0 both parsed 60 JS scripts without execution and checked 22 direct dependencies against the lockfile. These are not Windows CI runs. |
| Defensive controls | Semgrep 1.171.0, 10 local affirmative checks, 202 TS/TSX production files parsed with zero scanner errors. Evidence included window isolation, sandbox, disabled Node integration, navigation handlers, timeout use, IPC registration, URL validation, process and atomic write call sites. Presence checks do not establish universal enforcement. |
| Logging and secrets | Gitleaks 8.30.1 with full redaction on the 600 eligible texts produced two false positives. `tests/renderer/shellSources.test.ts:135` checks markup and `tests/server/server.test.ts:653` uses the standard WebSocket fixture. Neither value is reproduced here. One production console call was found, at `src/main/server/server.ts:241`. No new telemetry recommended. |
| Limits | TruffleHog, a native Semgrep binary, OSV-Scanner CLI, Trivy, Grype and Syft were unavailable. Docker provided Semgrep. No online rule packs or project upload. No live user site, native sleep, signed update or destructive crash simulation. No hosted CI or statement of line coverage. |

## Findings

IDs are stable within this initial audit. Each fingerprint uses lane, check, path, symbol and issue. All owners are unassigned. Confidence describes the evidence, not the probability of user impact.

### Release and test gates

#### AUD-2026-0001 · High · BLOCKING · Open
**Recovery after an unsuccessful state write.** High confidence in the state sequence, medium in the potential collision. `src/main/jobs/queue.ts:245-259,898,940,967,1005-1013`, `src/main/jobs/store.ts:108-111`, `src/main/engineHost.ts:155-158`.

A previously persisted queued job can enter probing and start its engine despite a failed save. The save retry is asynchronous. A crash before the retry leaves the on-disk row queued. On restart only rows recorded as active are converted to interrupted. When the old-process check is inconclusive, the constructor can still admit the queued row. Two writers could therefore reach the same partial output. No actual corruption was attempted or observed. The current test at `tests/jobs/queue.test.ts:2283-2296` demonstrates the decision to start on save failure.

Hold recovered work until prior writers are accounted for, or require durable admission before starting the writer. Add a test with a saved queue, a failed probing write, simulated restart and unsuccessful stray cleanup. Assert zero new writers until safe recovery and a single writer afterwards.

Fingerprint `S|persistence|src/main/jobs/queue.ts|commit|unconfirmed-recovery`

#### AUD-2026-0002 · High · BLOCKING · Open
**Offscreen or obscured video loses exact selection.** High confidence, reproduced in Chrome. `extension/src/content.ts:759-777,542-545`, `extension/src/lib/candidateModel.ts:413-417`, `src/main/fallback.ts:114-122,311-324`.

The initial scan counts two players, then skips recording the unseen or obscured player. Removing the visible sibling can turn the surviving player's click into a page-wide request. Earlier observations may still be eligible, allowing another larger file to be offered if the page probe fails. The incorrect message was observed. An incorrect download was not executed. This contradicts item 8 of the [player checklist](../manual-checklist-video-button.md).

Track source identity for all eligible grid members before visibility and overlap filtering. Test visible, below-fold and overlapped pairs, removal before scroll, and genuine source replacement. An unchanged B must always request B or refuse. A new source must not inherit stale identity.

Fingerprint `S|selection|extension/src/content.ts|playerState|missed-grid-membership`

#### AUD-2026-0003 · High · BLOCKING for shared real E2E · Open
**Cleanup can target a different Electron run.** High confidence from control flow. `e2e/real/lib.mjs:155-156,184-188`, `e2e/real/run.mjs:53-55,73-77`, `e2e/real/checks.mjs:169`.

The driver checks for tools before starting but does not first exclude a live app with no tools. Matching a command-line substring admits a sibling profile with the same prefix. The finalizer can then terminate an unrelated process. The install check can also attempt to clear an in-use test profile. This affects test infrastructure, not ordinary Portable launch. No foreign process was targeted during the audit.

Require exact parsed argument equality and proven ownership of the launched process tree. Refuse startup before mutation if ownership is uncertain. Cover a prefix sibling, a bare setup window, ambiguous process inventory and an unrelated fresh PID. Do not use the shared driver until this is fixed.

Fingerprint `T|isolation|e2e/real/lib.mjs|appProcesses|profile-prefix`

#### AUD-2026-0004 · High · BLOCKING for release build review · Needs Manual Review
**Advisories in the Windows build chain.** High confidence in version matches. Actual exposure of the build flow needs review. `package-lock.json:2783,5911`.

- `cross-spawn@7.0.6` is selected by tooling including builder-util and ESLint. The [critical advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) and [second advisory](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) list 7.1.0. The [additional Windows advisory](https://github.com/advisories/GHSA-w3gc-668g-rf8f) requires **7.1.1 or newer** on this major.
- `tar@7.5.23` is selected by app-builder-lib and node-gyp. See the [8.0.0 advisory](https://github.com/advisories/GHSA-25mm-r35j-6hgm) and [8.0.2 advisory](https://github.com/advisories/GHSA-7c32-79xj-j3jp). Evaluate parent upgrades supporting **8.0.2 or newer**. Avoid forcing an untested major across the packaging chain.

Rebuild on a clean runner, run both Node matrices, verify the embedded payload and rerun the dependency check. If a parent cannot yet move, document actual calling conditions, mitigations, an owner and a review date before signing off. Upstream severity is not evidence of a reachable critical issue in Fetchly. No exploitation test was performed.

Fingerprint `D|advisories|package-lock.json|builder-tooling|process-and-archive`

### Dependencies and coverage

The [OSV npm export](https://google.github.io/osv.dev/data/) dated 2026-12-24 20:49 UTC was read in memory. Semver intervals and explicit version lists were matched locally, with no lockfile sent to a registry. This is a version comparison rather than an npm audit run. The lock contains 479 installed-path entries, 423 unique names, 471 dev entries and 8 runtime entries. All 479 include integrity metadata. No direct dependency uses `*` or `latest`.

The comparison processed 234,080 non-withdrawn records and found **32 package-version/advisory pairs across 30 advisory IDs**. All matches are marked dev in the lock. Counts by package are 23 tar, 3 cross-spawn, 5 minimatch and 1 semver. The upstream severity counts per pair are 1 critical, 24 high, 6 moderate and 1 low. There were no matches among the eight runtime npm entries. Electron itself is provided via a development dependency and requires separate release checks for its embedded runtime. The export does not establish that Electron's bundled Chromium, external download tools or the packaged executable are free of security issues.

The remaining dependency action is AUD-2026-0005. Check the [minimatch 11.0.10 advisory](https://github.com/advisories/GHSA-3924-r96c-gp9w), [earlier interval](https://github.com/advisories/GHSA-c859-jr93-m5j4) and [semver 7.8.6 fix](https://github.com/advisories/GHSA-rfgr-cjwv-66j6). The root semver already has the fix. The nested copy does not.

### Non-blocking findings

| ID | Status | Severity | Confidence | Lane | File and line | Evidence and impact | Recommended change and check | Fingerprint |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AUD-2026-0005 | Needs Manual Review | Medium | High | D | `package-lock.json:597,2222,2238,4818` | The nested semver 7.7.4 and minimatch 9.0.9, 10.2.6 and 11.0.9 match public advisories. Runtime reachability was not established. | Upgrade compatible tooling parents, rerun the lock comparison and exercise packaging glob selection. | `D/package-lock.json/minimatch-and-semver` |
| AUD-2026-0006 | Open | Medium | High | Q | `src/main/engines/file.ts:585-598` | Quit can occur after spawn but before the first RPC succeeds. EngineHost has no daemon yet for the shutdown handler at src/main/index.ts:493-503. | Track the pending child from spawn. Cancel and await it on Quit. Test delayed startup and Retry. | `Q/src/main/engines/file.ts/daemon-startup` |
| AUD-2026-0007 | Open | Medium | High | Q | `src/main/portableUpdates.ts:88-121` | The shutdown wait in src/main/index.ts:493-503 omits a Portable save. Exit before its finally block may leave an incomplete file in the chosen folder. | Tie the operation to shutdown, abort its stream, await cleanup within the deadline and test a stalled stream. | `Q/src/main/portableUpdates.ts/portable-save` |
| AUD-2026-0008 | Open | Medium | High | T | `e2e/real/checks.mjs:1601` | Seven checks precede installation. The clean-profile guard at line 90 rejects those requiring tools. A later successful install does not clear the error status. | Run setup first for a fresh isolated all run. Test the real order and document single-test prerequisites. | `T/e2e/real/checks.mjs/all-order` |
| AUD-2026-0009 | Needs Manual Review | Medium | Medium | O | `src/main/index.ts:130-131,462-476` | A failed renderer load is not handled locally. Tray initialization can also interrupt engine startup after showing the window. | Handle load and Tray rejection with a localized safe error and orderly shutdown. Test both failures. | `O/src/main/index.ts/startup-recovery` |
| AUD-2026-0010 | Open | Medium | High | Q | `extension/src/content.ts:313-318,772-777` | Blob media in a grid sends an empty selector, confirmed in Chrome. A stable blob cannot match HTTP records. The current reply asks for playback again. The same problem affects permanently excluded hosts in handoff.ts:315. | Distinguish unsupported media from a temporary observation miss without sending the page instead. Cover both notices in English and Arabic. | `Q/extension/src/content.ts/unsupported-media` |
| AUD-2026-0011 | Open | Medium | High | Q | `src/main/mediaTasks.ts:182` | The remote clip path creates a missing directory before checking the queue's reserved paths. A pending download could already claim that path as its file. mediaExport.ts:223 checks the final filename only. | Apply the same reservation test as ipc.ts:434 before mkdir. Test a pending file at the requested directory path. | `Q/src/main/mediaTasks.ts/remote-clip-destination` |
| AUD-2026-0012 | Open | Medium | High | P | `src/main/jobs/queue.ts:507,596,607,940,975` | Each member can perform a full synchronous snapshot save, flush and notification. Large pause or resume operations can scale quadratically in serialized job count. No latency figure was measured. | Batch compatible transitions while retaining durability before starting each writer. Count saves and notifications in a large playlist test. | `P/src/main/jobs/queue.ts/group-actions` |
| AUD-2026-0013 | Open | Medium | High | Q | `src/main/atomicFile.ts:13-18` | A single writeSync ignores the byte count before fsync and rename. A short write without an exception could publish truncated JSON. No lost file was observed. | Write UTF-8 bytes in a loop, reject zero progress and preserve the old file. Inject short and zero-byte writes in a fixture. | `Q/src/main/atomicFile.ts/writeatomic` |
| AUD-2026-0014 | Open | Medium | High | T | `tests/engines/media.test.ts:738-755` | The 300 ms deadline can precede a recorded child log entry. This run observed zero entries at line 754 although the preceding timeout and child-termination assertions passed. The exact scheduling cause is unconfirmed. | Test timeout policy using deterministic child readiness or a controlled clock. Keep the real process termination assertion and the production deadline. | `T/tests/engines/media.test.ts/probe-deadline` |
| AUD-2026-0015 | Open | Low | High | Q | `extension/src/content.ts:346-347,770,796-799` | Temporary overlap disposes both marks including their drag coordinates while the actual player elements survive. | Keep position by element outside the mark lifetime. Test drag, overlap, separation and source change. | `Q/extension/src/content.ts/mark-position` |
| AUD-2026-0016 | Open | Low | High | Q | `src/main/ipc.ts:802-815` | Sender rejection returns a failure object on a channel typed as ProbePreview or null in src/shared/types.ts:282. Current consumers ignore the unexpected shape. | Preserve the sender check and return the documented null value on that channel. Test the IPC wrapper. | `Q/src/main/ipc.ts/previewprobe-result` |
| AUD-2026-0017 | Needs Manual Review | Low | Medium | O | `src/main/server/server.ts:133-135,240-242` | The failure path derives the name and logs before destroying the socket. A throwing logger or error accessor could interrupt cleanup. | Guarantee socket destruction in finally and use a safe fixed fallback category. Exercise a throwing logger. | `O/src/main/server/server.ts/logging-and-close` |
| AUD-2026-0018 | Open | Low | High | T | `e2e/real/checks.mjs:156-159,1475-1479` | The default serve directory is outside per-attempt downloads. Generated clips persist and a later run can overwrite them. | Put clips in the owned run directory and cover keep and discard paths. | `T/e2e/real/checks.mjs/generated-clips` |
| AUD-2026-0019 | Open | Low | High | Q | `src/main/jobs/store.ts:110` | Recovery assigns paused directly instead of using the interrupt transition. Current behavior agrees with the table, but duplicates it. | Route through the existing state transition and retain the interrupted marker. Compare recovery of each active state. | `Q/src/main/jobs/store.ts/restart-transition` |

## Standards and product behavior

- **Standards.** The ownership rule for temporary processes is a hard gate for shared testing. The state machine, timing and IPC contract findings are engineering follow-ups. The security review checked the documented loopback, origin, pairing, sender, request-size, rate-limit, timeout, process, file and logging conventions. It did not attempt to defeat authentication. There are no disabled or focused cases in the direct test declarations checked.
- **Product behavior.** Prioritize single-writer recovery and exact selection. The browser fixture reproduced the page-level request but did not demonstrate acceptance of the wrong file. The recovery issue is conditional on multiple failures. Never reproduce it using a user's active queue.
- **Release evidence.** Rerun the original checks after corrections, including a clean-profile driver check only after AUD-2026-0003 passes. Retest the actual packaged ZIPs and executable on Windows. Keep the older kit for comparison. Owner review of sensitive edits remains required.

## Summary

19 actionable records across 14 primary files in the 600-file scope. Project severity: 0 confirmed Critical, 4 High, 10 Medium and 5 Low. Status: 15 Open, 4 Needs Manual Review. Two additional redacted scanner hits were false positives and are excluded from the 19. No accepted risks suppressed. No expired exceptions ignored. Advisory severity and affected-pair counts are tracked separately from project severity. This snapshot does not approve distribution.
