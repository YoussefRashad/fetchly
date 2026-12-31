# Persistence

Fetchly stores core state in JSON files in the app data folder, `%APPDATA%\fetchly`
(`app.getPath('userData')`, set in `src/main/index.ts`). This file plays the role a database guide plays in a
backend project.

## Private download folders

Every media job, signed-in file and resumable direct download works in one folder beside its destination:
`<folder>\.fetchly-<key>`, where the key is the first 96 bits of SHA-256(job ID) in base64url (`src/main/privateFolder.ts`).
The name is the ownership record, so `jobs.json` did not change. A missing folder means "start from zero".

| Name | Content |
|---|---|
| `p`, `p.aria2`, `p.aria2__temp` | aria2's file and its control file. The name is short because of aria2's path limit |
| `payload.bin*` | a signed-in file from yt-dlp |
| `media.f<format ID>.*` | what yt-dlp and ffmpeg write for a media job, subtitles included. yt-dlp continues any partial file of the same name, so the format is part of the name |
| `ready.json` | `{ version: 1, files: [{ from, name, bytes, modified }] }`: the tool proved these files complete. The video comes first |

Only a valid `ready.json` means "complete". It is written after the tool's success, once the data is flushed to the disk, and
before a final name is used. If the flush fails there is no record: a crash then costs a second download. No tool starts while
the record is valid. After a crash the next start publishes from it, without a download or a sign-in:

| Private file | Final name | Result |
|---|---|---|
| same file as the final name | there | done |
| one link, recorded size and time | any | published, under the next free name if the name is taken |
| gone | recorded size and time | done |
| anything else | any | starts from zero |

A linked file keeps its private name until the list that says "done" is saved, so "gone" happens after a move, not after a
link. Times match within 2 seconds, and the internet mark restores the file's time. Publishing is a hard link, or a move that never
replaces a file where the drive has no hard links. A linked file with another size than recorded starts from zero. Starting from
zero makes `ready.json` invalid first, then deletes the data, then the record. When a delete
fails, no tool starts and the attempt is retried.

The folder is deleted on Cancel, on Remove of an unfinished row (unless `ready.json` is valid or cannot be read), and for finished jobs once the
list that says "done" is saved. The next start repeats that for finished rows. Only the names above are deleted, one by one:
an unknown file stays, and so does the folder. No download or export may be saved inside such a folder.

