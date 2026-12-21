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
| Link probe (`probeArgs`) | `-J --flat-playlist --no-warnings [--add-headers Referer:<r>] [--add-headers User-Agent:<ua>] -- <url>`, run with `spawn`, 64 MiB stdout cap | 30 s; on "unsupported site" or a generic direct link, falls back to an HTTP Range probe (20 s) |
| Height probe (`heightProbeArgs`) | `-J --no-playlist --no-warnings [--add-headers Referer:<r>] [--add-headers User-Agent:<ua>] -- <url>`, before a Best download with no known height | 30 s |
| Download (`downloadArgs`) | `--no-playlist --newline --progress --no-warnings --continue --no-overwrites --encoding utf-8 --retries 3`, `--ffmpeg-location`, `-P <dir> -o <base>.%(ext)s`, a `FETCHLY_PROGRESS` progress template, `--print after_move:FETCHLY_FILE ...`, format and merge flags, optional subtitles and `--limit-rate`, then the optional `--add-headers Referer:<r>` and `--add-headers User-Agent:<ua>` elements, then `-- <url>` | none (stopped by the user or the queue) |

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
connection with `--use-extractors generic`, `--fixup never` and `--continue`. It never passes
`--no-part`. The output template names the exact destination file, with literal percent signs
escaped. This mode skips the height check, format selection, merge, subtitles and downloader
override. A zero exit succeeds only if that destination is a regular file. A stop keeps partial
data. Discard removes only the job's `.part` and `.ytdl` files after stopping it.

Each header is checked again by `sendableHeaders` (`src/main/ytdlp/args.ts`) and is the second half of one argv element,
so it can never start an option; a refused value adds nothing.

Spawned with `windowsHide`, no shell, stdin ignored, and `PYTHONIOENCODING=utf-8`, `PYTHONUTF8=1`. stderr is kept
up to 64 KB.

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
  and requested a variant on another loopback port while reading a master playlist. The Range probe
  saw the final URL after redirects. Its final-host check can refuse a file job only after the request
  reaches that host. Downloads can follow redirects again. aria2's download redirects were not measured.
- yt-dlp included the decoded file stem in error lines, and the whole URL for an unsupported page.
  The classifier reads those lines. A failing name can therefore look protected or login-gated.
  Candidate login is an ordinary miss. If every considered candidate looks protected, the button
  reports protection. The extension receives only the outcome and its fixed message.

## Output parsing

`parseLine` reads the progress lines, the final file line and `[Merger]` / `[ExtractAudio]` lines (shown as
merging). Media downloads request UTF-8 explicitly so a Windows output pipe preserves Arabic and other non-ASCII
characters in the final path. The engine uses the reported extension and height, then looks up the reserved job
stem in the job's own directory. The exact output must be a nonempty regular file. A missing or empty reported
output fails even if another format exists. If yt-dlp exits 0 without printing any path, the engine scans for
`<base>.<media ext>` in lower-cased name order using its narrower fallback extension list. Directories, symlinks,
partial streams and zero-byte files are excluded. Before writing the Windows internet mark, Fetchly checks that
the destination still exists as a regular file. This avoids creating an empty file for a missing path.

## Errors and retries

- An ordered table of patterns (`parse.ts`) marks known errors as final (not retryable). Any other error is
  retryable. Without cookies its reason is the last `ERROR:` line, capped at 200 characters. On a cookie run,
  unmatched tool text becomes `SIGN_IN_HIDDEN` (`src/main/logins/safeReason.ts`).
- yt-dlp retries itself (`--retries 3`). The queue then retries a retryable failure up to 3 times, after 5 s,
  20 s and 60 s (`RETRY_DELAYS_MS`, `src/main/jobs/queue.ts`).
- Retry and resume reuse the partial data: `--continue`, a fixed `baseName`, and the height probe is skipped once
  bytes have arrived. A stop keeps the partial files. This is resume from the same output name, not a proven
  idempotent operation against the site; a site change between attempts can still fail the job.

## Stop and cancel

Stop runs `taskkill /T /F` on the process tree (yt-dlp and its ffmpeg), falling back to `child.kill()`, and waits
up to 10 s for the exit. Cancel deletes only the job's own partial files (`isPartialOf`), and only after the stop
is confirmed.

## Logging and redaction

Nothing is logged. Tool output is parsed line by line, never forwarded whole; only the capped reason reaches the
window.

## Updating

Settings → "Update yt-dlp" replaces the binary through `src/main/binaries.ts` (see `tool-downloads.md`).
