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
| Download (`downloadArgs`) | `--no-playlist --newline --progress --no-warnings --continue --no-overwrites --encoding utf-8 --retries 3`, `--ffmpeg-location`, `-o <literal dir\base>.%(ext)s`, with `inFolder` concatenating the folder and base name and `literalTemplate` escaping the result, a `FETCHLY_PROGRESS` progress template, `--print after_move:FETCHLY_FILE ...`, format and merge flags, optional subtitles and `--limit-rate`, `--ignore-config` on every download, then the optional `--add-headers Referer:<r>` and `--add-headers User-Agent:<ua>` elements, then `-- <url>` | none (stopped by the user or the queue) |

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
`--no-part`. For `-o`, `inFolder` concatenates the folder and full file name, and `literalTemplate` escapes the result
so yt-dlp treats `$`, `%` and a leading `~` literally. This mode skips the height check, format selection, merge,
subtitles and downloader override. A zero exit succeeds only if that destination is a regular file. A stop keeps partial
data. In a fixed folder, discard removes only the job's `.part` and `.ytdl` files after stopping it.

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

Before building `-o` for media or plain files, the main process resolves the fixed folder with `win32.resolve(job.dir)`.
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

`parseLine` reads the progress lines, the final file line and `[Merger]` / `[ExtractAudio]` lines (shown as
merging). Fetchly requests UTF-8 so Windows preserves Arabic names in the output pipe. On exit 0, `reportedName` checks the media `after_move` path. It must be fully qualified, name
a file below the root and have no trailing separator. Its resolved parent must exactly equal the resolved job folder.
The leaf must start with the job’s exact base name, followed by a supported media extension
or the exact fallback `unknown_video`. For `Clip`, a report of `Clip.MP4`, `Clip.avi` or `Clip.unknown_video`
passes the spelling check. A legacy Windows report that dropped Arabic letters from a bare or numbered title
can identify only the reserved Arabic name. The stripped path must be missing or an empty regular file.
Fetchly never adopts or marks that stripped path. A parsed path that fails the check ends the job with `finished without a file`, without a retry, scan
or Mark-of-the-Web. If `parseLine` supplied no file path, `findFinished` scans for a regular file with a known media extension.

Media output must also have a supported extension and be nonempty. Before applying the Windows internet mark,
Fetchly checks the file again to avoid creating an empty file if the original has disappeared.
After a valid report, Fetchly lists the job folder once and checks the leaf with `lstat`. Signed-in plain files
use the same check on the requested name. An exact regular file wins. A case-only rename requires matching
nonzero volume and file IDs for both regular files. Fetchly records the listed spelling. A short alias alone,
a link, a directory, an unreadable listing or a missing leaf cannot finish the job. A failed proof never falls
back to another file. With no report, the scan checks exact candidates with `lstat` too.

The scan and media Cancel use the job’s exact base, a lowercase extension and yt-dlp’s marker spelling, including
`f` in `.f137.mp4`, `.part`, `.ytdl`, `.part.ytdl`, `.part-Frag1` and `.part-Frag1.part`. A case variant qualifies
only if `lstat` on both spellings identifies regular files with equal, nonzero volume and file IDs. Fetchly uses the
expected spelling once. If listed names differ only in extension case and cannot all be proven to name one file,
Fetchly skips the whole group. For example, in a case-sensitive folder, a lone `Clip.MP4.part` from an uppercase
source extension survives Cancel. A lone `Clip.MP4` with no printed path yields `finished without a file`.

## Errors and retries

- For a nonzero yt-dlp exit, an ordered table of patterns (`parse.ts`) marks known errors as final. An unmatched
  error is retryable. Without cookies its reason is the last `ERROR:` line, capped at 200 characters. On a cookie run,
  unmatched tool text becomes `SIGN_IN_HIDDEN` (`src/main/logins/safeReason.ts`).
- yt-dlp retries itself (`--retries 3`). The queue then retries a retryable failure up to 3 times, after 5 s,
  20 s and 60 s (`RETRY_DELAYS_MS`, `src/main/jobs/queue.ts`). When yt-dlp switches streams, the displayed byte
  count can fall. Replaying bytes up to the previous peak does not replenish the
  [automatic retries](../business-rules/job-lifecycle.md).
- Retry and resume reuse the partial data: `--continue`, a fixed `baseName`, and the height probe is skipped once
  bytes have arrived. A stop keeps the partial files. This is resume from the same output name, not a proven
  idempotent operation against the site; a site change between attempts can still fail the job.
  A download started under an expanded name before this change starts over under the literal name when resumed.

## Stop and cancel

Fetchly resolves `taskkill.exe` and `WindowsPowerShell\v1.0\powershell.exe` under `%SystemRoot%\System32`.
Without a drive-rooted system directory, startup skips stray cleanup and the subsequent cookie sweep. Stop falls back to
`child.kill()`. Stop normally runs `taskkill /T /F` on the process tree (yt-dlp and its ffmpeg), falling back to `child.kill()`, and waits
up to 10 s for the exit. After a confirmed stop, cancel deletes only the job's own partial files in a fixed folder.
Media cleanup and signed-in plain-file cleanup each use one listing. Only regular files qualify. The two
plain-file sidecars (`.part` and `.ytdl`) are checked separately. A cleanup error after stop leaves affected
entries behind and still completes Cancel.
For an unfixed folder, discard skips all folder reads and deletions. If the stop fails, the queue keeps the job.

## Logging and redaction

Nothing is logged. Tool output is parsed line by line, never forwarded whole; only the capped reason reaches the
window.

## Updating

Settings → Update checks the stable release tag and replaces an older binary through `src/main/binaries.ts` (see `tool-downloads.md`).
