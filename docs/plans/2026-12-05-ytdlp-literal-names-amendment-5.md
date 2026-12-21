# Amendment 5 to 2026-12-05-ytdlp-literal-names: yt-dlp runs in a fresh working folder per app run, names claimed by folder identity, exact base names and markers with a same-file check

The fresh Codex review-sensitive pass on fa41cab..9f33b43 (review 4, `.superpowers/ytdlp-literal/run-review4/final.txt`
and its continuation `run-review4b/final.txt`) found three BLOCKING items. The owner chose (2026-12-07) to fix all
three in this branch. B1 was introduced by amendment 2; B2 and B3 predate this branch. The NON-BLOCKING items of
review 4 go to `TODO.md` (docs lane), except where a change below closes one. Six Codex plan-critique rounds are
folded in (`run-critique5`, `5b`, `5c`, `5d`, `5e`, `5f`). After round 3 the owner dropped the per-run working
folders, which had to be deleted recursively. After round 4 the owner chose one fresh working folder per app run,
made empty and never deleted with its contents, because the data folder itself may already hold files from versions
before A5. After round 6 the owner chose to apply its findings and freeze without another round; the review-sensitive
pass on the code follows.

## B1: yt-dlp and the version checks run in a working folder Fetchly made empty

Amendment 2 runs yt-dlp with `cwd: os.tmpdir()`. On Windows yt-dlp looks for its JavaScript runtime (Deno by default)
in the working folder before `PATH` and runs what it finds, so any program in the shared temp folder, where many
programs write files with names others choose, could run. The probe and the installed-version check inherit
Fetchly's own launch folder, which a portable build may share with downloads. The data folder itself is not safe
either: before A5 (PR 17) Add accepted it as a download folder, so a stored job or an earlier download may have put a
file there.

1. A new module `src/main/workFolder.ts` exports `createWorkFolder(dataDir, fs?)`, which returns a getter
   `() => string`. On its first successful call the getter makes one folder with
   `mkdtempSync(join(dataDir, 'ytdlp-work-'))` and returns its path; later calls return the same path. `mkdtemp`
   makes a new, empty, plain folder under a random name (it never reuses an existing entry). A call that throws makes
   nothing, caches nothing, and the next call tries again. `src/main/index.ts` makes one getter at startup from
   `app.getPath('userData')` and passes it to every consumer below; none computes a folder itself. A work folder,
   below, is the getter's folder or any earlier run's: an entry directly in the data folder whose name matches
   `^ytdlp-work-[A-Za-z0-9]{6}$`.
2. Every process Fetchly starts from the yt-dlp executable gets the getter's folder as `cwd`: `spawnYtdlp` in
   `src/main/engines/media.ts` (height probe and download, media and signed-in plain file through `launch` and
   `launchSignedIn`), the yt-dlp spawn in `src/main/probe.ts` (near line 299) through both of its production callers
   (the pasted-link probe near `src/main/index.ts:266` and the browser hand-off's `resolverProbe` near
   `src/main/index.ts:207`), and `runVersion` in `src/main/binaries.ts` (near line 66; every `execFile` there,
   ffmpeg's and aria2's version checks included, so the rule is uniform). `os.tmpdir()` is no longer imported by
   `media.ts`.
3. The link probe ignores yt-dlp configuration files: `probeArgs` (`src/main/ytdlp/args.ts` near line 75) passes
   `--ignore-config` exactly once, with cookies (through `cookieRunArgs`, as today) and without, like
   `heightProbeArgs`. A user's configuration file can otherwise make `-J` download into the working folder.
4. Each launch calls the getter before anything else of that launch (in a signed-in run, before the cookie file is
   written). If it throws, nothing is written and no process starts. The mapping of a getter failure is its own rule,
   kept apart from today's spawn failures (which are unchanged):
   - media engine, cookie-free run: the job is released as `{ outcome: 'failed', reason: GENERIC_FAILURE,
     retryable: false }`, the outcome a synchronous spawn throw has today; signed-in run (media or plain file): the
     retryable `COOKIE_START_FAILED`. The release is not made inside `start`: the engine makes it from a later
     macrotask (`setImmediate`, injectable for specs), exactly once per job, so a restored batch whose launches all
     fail cannot nest one start inside another's release. A stop or cancel of that job before the callback runs ends
     it as a stop of a job with no process does today, and the callback then releases nothing.
   - probe: rejects with `STOPPED_EARLY`, whatever the error's code (never `NOT_INSTALLED`).
   - `runVersion`: returns `null`.
   No new outcome or reason. yt-dlp is never started with another working folder as a fallback.
