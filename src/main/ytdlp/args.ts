import { isUserAgent, reduceReferer } from '../../shared/protocol';
import type { Quality } from '../../shared/types';
import type { ProbeHeaders } from '../probe';

export const PROGRESS_PREFIX = 'FETCHLY_PROGRESS';
export const FILE_PREFIX = 'FETCHLY_FILE';
export const POST_PREFIX = 'FETCHLY_POST';

/** The progress line a download prints (parseLine reads it). */
const PROGRESS_TEMPLATE = `download:${PROGRESS_PREFIX} %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s`;
/** Printed around each step after the transfer. `--print` silences yt-dlp's own `[Merger]` lines. */
const POST_TEMPLATE = `postprocess:${POST_PREFIX} %(progress.status)s %(progress.postprocessor)s`;
/** The line a download prints once its file is in place (parseLine reads it). */
const PRINT_FILE = `after_move:${FILE_PREFIX} %(height)s %(filepath)s`;

/**
 * Two template fields that yield nothing. Two, not one: every `%` of an escaped text then stays in a closed pair, so
 * a lone field's `%` can never pair with a later `%` and let a `%NAME%` expand.
 */
const E = '%(fetchly_nothing|)s%(fetchly_nothing|)s';

/**
 * The `-o` value under which yt-dlp writes exactly `text` (callers append `.%(ext)s` themselves). yt-dlp runs
 * expanduser and expandvars on `-o` before it fills the fields, so a `$NAME`, `${NAME}`, `%NAME%` or leading `~`
 * would become an environment path, and `$$` has no plain escape there. The result starts with E (no leading `~`
 * home folder, no leading `TYPE:` typed template); then, in one pass, `%` becomes `%%` and `$` becomes `$` + E (a
 * `$` before a `%` is copied as a plain `$`). One pass so E's own `%` is never doubled; never `replaceAll('$', '$$')`
 * (in a JS replacement `$$` is one `$`).
 */
export function literalTemplate(text: string): string {
  let out = E;
  for (const c of text) {
    if (c === '%') out += '%%';
    else if (c === '$') out += `$${E}`;
    else out += c;
  }
  return out;
}

/**
 * The headers a start may send, each checked again whatever its source: a Referer only when it equals its own
 * reduction (reduceReferer), a User-Agent only when isUserAgent; any other value, a non-string included, becomes
 * null. Reads `referer` and `userAgent` only. Never throws.
 */
export function sendableHeaders(h: { readonly referer: unknown; readonly userAgent: unknown } | null): ProbeHeaders {
  if (h === null) return { referer: null, userAgent: null };
  const { referer, userAgent } = h;
  return {
    referer: typeof referer === 'string' && reduceReferer(referer) === referer ? referer : null,
    userAgent: isUserAgent(userAgent) ? userAgent : null,
  };
}

/**
 * `--add-headers Referer:<r>`, then `--add-headers User-Agent:<ua>`, for each header that is sendable. Each value is
 * the second half of one element, so it can never start an option. A refused value adds nothing.
 */
export function headerArgs(headers: ProbeHeaders | null): string[] {
  const { referer, userAgent } = sendableHeaders(headers);
  const args: string[] = [];
  if (referer !== null) args.push('--add-headers', `Referer:${referer}`);
  if (userAgent !== null) args.push('--add-headers', `User-Agent:${userAgent}`);
  return args;
}

/**
 * A5 C19a: the arguments of every yt-dlp process given cookies, placed right before the header arguments: the cookie
 * file, and no yt-dlp config file or cache read or written by that run.
 */
export function cookieRunArgs(path: string): string[] {
  return ['--cookies', path, '--ignore-config', '--no-cache-dir'];
}

/** Probes ignore user configuration whether signed in or not. */
const probeRunArgs = (path: string | null): string[] => (path === null ? ['--ignore-config'] : cookieRunArgs(path));

/** Flat JSON of a link; `--` so a link can never be read as an option. `cookiePath`: the run's cookie file (A5). */
export function probeArgs(url: string, headers: ProbeHeaders | null, cookiePath: string | null = null): string[] {
  return ['-J', '--flat-playlist', '--no-warnings', ...probeRunArgs(cookiePath), ...headerArgs(headers), '--', url];
}

/** Full JSON of one video for a Best download's height check. Always ignores yt-dlp config, with or without cookies. */
export function heightProbeArgs(url: string, headers: ProbeHeaders | null, cookiePath: string | null = null): string[] {
  return ['-J', '--no-playlist', '--no-warnings', ...probeRunArgs(cookiePath), ...headerArgs(headers), '--', url];
}

export interface DownloadOptions {
  url: string;
  quality: Quality;
  preferMp4Max1080: boolean;
  subtitleLangs: string[];
  dir: string;
  baseName: string;
  ffmpegPath: string;
  rateLimitBytes: number | null;
  /** highest height the site offers; null = not known */
  sourceHeight: number | null;
  /** The Referer and User-Agent to send; null = none. */
  headers: ProbeHeaders | null;
  /** A5: this process's cookie file; absent or null = no cookies. */
  cookieFile?: string | null;
}

/**
 * A height ceiling. `<=?` also keeps a format whose height is unknown (a page's plain
 * `<video><source>`); without the `?` such a source has no format left to download.
 */
