# yt-dlp and ffmpeg

Media jobs and direct-file jobs with `oneShotLogin: true` (`usesYtdlp` in `src/main/jobs/queue.ts`). Code: `src/main/engines/media.ts`, `src/main/ytdlp/args.ts`,
`src/main/ytdlp/parse.ts`, `src/main/probe.ts`. Specs: `tests/engines/media.test.ts`, `tests/ytdlp/*`,
`tests/probe.test.ts`, with `tests/fakes/fake-ytdlp.mjs` standing in for the real tool.

## Auth

Right-click hand-offs can carry the link's cookies for one job. The menu probes without them first.
A login-required reason or an unclassified yt-dlp HTTP 401/403 line can trigger a second pass with
cookies. A file-probe failure other than `UNREACHABLE` retries only the Range probe, filtering the
Cookie header for each redirect. A timeout in this HTTP pass becomes `UNREACHABLE`. A yt-dlp probe
that reaches its own time limit reports `TIMED_OUT`. A signed-in playlist cannot become a job.

Each yt-dlp probe, height check or download that uses cookies gets its own file and
`--cookies <path> --ignore-config --no-cache-dir` before the header arguments.
A signed-in media download also passes `--downloader native`. If yt-dlp falls back to ffmpeg for
a stream, cookies may appear on ffmpeg's command line. File lifetime and cleanup are in
`docs/persistence.md`.

## Calls

| Call | Arguments | Timeout |
|---|---|---|
| Link probe (`probeArgs`) | `-J --flat-playlist --no-warnings [--cookies <path>] --ignore-config [--no-cache-dir] [--add-headers Referer:<r>] [--add-headers User-Agent:<ua>] -- <url>`, run with `spawn`, 64 MiB stdout cap | 30 s; on "unsupported site" or a generic direct link, falls back to an HTTP Range probe (20 s) |
| Height probe (`heightProbeArgs`) | `-J --no-playlist --no-warnings [--cookies <path>] --ignore-config [--no-cache-dir] [--add-headers Referer:<r>] [--add-headers User-Agent:<ua>] -- <url>`, before a Best download with no known height. Both probes pass `--ignore-config` exactly once, with or without a cookie file. | 30 s |
| Download (`downloadArgs`) | `--no-playlist --newline --progress --no-warnings --continue --no-overwrites --encoding utf-8 --retries 3`, `--ffmpeg-location`, `-o <literal private folder>\media.f%(format_id).100B.%(ext)s`, with `inFolder` concatenating the folder and `media` and `literalTemplate` escaping the result, a `FETCHLY_PROGRESS` progress template, a `FETCHLY_POST` postprocess template, `--print after_move:FETCHLY_FILE ...`, format and merge flags, optional subtitles and `--limit-rate`, `--ignore-config` on every download, then the optional `--add-headers Referer:<r>` and `--add-headers User-Agent:<ua>` elements, then `-- <url>` | none (stopped by the user or the queue) |

**Desktop link checks.** For a single public YouTube URL accepted by
`src/shared/youtube.ts`, the desktop metadata probe adds
`--socket-timeout 4 --no-check-formats --extractor-retries 1`. Four seconds
limits each socket wait. The overall process still has its 30 s deadline.
A height in the result does not guarantee that a stream can be downloaded.
Height checks, downloads, browser hand-offs and signed-in checks keep their usual arguments.

For an ordinary desktop HTTP(S) path ending in `.zip` with no credentials, query or fragment,
the one-byte Range request runs first. A direct 200 or 206 with a ZIP or octet-stream MIME type
and a ZIP file name can open Add immediately. A redirect or ambiguous type or name still goes
through yt-dlp. The fallback reuses the first response headers. A failed request reports its
file error without an automatic retry.

**Plain-file mode.** For a file job that used cookies, `plainFileArgs` runs yt-dlp on one
connection with `--use-extractors generic`, `--fixup never`, `--continue` and `--ignore-config`. It never passes
`--no-part`. For `-o`, `inFolder` concatenates the private folder and `payload.bin`, and `literalTemplate` escapes the result
so yt-dlp treats `$`, `%` and a leading `~` literally. This mode skips the height check, format selection, merge,
subtitles and downloader override. A zero exit succeeds only if that file is a regular file. A stop keeps partial data.

Each header is checked again by `sendableHeaders` (`src/main/ytdlp/args.ts`) and is the second half of one argv element,
so it can never start an option; a refused value adds nothing.

## Download folders

A fixed download folder starts at a drive root or a complete UNC share with exactly two leading separators.
`isFixedDir` (`src/main/reservedDir.ts`) rejects device prefixes, paths over 32,767 UTF-16 units, NUL, `${`
and surrounding whitespace. Named components cannot contain `<>:"|?*` or end in a dot or whitespace (including
U+0085). `.` and `..` are allowed below the root. New and stored folders may contain literal `$`, `%` and `~` within
those rules. The complete output template escapes the folder and name. The cookie file argument
still requires a stricter path without `$` or `%`. Playlist titles retain both symbols and replace
any aria2 substitution opener `${` with `_{` before folder selection.

