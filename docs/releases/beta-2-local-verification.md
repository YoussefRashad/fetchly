# Beta 2 local verification · 2026-12-25

This record covers the Windows working tree based on `f0df0db`, including
uncommitted changes. The Portable is an unsigned evaluation build. Its
checksums belong to that build only. The [release procedure](../windows-release.md)
requires an approved revision, CI and verification of the actual distribution files.

## Independent review loop

The first pass returned one blocking and three non-blocking findings. The second
pass approved the four corrections and the CI and test dependency changes. The
review was static. The execution results below are separate. Owner review of
sensitive changes and the release gates still apply.

- A click now rechecks the exact player rectangle. In Chrome, swapping two
  equal-sized players by CSS order during a click sent nothing. A new press
  selected the correct video. The player and preview checks also passed in
  LTR and RTL. The Store edition retained its page action.
- With one available slot and 100 paused jobs, a persistent write failure now
  causes one queue save attempt in the resume cycle, down from 101. The
  process-tree and probe fixtures no longer signal a PID after losing ownership.
- Real check 32 used the unchanged check body with a local 60,819,538-byte
  silent 720p fixture. The initial 540p fixture could not offer the required
  720p selection. Two interrupted transfers resumed with nonzero byte ranges.
  After a simulated loss of the cleanup result, the banner appeared and Resume
  was blocked in both the UI and IPC until confirmation. The test inspected
  running writers before confirming. No public video was used for this check.
- Check 26 passed twice with Playwright Core 1.66.1 on Node 24, without
  DEP0190 or suppression. The earlier intermittent failure was not reproduced.
  The development dependency change does not change production process launch.
  Profile reuse protection and cleanup of owned processes passed separately.

Windows gates passed on both lines, including type checking, lint, the desktop
and both extension builds, release preflight and 53 standalone Node tests.
Vitest ran with two workers under the shared exclusive lock. Each run passed
16,645 tests across 154 files, with one intentional expected failure for
scratch cleanup and no unexpected failures. Node 22.23.5 took 74.26 seconds.
Node 24.22.1 took 67.84 seconds. Both temporary roots were empty before removal.

Network-disabled containers verified lockfile parity and parsed 62 scripts on
Node 22 and 24. The local Semgrep control checks parsed 202 production files
without errors. These checks cover selected safeguards. The local OSV snapshot
had no affected npm version pairs for this lockfile.

### Local evaluation kit

The unsigned kit in `dist/B2-review-20261225-0411` supersedes the audit build below.
A clean installation and preview build in a fresh directory verified the embedded
app and matched both extension builds. Each ZIP matched all 11 files in its build.

| Artifact | SHA-256 |
| --- | --- |
| Fetchly-0.1.0-beta.2-portable-x64.exe | `baf4c012ab1d562bb1f55673c68c8f3ba1a4e71b4fec4fb3f362b74090dc1001` |
| Fetchly-0.1.0-beta.2-extension.zip | `14a729359f61d6e860048d68921ad19749f4125646b9a9cf216723ecb280054d` |
| Fetchly-0.1.0.2-store.zip | `ff8cd844ad45ea7b4742bc87375d583df2968fc88c2e6271346167377452bb57` |

The Portable held a scheduled transfer, then wrote the expected bytes to the
suggested Arabic folder. The first browser runs stopped at the retired Playwright
accessibility snapshot API. After updating the local test driver to read the
Chromium accessibility tree, Chrome Full, Chrome Store and Edge Full each passed
two pairing and version checks, two download dialogs and revocation. Tests used
fresh profiles with the extracted local ZIPs. They do not establish Web Store
approval or personal-profile compatibility. Both editions passed keyboard
activation in SVG content and late thumbnail URL handling on controlled pages.
All test launchers stopped.

## Audit follow-up

