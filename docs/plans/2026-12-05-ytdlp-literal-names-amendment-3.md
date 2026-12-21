# Amendment 3 to 2026-12-05-ytdlp-literal-names: review findings on 99b81f4

The fresh Codex review-sensitive pass on fa41cab..99b81f4 found two BLOCKING and two NON-BLOCKING items. Both
BLOCKING items are one mismatch: the folder Fetchly checks is `win32.resolve(job.dir)` in the main process
(`locate` in `src/main/reservedDir.ts` starts from it; every `fs` call in the main process resolves the same way),
but yt-dlp resolves the stored spelling itself, now in a child whose working directory is `os.tmpdir()`.

Checked by the orchestrator with Node 24 (`win32.resolve`, main process on drive D:): `\\files` → `D:\files`,
`\Downloads` → `D:\Downloads`, `\\server\share` → `\\server\share\`, `D:\` → `D:\`, `D:\a\..\b` → `D:\b`; `$` and
`%` are kept as they are.

## Changes

1. `src/main/engines/media.ts`: the engine passes `win32.resolve(job.dir)` (from `node:path`, in the main process)
   as `dir` to both `downloadArgs` and `plainFileArgs`, so yt-dlp writes under exactly the folder Fetchly checked,
   whatever its working directory and drive. The stored `job.dir` is not changed (no persisted-state change);
   shareless `\\host` folders and drive-rooted `\folder` spellings keep loading and now resolve the way the checks
   resolve them. Rejecting such spellings at Add stays a follow-up (TODO.md).
2. `src/main/ytdlp/args.ts`: `heightProbeArgs` passes `--ignore-config` when it has no cookie file (with one,
   `cookieRunArgs` already passes it), so it appears exactly once; yt-dlp would otherwise read a `yt-dlp.conf` from
   its working directory, now the temp folder. `probeArgs` is spawned elsewhere (not with the temp working
   directory) and is unchanged.
3. Tests (tests lane):
   - Engine: with `job.dir` spelled `\Downloads` (a drive-rooted folder) and with `\\files`, the `-o` value the fake
     receives starts with `E` + `win32.resolve(job.dir)` (concatenated with the name); a `D:\Dl` folder is passed
     unchanged; both for a media download and a plain-file start.
   - `heightProbeArgs` has `--ignore-config` exactly once with and without a cookie file; pin the cookie-free argv.
4. Docs (docs lane): `docs/integrations/yt-dlp.md` says the engine resolves the folder in the main process before
   building `-o`, and the height probe passes `--ignore-config`. `TODO.md`: the shareless-UNC item says yt-dlp now
   receives the same resolved folder the checks use; rejecting `\\host` and `\folder` spellings at Add remains a
   follow-up; the U+0085 item says stored plain-file names are checked on the plain-file launch path (a media
   `after_move` check cannot cover that branch).

Acceptance: as amendment 2.