5. No download goes into a work folder. `src/main/workFolder.ts` exports `isWorkFolder(dir, dataDir, fs?)`. It lists
   the data folder and `lstat`s each entry whose name matches the work-folder pattern (and the getter's folder, even
   before it is listed): an entry positively reported as a regular file is skipped; a folder, a link, or an entry
   whose type cannot be read is compared. It returns true when the data folder cannot be listed, or when for any
   compared entry `folderIdentity(dir)` and `folderIdentity(entry)` are equal or either is `null` (fail closed). It
   compares identities only and never applies the spelling rule for new folders (`isSpelledAsIs`), so a restored job
   in a fixed folder spelled with `$` or `%` is compared like any other. It checks the folder itself, not its
   subfolders (the runtime lookup is not recursive), so a folder inside a work folder is not refused.
   - Add refuses (`chooseFolder`) a folder for which `isWorkFolder` is true, in the same place it calls
     `touchesAppData` (`src/main/ipc.ts` near line 297), for the folder and for each playlist child folder. Add also
     refuses a folder whose path has a part named like a work folder whose parent's `folderIdentity` equals the data
     folder's or is `null` (the walk `touchesAppData` makes for store names), so Add never makes a folder that later
     counts as a work folder.
   - Start: `composeExtras` (`src/main/extras.ts`, the guard every job start passes before sign-in and engine dispatch,
     media and plain file alike) throws `FOLDER_NOT_FIXED` when `isWorkFolder(job.dir)` is true, so an equal spelling,
     an alias, a folder whose identity cannot be established, and an unlistable data folder all fail closed. It gets
     the check through `src/main/logins/wiring.ts`. Stored rows still load unchanged.
6. Leftovers: the startup step that ends stray tool processes and sweeps cookie files (`killThenSweep` in
   `src/main/logins/wiring.ts`) also sweeps work folders, and only when the stray check returns `true` (no tool
   process left): each work folder other than the getter's that `lstat` reports as a plain folder (not a link) is
   removed with a non-recursive `rmdirSync`, which fails on a folder that is not empty; every error is swallowed and
   nothing else is touched. When the stray check returns `false`, nothing is removed and every work folder stays
   reserved by item 5. A non-empty leftover stays (recorded in `TODO.md`). yt-dlp's own short-lived test files in its
   working folder (amendment 2) go to the getter's folder.
7. Out of scope: aria2's daemon working folder (`join(userData, 'aria2')`) is unchanged. A junction retargeted to a
   work folder after Add is the residual the owner accepted as A5 R6 (`TODO.md`). An empty folder a user made with a
   work folder's exact name in the data folder before this version may be removed at startup (Add refuses such names
   from this version on).

## B2: a name is claimed per folder identity, not per spelling

`dirKey` (resolve + lower case) gives a folder's long name and its 8.3 alias different keys, so two jobs added through
the two spellings can get the same base name and share files.

8. `src/main/reservedDir.ts`: new export `folderIdentity(dir: string, fs: DirFs = nodeDirFs): string | null`, built on
   `locate`: for a found folder, its validated `dev` and `ino` and its `missing` array exactly as `locate` folds them,
   joined into one string; `null` when `locate` returns `unknown` (which already covers a zero id, inconsistent ids,
   and the missing-part limit). It first checks `isFixedDir(dir)` lexically and returns `null` without any disk call
   when that fails, so a restored unfixed spelling (amendment 4 keeps it loadable) is never resolved against the
   current drive or looked up. Two spellings of one existing folder (long name, 8.3 alias, letter case, a junction, a
   UNC share of a local folder) give the same identity.
