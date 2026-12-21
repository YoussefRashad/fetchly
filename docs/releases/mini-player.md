# Floating Mini Player · local Windows preview

This unsigned Portable contains the current local Library, Settings, Follow in Dock and Mini Player work. It is a preview from a working tree. A commit ID alone cannot reproduce it.

## Try the player

1. In Pulse, Atlas or Library, find a completed video saved on a local fixed drive.
2. Choose More actions, then **Play in Mini Player**. With the row focused, Shift+F10 also opens the menu.
3. The window floats over other applications. It starts muted. Press Play if automatic playback is blocked. The timeline, mute and volume controls support keyboard input. Home and End move the selected slider to its limits.
4. Press Escape or Back to Fetchly. Playback stops and focus returns to the source row when available. Opening the video again starts a new session.

Follow in Dock monitors a transfer. Play in Mini Player plays its completed file. The ordinary Open action launches the system default app. A normal Portable launch uses the normal Fetchly profile.

## Limits

- File types are MP4, M4V and WebM. Actual playback depends on the embedded decoder and the contents of the file. Audio-only jobs, partial files, network shares and unsupported paths have no supported playback flow.
- The local source check rejects missing, changed, linked or invalid files. It inspects a bounded subset of the container metadata, up to 256 MP4 boxes or the first 256 KiB of WebM. Unusual valid files can fail these checks. A successful metadata check does not guarantee decoder support.
- The window uses the existing expanded Dock dimensions. There is no separate browser player, remote streaming, DRM support, saved playback position or new persisted setting.
- A single temporary source is valid only in the expanded window. See [local video playback](../api-conventions.md#local-video-playback) for the IPC and protocol contract.

## Verification

- TypeScript, ESLint excluding nested checkouts, desktop build and both extension builds passed. The full suite passed 16,422 tests in 146 files with two workers. The shared lock covered complete suites and real-app runs.
- All 536 offline renderer checks passed in the final run. The 19 dedicated Mini Player scenarios use a mocked media element for controls, visibility changes, blocked autoplay, errors, delayed replies and cleanup. Separate menu tests verify that opening a tall menu at 720 × 480 keeps the trigger clickable in both languages.
- The final EXE ran on a private Windows desktop with fresh profiles in Arabic at 150% and English at 100%. In each run four local HTTP downloads completed before playback. The player decoded two H.264 MP4 files, one H.264 M4V and one VP8 WebM. Tests measured advancing frames, muted startup, pause, seek to 12.4 seconds, mute and volume state, resume, Escape, Back to Fetchly, a second launch restoring the main window, focus, missing-file recovery and unchanged file hashes. The video fixtures used silent audio tracks. The player measured 424 × 416 DIP at both scales.
- Portable extraction and content verification passed. Main, preload and renderer files matched the tested build. The 111,055,447-byte unsigned executable has SHA-256 `0fb7a95758612e1b74acb3ef8a276b2ed64d6f632b3af72a38fc8dd66caa313c`. The digest checks file integrity only.

## Manual checks for future builds

- Repeat with both interface languages, a long bidirectional name, a deleted source, a damaged file and an unsupported codec. Check that errors omit paths and diagnostic text.
- From a small window, open the longest menu and use More actions again. The trigger must stay clear of Remove and Delete.
- Move the player between monitors, minimize and restore it. Check pause on hide, return focus, Narrator announcements and audio output with an audible test track. Physical monitor transitions, spoken output and audible volume are outside this verification.
