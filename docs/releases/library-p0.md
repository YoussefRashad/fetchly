# Library P0 · Windows preview verification

This is a local, unsigned test build from the Beta 2 working tree. It includes uncommitted Library and Settings work. The commit ID alone cannot reproduce this build. The GitHub release assets and Chrome Web Store listing are unchanged.

## Try it

Use an empty test profile. [The checklist](../manual-checklist-library.md) covers both languages, the keyboard and expected failures. On a normal launch the Portable uses the existing Fetchly profile. Closing the window hides it. Use Quit from the tray to end the session.

1. In Library, use Add links and paste the five lines below. Review files and confirm three files. The duplicate and invalid line should create no new jobs.
2. Use Clip from link with the first address and select 00:02 to 00:05. Save the three-second clip.
3. Use Convert video on the downloaded MP4. Choose 360p. Confirm the original is intact and compare the measured sizes. Small videos keep their original resolution.
4. In Find media scan `https://www.w3.org/`. Choose two distinct images and review them. No download should start until confirmed. The number of results can change.

```text
https://www.w3schools.com/html/mov_bbb.mp4
https://www.w3schools.com/html/movie.mp4
https://www.w3schools.com/html/pic_trulli.jpg
https://www.w3schools.com/html/mov_bbb.mp4
bad
```

## Evidence

- TypeScript, repository ESLint excluding nested checkouts, desktop, extension and store builds passed. The full Vitest run passed 16,362 tests in 144 files using two workers under the shared lock.
- The offline UI run passed 493 checks. The separate Library runner passed at 1120 and 720 pixels in English and Arabic, including a 1.5-second video, changed sources, occupied slots and parked reviews.
- Native batch test with generated files passed 50 hashes across pause, restart and resume. Three active transfers peaked at eight connections each. The no-range source used one. A link inspection failed with capacity while all slots were occupied. A private video address was refused after pause.
- The instrumented Electron test used a controlled range origin for a 20-minute video. Independent decoding confirmed 10:00–18:00 produced 480 seconds, the local trim produced three seconds, and the 480p copy was 854 × 480. The original was unchanged. The test intercepted the shell reveal call. The Windows Playwright launcher emitted DEP0190 for its test launch arguments.
- The packaged app and unpacked build matched for the executable, ASAR and notices. Main, preload and renderer bytes matched the build. Both executables reported NotSigned. The SHA-256 sidecar checks integrity only.
- In the Arabic Portable, replacing a checked file with identical bytes at the same path blocked the export. An invalid command, a renderer-supplied path and private page and video URLs were refused. The public page yielded 15 results during the test.
- The packaged stress run separately verified the same 50 hashes, the three-slot ceiling, eight connections on each range source and one on the non-range source. It also refused a fourth slot for inspection. The eight-minute controlled clip matched reference frames at the start, middle and last frame more closely than either adjacent frame.
- The five-line public batch created exactly three completed jobs. The 360p preset produced a 310.3 KB copy from a 770.0 KB sample. The direct public clip saved successfully. A separate public sample with an unreadable segment was refused with a decode error.
- Setup installed all three components in a fresh profile. A separate clean profile using those components switched from English dark to Arabic light, returned to English dark on Escape and reported no available update. The first automation run forced a light color scheme. Releasing Playwright's color emulation allowed both native theme transitions to be observed.
- Temporary browser profiles exercised the regular extension in Chrome for Testing and Edge and the store build in Chrome for Testing. Each paired, unpaired, paired again, opened one confirmation for the test media, handled navigation and revoked access without adding a job. The test used a local generated MP4. It does not establish live video-site compatibility or store approval.
- The Arabic guide uses English UI captures from this Portable with shortened wait times, a simplified destination label and pointer cues. Its four chapters played in Chrome at 375, 720 and 1360 px without external requests. Clipboard writes were stubbed. The 37.46-second guide decoded in full.

## Remaining boundaries

Review covered the local changes and selected consumers, including file ownership, link access, session validation, scheduling, setup and update handling. This is not an independent security certification. Remote identity checks are limited when the server supplies no reliable validator. Exports are session-only. Link clips require supported direct MP4 sources. Page discovery reads static HTML only.

Hardware-dependent checks, Narrator speech accuracy, managed network folders, publisher signing and a real newer stable Portable offer remain outside this run. Keep those items in [TODO](../../TODO.md). No production profile or personal browser installation is needed to reproduce these checks.