9. `src/main/jobs/queue.ts` (`add`, the `name` helper near line 230, and `claimsIn` near line 845): a job's or a
   playlist folder's names count as claims in the new item's folder when its folder has the same `dirKey`, or the same
   identity, or when either identity is `null` (conservative: an unreadable folder may be the same folder, so its
   names are reserved everywhere until it can be read; at worst a name gets ` (2)`). For a playlist folder (group),
   its stored folder is checked with `isFixedDir` before its parent is derived; an unfixed one counts as `null`. The
   queue gets `folderIdentity` through its deps (default the real one) so specs can fake it. Within one `add` call
   each distinct folder spelling's identity is computed at most once, cached by the folder's exact stored spelling
   (never by `dirKey`, which folds case and would merge two case-sensitive sibling folders). In memory only: no
   persisted-state change. Jobs already stored with a shared name are not repaired; recorded in `TODO.md`.
10. Out of scope (owner, 2026-12-07): names that differ only in letters JavaScript's lower-casing keeps apart but
    Windows treats as one (Greek `σ` and `ς`) can still collide in one folder; this predates the branch and is
    recorded in `TODO.md` for its own fix.

## B3: names match the job's exact spelling, any variant only when it is the same file

`startsWithBase` ignores letter case, and `PARTIAL_RESTS` ignores case across the whole rest of the name. In a
case-sensitive NTFS folder, Cancel of a job named `Clip` removes `clip.mp4.part`, `Clip.mp4.PART` or `Clip.MP4.part`
even when it is another file, and the folder scan can adopt `clip.mp4` or `Clip.MP4`. On an ordinary folder, a
case-only rename of a paused job's partial or finished file must still be found.

11. `src/main/engines/media.ts`, `isPartialOf` (cancel cleanup) and `findFinished` (no-report folder scan). The name
    patterns keep their current shapes and still select candidates ignoring case. Each candidate has one expected
    spelling: the job's exact base name, the media extension in lower case (`.mp4`, `.f137.webm`), and yt-dlp's fixed
    markers in their one spelling (`.part`, `.ytdl`, `.part.ytdl`, `.part-Frag<N>`, `.part-Frag<N>.part`, and the
    format prefix `f` in `.f<N>.`), joined to the job's folder.
    - A candidate whose listed name equals its expected spelling is taken.
    - Any other candidate (a different case anywhere: base, extension or marker) is taken only when the expected
      spelling and the listed spelling both `lstat` (with `{ bigint: true }`) as regular files with the same non-zero
      `dev` and `ino`. The operation (delete, or adopt as the done file name) then uses the expected spelling. If the
      expected spelling is absent or cannot be read, the candidate is left alone.
    - Ambiguous groups: listed candidates whose names are equal except for the letter case of the media extension
      (same exact base, same markers) form a group. When a group has more than one listed name and they are not all
      one file by the same-file test, the whole group is left alone: Cancel removes none of its names and the scan
      adopts and marks none of them. An ordinary folder never lists two such names, so nothing there changes.
    - Candidates with one expected spelling are handled once. Sorting of the remaining candidates (`byLowerCase`) is
      unchanged; when no candidate remains, the run is `finished without a file` as today.
    - Known limit, accepted: where yt-dlp itself writes an upper-case extension (a direct link ending `.MP4`) into a
      case-sensitive folder, Cancel leaves that partial and a run with no printed path ends `finished without a file`;
      on an ordinary folder both still work through the same-file proof. A printed path keeps any extension case.
12. `matchesReportedFile` compares the base part exactly: yt-dlp prints the name it built from `-o`. This supersedes
    amendment 4's "compared ignoring letter case" for the printed leaf. `startsWithBase` is removed if unused; doc
    comments that say "ignores letter case" are corrected.

## Review 4 NON-BLOCKING item closed here

13. Printed-path extension: also accept the exact extension `unknown_video` (yt-dlp's fallback when it cannot infer
    one), besides amendment 4's 1-10 ASCII letters or digits.

## Tests (tests lane)

- B1, the getter and the sweep (real filesystem in a scratch data folder, plus a fake for throws): the first call
  makes one empty plain folder named `ytdlp-work-` plus 6 characters directly in the data folder; later calls return
  the same path and make nothing; a throwing first call makes nothing and a later call succeeds. Sweep after a stray
  check that returned `true`: removes an empty earlier `ytdlp-work-abc123`; keeps the getter's folder; keeps a
  non-empty one and its file; keeps a link with that name and the file in its target; keeps `ytdlp-work-abc12`,
  `ytdlp-work-abc1234`, a plain file named `ytdlp-work-abc123`, and the data folder's other entries; an `rmdirSync`
  that throws changes nothing else. After a stray check that returned `false`: nothing is removed.