Limits: aria2 cannot use paths over 259 characters, with or without `\\?\`. By that rule a resumable direct download into a folder
of more than 219 characters has no control file, so Resume starts from zero, and one of more than 231 fails with "cannot write
to folder". Media downloads work there (tested at 230). Two copies of one profile that share a destination share these folders. A power cut can lose bytes that aria2's
control file already counts. On a drive without hard links, a crash right after the move together with a foreign file of the same
name, size and time is taken for the finished file. A subtitle that could not be saved after the last retry is deleted with the
folder; its row says so. A crash during the flush leaves a complete file without a record, so it is
downloaded again, and Remove of a row that failed meanwhile deletes it.

**From Beta 1.** It wrote unfinished data at the final name. Those downloads start from zero. Their old files are looked for once,
to name them in a notice at start (`src/main/oldPartials.ts`), and are never read, moved or deleted.

## Staged file recovery

`stages.json` is a separate, optional version 1 journal in the app data folder. Older profiles
need no migration. The job list format is unchanged. An entry records the job ID, private folder,
proposed filename and identities of the folder and payload before a non-resumable attempt starts.
Verified completion adds the byte count and modification time. A saved hard link awaiting cleanup
can also record its new leaf name. There are no source URLs, headers or cookies in this journal.

The main process writes the journal atomically. It accepts at most 2048 entries and 4 MiB.
An invalid or unreadable journal blocks new staged attempts and recovery without resetting the file.
A failed write has a different result for each change:

- A new attempt is refused and its entry is dropped.
- A verified completion stays in memory and is saved with the next successful write. The file can be reviewed
  meanwhile. After a restart before that write, it is offered as a partial.
- A released attempt leaves memory at once. Its old entry in the file is dropped at the next start, because its
  private file is gone.
- During a review, the file is already saved or discarded. The review reports an error and the entry follows the
  same rules at the next write or start.

On restart, review waits for the automatic process check and a wired queue. A manual confirmation
for resuming jobs does not authorize recovery. Check folder access and restart if the check failed.
The review uses native prompts and never sends paths to the renderer. Removing a job does not
remove its recovery record. See [file downloads](integrations/aria2.md).

## Renderer preferences and playlist history

The workspace preview uses three independent, versioned local storage keys in the Electron profile.
These keys live outside the JSON files. They can be read by software with access to this profile.

| Key | Scope | Recovery |
| --- | --- | --- |
| `fetchly.studio.v1` | Four validated preset names for accent, background, visualizer and sound pack. | Unsupported values use defaults. A blocked write reports that other settings were saved. Reset and save to return to the original presets. |
| `fetchly.layout.v1` | The last layout, List or Grid, and whether Motion is on. Written at once, without Save. | An unknown value uses the default for that choice alone. A text over 256 characters is ignored. If a write is blocked, the choice holds until the window closes. |
| `fetchly.playlists.v1` | At most 16 opt-in playlist IDs and 2000 known video IDs per list. IDs can identify viewing interests. | Corrupt history requires confirmation to clear. Failed writes after Add keep the new IDs in memory and offer a retry of storage alone. Forgetting the last list removes the key. |

Saving the Studio presets follows a successful main-process save. The writes are separate.
A new installation may use the same profile. Running an older build leaves these keys alone.
Review followed lists before sharing a profile or backup. The command query, 60-second speed
history, audio activation and extension button positions live only in memory. No IPC schema,
extension storage permissions or JSON versions changed for these features.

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

Beside the downloads, unfinished data is in [private folders](#private-download-folders). A `:Zone.Identifier` stream marks
every finished file.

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
- If startup cannot confirm the old writers stopped, the queue also holds restored `queued` rows
  as interrupted. An admission save may have failed after the queued snapshot. Durable reservations
  remain relevant across failed cancels and replacements. See [queue rules](business-rules/job-lifecycle.md#queue-rules).
  The JSON version and keys are unchanged. Atomic saves finish every UTF-8 byte before flushing and renaming.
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

A rule matches an exact normalized public hostname, a direct file's final extension or a YouTube channel.
The new `channel` rule stores a case-sensitive ID starting with `UC` and 22 more letters, digits,
underscores or hyphens. A canonical HTTPS channel page is normalized to that ID on save.
The ID can identify interests. Removing the rule removes it from settings. The probe's channel metadata
is transient and adds no fields to jobs or groups. Folder availability
is checked when saving a new or changed enabled rule and again before insertion. A missing drive does
not invalidate the saved rule at startup. Settings writes from Dock preserve both windows and rule order.
New paths and existing jobs accept literal `$` and `%`. The sequence `${` remains blocked for aria2.
Existing groups retain their recorded folder even when a newly added playlist now uses a literal title.
See `tests/fixtures/settings-folder-rules.json` and `tests/fixtures/settings-scheduler.json`.

### Rollback

Keep a private local backup of settings before switching builds. Before downgrading, remove all channel
rules, including disabled ones, and save in this version. An older reader rejects the entire list on
an unknown rule kind and may overwrite it on the next save. Restore the backup in this version to recover.
Older builds may refuse new downloads to a path containing dollar or percent signs. Disable automatic resume and manually
pause waiting jobs **before** disabling a start window or downgrading. Removing the restriction can start
queued downloads immediately. Older builds ignore the extra fields and may discard them on save.
Missing settings also remove restrictions. Disable folder rules to revert future suggestions and disable
the speed window to use the current base speed. Do not rewrite `jobs.json` or change any existing files.

## Change policy (migration-class)

A change to the shape, keys, meaning or `version` of `jobs.json`, `settings.json`, `stages.json` or `pairing.json` is a
migration:

1. A file written by every earlier released version must still load: migrate it explicitly, or set it aside with
   a notice. Never drop a user's download list silently.
2. Add fixtures for each older shape and specs for the absent, inconsistent and boundary cases.
3. Document the new shape here.
4. Stop for the owner's review of the diff before commit.

Never write a non-finite number or a secret (token, cookie, pairing code) into any of these JSON files.
