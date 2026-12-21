# Amendment 2 to 2026-12-05-ytdlp-literal-names: review findings on b768990

The Codex review-sensitive pass on b768990 (fa41cab..b768990) found four BLOCKING and three NON-BLOCKING items.
This amendment fixes the four BLOCKING items and NON-BLOCKING 6 and 7, and records NON-BLOCKING 5.

## Facts checked by the orchestrator

- yt-dlp 2026.10.26 `_check_formats` writes its format-test file to `get_output_path('temp')`; with no `-P` that is
  `sanitize_path('')`, which is `.` on Windows: the child's working directory. Fetchly spawns yt-dlp with no `cwd`,
  so after b768990 that file goes to the app's working directory (read-only when installed). Before, `-P <dir>` put
  it in the job's folder.
- Node's `child_process.spawn` throws synchronously for a spawn error other than EACCES, EAGAIN, EMFILE, ENFILE and
  ENOENT (for example an over-long command line). `MediaEngine.launch` (`src/main/engines/media.ts`) has no catch
  on the cookie-free path, so the job stays in `running` with no child; `launchSignedIn` already catches.
- `win32.join('\\\\files', 'Clip')` is `\\files\Clip\` (a shareless UNC root gets a separator), so `-o` would gain a
  trailing separator before `.%(ext)s`. yt-dlp's own `ntpath.join(home, name)` used before b768990 gave
  `\\files\Clip.mp4`. `isAbsoluteDir` accepts `\\files`.
- yt-dlp reads its user config file for every run without `--ignore-config`; only runs with cookies pass it today.
  A user `--trim-filenames` or `--windows-filenames`/`--restrict-filenames` setting now acts on the whole joined
  path rather than on the name alone.

## Changes

1. `src/main/ytdlp/args.ts`
   - The folder and name are joined by plain concatenation, not `path.join`: `dir + name` when `dir` ends with `\`
     or `/`, else `dir + '\\' + name` (this matches `ntpath.join` for an absolute folder and a one-segment name,
     and never normalises). Used by both `downloadArgs` and `plainFileArgs`. The concatenation is an exported
     function `inFolder(dir: string, name: string): string`.
   - `downloadArgs` passes `--ignore-config` when it has no cookie file (with a cookie file `cookieRunArgs` already
     passes it), so `--ignore-config` appears exactly once in every download's argv. `plainFileArgs` already has it
     through `cookieRunArgs`.
2. `src/main/engines/media.ts`
   - `spawnYtdlp` spawns with `cwd: tmpdir()` (`node:os`), for every yt-dlp process: an existing, writable folder
     that is not the app's install folder, and a literal path (no expansion). With an absolute `-o`, only yt-dlp's
     format-test file and other relative temp paths land there.
   - `launch` wraps the cookie-free `spawnYtdlp` in a try/catch like `launchSignedIn`: a synchronous throw releases
     the job with `{ type: 'error', outcome: 'failed', reason: GENERIC_FAILURE, retryable: false }` and returns
     `null`, so the next queued job can start. Not retryable: the same arguments would throw again.
3. Tests (tests lane):
   - `inFolder`: `D:\Dl` + `Clip` → `D:\Dl\Clip`; `D:\` + `Clip` → `D:\Clip`; `D:/Dl/` + `Clip` → `D:/Dl/Clip`;
     `\\server\share` + `Clip` → `\\server\share\Clip`; `\\files` + `Clip` → `\\files\Clip`. Builders: the `-o` for
     `\\files` and `\\server\share` folders is `E` + the concatenated path (+ `.%(ext)s` for media), and the
     round-trip specs use `inFolder` in place of `join`.
   - `--ignore-config` appears exactly once in `downloadArgs` with and without a cookie file, and in `plainFileArgs`.
   - Engine: a yt-dlp child is spawned with `cwd` equal to `os.tmpdir()` (the fake may log `process.cwd()` to a
     file named by an env variable, as it does for args); a cookie-free start whose spawn throws synchronously (for
     example a `ytdlp.command` containing a NUL character) emits one failed, non-retryable GENERIC_FAILURE event,
     leaves no running entry, and a second job can start afterwards.
   - The fake (`tests/fakes/fake-ytdlp.mjs`) evaluates `%(ext)s` as `mp4` in its single template scan instead of
     stripping `.%(ext)s` and appending `.mp4`, so a builder that drops or escapes the extension field fails the
     engine specs.
   - The model (`tests/ytdlp/ytdlpModel.ts`) uses a non-empty `HOME` before `USERPROFILE` for `~`, as yt-dlp's
     `compat_expanduser` does; the probe rows (no `HOME`) still pass.
4. Docs (docs lane): `docs/integrations/yt-dlp.md` mentions `--ignore-config` on every download and the temp
   working directory. `TODO.md`:
   - the profile-path item keeps `--ffmpeg-location` and says `--cookies` is already guarded by the cookie folder
     spelling check (`src/main/logins/cookieFile.ts`, `isSpelledAsIs`);
   - the item near line 118 that predicts a spawn failure from a raw `-P` argument says the builder now
     concatenates the folder and name, and a shareless `\\host` folder still reaches yt-dlp as `\\host\name`;
     rejecting shareless UNC folders in `isAbsoluteDir` is a migration-class follow-up;
   - NON-BLOCKING 5: a plain-file name ending in U+0085 (or another character yt-dlp's Windows sanitizer rewrites)
     is written as `#` and the done check then fails; handle it in `sanitizeFileName` and check restored names.

Acceptance: `npx vitest run` (full, under the suite lock), `npm run typecheck` (node and web configs),
`npm run lint`, `npm run build`, `npm run build:ext`.