- B1, the launches: for the media engine (height probe and download of one job, signed-in and cookie-free, and the
  signed-in plain file through `launchSignedIn`), the probe through both production callers (pasted link, and the
  browser hand-off with and without sign-in), and `runVersion` through its real invocation adapter with a fake
  executable (yt-dlp, ffmpeg and aria2 version checks): the `cwd` received equals the getter's folder, the same for
  every launch, and is never the data folder itself, `tmpdir()` nor the main process's working folder. Name
  `tests/logins/wiring.test.ts` if its probe argument contract changes. `probeArgs` with and without a cookie path has
  `--ignore-config` exactly once (superseded: the exact-argv spec in `tests/ytdlp/args.test.ts` near line 181).
- B1, a getter that throws: zero spawns and no cookie file written, for each launch above; the cookie-free media job
  is released once, non-retryably, with `GENERIC_FAILURE`, and the signed-in media and plain-file jobs once with the
  retryable `COOKIE_START_FAILED`, each after `start` has returned (the release is not observed synchronously);
  a stop before the deferred release ends the job as a stop without a process and nothing more is released; the probe
  rejects with `STOPPED_EARLY` also for an `ENOENT` error; `runVersion` returns `null`. Through the real queue: a
  restored batch of 5000 cookie-free jobs with a failing getter does not overflow the stack, each job gets its
  outcome once, and after the getter recovers a new job starts. The existing spawn-failure specs keep their
  outcomes (a synchronous probe spawn throw with `ENOENT` still maps to `NOT_INSTALLED`).
- B1, Add and start: Add refuses (`chooseFolder`) the getter's folder and an earlier run's work folder, by path and
  through a junction alias, as an Add folder and as a playlist child, and refuses when the data folder cannot be
  listed; it accepts a folder inside a work folder and a sibling of one. Add refuses a missing `ytdlp-work-abc123`
  directly in the data folder, also with the data folder reached through an alias, and accepts the same name under an
  unrelated parent. A plain file named `ytdlp-work-abc123` in the data folder (the sweep keeps it) does not make Add
  or start refuse a distinct folder, while a real work folder stays refused. Start, with the slot occupied until the
  check, for media and plain-file jobs, each with zero sign-in and zero engine calls when refused: a stored job whose
  folder is the getter's folder by equal spelling with its ids unavailable, an alias of it, an earlier run's work
  folder kept after a `false` stray check, an alias whose identity is unknown, an alias spelled with `$` or `%` that
  resolves to a work folder, and any job while the data folder cannot be listed all get `FOLDER_NOT_FIXED`; a job in
  a verified distinct folder starts as today, including restored distinct folders spelled with a literal `$` or `%`
  (`D:@% Media`, `D:$Media`). Upgrade case with inert fixtures: a stored pre-A5 plain-file job whose folder is
  the data folder still loads and keeps its row, and a file already in the data folder named like a runtime
  (`deno.exe`, inert) is never in any launch's `cwd`.
- B2: `folderIdentity` with a fake `DirFs`: same identity for two spellings of one existing folder (alias, case,
  junction, local share), and for a missing folder under two spellings of one existing ancestor; different for sibling
  folders and for equal `ino` on different `dev`; `null` for a zero id, inconsistent final-path and target ids, and
  one past the missing-part limit (and non-null at the limit); `null` with no filesystem call for an unfixed spelling.
  Queue with a faked identity and the download slot occupied (neither job has written): two Adds of the same title
  through two spellings of one identity get different base names, for media, plain file, a playlist folder, and
  playlist items added twice through parent aliases; different identities may reuse a name; unknown incoming, unknown
  existing, and both unknown each reserve conservatively; identity computed once per distinct spelling per `add`.
  Cache key: two case-sensitive sibling folders `D:\A\x` and `D:\A\X`, each with a queued job named `Clip`, and an
  incoming Add through a junction whose identity is `D:\A\X`'s: the new name avoids `X`'s claim. A valid Add next to a
  restored job and a restored playlist group whose folders are unfixed (`\Downloads`): both rows still load, their
  names stay reserved (conservative `null`), and no filesystem call receives either unfixed path or a path derived
  from it.