Add checks the selected folder before joining a playlist title, then checks the resulting folder. Add and
Settings save return `chooseFolder` for a folder that fails `isFixedDir`. Older settings and jobs still load.
For an unfixed stored folder, Open Folder, opening a finished file and removing it from disk return `folderNotFixed`
before accessing the path. See the [job lifecycle](../business-rules/job-lifecycle.md#queue-rules) for action precedence and recovery.

The [installer directory](tool-downloads.md#verification-and-install) and its descendants are reserved
at Add and at each engine start. This includes existing aliases and missing folders under the tools directory.
Open Folder checks that its fallback path still names a directory before opening it.

Media and plain files are written to the job's [private folder](../persistence.md#private-download-folders) and get their final
name only when complete. No destination may lie inside such a folder, also not through a junction or a short name.
The media engine spawns yt-dlp with `windowsHide`, no shell, stdin ignored, `PYTHONIOENCODING=utf-8` and `PYTHONUTF8=1`.
It keeps up to 64 KB of stderr. Fetchly sets `YTDLP_NO_PLUGINS=1` for every yt-dlp child, including
pasted-link and browser probes and the version check. The ffmpeg and aria2 version checks inherit the parent environment.

Fetchly creates an empty `ytdlp-work-` folder with a random six-character ASCII alphanumeric suffix under its data
folder on first use. Pasted-link and browser probes, height checks, downloads and all three tools’ version checks
share it while its identity holds. The getter records nonzero volume and file IDs as big integers and checks the
plain directory with `lstat` before each reuse. A missing, unreadable, linked or replaced entry fails that launch
and retires the path. The next call creates a fresh directory. On Windows, yt-dlp looks for a JavaScript runtime in its working folder before searching
`PATH`. A fresh folder keeps existing downloads and shared temp files out of that lookup. yt-dlp writes its
format-test files there. If creation or verification fails, the launch stops before writing cookies or starting a child. The link
probe rejects with `ProbeError(STOPPED_EARLY)` and `runVersion` returns `null`. The media engine releases the job
on the next event-loop turn with `download failed`, retryable only for a signed-in run. A stop before that callback
releases the job without a failure event.

Add returns `chooseFolder` for a selected or playlist folder that resolves to a current or earlier work folder.
It also refuses a missing component it would create with a work-folder name directly under the data folder,
including aliases, or under a parent of unknown identity. A subfolder inside an existing work folder is allowed.
At every job start, `composeExtras` checks the fixed-folder rule and work-folder identity before sign-in or engine
dispatch. Both Add and start refuse the destination if the data folder cannot be listed or either identity in a
work-folder comparison is unknown. Start throws `ExtrasError(FOLDER_NOT_FIXED)`, which the queue records as a final failure.

Work-folder comparisons use the volume and file IDs of the app's literal paths. A data folder containing
`${` still allows downloads to a separate ordinary destination. The aria2 spelling check still applies to
download destinations.

Fetchly leaves earlier work folders in place, including empty folders. Removing a directory by path after
inspection could delete a junction substituted in the meantime. Paths returned during this run, including
retired paths, stay reserved. Earlier folders are checked on each Add and start. See [persistence](../persistence.md)
for manual cleanup.

ffmpeg is never called for media directly: yt-dlp uses it through `--ffmpeg-location` to merge, extract audio or
remux. Video above 1080p is never re-encoded. The app runs `ffmpeg -version` only to check the install.

## Browser button fallback

The pasted-link bar uses the ordinary link probe. The menu uses the passes described above. For the button, `src/main/fallback.ts`
probes the page first. A usable page, protection, login required, a tool failure or an unexpected page
exception ends the search. Otherwise the resolver drops excluded hosts, keeps the first copy of each
canonical URL and ranks HLS and DASH equally ahead of files. Larger files come first, unknown sizes
last. Ties keep the extension's order.

- The page and the first three ranked candidates share 100 s, including waits for the tool gate. Each
  candidate gets up to 20 s and starts only with at least 5 s left. On timeout the resolver aborts the
  probe and ignores late results. It can start the next probe during the previous tool's 5 s kill grace.
- Each candidate goes through yt-dlp first with its own reduced Referer (possibly null) and the
  hand-off's User-Agent. Any `media` result is usable, even with no heights. A `file` result is usable
  only for a file candidate. A playlist result or a manifest that probes as a plain file is skipped.
  Candidate media takes the tab title when available. A file keeps the name from the file probe.
- In the frozen A4 measurements (PA4-5/6, yt-dlp 2026.10.26), yt-dlp followed a redirect to loopback
  and requested a variant on another loopback port while reading a master playlist. Fetchly's
  own Range probe now checks each redirect before following it. The first address of a candidate, and of a menu link from a
  public page on another host or port, is checked before yt-dlp starts (`src/main/handoffHttp.ts`). If that lookup
  fails or takes over 5 s, yt-dlp starts anyway. The Range probe looks the name up again for each hop, within its own
  20 s for all hops, and fails if a lookup fails. yt-dlp's own redirects are not checked, and downloads can follow
  redirects again. aria2's download redirects were not measured.
- yt-dlp included the decoded file stem in error lines, and the whole URL for an unsupported page.
  The classifier reads those lines. A failing name can therefore look protected or login-gated.
  Candidate login is an ordinary miss. If every considered candidate looks protected, the button
  reports protection. The extension receives only the outcome and its fixed message.

## Output parsing

`parseLine` reads the progress lines, the final file line and the `FETCHLY_POST started` lines of `Merger`,
`ExtractAudio` and `VideoRemuxer` (shown as merging). yt-dlp's own `[Merger]` lines never appear: `--print` turns on
its quiet mode, which also moves the `FETCHLY_POST` lines to stderr. Fetchly requests UTF-8 so Windows preserves Arabic names in the output pipe. 

ffmpeg writes MP3, M4A and MP4 straight to the name of the finished file, and yt-dlp takes such a file for a finished one. An
interrupted conversion would so end as a cut file reported done (measured: 287 of 900 seconds for an MP3). Before each launch
Fetchly therefore deletes every `media.f<ID>.mp3`, `.m4a` and `.mp4` and every `.temp.` and `.orig.` file. The halves of a merge are complete and
stay: the name of the whole, then `.f` and one of its formats (`media.f137+140.f137.mp4`). If a deleted file was in fact a complete source, it is downloaded again. When a delete fails, for example because a converter still runs, no yt-dlp
starts and the attempt is retried.

The format ID is part of every private name. Without it yt-dlp continued a partial file of one format with the data of another
after a changed quality: exit 0, the right size and a video that does not play (reproduced with yt-dlp 2026.12.12).

On exit 0 the `after_move` path counts only if its folder is the private folder and it names a listed media file, a known original
type or `unknown_video`. Without a report, the only finished media file counts; none or two, also of two formats, end the job with `finished without a
file`, without a retry. A media file must not be empty. The files are recorded in `ready.json` and published: the video first, then
its subtitles with the same stem. A subtitle that cannot be saved is retried with the job. After the last retry the job is done
and its row says that subtitles could not be saved.

## Errors and retries

- For a nonzero yt-dlp exit, an ordered table of patterns (`parse.ts`) marks known errors as final. An unmatched
  error is retryable. Without cookies its reason is the last `ERROR:` line, capped at 200 characters. On a cookie run,
  unmatched tool text becomes `SIGN_IN_HIDDEN` (`src/main/logins/safeReason.ts`).
- yt-dlp retries itself (`--retries 3`). The queue then retries a retryable failure up to 3 times, after 5 s,
  20 s and 60 s (`RETRY_DELAYS_MS`, `src/main/jobs/queue.ts`). When yt-dlp switches streams, the displayed byte
  count can fall. Replaying bytes up to the previous peak does not replenish the
  [automatic retries](../business-rules/job-lifecycle.md).
- Retry and resume reuse the partial data: `--continue`, the same private folder, and the height probe is skipped once
  bytes have arrived. A stop keeps the partial files. This is resume from the same output name, not a proven
  idempotent operation against the site; a site change between attempts can still fail the job.

## Stop and cancel

Fetchly resolves `taskkill.exe` and `WindowsPowerShell\v1.0\powershell.exe` under `%SystemRoot%\System32`.
Without a drive-rooted system directory, startup skips stray cleanup and the subsequent cookie sweep. Stop falls back to
`child.kill()`. Stop normally runs `taskkill /T /F` on the process tree (yt-dlp and its ffmpeg), falling back to `child.kill()`, and waits
up to 10 s for both the exit and taskkill's answer. taskkill also fails when a process of the tree ends by itself meanwhile. After
a failure Fetchly asks Windows, read-only, whether any process still names the private folder on its command line
(`folderInUse`, `src/main/strays.ts`). If none does, the stop is confirmed. Otherwise the job becomes paused and cut off, as after a
crash, and Cancel deletes nothing. After a confirmed stop, Cancel deletes the private folder.
For an unfixed folder, discard skips all folder reads and deletions. If the stop fails, the queue keeps the job.

## Logging and redaction

Nothing is logged. Tool output is parsed line by line, never forwarded whole; only the capped reason reaches the
window.

## Updating

Settings → Update checks the stable release tag and replaces an older binary through `src/main/binaries.ts` (see `tool-downloads.md`).
