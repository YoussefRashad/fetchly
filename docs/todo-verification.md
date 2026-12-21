# Fetchly backlog verification

Local review, 2026-12-21. These notes distinguish fixes from earlier reports in [TODO](../TODO.md).
They confer no release approval. The original plans and persisted formats are unchanged by this pass.

## Resolved or covered locally

| Area | Behavior and evidence |
| --- | --- |
| Startup | Missing jobs start empty. Other read errors and failed preservation of a damaged list stop startup. A malformed but successfully preserved list still produces recovery guidance. See `tests/jobs/store.test.ts`. |
| Browser request | A missing acknowledgement prevents Add. A ready offer can be declined. If a close reply is lost, the sheet verifies the active offer, permits closing again and never resubmits. The old ID cannot dismiss a replacement. See `e2e/ui/qa-add.mjs`. |
| Browser data | Both startup and later queue pushes, and the explicit snapshot read, redact stored Referer and User-Agent values. Persistence and the engine retain them. The Add sheet displays a host and a public YouTube watch ID where recognized. Generic signed paths and query strings remain hidden. Two arbitrary private streams on the same host can still be indistinguishable. |
| Smart Paste | Position labels distinguish same-host items without printing the paths. The first match owns a repeated URL. See `smart-paste.mjs`. |
| Settings and focus | Save locks edits and restores keyboard focus when a failure leaves the document body active. Delayed probes retain the opener chosen when the sheet mounts. A rejected probe can be tried again. See `settings-recovery.mjs`, `link-checks.mjs` and `qa-settings.mjs`. |
| Feedback | Toast expiry accounts for render time. Hidden snapshots hold waiting completions. Startup exercises zero progress. Thumbnail selection checks all probe types. See the toast model, gallery, startup and toast action tests. |
| Restored jobs | An indexed pass detects equal and dot-prefix reservations. A conflicting resume has localized feedback. A stress case runs 2,000 synchronous launch failures before a healthy transfer. An unconfirmed old writer prevents destructive cleanup. |
| Names and aliases | Tests cover empty output reports, invalid UTF-16, U+0085, superscript device numbers, Greek sigma and aria2 substitution. Restored output and control names are checked before dispatch. The Smart Folders preview now accepts literal dollar and percent signs in new paths. The aria2 substitution opener remains blocked. |
| Tool isolation | Same-volume shares with unknown ancestry are refused. An alternate root must be a verified ancestor of the tool folder. This can refuse a safe same-volume share whose ancestry Windows does not expose. Directory tests use simulated identities. |
| Work directories | App metadata identity is independent of the download path spelling restrictions. Startup retains older work directories, including empty ones. A path-based sweep cannot safely remove a swapped junction. See [persistence](persistence.md) for manual cleanup. |
| Installer | Injected missing device and file IDs at directory creation, file creation and verification leave unverified staged data untouched. Verification failures have English and Arabic messages. A denied folder check cannot call the shell. A refused playlist parent listing keeps a browser offer retryable. |
| Error handling | Verb sets and diagnostic tables are checked for completeness. Media stderr keeps the beginning and end within 64 KiB of UTF-8. The omitted middle can contain additional evidence. Rule-table mutation and parenthesized reason-table tests guard the spec tooling. |
| Extension | Full and Store rules now document different data flows. Tests cover control replacement while busy, error preservation during bundling, worker failure kinds and XHTML toast controls. The compiled script also ran on a synthetic standalone SVG in Chrome 159 and Edge 159. Tab reached Close and Enter dismissed it in English and Arabic. The worker message was simulated. |

## Measurements and repeatable checks

The queue comparison used three local samples per case in Vitest with 5,000 synthetic jobs.
Startup indexing and first admission averaged about 3.1 ms for distinct names and 3.3 ms
for overlaps, down from about 882 ms and 591 ms respectively. The baseline included test-runner
getter overhead. These figures exclude disk reads, JSON parsing, actual tools and UI paint.

On a Windows machine with the exclusive suite lock held, run
`node e2e/real/literal-names.mjs <absolute-path-to-trusted-yt-dlp.exe>` after tool updates.
The script uses an offline fixture and a synthetic profile. All 25 name probes passed locally.
A missing executable reports a skip. A skip is not a successful compatibility test.

A separate offline executable check loaded a synthetic local plugin that created a marker in a
temporary test profile. With `YTDLP_NO_PLUGINS=1` the same invocation returned the fixture ID
without loading the plugin. Both invocations ignored config and default plugin directories.

## Packaging and Windows checks

- The packaged app resumed a ZIP and an MP4 in an existing Arabic folder containing dollar and percent signs. Both names and both byte digests matched. That older build blocked new selections. The [Smart Folders checks](manual-checklist-organization.md) cover the newer behavior.
- A real Windows 8.3 alias was refused without requesting download bytes or changing the long-name file. Browser headers remained in the test profile and were absent from the renderer snapshot.
- An unreadable list stopped Electron startup before window and tool creation. A test double intercepted the localized error box in English and Arabic. The original sentinel was unchanged.
- The Portable content check now compares the executable, ASAR and notices inside the NSIS nested x64 payload. The built candidate matched all three. Mismatching the unpacked files one at a time blocked verification. The stable gate refused the beta version.

## Still open

- Real S3 sleep, physical mixed-DPI displays, Narrator speech wording and counts, managed redirected Downloads, additional networks and extended browser sessions. Simulated events, focus and DOM checks do not certify these cases.
- A real SMB staging-subtree share. Unit tests cover the same-volume root decision. Never create a share of real application data for a test.
- A timestamped and signed build with a verified publisher, then a genuinely newer stable release. The local preview remains unsigned.
- Owner policy for thumbnail disk caching, browser target restrictions and remaining provisional decisions. The app continues to use the accepted defaults.
- The independent A6 and redirect/proxy work, hard-link and handle-bound Mark-of-the-Web behavior, profile paths expanded by tools, and the unresolved security limits documented in the backlog. The local folder checks cannot eliminate changes made by another process between check and use.
- Native host permission enforcement, duplicate skill installations and personal configuration remain outside the repository changes. The current host policy was not modified.
- Long-running load-sensitive timeouts have no confirmed cause. Keep their existing deadlines. The test guard does not replace runtime validation.
- Pre-commit owner review is still required for extension and persistence changes. No remote distribution is part of these checks.