These earlier results apply to the previous audit build. Refer to the
[19-item repair matrix](../security/scan-report-2026-12-25.md#remediation-follow-up).
The original review, manual acceptance items and release approval remain separate.

- Windows Node 22.23.5 and 24.22.1 passed type checking, lint, desktop build, Full and Store
  extension builds, preflight and 49 Node tests each. The exclusive two-worker Vitest run
  on each line passed 16,639 tests in 154 files and recorded the single intentional cleanup
  failure. Node 22 took 77.32 seconds and Node 24 took 71.65 seconds. Each temporary root was removed.
- On a new profile, check 1 passed in 119 seconds. Setup reported 100 distinct progress
  values and an empty queue. The generated Arabic fixture produced two decodable files
  with matching queue names, shell targets and Windows download marks. A separate
  isolated session refused profile reuse and exercised stopping the captured daemon
  and the connected Electron test instance. These checks do not exercise every
  long-running public-media or network failure scenario.
- Offline Chrome checked LTR and RTL on the player and preview plus adjacent, covered
  and offscreen grid transitions and the Store page action. The offscreen fixture now
  waits for the old element to detach before clicking its replacement.
- In network-disabled containers, Node 22 and 24 parsed 62 scripts and checked direct
  lock parity. Semgrep processed 202 production TypeScript inputs with no parser errors
  using local control checks. Gitleaks reported the same two synthetic fixture matches.
  The OSV recheck covers npm package versions only.

### Unsigned audit build

The build used a fresh filtered source copy, a clean lockfile install with lifecycle scripts disabled,
explicit Electron installation and the local preview packager. The verifier compared the embedded
Fetchly executable, app archive and notices with the unpacked output. Each extension archive
contains 11 files identical to its build. Store and Full have separate permission checks.

| Artifact | SHA-256 |
| --- | --- |
| Fetchly-0.1.0-beta.2-portable-x64.exe | `ab750855d54c40022095a00b18698738b839b3a62cbd75abf46012bcfbc10f91` |
| Fetchly-0.1.0-beta.2-extension.zip | `69d65ac47223543722db948fe84a653b9d9d41c5ba709d5aad9692bbf46a08a3` |
| Fetchly-0.1.0.2-store.zip | `fb56c308d83c3b307030e9e9be0feeb1daa7658857639293626c283030998773` |

The verified Portable ran on fresh profiles. It held the scheduled download, then saved the
expected bytes to the suggested Arabic folder. Chrome Full, the local Store edition in Chrome
and Edge Full each passed pairing twice, version checks, two selection dialogs and revocation.
The launchers stopped and their scratch directories were removed. This does not test an
installed Web Store listing or the user's personal profile.

These hashes identify local files only. A release from a reviewed commit needs fresh checksums.

## Earlier automated checks

| Gate | Local result |
| --- | --- |
| TypeScript, ESLint, desktop build, Full build, Store build, release preflight | Passed on Windows, Node 24 |
| Focused extension regression | 1,001 passed across four files |
| Full Vitest run with two workers under the exclusive suite lock | 152 files, 16,602 passed, 1 intentional expected failure, zero unexpected failures, 68.01 s |
| Standalone Node tests for scratch cleanup, reports and preview packaging | 38 passed |
| Full and Store archives | 11 entries each, checked against the respective builds and permission sets |

The expected failure exercises teardown after a failing test in
`tests/testScratch.test.ts`. The final suite left zero entries in the
temporary root before its removal. These counts overlap the focused run.

## Review and corrections

- The Full extension checks player identity again at activation. It does
  not pick one of two fully overlapping players by DOM order or substitute
  the parent page for an exact choice. A change of source invalidates a
  stale selection. The Store edition keeps one page action.
- The browser observation limit is 4096 UTF-16 units. Longer selectors
  through 8192 produce an unsupported-link notice. An over-limit embedded
  or grid source has no exact action. Tests cover both sides of both limits.
- The worker forwards only the matched observation to the existing
  desktop route. The checks cover the receiving validator, the absence of
  unrelated candidates and page metadata, and unchanged edition permissions.
- Test runs use owned directories and check writer shutdown. A duplicate
  check ID runs once. Invalid reports survive a refused run. Failed
  retries exit unsuccessfully and a pass stays pending until cleanup.
  The runner now identifies the failed phase without printing raw cleanup
  exceptions. External test paths in reports and the busy-profile warning
  use a portable label.
- The Portable verifier checks the embedded executable, application
  archive and third-party notices. Partial checksum writes are removed
  only when the file still belongs to that attempt. The offline negative
  fixture rejected three member mismatches and a missing nested archive.

## Local acceptance evidence

- Clean setup downloaded and installed support tools in 74 seconds.
  The single-action screen showed progress, reported ready engines and
  opened an empty queue. This is a single measurement on the test machine.
- Production renderer and synthetic UI checks covered Pulse, Atlas,
  Smart Paste, Dock, playback controls, Settings, themes, motion, keyboard
  navigation, queue actions, scheduling and the Library. The Library was
  also exercised in English and Arabic at 720 × 480 and 1120 × 760.
- A 50-file local run verified all 50 digests after interruption and
  restart. At most three files were in flight. Peak connections for the
  first four files were 8, 8, 8 and 1. Scratch cleanup completed.
- The Portable applied the folder suggestion, held a scheduled download,
  then saved the expected bytes in an Arabic directory. Startup did not
  replay queued work without permission.
- The final local ZIPs were extracted after SHA-256 verification. Chrome
  ran Full and Store. Edge ran Full. Each run rejected a malformed code,
  paired twice with an intervening unpair, confirmed the Portable version,
  opened one Add sheet per click and handled immediate navigation. Revoking
  from Settings disconnected the popup. The queue remained empty.
- Electron checks covered Arabic names and download marks, duplicate names, invalid input,
  a second instance, missing and restored tools, a blocked file deletion,
  repeated Pause all, engine restart and explicit job retry. The shortcut
  prompt defaulted to Cancel. Its shell open call was stubbed.
- Both generated WebM sources remuxed to MP4 and decoded. A 70.4 MB
  metadata response was rejected with zero jobs. All 25 offline yt-dlp
  filename probes passed. Direct file cases used generated loopback data.
- Chrome with the Full extension and isolated Electron opened Add for
  the right player first and then the left one, with the correct filenames.
  The generated two-player screenshot and batch report are local evidence.
  Keep them separate from the GitHub and Store packages.
- The real driver passed checks 1, 2, 12, 24, 26, 28a, 28b, 30, 33, 35,
  40, 45, 46 and names-ar. Checks 12, 28b, 30, 33, 35 and 45 used local
  file URLs in place of public samples. No third-party media was needed.
  The regular, delayed preview link and SVG keyboard fixtures ran against
  both extension builds. Store excluded YouTube previews as expected.

## Rechecks

- The module boundary test caught a new runtime dependency on the
  candidate model. A type-only reference now keeps the selector limit
  aligned without loading that module. The original boundary test passed.
- The first automated click used a fixed point inside the video. The
  updated check clicks the visible mark at its measured center.
- Check 12 initially saw a correctly suffixed ZIP but expected a particular
  MKV filename. Repeating the test with generated data under that filename
  passed the original assertions, including cancellation of both rows.
- The first check 26 produced two clean decodes but failed during evidence
  recording or teardown. Two repeat runs passed. The original cause remains
  unconfirmed. See [the follow-up list](../../TODO.md) for this and the
  Node DEP0190 warning observed during Electron automation.

## Remaining release checks

The owner's [review list](../../TODO.md) remains open. Repeat the browser
checks on the original site. Check the public Beta 1 upgrade, native Windows
prompts, Narrator speech, physical sleep and wake, and mixed-DPI hardware.
The local tests do not certify external sites, managed devices, private
accounts or publisher identity. A6 Stored Logins remains a separate draft.
See the [verification backlog](../todo-verification.md) for wider coverage.