- B3, ordinary-folder compatibility (fake fs where needed, the two spellings are one file): a paused `Clip` whose
  partial was renamed to `clip.mp4.part` is cleaned up through `Clip.mp4.part`; `Clip.mp4.PART` through
  `Clip.mp4.part`; `Clip.MP4.part` through `Clip.mp4.part`; `Clip.mp4.part-frag1` through `Clip.mp4.part-Frag1`;
  `Clip.F137.mp4` through `Clip.f137.mp4`; a no-report finish with only `clip.mp4` present is adopted as `Clip.mp4`,
  and with only `Clip.MP4` present as `Clip.mp4`.
- B3, case-sensitive folder (distinct files, different ids, each with sentinel content checked after the run), each
  pair in both listing orders: Cancel of `Clip` with `Clip.mp4.part` and `clip.mp4.part` removes only
  `Clip.mp4.part`; with `Clip.mp4.part` and `Clip.mp4.PART` removes only `Clip.mp4.part`; with `Clip.mp4.ytdl` and
  `Clip.mp4.YTDL` removes only `Clip.mp4.ytdl`; with `Clip.mp4.part` and `Clip.MP4.part` (an ambiguous group, whichever
  one the job wrote) removes neither; a lone `Clip.MP4.part` or `Clip.mp4.PART` (expected spelling absent) is left
  with its content. The scan with `Clip.mp4` and `clip.mp4` adopts `Clip.mp4`; with `Clip.mp4` and `Clip.MP4` (an
  ambiguous group) adopts neither, marks nothing, and the run is `finished without a file`; with only `clip.mp4` or
  only `Clip.MP4` (expected spelling absent) adopts nothing, marks nothing, and the run is `finished without a file`;
  with `Clip.mp4`, `Clip.MP4` and `Clip.mkv` adopts `Clip.mkv`. On an ordinary folder, a group whose names are one
  file by the same-file test is handled through the expected spelling.
- B3, the same-file proof, with the variant as the only listed candidate and control of what each spelling's `lstat`
  returns: same ids (taken), the expected spelling absent, an unreadable expected spelling, a zero id, equal `ino` on
  different `dev`, different ids beyond `Number.MAX_SAFE_INTEGER` (bigint), a non-regular entry, and a listed entry
  that disappears (each but the first left alone). Each asserts the cleanup target and the file name handed to the
  queue (which marks that path). Printed `D:\Media\clip.mp4` for job `Clip` is refused; printed `Clip.MP4` is
  accepted.
- Item 13: printed `Clip.unknown_video` is `done`; `Clip.unknown_videos` and `Clip.Unknown_Video` are refused.
- Superseded specs, change only these and name them in the report: the shared-temp `cwd` assertion
  (`tests/engines/media.test.ts` near line 272); the `probeArgs` exact-argv case (`tests/ytdlp/args.test.ts` near
  line 181); the partial-name cases near line 230 of the media spec (selection still ignores case; ownership follows
  item 11); the discard case near line 462 and the completion case near line 505 (kept as the ordinary-folder
  compatibility cases above); the lower-case sorting case near line 498 (kept, with two eligible exact-spelling
  candidates of different extensions); the printed-leaf case `source container and folded base` near line 1543
  (split into an exact-base `Clip.avi` success and a mixed-base `cLiP.avi` refusal with zero scans and zero marks).

## Docs (docs lane)

`docs/integrations/yt-dlp.md` (the working folder per app run and why, the work-folder refusal at Add and start, the
startup sweep, `--ignore-config` on every probe, exact spellings with the same-file and ambiguous-group rules and the known limit,
`unknown_video`), the doc that describes name reservation (folder identity, the conservative `null` rule), and
`TODO.md`: the review 4 NON-BLOCKING items not closed here (first pass items 1-4; continuation items 5-7), stored jobs
that already share a name, the Greek `σ`/`ς` name collision (item 10), non-empty work-folder leftovers, and a note
under A5 R6 that a junction retargeted to a work folder after Add also puts files in yt-dlp's working folder.

## Out of scope

Any persisted-state change; aria2's daemon working folder; repairing stored jobs; the `σ`/`ς` name fold.

Acceptance: as amendment 4, plus every test above passes and the full suite is green.