function maxHeight(height: number): string {
  return `[height<=?${height}]`;
}

/** H.264 + AAC plays everywhere and fits mp4; fall back to whatever exists at that height. */
function mp4Format(height: number): string[] {
  const h = maxHeight(height);
  return ['-f', `bv*${h}[vcodec^=avc1]+ba[acodec^=mp4a]/bv*${h}+ba/b${h}`, '--merge-output-format', 'mp4'];
}

function formatArgs(quality: Quality, preferMp4Max1080: boolean, sourceHeight: number | null): string[] {
  if (quality.kind === 'audio') return ['-f', 'ba/b', '-x', '--audio-format', quality.format];
  if (preferMp4Max1080) {
    // --remux-video turns a format that came as a single non-mp4 file into mp4 too.
    return [...mp4Format(quality.kind === 'max' ? Math.min(quality.height, 1080) : 1080), '--remux-video', 'mp4'];
  }
  if (quality.kind === 'best') {
    // Up to 1080p H.264 in mp4 exists and plays everywhere; above it keep the codec in mkv.
    if (sourceHeight !== null && sourceHeight <= 1080) return mp4Format(1080);
    return ['-f', 'bv*+ba/b', '--merge-output-format', 'mkv'];
  }
  if (quality.height <= 1080) return mp4Format(quality.height);
  // Above 1080p YouTube only has VP9/AV1; keep the codec, never re-encode.
  const h = maxHeight(quality.height);
  return ['-f', `bv*${h}+ba/b${h}`, '--merge-output-format', 'mkv'];
}

/**
 * Appends one file-name segment to a folder as yt-dlp's own ntpath.join did with `-P`: plain concatenation, the
 * folder's spelling kept. Never path.join, which normalises and gives a shareless UNC root (`\\host`) a trailing
 * separator.
 */
export function inFolder(dir: string, name: string): string {
  return dir.endsWith('\\') || dir.endsWith('/') ? dir + name : dir + '\\' + name;
}

/**
 * Downloads under the literal folder and base name, with the format and the extension selected by yt-dlp. The format
 * is part of the name because yt-dlp continues any partial file of the same name, also one of another format.
 */
export function downloadArgs(o: DownloadOptions): string[] {
  const args = [
    '--no-playlist',
    '--newline',
    '--progress',
    '--no-warnings',
    '--continue',
    '--no-overwrites',
    // after_move passes the final path through a pipe read as UTF-8, even on Windows.
    '--encoding',
    'utf-8',
    '--retries',
    '3',
    '--ffmpeg-location',
    o.ffmpegPath,
    '-o',
    `${literalTemplate(inFolder(o.dir, o.baseName))}.f%(format_id).100B.%(ext)s`,
    '--progress-template',
    PROGRESS_TEMPLATE,
    '--progress-template',
    POST_TEMPLATE,
    '--print',
    PRINT_FILE,
    ...formatArgs(o.quality, o.preferMp4Max1080, o.sourceHeight),
  ];
  if (o.subtitleLangs.length > 0) args.push('--write-subs', '--sub-langs', o.subtitleLangs.join(','));
  if (o.rateLimitBytes !== null) args.push('--limit-rate', String(o.rateLimitBytes));
  const cookieFile = o.cookieFile ?? null;
  if (cookieFile !== null) {
    // C19a (D2): the native downloader, so the cookies reach ffmpeg's command line only when yt-dlp falls back to it.
    args.push(...cookieRunArgs(cookieFile), '--downloader', 'native');
  } else {
    args.push('--ignore-config');
  }
  args.push(...headerArgs(o.headers));
  // `--` so a url can never be read as an option.
  args.push('--', o.url);
  return args;
}

/** A5 C25: one plain file downloaded by yt-dlp with a one-shot sign-in. */
export interface PlainFileOptions {
  url: string;
  dir: string;
  /** The job's file name; the download is written under exactly this name in `dir`. */
  fileName: string;
  /** This process's cookie file. */
  cookieFile: string;
  rateLimitBytes: number | null;
  headers: ProbeHeaders | null;
}

/**
 * A5 C25: yt-dlp as a plain-file downloader (a file job with a one-shot sign-in): the generic extractor only, no
 * post-processing, resumable partial data (`--continue`, the `.part` file kept), the folder and the exact output name
 * passed literally through literalTemplate (no template field, no `$`, `%` or leading `~` expansion). Never
 * `--no-part`, a format, a merge, a remux, an extraction, ffmpeg or subtitles; no `--downloader`.
 */
export function plainFileArgs(o: PlainFileOptions): string[] {
  const args = [
    '--no-playlist',
    '--newline',
    '--progress',
    '--no-warnings',
    '--continue',
    '--retries',
    '3',
    '--use-extractors',
    'generic',
    '--fixup',
    'never',
    '-o',
    literalTemplate(inFolder(o.dir, o.fileName)),
    '--progress-template',
    PROGRESS_TEMPLATE,
    '--print',
    PRINT_FILE,
  ];
  if (o.rateLimitBytes !== null) args.push('--limit-rate', String(o.rateLimitBytes));
  args.push(...cookieRunArgs(o.cookieFile), ...headerArgs(o.headers), '--', o.url);
  return args;
}
