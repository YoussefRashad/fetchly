# Amendment 8 to 2026-12-05-ytdlp-literal-names

The owner approved all three pre-existing blockers from review 6 of fa41cab..34cf815.
This amendment supersedes earlier staging names and retry rules where they conflict.
Work proceeds in parallel, red specs first, with one independent scoped review after the gates.
Findings 4 through 7 are tracked in TODO.md.

## 1. Keep downloads and installer files separate

- Reserve the tools folder under userData at Add for every destination including playlist children
  before creation. Refuse with `chooseFolder` on identity uncertainty. Include equivalent paths,
  junctions, missing folders and paths inside the tools folder. Allow an unrelated folder named bin.
- Check again before every engine start, including restored jobs. Fail with the existing folder reason
  before sign-in or launch. Protect legacy rows in that location on Cancel and Remove with file.
  Cancel still requires a confirmed stop and leaves files alone. Refuse removal with file and allow
  row-only removal. Keep existing fixed-spelling rules for stored folders.
- Give each install or update a fresh private staging directory inside the tools directory on the same
  volume. Create files exclusively. Verify ownership of the directory and files by nonzero volume and
  file IDs before promotion or cleanup. Never adopt a collision or sweep unrelated contents. Only
  remove the empty owned directory. Preserve serialization, digest checks, the final rename and errors.
  A failed attempt can leave unproven entries for manual cleanup. Path checks cannot close a concurrent
  substitution between the last check and a filesystem call.
- Exercise existing staging names on success, failed fetch, failed digest and archive installation.
  Test collisions or replacements during an attempt. Check Add via aliases and playlist paths, restored
  file and media jobs, deletion protection and a working ordinary destination.

## 2. Verify Open Folder

Before passing a fallback path to the shell, require a directory on disk. A missing, unreadable or
non-directory target returns `folderGone` without a shell call. Keep the fixed-folder spelling gate,
valid folder junctions and the existing show-in-folder path for a present completed file.
Exercise paused and completed jobs with a missing leaf and an executable in place of the directory.
Do not run a real executable.

## 3. Keep ownership of an unacknowledged aria2 add

- A valid add response must match its JSON-RPC request and carry an unambiguous result or explicit
  RPC error. Require a nonzero 16-digit hexadecimal GID. A definite refusal retains the existing
  retry policy. A transport failure, malformed reply or unusable GID leaves acceptance unknown.
- While the original daemon may be writing, keep tracking and holding the name. Show stalled progress
  with the existing counts. Without a known GID monitor daemon liveness only. Never issue another add,
  status or rate request for that entry. Reject pause and discard while a stop cannot be proven,
  including a stop pending during add. Keep payload and control files and allow a later stop attempt.
- A dead daemon or the existing post-exit attach path permits release once. Preserve late-answer
  isolation, normal completion, retry after confirmed exit, and interrupted shutdown after an
  unconfirmed stop. A live daemon with no usable reply can hold the row until service exit.
- Test accepted requests with a lost response before and during cancellation, repeated starts, queue
  reservation and retry behavior, malformed replies, valid responses, shutdown, death and replacement.

## Files and verification

Production files under src/main are binaries.ts, reservedDir.ts, ipc.ts, index.ts, queueLifecycle.ts,
jobs/queue.ts and engines/file.ts. Specs under tests are binaries.test.ts, reservedDir.test.ts,
ipc.test.ts, queueLifecycle.test.ts and engines/file.test.ts with fakes/fake-aria2.ts as needed.
Update docs/integrations/tool-downloads.md, docs/integrations/aria2.md, docs/integrations/yt-dlp.md,
docs/business-rules/job-lifecycle.md, .ai/context/error-contract.md and TODO.md as applicable.
No migration, persisted format, renderer, server, extension, real-tool run or unrelated review work.
Rollback uses the previous application version with the same saved data. Retain unknown staging files.

Run targeted specs red, demonstrate sensitivity to removing each fix, and verify frozen spec hashes.
Run `npm run typecheck`, `npm run lint`, `npx vitest run tests/binaries.test.ts tests/reservedDir.test.ts tests/ipc.test.ts tests/queueLifecycle.test.ts tests/engines/file.test.ts`,
`npm run build`, `npm run build:ext` and `npx vitest run --maxWorkers=2` under the shared lock for the full suite.
Review the committed changes since 34cf815 and their affected callers once. Stop for any remaining blocker.
