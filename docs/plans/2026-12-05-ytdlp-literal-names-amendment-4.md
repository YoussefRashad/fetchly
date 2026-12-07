# Amendment 4 to 2026-12-05-ytdlp-literal-names: refuse folders whose meaning is not fixed

The fresh Codex review-sensitive pass on fa41cab..a78e521 (review 3) found three BLOCKING and three NON-BLOCKING
items. The three BLOCKING items have one cause: a stored folder whose meaning depends on the process (a drive-rooted
`\Downloads` takes the current drive; a shareless `\\files` resolves to `<drive>\files` but joins as a share root), or
that yt-dlp's Windows path sanitizer rewrites (a part ending in U+0085 becomes `#`). Amendment 3 made yt-dlp take the
main process's `win32.resolve`, but the queue, completion, marking, cleanup, open and remove still `join` the stored
spelling, and a restart can change the drive. The owner chose (2026-12-07) to refuse such folders instead of
persisting a resolved value: no persisted-state change, no migration. A Codex plan critique (one round) is folded in.

## Rule: a fixed folder

New pure helper `isFixedDir(dir: string): boolean` in `src/main/reservedDir.ts` (no disk access). True only when all
hold:

1. `dir.length <= MAX_DIR_LENGTH`, and `dir` holds no U+0000 and no `${` (aria2 1.37.0 substitutes `${HOME}` and
   similar in its `dir` option, so such a folder means something else to aria2; yt-dlp would take it literally, but
   one rule for every engine is simpler, and Add already refuses every `$` through `isSpelledAsIs`).
2. Fully qualified: either a drive root form `^[A-Za-z]:[\\/]`, or a UNC form `\\server\share` (exactly two leading
   separators, then a non-empty server part and a non-empty share part, neither `.` nor `..`). Refused: drive-rooted
   `\folder`, drive-relative `D:folder` and bare `D:`, shareless `\\host` and `\\host\`, three or more leading
   separators (`///server/share`), `\\server\.` and `\\server\..`, and the extended or device prefixes `\\?\` and
   `\\.\`.
3. Stable under yt-dlp's Windows path sanitizer: no Python white space (`isPySpace`) at the start or end of `dir`, and
   every part except `''`, `.`, `..` and the drive holds none of `<>:"|?*` and does not end in a dot or Python white
   space. (The same part rule as `isSpelledAsIs`; share both through one function. `isSpelledAsIs`'s behaviour and
   specs stay unchanged.)

`$` (but not `${`), `%` and `~` are allowed: amendments 1-2 send them to yt-dlp as literal text. `isSpelledAsIs` keeps refusing `$`
and `%` anywhere and `~` only at the start of the whole string for new folders at Add (so `D:\~archive` passes it);
`isFixedDir` is the weaker rule every stored job must meet to run.

Invariant (why this closes the three findings): for every `dir` that `isFixedDir` accepts and every plain name `n`,
`win32.join(dir, n) === win32.resolve(dir, n)`, independent of the process's working directory and drive; so the
folder Add checks, the folder yt-dlp and aria2 write to, and the folder completion, marking, cleanup, open and remove
use are one folder, before and after a restart.

## Changes

1. `src/main/reservedDir.ts`: add `isFixedDir` as above, exported, with an honest doc comment.
2. `src/main/ipc.ts`, Add (`isAbsoluteDir(req.dir)` near line 284), in this order: keep the `unknown` type guard
   (`isAbsoluteDir`), then `isFixedDir(req.dir)`; only then build the playlist subfolder, then `isFixedDir` on it; only
   then the reserved-folder, app-data and `mkdir` steps. Any refusal is `fail('chooseFolder')`, so an omitted, null or
   non-string folder stays `chooseFolder`, never `unexpected`. Settings save (near line 404): `isAbsoluteDir` then
   `isFixedDir` on `s.downloadDir`, else `fail('chooseFolder')`. Loading `settings.json` and `jobs.json` is not
   changed: a stored unfixed folder still loads, unchanged.
3. Start guard, `src/main/extras.ts` `composeExtras`: before the sign-in step, a job whose `dir` fails `isFixedDir`
   throws `ExtrasError(FOLDER_NOT_FIXED)`, so every engine start (start, resume, retry, auto-resume; media, plain file
   and aria2) fails at start, not retryable, no engine call and no sign-in call. The guard never changes `attempts`: a
   stored count stays as it is on start or resume, and a manual Retry resets it to zero before the guard as it does
   today. (Checked by the critique: a yt-dlp rate retune requeues through `commit`, aria2 changes an existing GID's
   limit, a daemon replacement re-adds no job; none bypasses `extrasFor`.) If you find a start or restart that does
   bypass `extrasFor`, stop and report; do not add a second guard on your own. New frozen reason text, exported from
   `extras.ts`:
   - English: `Fetchly cannot use this download's folder; add the link again and choose a folder`
   - Arabic: `يتعذّر على Fetchly استخدام مجلد هذا التنزيل؛ أضف الرابط مرة أخرى واختر مجلدًا`

   Add it to the `reasons` dictionaries of `src/renderer/src/strings.ts` and `strings.ar.ts` the way
   `SIGN_IN_NOT_KEPT` is added.
