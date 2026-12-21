# Persistence

Fetchly has no database. Its state is a few JSON files in the app data folder, `%APPDATA%\fetchly`
(`app.getPath('userData')`, set in `src/main/index.ts`). This file plays the role a database guide plays in a
backend project.

## Files

| File | Owner | Shape | Write | Load |
|---|---|---|---|---|
| `jobs.json` | `src/main/jobs/store.ts` | `{ version: 1, jobs, groups }`, compact JSON | `writeAtomic` on every commit; progress-only changes at most every 5 s | `parseSnapshotFile` (`validate.ts`), all or nothing |
| `settings.json` | `src/main/jobs/store.ts` | `Settings`, pretty-printed, after `normalizeSettings` | `writeAtomic` when Settings are saved | per field, each falling back to its default |
| `pairing.json` | `src/main/server/pairing.ts` | `{ version: 1, pairings: [{ id, origin, port, tokenHash, proofKey, label, pairedAt }] }`, at most 4 | `writeAtomic` on every change; retried on failure | strict, known keys only |
| `bin\*.exe` | `src/main/binaries.ts` | yt-dlp, ffmpeg, aria2c | staged as `.download` / `.exe.new`, then renamed | checked by `-version` |
| `aria2\` | `src/main/engines/file.ts` | aria2's working directory | aria2 | |
| `ytdlp-work-??????\` | `src/main/workFolder.ts` | Private working directory for tools | Created on first use, replaced if verification fails | A new run never reuses an earlier directory |

Earlier work directories stay on disk. Each run that uses a work directory normally leaves one more entry.
Empty directories use filesystem metadata. Tool leftovers can take additional space. To clean up manually,
close Fetchly and confirm that its tools have stopped. Inspect old work directories and remove only empty
plain directories. Leave links, junctions and unfamiliar contents alone.

For a one-shot sign-in, each yt-dlp process that needs cookies (including a probe or height check)
gets its own Netscape file in `%APPDATA%\fetchly\tmp`. Fetchly passes the file path to the process
and removes the file on close, or immediately if spawning fails before a process starts. If cleanup
fails, the app crashes, or the app quits while a signed-in probe is still closing, a file can remain
in the roaming profile. Before the server starts and after successful stray-process cleanup, Fetchly sweeps
regular files directly in `tmp/` named `c-<32 lowercase hex digits>.txt`. Files starting with Fetchly's two
LF-ended marker lines (`# Netscape HTTP Cookie File` and `# Fetchly one-shot cookie jar v1`) are swept up to
and including 1 MiB. yt-dlp rewrites the jar with its own header on exit. Files starting with that exact header
(LF or CRLF) are swept up to and including 16 MiB. Pre-upgrade jars without either prefix stay in `tmp/`.
The sweep skips directories and links.
Fetchly refuses to write or sweep jars if `tmp/` is a link or junction, or if its volume or file ID is
unavailable. If `tmp/` changes during the sweep, the remaining jars stay.
Add refuses `tmp/` as either the chosen download folder or a playlist's effective folder.

One-shot sign-in uses the existing `oneShotLogin` job flag. The shapes and versions of `jobs.json`,
`settings.json` and `pairing.json` stay the same. None of these JSON files contains the cookies.

Next to the downloads themselves: yt-dlp `.part` / `.ytdl` files and aria2 `.aria2` control files hold the
partial data that resume uses; a `:Zone.Identifier` stream marks every finished file.

`pairing.json` holds key material derived from browser tokens (never the tokens). It lives in the roaming
profile; `README.md`, "Browser connection", tells the user what that means.

## Writing

`writeAtomic` (`src/main/atomicFile.ts`): write `<file>.tmp`, fsync, close, rename over the target. The directory
is not fsynced. A failed `jobs.json` save never throws: it raises the `save` banner and is retried every 60 s.
A failed `pairing.json` write keeps the change in memory and retries on the next change, every 30 s and at quit.

## Loading and recovery

