# Beta 3 local integration verification

This Windows x64 preview combines the changes in [PR 24](https://github.com/YoussefRashad/fetchly/pull/24) at `87fa028`, [PR 25](https://github.com/YoussefRashad/fetchly/pull/25) at `e79aaa8`, the [local audit repairs](../security/scan-report-2026-12-25.md) and review follow-ups. The base was `bc5f621`. This record describes local checks performed before the integration commit. Neither PR in isolation identifies this build.

## Changes verified

- Non-resumable downloads use a private staging path and publish without overwriting an existing destination. A confirmed completion wins over a concurrent pause or shutdown. The queue persists the final size, including zero. Invalid counters fail validation. See [recovery and hard-link requirements](../integrations/aria2.md).
- Replayed bytes no longer renew the retry budget. Group retries coalesce compatible saves and hold work on persistence failure. The tests cover 100 jobs.
- The renderer preserves supplementary Arabic letters in filenames. The update check prioritizes eligible stable releases and treats incomplete release data conservatively.
- Real-app checks require proof of profile ownership before cleanup, refuse legacy or redirected roots and establish ownership before preparing the batch tools.
- The two independent reviewers rechecked the fixes in their assigned scopes. The follow-ups included final byte counts, malformed counters, saved shutdown state and the order of scratch preparation. No findings remained open in those scopes.

## Windows checks before final RPC hardening

| Check | Local result |
| --- | --- |
| Node 22.23.5 and 24.22.1 | Typecheck, lint, 55 standalone Node tests and release preflight passed on each |
| Full Vitest run under the shared lock | 154 files per runtime, 16,755 passing tests and one intentional expected failure for scratch cleanup on each |
| Desktop and browser builds | Electron 45.8.2, full extension and Store variant built. Portable package checks passed |
| Electron with a local file server | 50 downloads, pause, restart, resume and 50 matching file digests. At most three downloads ran together |
| Packaged Portable, two fresh runs | Ordinary download, supplementary Arabic name on disk and in the UI, restart of an unknown-length transfer from byte zero, late pause and preservation of an independently created destination all passed |
| Browser and Portable integration | Chrome Full, Chrome Store build and Edge Full each passed pairing twice, two selection dialogs and revocation. All final processes exited cleanly |
| Offline renderer with a test bridge | 201 checks passed across Smart Paste (59), Settings (38), gallery (18) and interactions (86) |
| Offline Chrome video controls | Eight player, preview and grid scenarios passed, including covered and offscreen players |

The first temporary browser driver included the executable path as another browser argument after the real checks. We corrected the argument range and reran all three variants. One Edge run returned a nonzero status after revocation and left a temporary profile. Repeating with an extra 8.5 seconds for shutdown passed with exit code zero. This adjustment affected only the local test driver.

The late-pause check observed all bytes on disk while the job still reported downloading. After Pause, the job reported done, its recorded size matched the payload and the file matched byte for byte.

## First preview artifacts

The preview EXE is unsigned. Its SHA-256 is `88eddd0f21876043e439a37084f632887ef6072226b205f1efb2b60751e7ad42`. Both extension ZIPs use manifest version `0.1.0.3`. Each of their 11 entries matched its corresponding build output by SHA-256. Local checksums identify only these exact files.

## Final transfer checks

The delegated review found that a non-matching daemon response could be mistaken for a confirmed stop. The original client checked request IDs on `addUri` only. Four regression cases reproduced this before the correction. A wrong request ID, null removal result, different transfer ID or unrelated status can no longer authorize deletion. Six new tests raised the File Engine total to 263. The reviewer rechecked and approved the change.

The rebuilt unsigned preview has SHA-256 `58eff766207da0022bee438e3d04b840e9c452f8008cfd5456bdd548853b43e2`. The packaging command retained its staging folder because a local polling script referred to its path. The staged and exported EXE hashes matched. We repeated the archive comparison with the unpacked app, checked the sidecar and cleaned up after all writers stopped. A fresh Portable profile passed the file-transfer checks above after the change. Browser and UI results above belong to the preceding build. The extension ZIP contents were checked against the rebuilt bundles.

On the integration worktree, the final full runs on Node 24.22.1 and 22.23.5 each passed 16,761 tests in 154 files with one intentional expected failure. Both standalone runs passed. Typecheck, lint, desktop build and both extension builds passed. The npm registry audit returned zero known advisories for the locked dependencies at the time of the check.

## Dependency refresh · 2026-12-30

Electron moves from 45.8.2 to 45.8.3. The overrides move minimatch from 11.0.23 to 11.0.31 and app-builder-lib's tar from 8.2.1 to 8.2.3. Advisories published after the audit above cover the earlier minimatch ([GHSA-p9q2-3w37-w9wr](https://github.com/advisories/GHSA-p9q2-3w37-w9wr)) and tar ([GHSA-h4px-73qx-fmc4](https://github.com/advisories/GHSA-h4px-73qx-fmc4)). Both are build tools only. `npm audit` reports no known advisories for the new lock.

Packages built before this change, including the `ec30a1e` candidate, contain Electron 45.8.2. The Windows, browser and transfer results above belong to those builds. Rebuild and repeat the packaged checks before publishing.

## Release boundary

The owner delegated pre-commit review of the sensitive changes. Two independent reviewers approved their respective scopes after follow-up. Check hosted CI for the combined revision and verify final distribution files before publishing. Local browser checks use temporary profiles and generated media. They do not cover every site or a Web Store installation. The Beta 2 audit's dependency comparison describes its original snapshot. The integrated lock uses cross-spawn 7.1.2, tar 8.2.1 and node-gyp 13.2.0. Recheck the actual release revision using the [Windows release procedure](../windows-release.md).