4. Paths derived from a stored folder, for a job whose `dir` fails `isFixedDir` (only jobs stored before this change
   can reach these):
   - `openFile`, `openFolder` (`src/main/ipc.ts`) and the queue's remove-with-file (`removeVerb`,
     `src/main/jobs/queue.ts`): no `existsSync`, `openPath`, `showItem` or `rmSync`; they fail with a new fixed IPC
     code `folderNotFixed` (`src/shared/errors.ts` kind `fixed`; `ERROR_TEXT` English `Fetchly cannot use this
     download's folder`; Arabic `errors` entry `يتعذّر على Fetchly استخدام مجلد هذا التنزيل`). Precedence: `openFile`
     keeps its existing `notFinished` answer for an unfinished job and checks the folder only for a done job;
     `openFolder` checks the folder first, for a job in any state; remove-with-file checks it only where it would
     delete today (a terminal `done` job with a file name), other states keep today's answer. A refused
     remove-with-file keeps the job, so a plain Remove can still take a terminal job off the list.
   - Cancel cleanup (`discard` in `src/main/engines/media.ts` and `src/main/engines/file.ts`): the check runs after
     the existing `await stop` and before any folder read, existence check or deletion; it deletes nothing and
     returns, with a comment (leaving leftovers beats deleting another folder's files). A rejected stop keeps its
     current behaviour (the job is kept).
   - `markDownloaded` in the queue's done path: not reachable (such a job cannot start); no change.
5. `src/main/engines/media.ts` keeps amendment 3's `win32.resolve(job.dir)`: for a fixed folder it names the same
   folder as `join`, and it stays the defence if a caller forgets the guard. `src/main/engines/file.ts` does the same
   for aria2: the `aria2.addUri` `dir` option is `win32.resolve(job.dir)` (near line 137), so aria2's own `mkdirs`,
   which walks the supplied parts in order, never creates a folder that a `..` part removes (`D:\scratch\..\Media`
   must not create `D:\scratch`). The stored value is not changed. The aria2 `out` option has the same `${`
   substitution; a stored file name holding `${` is recorded in TODO.md as an open item (out of scope here).
6. Media completion (`src/main/engines/media.ts`, the `close` handler near line 499): when yt-dlp printed the finished
   path (`file`), the run is `done` only when all three hold for the raw printed path `p`:
   1. `p` is fully qualified by rule 2's grammar (a drive root form or an exactly-two-separator `\\server\share` form),
      does not end in `\` or `/` (checked on the raw string, before `dirname` or `basename`), and names a file under
      that root: `win32.dirname(p) !== p` (so a bare `\\server\share` is refused);
   2. `win32.resolve(win32.dirname(p)) === win32.resolve(job.dir)` (exact string equality; safe because `p` is fully
      qualified, so neither side depends on the main process's working directory or drive);
   3. its leaf `win32.basename(p)` is the job's literal base name (compared ignoring letter case, as `startsWithBase`
      does) followed by exactly one extension: `.` and then 1 to 10 ASCII letters or digits, nothing else. This is not
      `FINISHED_REST`: yt-dlp may keep the source container (for example `.avi` when "Always save as mp4" is off), and
      it reports the name it wrote. `FINISHED_REST` stays the rule of the no-report folder scan (`findFinished`),
      unchanged.

   Otherwise it is released as `{ outcome: 'failed', reason: 'finished without a file', retryable: false }`, with no
   `findFinished` fallback and nothing marked. With no printed path, the existing `findFinished` lookup is unchanged.
   Literal `$` and `%` in the folder or name compare as text.

## Tests (tests lane)

- `isFixedDir` table: accepted `D:\`, `D:/x`, `d:\a\..\b`, `\\server\share`, `\\server\share\x\`,
  `//server/share/../../` (the share root), folders with `$`, `%`, `~`, non-ASCII letters; refused `\Downloads`,
  `/Downloads`, `D:`, `D:x`, `\\files`, `\\files\`, `///server/share`, `\\server\.`, `\\server\..`, `\\.\C:\x`,
  `\\?\C:\x`, `\\.\share`, `\\..\share`, a part ending in `.`, space, U+0085 or U+001F, a part holding each of
  `<>:"|?*`, leading or trailing white space, a NUL, a length of `MAX_DIR_LENGTH + 1`; the boundary `MAX_DIR_LENGTH`.
- The invariant: for each accepted row, `win32.join(dir, 'n') === win32.resolve(dir, 'n')` and both equal the row's
  expected full path written in the spec (for example `//server/share/../../` gives `\\server\share\n`), and it holds
  after `process.chdir` to another directory (and another drive when one exists; the spec says when it skipped).
- Add: `chooseFolder` for each refused spelling class (drive-rooted, shareless, sanitizer-rewritten part), for media
  and plain file, and for a playlist whose subfolder alone is unfixed (a valid parent whose joined child exceeds
  `MAX_DIR_LENGTH`); no `mkdir`, reserved-folder check or queue call happens. An omitted, null or non-string folder is
  `chooseFolder` at Add and at Settings save. Settings save refuses the same classes.
- No persisted-format change: a `jobs.json` with a legacy unfixed job next to a healthy one loads both through the
  real validator, and a `settings.json` with an unfixed `downloadDir` loads it unchanged.
- Start guard: a stored job with each refused class fails at start with the frozen reason, not retryable, no engine
  `start`, across start, resume, retry and auto-resume; a stored `attempts` of 2 stays 2 on start and resume and is 0
  after a manual Retry; a fixed folder starts as before; a sign-in step spy is called zero times for an unfixed
  folder, also when a one-shot sign-in would have been available (the job gets the folder reason).
- Open, open folder and remove-with-file on a done job with an unfixed folder, and open folder on a paused and a
  failed one: `folderNotFixed`, and no fs or shell call (spies); the refused remove-with-file keeps the job, and a
  plain remove then removes it. `openFile` on an unfinished unfixed job still answers `notFinished`; remove-with-file
  on a paused unfixed job keeps today's answer and row state. Cancel of a paused or failed unfixed job (a done job
  never reaches `discard`) deletes nothing and reads no folder, separately for a media job, a one-shot plain-file job
  and an aria2 file job; a rejected stop still keeps the job.