- `jobs.json`: `version` must be absent or 1. One invalid job or group, a duplicate id or a group id with no group
  makes the whole file invalid; it is renamed to `jobs.json.corrupt-<ms>`, the app starts with an empty list and
  says so. If the list cannot be read (except a missing file), or the damaged file cannot be set
  aside, startup stops with localized guidance before creating a writer. Out-of-range meters fall
  back to 0 or null instead. Empty groups are dropped.
- Version 1 can include `finalBytes` for a completed media job. Fetchly records
  the size from the regular file check after the final move or merge. This
  measurement is independent of the last stream's progress counters. The
  reader keeps a positive safe integer only for a completed media job with
  a usable filename. Missing, malformed or misplaced values are ignored.
  Older files load unchanged. Older builds drop this optional field on save.
  To roll back, use the earlier build. Only the recorded media size is lost.
- A job saved in an active state (`probing`, `downloading`, `merging`) loads as `paused` with `interrupted: true`.
- A3 (M1) added three `Job` fields: `referer`, `userAgent` and `oneShotLogin`. An absent key loads as `null`, `null` and
  `false`. A Referer or User-Agent that is not valid loads as `null`. A non-boolean `oneShotLogin` makes the file
  invalid, so it is set aside. `version` stays 1, and an older build loads the file and drops the three keys on its next
  save, because jobs are rebuilt from known keys only (`validate.ts`).
- `settings.json` loads before the download list. A missing file or malformed JSON gives all defaults.
  Each invalid field gets its own default. If reading fails for another reason, Fetchly shows guidance
  in the system language and exits before changing either file or starting jobs without their schedule.
- `pairing.json`: an invalid or unreadable file is set aside as `pairing.json.corrupt-<ms>` with a notice;
  entries for another port are ignored without rewriting the file.

## Smart Folders and Scheduler settings

Older profiles continue to load. Missing fields default to an empty rule list and two disabled windows.
The settings writer stores the following fields atomically alongside existing preferences.

| Field | Saved value | Invalid value on load |
| --- | --- | --- |
| `folderRules` | Ordered list of 0–32 objects with `enabled`, `kind`, `value` and an absolute `dir` | Discard the invalid list as a unit. Leave other settings intact. |
| `speedWindow` | `null` or `{startMinute,endMinute,capKbps}` with a positive safe integer cap | Disable this window. |
| `startWindow` | `null` or `{startMinute,endMinute}` | Disable this window. |

Each endpoint is a different integer from 0 through 1439 in local time. A valid start window suppresses
`autoResumeOnStart` if a saved profile has both enabled. The UI and IPC reject enabling both. The base
speed remains separate. Derived limits, timers, destination previews and confirmations stay in memory.

A rule matches an exact normalized public hostname or a direct file's final extension. Folder availability
is checked when saving a new or changed enabled rule and again before insertion. A missing drive does
not invalidate the saved rule at startup. Settings writes from Dock preserve both windows and rule order.
The renderer flags `$` and `%` in new download destinations before submission. It leaves an existing
default and unchanged rules intact when saving other preferences. New Add requests still require a
different folder. A job already on disk keeps its own path and follows the restored-job path checks.
See `tests/fixtures/settings-folder-rules.json` and `tests/fixtures/settings-scheduler.json`.

### Rollback

Keep a private local backup of settings before switching builds. Disable automatic resume and manually
pause waiting jobs **before** disabling a start window or downgrading. Removing the restriction can start
queued downloads immediately. Older builds ignore the extra fields and may discard them on save.
Missing settings also remove restrictions. Disable folder rules to revert future suggestions and disable
the speed window to use the current base speed. Do not rewrite `jobs.json` or change any existing files.

## Change policy (migration-class)

A change to the shape, keys, meaning or `version` of `jobs.json`, `settings.json` or `pairing.json` is a
migration:

1. A file written by every earlier released version must still load: migrate it explicitly, or set it aside with
   a notice. Never drop a user's download list silently.
2. Add fixtures for each older shape and specs for the absent, inconsistent and boundary cases.
3. Document the new shape here.
4. Stop for the owner's review of the diff before commit.

Never write a non-finite number or a secret (token, cookie, pairing code) into any of these JSON files.
