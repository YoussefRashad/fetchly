# Amendment 7 to 2026-12-05-ytdlp-literal-names: a verified work folder, system tools by full path, no yt-dlp plugins, file aliases, unlistable folders and links in completion and cleanup

The fresh Codex review-sensitive pass on fa41cab..52ab9fc (review 5, `.superpowers/ytdlp-literal/run-review5/final.txt`)
found six BLOCKING items: item 1 introduced by amendment 5, items 2-6 present on main before this branch. The owner
chose (2026-12-07) to fix all six in this branch. Its two NON-BLOCKING items (7: a literal `${` in the data folder's
path; 8: the sweep's inspect-then-remove race) go to `TODO.md` (docs lane). A Codex plan critique is folded in
(`run-critique7`), followed by round 2 (`run-critique7b`). No persisted-state shape or load rule changes.

Owned leaf (R4 and R5). Use one directory listing per operation and pass it into the leaf checks. For a single
requested name, an exact entry wins in either listing order. Require a regular file by `lstatSync` with
`{ bigint: true }`. Never fall back to another spelling if that exact check fails. Only when the exact entry
is absent can a case-only variant qualify. Both spellings must identify the same regular file by bigint
`lstatSync` with equal, non-zero `dev` and `ino`. Use the proven listed spelling. An unlisted 8.3 alias,
a link, a directory and an unreadable leaf cannot qualify. Keep lookup errors distinct from missing entries.

Two exceptions preserve amendment 5 item 11. Media partial cleanup and the no-report media scan keep their
extension-group ambiguity check **before** selection, even with an exact entry. Keep the expected spelling
for deletion and adoption, the same-file proof for case variants, deduplication by expected name and the
existing scan sort. Require a regular leaf by bigint `lstatSync` even for exact candidates. Skip an ineligible
group and continue with the others. An accepted printed path is a single requested name, outside these groups.

## R1: the work folder is verified before every use (review 5 item 1)

1. `createWorkFolder` (`src/main/workFolder.ts`) records, when it makes the folder, its bigint `lstat` `dev` and
   `ino`, and verifies the folder it just made before returning it. Every later call `lstat`s the cached path again
   and returns it only when it is a plain folder (not a link) with the same non-zero `dev` and `ino`. When that check
   fails (replaced, removed, a link, a zero id, different ids), the call retires the cached path (never returned
   again) and throws, so that launch takes amendment 5 item 4's getter-failure outcome with zero spawns and zero
   cookie writes; the next call makes a new folder with `mkdtempSync` as a first call does. A failed check of a folder
   just made throws the same way and caches nothing. `isWorkFolder` treats every path the getter returned in this run,
   retired ones included, as a work folder, and `sweepWorkFolders` never removes a path the getter returned in this
   run. Retain the path history per data folder across rotations. Protect exact retired paths even if omitted
   from a listing and keep amendment 5's case-only sweep protection for each. If a fresh allocation reuses a
   retired spelling, refuse it. A missing retired path must not block unrelated ordinary destinations.

## R2: system tools are started by full path (review 5 item 2)

2. `src/main/strays.ts` starts PowerShell as `<SystemRoot>\System32\WindowsPowerShell\v1.0\powershell.exe` and
   `src/main/killTree.ts` starts `<SystemRoot>\System32\taskkill.exe`. `<SystemRoot>` is `process.env.SystemRoot`,
   read when the call is made; Fetchly trusts its own inherited environment as it trusts `PATH` today, and accepts
   only a drive-rooted value (`X:\` followed by a name, no UNC, no trailing separator needed). When it is unset,
   empty, or not of that form, the tool is not started: `killStrays` resolves `false` (no sweep follows) and
   `killTree` falls back to `child.kill()`, as it does today when `taskkill` fails. No other Fetchly code under
   `src/main` starts a program by bare name.

## R3: yt-dlp loads no plugins (review 5 item 3)

3. Every yt-dlp process Fetchly starts (media height probe and download, signed-in plain file, link probe through
   both callers, and the yt-dlp version check in `runVersion`) gets `YTDLP_NO_PLUGINS=1` in its environment. yt-dlp
   2026.10.26 (the release read; Fetchly installs the latest) returns from its plugin loader before importing any
   plugin when the variable is non-empty. The other environment values stay as today. The ffmpeg and aria2 version
   checks get the parent environment unchanged, including a `YTDLP_NO_PLUGINS` the parent already has. Evidence: the plan
   critique read the tagged source (`yt_dlp/plugins.py`, `load_plugins`, 2026.10.26). An executable probe was not run:
   the owner's profile has no Fetchly `yt-dlp.exe` to copy; the specs assert the variable at every launch.

## R4: names, removal and cancel cleanup never act through an alias (review 5 item 4)

4. Add: for a plain-file job (aria2 or signed-in yt-dlp), a candidate name also conflicts when `lstat` of the
   candidate's full path succeeds (an entry exists under that spelling: a short-name alias, another letter case, a
   link or a folder), checked where the name is chosen in `src/main/jobs/queue.ts` (`name` helper near line 240), in
   addition to today's listing and claims check. `ENOENT` means free; any other error ends allocation: `queue.add`
   chooses every name before it inserts any row, group or sign-in hold, and on such an error throws an
   `AddRefused` error before any insertion, which Add maps to `chooseFolder`. Preserve `freeName`'s candidate order
   (original, then plain and applicable split suffixes from 2 onward) without a new bound. Propagate the first
   operational lookup error immediately, including on a suffix. Media base names are checked by listing and
   claims only. Their completion (item 6) refuses an alias.
5. Every delete Fetchly makes in a download folder removes a leaf only when it is an owned leaf: Remove with file
   (`removeVerb`, `src/main/jobs/queue.ts` near line 465), and Cancel cleanup after a confirmed stop for media
   partials (`src/main/engines/media.ts`), signed-in plain-file sidecars (`.part`, `.ytdl`), and aria2's payload and
   control file (`discard`, `src/main/engines/file.ts` near line 185).
   - Cancel of any `skipped` job removes only the row, directly or through a group. Recheck the state when
     the queued verb runs. Return through the existing row removal path before engine selection or discard.
     A skipped job holds no name claim and another job may already own that spelling. Preserve the existing
     handling of done rows, group membership and notifications.
   - For jobs requiring discard, Cancel awaits stop first. A failed stop prevents all cleanup and retains the existing failure outcome.
     After confirmation, reuse one listing for all partials or both leaves of a discard. For aria2 an owned
     control file is a prerequisite for either deletion. Attempt the control first and independently require
     proof for the payload. For signed-in files check each sidecar independently. Media partials use the
     expected spelling as above. Cleanup stays best effort. A listing error skips cleanup, a leaf lookup or
     removal error skips that entry subject to the control prerequisite and ambiguity rules. None of these
     cleanup errors becomes `cancelNotConfirmed` or prevents removal of the cancelled row.
   - Remove with file keeps the terminal-state and fixed-folder guards. A missing entry, alias alone or different
     case-only file removes just the row. Treat `ENOENT` at listing, lookup or removal as missing. Other I/O
     errors keep the row and return `deleteFailed` with the existing OS message as `detail`, including a failed
     same-file lookup. Never use force or recursive removal.
   - If the exact entry is a directory, link or other non-regular leaf, keep the row and return `deleteFailed`
     without calling `rmSync`. Export `NOT_REGULAR_FILE` from `src/shared/errors.ts` with the exact detail
     `The selected item is not a regular file`. Use `ERROR_TEXT.deleteFailed(detail)` as today (English also
     comes through `strings.ts`). For that detail, `strings.ar.ts` renders
     `تعذّر حذف الملف: العنصر المحدد ليس ملفًا عاديًا`. All other details keep the existing Arabic wrapper with
     `fsi(detail)`. No new error code or IPC field.

## R5: completion adopts only an owned leaf (review 5 items 4 and 6)

6. Every completion path adopts a file only when its leaf is an owned leaf: the media printed path (after
   `matchesReportedFile`, which still runs first and without any filesystem call; a refused printed path still ends
   without a folder scan), the media folder scan (`findFinished`: its ambiguity rules and expected output spelling are
   kept; `statSync` becomes the owned-leaf check), the signed-in plain-file completion (`src/main/engines/media.ts`
   near line 649), and the aria2 completion (`src/main/engines/file.ts` near line 343, checking the folder `addUri`
   was given, kept in memory in the tracked entry). Otherwise the run ends `finished without a file` and nothing is
   marked. An unlistable folder at completion counts as not owned. The error is non-retryable on all four
   paths. Inspect a printed leaf only inside the checked job folder. A failed proof never triggers fallback
   to a scan. Reuse the single listing throughout `findFinished`. Keep aria2 result cleanup and stop suppression.
7. Known limits, accepted: an NTFS hard link is a regular file and passes the check, and its alternate data streams
   (the mark) belong to the one file; the mark opens the pathname again after the engine's check. Both are recorded in
   `TODO.md`.

## R6: Add lists each folder once and allocates from that listing (review 5 item 5)

8. After validation and successful directory preparation, Add (`src/main/ipc.ts`) lists the chosen folder and,
   for a playlist, its child once each before `queue.add`. Require success for every folder prepared by
   `makeDownloadDir` and for `req.dir` after `mkdirSync`, even if the listing fails with `ENOENT`. Only when
   `deps.reservedDir === undefined` and the playlist branch intentionally creates just `req.dir` may the
   uncreated child's listing return `ENOENT` and supply `[]`. All other listing errors return `chooseFolder`
   before any insertion, save, sign-in hold or hand-off acceptance. Preserve the existing creation errors.
   Main builds `QueueAdd.listings: ReadonlyMap<string, readonly string[]>` keyed by exact folder spelling.
   Ignore any window-supplied listings. Keep this field local to the call, out of jobs, snapshots and saves.
   The queue uses these listings for all allocations, including skipped entries, and refuses a missing required
   listing with `AddRefused` before insertion. Remove `Queue.diskNames`. Catch only `AddRefused` from the queue
   as `chooseFolder` and keep the existing handling for other errors.

## Tests (tests lane)

- R1: the getter's folder replaced between calls by another plain folder, a link, a file, removed, with a zero id,
  and with ids differing only beyond `Number.MAX_SAFE_INTEGER`: that call throws; the media engine (signed-in and
  cookie-free), the probe and the version check each take the getter-failure outcome with zero spawns and zero
  cookie writes in total; the next call returns a new `ytdlp-work-*` folder; `isWorkFolder` refuses the retired and
  the new path; a sweep after the rotation keeps the retired path even when it is empty. A first call whose new folder
  fails the check throws and caches nothing. Exercise an omitted retired path, a case-only sweep candidate,
  attempted reuse of a retired spelling and an unrelated destination after retirement by removal.
- R2: at the process boundary (the runner `killStrays` calls, the `execFile` `killTree` calls), the exact absolute
  paths for a faked `SystemRoot`; unset, empty, `C:`, `C:\`, a relative value and a UNC value: no process,
  `killStrays` resolves `false` and no sweep runs, `killTree` calls `child.kill()`.
- R3: the environment each yt-dlp launch receives has `YTDLP_NO_PLUGINS` equal to `'1'` (media download and height
  probe, signed-in plain file, probe through both production callers, yt-dlp version check); the ffmpeg and aria2
  version checks get the parent environment unchanged, with and without the variable already set. Test an
  inherited empty value as well. Override it for yt-dlp without changing the parent.
- R4 Add: simulate a long name with a working but unlisted short alias for both plain-file engines. Allocate a
  different name and verify the original contents survive removal. Occupied original and suffixed candidates
  advance in `freeName` order. `ENOENT` frees a candidate. `EACCES` on the first or a suffixed lookup stops
  before another lookup and returns `chooseFolder` with zero rows, groups, holds or hand-off acceptances.
- R4 Remove with file: delete an exact listed regular file and prefer it over a case-distinct hard link in
  both listing orders. Assert the path passed to `rmSync` and the surviving entry. A lone proven same-file
  variant uses its listed spelling. A missing file, an unlisted short alias and a different case-only file
  lose only the row. Check the unrelated contents. For an exact directory and an exact link assert the new
  detail, retained row, intact contents and zero removal calls. Test `errorText` in both languages for that
  detail and an actual OS message. Exercise `ENOENT` and `EACCES` at listing, lookup and removal. The latter
  preserves the OS detail and row, then a retry after the error clears deletes the file.
- R4 skipped Cancel: use the real Queue and MediaEngine with two playlists sharing the same folder and first
  item name. The first entry is skipped, the second paused with a partial. Cancel the first entry directly
  and via its group in separate cases. Assert no discard for that entry, its row gone, and the second row,
  group and partial contents intact. Include a job skipped by the engine as well as unavailable placeholders.
- R4 aria2 Cancel: restore a job for `LONGNA~1.ZIP`. List a regular `LONGNA~1.ZIP.aria2` exactly and the
  unrelated long payload by its long name only. Model a successful alias lookup. Remove just the control and
  verify the payload contents survive. Separately, a linked control beside an exact regular payload leaves
  both intact with zero removal calls. Ordinary owned pairs still lose both files. A missing control protects
  the payload. A control lookup error protects both.
- R4 Cancel: media and signed-in plain-file cleanup skip exact links and directories and remove ordinary
  partials, including case-only renames. Keep the exact expected-path assertions for media, ambiguous groups
  and one removal per expected spelling. Check exact-first selection for sidecars and aria2 in either order.
  For each engine assert one listing for multiple leaves, successful Cancel and row removal when listing
  fails after stop, and zero cleanup on an unconfirmed stop. An independent sibling still gets cleaned if
  another leaf's lookup or removal fails.
- R5: for each of the four completion paths: an exact-named link to an outside file, a folder, an unlisted alias
  spelling and an unlistable folder each end `finished without a file` with zero marks; a regular listed file, and on
  an ordinary folder a case-only listed variant that is the same file, are adopted and marked as today; on a
  case-sensitive folder a case variant that is another file is not. A lexically refused printed path still makes zero
  filesystem reads and no scan. A valid-looking printed name that fails proof must fail even beside an
  eligible alternative. Assert the actual basename and mark path (listed spelling except for the expected
  spelling of the no-report scan). For aria2 verify the resolved folder captured at start and result cleanup.
- R6: successful preparation followed by `EACCES` or `ENOENT` on listing the chosen folder or prepared playlist
  child returns `chooseFolder`. Assert zero queue calls, inserts, groups, holds, saves, starts or marks and
  that the shown hand-off is still available. Cover the parent in both branches. Only the intentionally
  uncreated child tolerates `ENOENT`, never `EACCES`. Supply an occupied name with a listing that would fail
  on a second call, verify avoidance in the real queue and count one listing per destination. Ignore forged
  listings from the window. A missing required map entry refuses without mutation.

### Existing specs and fixtures affected (line numbers at 52ab9fc)

Keep unrelated expectations intact. Update these contracts and the fixtures that implement them.

- `tests/engines/media.test.ts:1752` printed success supplies a listed regular leaf and asserts one listing.
  Keep zero reads for lexically refused reports and the expected-spelling checks at 1628 and 1678.
- `tests/engines/file.test.ts` successful RPC fixtures supply the regular file in the actual requested folder
  under the requested name. Include progress to done (137), waiting (160), completed stop/poll (510) and
  shared `addWith` (1622, 1758). Keep synthetic paths inert. Never create a file by default in negative cases.
- `tests/strays.test.ts:110` and `tests/killTree.test.ts:43` replace bare names. Update exact environment
  fixtures for yt-dlp in the media, probe and binaries specs, preserving all unrelated options.
- `tests/jobs/queue.test.ts:3711` supersedes the directory-in-place OS message assertion and its removal
  probe. Actual I/O failures retain exact message checks. Supply listings in direct QueueAdd fixtures
  (video, playlist, fileReq, withFields, directory overrides and inline requests), including disk collisions
  at 356 and 3310 and synthetic identities at 4956. Assert zero queue enumeration during allocation.
- Keep the full strict QueueAdd assertions in `tests/ipc.test.ts:1782,2045,2641,2672` and
  `tests/ipcHandoff.test.ts:283,523,859`. Include the exact main-produced map. Adapt mocked successful
  directory preparation to provide listings, including `guardedAdd` at the length boundaries (3060, 3069).
  At the real hand-off integration (859), include a distinctive unrelated listed file. Verify neither
  its name nor the listings field reaches the raw saved JSON, the snapshot or the reloaded jobs.

- In `tests/queueLifecycle.test.ts:547`, give `first.add` a listings map keyed by `downloads`. Preserve the
  one-shot assertions across queue rebuild.

### Round 3 disposition (final, owner approved)

- B1 FIXED. Direct and group cancellation of skipped rows bypasses discard and leaves shared names alone.
- NB2 FIXED in tracking. Review the restored aria2 pre-start alias risk separately in `TODO.md`.
- NB3 FIXED. The queue lifecycle fixture is named above.

### Round 2 disposition

- B1 FIXED. Media keeps amendment 5's expected spelling and grouping. Other deletes prefer an exact entry.
- B2 FIXED. Only the intentionally uncreated playlist child has a missing-directory exception.
- B3 FIXED. Separate aria2 cases exercise the payload and control checks independently.
- B4 FIXED. The preflight detail and both translations are specified separately from OS failures.
- B5 FIXED. The strict IPC assertions, successful completion fixtures and raw persistence check are named.
- NB6 FIXED. Preserve suffix order and abort on the first operational error.
- NB7 FIXED. Share one listing per scan or discard and preserve best-effort cleanup after confirmed stop.

## Docs (docs lane)

`docs/integrations/yt-dlp.md` (verified work folder, `YTDLP_NO_PLUGINS`, owned-leaf rule for completion and cleanup),
`docs/integrations/aria2.md` if it describes completion or cleanup, the doc that describes stray cleanup and process
ending (full system paths), the name reservation doc (alias check for plain files, one listing per Add),
`.ai/context/error-contract.md` (the two sources of `deleteFailed` detail), and `TODO.md` (review 5
NON-BLOCKING items 7 and 8, R5's hard-link and mark re-open limits, and plan critique NON-BLOCKING
dispositions including NB6 and NB7, marked resolved only after verification).

## Out of scope

Any persisted-state change; review 5 items 7 and 8; media base names checked by path at Add; hard-link policy.

Acceptance: as amendment 6, plus every test above passes. First run the affected specs red and check that
removing the new guards makes the relevant assertions fail. Keep the red specs unchanged during implementation.
Run `npm run typecheck`, `npm run lint`, `npx vitest run <affected specs>`, `npm run build`, `npm run build:ext`
and `npx vitest run --maxWorkers=2` (full suite under the shared exclusive lock in AGENTS.md). All must pass.
No migration or data rollback is required.