- Media completion: a printed path under the job's resolved folder with literal `$` and `%` in folder and name is
  `done` and marks that file; a printed `Clip.avi` (outside `FINISHED_REST`) is `done`, while the same `Clip.avi`
  with no printed path stays ineligible for the folder-scan fallback. Refused, each with zero marks and no
  `findFinished` fallback (with `Clip.mp4` present in the expected folder, or a filesystem spy, so a fallback would be
  seen), and each set up so that every other predicate passes and only the one under test fails: the same basename
  under a sibling folder; `Other.mp4` in the right folder for a job named `Clip`; `Clip.mp4.part` and `Clip.f137.mp4`
  (not one extension); `D:\Media\Clip.mp4\` and `D:\Media\Clip.mp4/` (trailing separator); a relative `Clip.mp4` with
  the job's folder equal to the main process's working directory; a drive-rooted `\Media\Clip.mp4` with the main
  process on the job's drive; and a bare share root `\\server\Clip.mp4` printed for a job named `Clip` whose folder is
  that share root `\\server\Clip.mp4` (a synthetic share, no network: use a filesystem spy), so only the
  `dirname(p) !== p` check refuses it. No printed path uses the existing lookup.
- aria2: a stored file job with `D:\Media\${HOME}` fails at start with the folder reason and makes zero RPC, fs or
  shell calls, and its open, open folder and remove-with-file answer `folderNotFixed`; a media job with the same
  folder is refused the same way (one rule). The `addUri` `dir` option a fake RPC receives is exactly the resolved
  folder for `D:\scratch\..\Media` (`D:\Media`) and for `\\server\share\..\..\x` (`\\server\share\x`).
- `isFixedDir` rows: refused `D:\a${b`, `D:\${HOME}`; accepted `D:\a$b`, `D:\a{b}`.
- Add, playlist parent first: a playlist with raw parent `\\files` and title `Clip` is `chooseFolder` before any
  reserved-folder lookup, `mkdir` or queue add (joining first would give a plausible share root).
- Printed-path extension boundaries, each with the right folder and base name: `done` for a 1-character and a
  10-character ASCII extension; refused, with zero marks and no fallback, for an empty extension (`Clip.`), 11
  characters, and a non-ASCII letter.
- Strings: the exact English and Arabic texts of the reason (both `reasons` dictionaries) and of `folderNotFixed`
  (`ERROR_TEXT` and the Arabic `errors`) are pinned, and `tests/renderer/strings.test.ts` passes.
- Review 3 NON-BLOCKING 5: the amendment 3 engine specs that skip when the temp folder and the working directory are
  on different drives assert the full `-o` value on either layout instead (compute the expected folder with
  `win32.resolve` in the test process, which is the engine's process).

## Docs (docs lane)

- `docs/integrations/yt-dlp.md` and `docs/business-rules/job-lifecycle.md` (if it lists start failures): the fixed
  folder rule, the start failure, the completion check and the refused actions.
- `.ai/context/error-contract.md`: the new `folderNotFixed` code and the start-failure reason, where it lists codes and
  reasons.
- `TODO.md`: close the shareless-UNC and cross-drive items with this rule; keep the U+0085 plain-file *name* item open
  (review 3 NON-BLOCKING 4); fix the two stale claims from review 3 NON-BLOCKING 6 (the NUL-in-a-`..`-cancelled-part
  outcome, and that forbidden characters in stored media basenames are already rejected by `validate.ts`); record that
  rejecting unfixed folders at load (setting such jobs aside with a notice) is a possible later migration, not done;
  add an open item for aria2's `${` substitution in the `out` option (a stored file name holding `${`).

## Out of scope

Persisting a resolved folder; changing `jobs.json` or `settings.json` loading; the U+0085 plain-file name item
(review 3 NON-BLOCKING 4).

Acceptance: as amendment 2, plus every test above passes and the full suite is green.
