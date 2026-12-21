import { ytdlpEnvironment } from './ytdlp/environment';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createReadStream, createWriteStream, existsSync, fstatSync, linkSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmdirSync, rmSync,
  type BigIntStats,
} from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import yauzl from 'yauzl';
import type { BinName, BinStatus } from '../shared/types';

export type { BinName, BinStatus };

export class InstallVerificationError extends Error {}

export class MaintenanceBusy extends Error {
  constructor() { super('Download tools are busy'); }
}

export class ChecksumMismatch extends InstallVerificationError {
  constructor(name: BinName) {
    super(`the downloaded ${name} does not match its published checksum`);
    this.name = 'ChecksumMismatch';
  }
}

interface Source {
  /** the release asset to download */
  url: string;
  /** file listing `sha256  assetName` lines, published with the release; null when the publisher offers none */
  checksumsUrl: string | null;
  assetName: string;
  /** for archives: the one file to take out of it */
  member: string | null;
}

export const SOURCES: Record<BinName, Source> = {
  'yt-dlp': {
    url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe',
    checksumsUrl: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS',
    assetName: 'yt-dlp.exe',
    member: null,
  },
  ffmpeg: {
    url: 'https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip',
    checksumsUrl: 'https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/checksums.sha256',
    assetName: 'ffmpeg-master-latest-win64-gpl.zip',
    member: 'ffmpeg.exe',
  },
  aria2c: {
    url: 'https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip',
    checksumsUrl: null,
    assetName: 'aria2-1.37.0-win-64bit-build1.zip',
    member: 'aria2c.exe',
  },
};

/**
 * SHA-256 of the aria2 1.37.0 Windows zip (2,475,379 bytes). aria2 publishes no
 * checksum file, so the value is pinned here. Computed on 2026-11-22 from the
 * release asset and equal to the value recorded for the same URL by the Scoop
 * Main manifest (aria2 1.37.0-1) and the winget manifest (aria2.aria2 1.37.0, x64).
 *
 * The pin guarantees every install gets these exact bytes. It cannot prove the
 * original build was sound; that rests on the aria2 project and its release page.
 * An empty value makes the app refuse to install aria2.
 */
export const ARIA2_ZIP_SHA256 = '67d015301eef0b612191212d564c5bb0a14b5b9c4796b76454276a4d28d9b288';

// The source declaration order is the setup and maintenance order.
const NAMES = Object.keys(SOURCES) as BinName[];
const VERSION_FLAG: Record<BinName, string> = { 'yt-dlp': '--version', ffmpeg: '-version', aria2c: '--version' };
const VERSION_TIMEOUT_MS = 10_000;
const ASSET_TIMEOUT_MS = 15 * 60_000;
const CHECKSUM_TIMEOUT_MS = 30_000;

// Only a version label can cross IPC. A broken executable may print diagnostics even on exit code zero.
const VERSION_LABEL: Record<BinName, RegExp> = {
  'yt-dlp': /^(?:yt-dlp )?\d+(?:\.\d+){1,4}$/u,
  ffmpeg: /^(?:ffmpeg (?:version )?)?(?:N-|n)?\d[\w.+-]{0,95}(?= Copyright |$)/u,
  aria2c: /^(?:aria2c? (?:version )?)?\d+(?:\.\d+){1,3}$/u,
};

// Compare integer components numerically, including build counts such as N-99999 and N-100000.
function newer(candidate: string, installed: string): boolean {
  const local = installed.split('.').map(Number);
  const remote = candidate.split('.').map(Number);
  for (let i = 0; i < Math.max(local.length, remote.length); i++) {
    const delta = (remote[i] ?? 0) - (local[i] ?? 0);
    if (delta !== 0) return delta > 0;
  }
  return false;
}

function pinnedVersion(): string {
  const pin = /^aria2-(\d+\.\d+\.\d+)-/u.exec(SOURCES.aria2c.assetName)?.[1];
  if (!pin) throw new Error('cannot determine the pinned aria2c version');
  return pin;
}

function releaseDate(label: string): string | null {
  const date = /^(\d{4})\.(\d{2})\.(\d{2})(?:\.\d{1,8})?$/u.exec(label);
  if (!date) return null;
  const iso = date.slice(1, 4).join('-');
  const parsed = new Date(iso);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().startsWith(iso) ? label : null;
}

function versionKey(name: BinName, label: string | null): string | null {
  if (!label) return null;
  switch (name) {
    case 'yt-dlp': return releaseDate(label.replace(/^yt-dlp /u, ''));
    case 'ffmpeg': return /^(?:ffmpeg (?:version )?)?N-(\d{1,10})(?:-|$)/u.exec(label)?.[1] ?? null;
    case 'aria2c': return /^(?:aria2c? (?:version )?)?(\d{1,6}(?:\.\d{1,6}){1,3})$/u.exec(label)?.[1] ?? null;
  }
}

function runVersion(name: BinName, path: string, getWorkFolder?: () => string): Promise<string | null> {
  return new Promise((resolve) => {
    if (!getWorkFolder) return resolve(null);
    let cwd: string;
    try {
      cwd = getWorkFolder();
    } catch {
      return resolve(null);
    }
    const env = name === 'yt-dlp' ? ytdlpEnvironment() : process.env;
    execFile(path, [VERSION_FLAG[name]], { cwd, env, timeout: VERSION_TIMEOUT_MS, windowsHide: true }, (err, stdout) => {
      resolve(err ? null : stdout);
    });
  });
}

function errorCode(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** Only fixed, localizable causes may cross the setup IPC boundary. */
export function installFailure(error: unknown): 'installVerification' | 'installSpace' | 'installAccess' | 'installFailed' {
  // File writes may be wrapped. Bound the walk in case a cause points back to itself.
  for (let depth = 0; error && depth < 5; depth++) {
    if (error instanceof InstallVerificationError) return 'installVerification';
    const code = errorCode(error);
    if (code === 'ENOSPC' || code === 'EDQUOT') return 'installSpace';
    if (code === 'EPERM' || code === 'EACCES' || code === 'EROFS') return 'installAccess';
    error = error instanceof Error ? error.cause : undefined;
  }
  return 'installFailed';
}

/** The text for a write failure that people can act on: disk full, or a folder that refuses writes. */
function knownWriteFailure(name: BinName, err: unknown): Error | null {
  const code = errorCode(err);
  if (code === 'ENOSPC') return new Error(`could not install ${name}: disk full`, { cause: err });
  if (code === 'EACCES' || code === 'EPERM') return new Error(`could not install ${name}: cannot write to folder`, { cause: err });
  return null;
}

function entryId(stat: BigIntStats, kind: 'directory' | 'file'): string {
  if (!stat.dev || !stat.ino || !(kind === 'directory' ? stat.isDirectory() : stat.isFile())) {
    throw new InstallVerificationError('Cannot verify install staging entry');
  }
  return String(stat.dev) + ':' + String(stat.ino);
}

const exclusiveWrite = (path: string): Writable => createWriteStream(path, { flags: 'wx' });

/** One attempt, on the same volume as the final rename. Never adopt a file on the strength of its name. */
class InstallStage {
  readonly dir: string;
  private readonly id: string;
  private readonly files = new Map<string, string>();

  constructor(binDir: string) {
    this.dir = mkdtempSync(join(binDir, 'install-'));
    this.id = entryId(lstatSync(this.dir, { bigint: true }), 'directory');
  }

  private checkDirectory(): void {
    if (entryId(lstatSync(this.dir, { bigint: true }), 'directory') !== this.id) throw new InstallVerificationError('Install directory replaced');
  }

  open(path: string, create = exclusiveWrite): Writable {
    this.checkDirectory();
    const stream = create(path);
    // Only an exclusive open succeeds here. Record the handle's ID, even if a later write fails.
    stream.once('open', (fd: number) => {
      try {
        this.files.set(path, entryId(fstatSync(fd, { bigint: true }), 'file'));
      } catch {
        stream.destroy(new InstallVerificationError('Cannot verify install file'));
      }
    });
    return stream;
  }

  verified(path: string): string {
    this.checkDirectory();
    if (entryId(lstatSync(path, { bigint: true }), 'file') !== this.files.get(path)) throw new InstallVerificationError('Install file replaced');
    return path;
  }

  /** Create the candidate name only after verifying the download. A collision must never be replaced. */
  candidate(path: string, destination: string): string {
    linkSync(this.verified(path), destination);
    this.files.set(destination, this.files.get(path)!);
    return this.verified(destination);
  }

  promote(path: string, destination: string, previousId: string | null): void {
    if (!previousId) {
      // The destination was absent. Publish exclusively even if another file arrived during the request.
      linkSync(this.verified(path), destination);
      return;
    }
    if (entryId(lstatSync(destination, { bigint: true }), 'file') !== previousId) throw new InstallVerificationError('Installed tool replaced');
    renameSync(this.verified(path), destination);
    this.files.delete(path);
  }

  cleanup(): void {
    for (const path of this.files.keys()) {
      try {
        rmSync(this.verified(path));
      } catch {
        // A locked or replaced file stays behind. Never mask the original error.
      }
    }
    try {
      this.checkDirectory();
      rmdirSync(this.dir);
    } catch {
      // Leave nonempty or unverified directories alone.
    }
  }
}

/**
 * `pipeline` that also says which end failed. Once one stream fails, `pipeline` destroys the others with the
 * same error, so every stream reports it; only the first to report is the one that failed. Resolves with
 * null on success and never rejects. `side` is null when the failure came from neither end.
 */
async function pipeTracked(
  source: Readable,
  middle: Transform[],
  openSink: () => Writable,
  signal: AbortSignal,
): Promise<null | { side: 'read' | 'write' | null; error: unknown }> {
  let sink: Writable;
  try {
    sink = openSink();
  } catch (error) {
    source.destroy();
    return { side: 'write', error };
  }
  let side: 'read' | 'write' | null = null;
  source.on('error', () => {
    side ??= 'read';
  });
  sink.on('error', () => {
    side ??= 'write';
  });
  try {
    await pipeline(source, ...middle, sink, { signal });
    return null;
  } catch (error) {
    return { side, error };
  }
}

/** Copies one named file out of a zip. Nothing else in the archive touches the disk. */
function extractMember(name: BinName, zipPath: string, member: string, openSink: () => Writable, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err ?? new Error('cannot open archive'));
      let found = false;
      zip.on('error', reject);
      zip.on('end', () => {
        if (!found) resolve(false);
      });
      zip.on('entry', (entry: yauzl.Entry) => {
        const leaf = entry.fileName.split('/').pop();
        if (found || leaf !== member || entry.fileName.endsWith('/')) return zip.readEntry();
        found = true;
        zip.openReadStream(entry, (streamErr, stream) => {
          if (streamErr || !stream) return reject(streamErr ?? new Error('cannot read archive entry'));
          pipeTracked(stream, [], openSink, signal).then((failure) => {
            zip.close();
            if (failure === null) return resolve(true);
            // Only a failed write gets the readable text; a damaged archive keeps its own error.
            const known = failure.side === 'write' ? knownWriteFailure(name, failure.error) : null;
            reject(known ?? (failure.error instanceof Error ? failure.error : new Error(String(failure.error))));
          });
        });
      });
      zip.readEntry();
    });
  });
}

export interface BinariesOptions {
  getWorkFolder?: () => string;
  fetchImpl?: typeof fetch;
  versionOf?: (name: BinName, path: string) => Promise<string | null>;
  aria2Sha256?: string;
  /** Opens the file an asset is downloaded into. Used for the download only, not for a file taken out of an archive. */
  createWrite?: (path: string) => Writable;
}

export class Binaries {
  private readonly fetchImpl: typeof fetch;
  private readonly versionOf: (name: BinName, path: string) => Promise<string | null>;
  private readonly aria2Sha256: string;
  private readonly createWrite: (path: string) => Writable;
  /** Tail of the install requests; never rejects. */
  private chain: Promise<void> = Promise.resolve();
  private readonly closing = new AbortController();

  /** Stop new installs and drain the current attempt's cleanup within the app's quit deadline. */
  shutdown(): Promise<void> {
    this.closing.abort();
    return this.chain;
  }

  constructor(
    private readonly binDir: string,
    opts: BinariesOptions = {},
  ) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.versionOf = opts.versionOf ?? ((name, path) => runVersion(name, path, opts.getWorkFolder));
    this.aria2Sha256 = opts.aria2Sha256 ?? ARIA2_ZIP_SHA256;
    this.createWrite = opts.createWrite ?? exclusiveWrite;
  }

  path(name: BinName): string {
    return join(this.binDir, `${name}.exe`);
  }

  /** Bound the read even if the child never calls back after its timeout. */
  private async readVersion(name: BinName, path: string): Promise<string | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), VERSION_TIMEOUT_MS);
      });
      const output = await Promise.race([this.versionOf(name, path), timeout]);
      const first = output?.split(/\r?\n/u, 1)[0]?.trim();
      return first && first.length <= 256 ? VERSION_LABEL[name].exec(first)?.[0] ?? null : null;
    } catch {
      // Both synchronous spawn failures and rejected reads leave the installation state intact.
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async status(): Promise<BinStatus[]> {
    return Promise.all(
      NAMES.map(async (name) => {
        const path = this.path(name);
        const installed = existsSync(path);
        return { name, installed, version: installed ? await this.readVersion(name, path) : null };
      }),
    );
  }

  /**
   * Runs `task` after every earlier install request has finished. The chain itself never rejects, so a failed
   * run does not block the next one; the caller still gets the failure.
   */
  private serialized<T>(task: () => Promise<T>): Promise<T> {
    const result = this.chain.then(() => {
      this.closing.signal.throwIfAborted();
      return task();
    });
    this.chain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** Installs only what is missing. Requests run one at a time; a later one sees what an earlier one installed. */
  ensureAll(onProgress: (name: BinName, pct: number) => void): Promise<void> {
    return this.serialized(async () => {
      for (const name of NAMES) {
        if (!existsSync(this.path(name))) await this.install(name, onProgress);
      }
    });
  }

  /** Keep the original file identity across the version probe and the subsequent network requests. */
  private async installedVersion(name: BinName) {
    const path = this.path(name);
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!stat) return { local: null, previousId: null };
    const previousId = entryId(stat, 'file');
    const local = versionKey(name, await this.readVersion(name, path));
    if (!local) throw new Error(`cannot compare the installed ${name} version`);
    if (entryId(lstatSync(path, { bigint: true }), 'file') !== previousId) throw new InstallVerificationError('Installed tool replaced');
    return { local, previousId };
  }

  /** Replaces yt-dlp with the latest release. A failed update leaves the current one in place. */
  updateYtDlp(idle: () => boolean = () => true): Promise<string> {
    return this.serialized(async () => {
      if (!idle()) throw new MaintenanceBusy();
      const path = this.path('yt-dlp');
      const current = await this.installedVersion('yt-dlp');
      await this.install('yt-dlp', () => undefined, { ...current, idle });
      return (await this.readVersion('yt-dlp', path)) ?? 'unknown';
    });
  }

  /** Read only the official stable tag. A redirect is data to validate, never a URL to follow. */
  async checkVideoUpdate(): Promise<'available' | 'current' | 'unknown'> {
    const path = this.path('yt-dlp');
    if (!existsSync(path)) return 'unknown';
    const local = versionKey('yt-dlp', await this.readVersion('yt-dlp', path));
    if (!local) return 'unknown';

    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          abort.abort();
          resolve(null);
        }, VERSION_TIMEOUT_MS);
      });
      const request = this.fetchImpl('https://github.com/yt-dlp/yt-dlp/releases/latest', {
        method: 'HEAD', redirect: 'manual', signal: abort.signal, credentials: 'omit', cache: 'no-store',
      });
      const result = await Promise.race([request, timeout]);
      if (!result || result.status !== 302) return 'unknown';
      const location = result.headers.get('location') ?? '';
      const prefix = 'https://github.com/yt-dlp/yt-dlp/releases/tag/';
      const tag = location.startsWith(prefix) && releaseDate(location.slice(prefix.length));
      if (!tag) return 'unknown';
      return newer(tag, local) ? 'available' : 'current';
    } catch {
      return 'unknown';
    } finally {
      clearTimeout(timer);
    }
  }

  /** Keep individual names in main. An unavailable feed must not mask other known updates. */
  async checkSupport() {
    const checks = await Promise.all(NAMES.map(async name => {
      const path = this.path(name);
      if (!existsSync(path)) return 'available';
      if (name === 'yt-dlp') return this.checkVideoUpdate();
      const label = await this.readVersion(name, path);
      const local = versionKey(name, label);
      if (!local) return 'unknown';
      if (name === 'aria2c') {
        const pin = pinnedVersion();
        return newer(pin, local) ? 'available' : 'current';
      }

      // The rolling archive has no versioned release tag. Use its UTC publication
      // day only to shortlist candidates. Promotion still requires a verified,
      // strictly newer build number, even after a republish or clock discrepancy.
      const day = /-(\d{4})(\d{2})(\d{2})$/u.exec(label ?? '');
      const build = day && releaseDate(day.slice(1).join('.'));
      if (!build) return 'unknown';
      try {
        const response = await this.fetchImpl(SOURCES.ffmpeg.url, {
          method: 'HEAD', redirect: 'follow', credentials: 'omit', cache: 'no-store',
          signal: AbortSignal.any([this.closing.signal, AbortSignal.timeout(VERSION_TIMEOUT_MS)]),
        });
        const modified = response.headers.get('last-modified');
        const date = new Date(modified ?? '');
        if (!response.ok || !modified || date.toUTCString() !== modified || !Number.isFinite(date.valueOf())) return 'unknown';
        const published = date.toISOString().slice(0, 10).replaceAll('-', '.');
        return newer(published, build) ? 'available' : 'current';
      } catch {
        return 'unknown';
      }
    }));
    return { names: NAMES.filter((_, i) => checks[i] === 'available'), incomplete: checks.includes('unknown') };
  }

  /** Count actual replacements. Each verified replacement commits independently, in install order. */
  updateComponents(
    idle: () => boolean = () => true,
    selected: readonly BinName[] = NAMES,
    progress?: (name: BinName, percent: number) => void,
  ): Promise<number> {
    return this.serialized(async () => {
      const targets = NAMES.filter(name => selected.includes(name));
      let promoted = 0;
      let last = -1;
      for (const [index, name] of targets.entries()) {
        if (!idle()) throw new MaintenanceBusy();
        const { local, previousId } = await this.installedVersion(name);
        if (name === 'aria2c' && local) {
          // The pin does not float with the release feed. Never replace the running pinned build.
          if (!newer(pinnedVersion(), local)) continue;
        }
        const changed = await this.install(name, (_, pct) => {
          // One meter for this selection. Send only whole percentage changes over IPC.
          const percent = Math.floor((100 * index + pct) / targets.length);
          if (percent > last) {
            last = percent;
            progress?.(name, percent);
          }
        }, { local, previousId, idle });
        if (changed) promoted++;
      }
      return promoted;
    });
  }

  private async install(
    name: BinName,
    onProgress: (name: BinName, pct: number) => void,
    maintenance?: { local: string | null; previousId: string | null; idle: () => boolean },
  ): Promise<boolean> {
    this.closing.signal.throwIfAborted();
    const source = SOURCES[name];
    if (source.checksumsUrl === null && this.aria2Sha256 === '') {
      throw new InstallVerificationError(`the ${name} checksum is not pinned, so it cannot be verified`);
    }
    mkdirSync(this.binDir, { recursive: true });
    const destination = this.path(name);
    const previousId = maintenance?.previousId ?? null;
    const stage = new InstallStage(this.binDir);
    const download = join(stage.dir, `${name}.download`);
    const staged = join(stage.dir, `${name}.exe.new`);

    try {
      const actual = await this.download(name, source.url, () => stage.open(download, this.createWrite),
        (pct) => onProgress(name, Math.min(99, pct)));
      const expected = source.checksumsUrl === null ? this.aria2Sha256 : await this.publishedChecksum(name, source);
      if (expected === null || expected.toLowerCase() !== actual) throw new ChecksumMismatch(name);
      // The response hash cannot detect in-place edits while awaiting the checksum list.
      // Re-read in bounded chunks before extracting, probing or promoting the staged file.
      const stagedHash = createHash('sha256');
      for await (const chunk of createReadStream(stage.verified(download), { signal: this.closing.signal })) stagedHash.update(chunk);
      if (stagedHash.digest('hex') !== actual) throw new ChecksumMismatch(name);

      if (source.member && !(await extractMember(name, stage.verified(download), source.member, () => stage.open(staged), this.closing.signal))) {
        throw new InstallVerificationError(`${source.member} was not found in the ${name} archive`);
      }
      this.closing.signal.throwIfAborted();
      const ready = source.member ? staged : download;
      let promoted = false;
      if (maintenance) {
        // Probe only verified bytes, with an .exe suffix. A broken or older build must not
        // displace a working installation. Initial setup is separate from versioned maintenance.
        const candidate = stage.candidate(ready, join(stage.dir, `${name}.candidate.exe`));
        const version = versionKey(name, await this.readVersion(name, candidate));
        this.closing.signal.throwIfAborted();
        if (!version) throw new Error(`cannot verify the new ${name} version`);
        if (!maintenance.local || newer(version, maintenance.local)) {
          // A transfer may have started during the network request. No await before the rename.
          if (!maintenance.idle()) throw new MaintenanceBusy();
          stage.promote(candidate, destination, previousId);
          promoted = true;
        }
      } else {
        stage.promote(ready, destination, previousId);
        promoted = true;
      }
      onProgress(name, 100);
      return promoted;
    } finally {
      stage.cleanup();
    }
  }

  /** Streams the asset to disk and returns its SHA-256. */
  private async download(name: BinName, url: string, openSink: () => Writable, onPct: (pct: number) => void): Promise<string> {
    const res = await this.get(name, url, ASSET_TIMEOUT_MS);
    if (!res.body) throw new Error(`could not download ${name}: empty answer`);
    const total = Number(res.headers.get('content-length') ?? 0);
    const hash = createHash('sha256');
    let received = 0;
    const measure = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        hash.update(chunk);
        received += chunk.length;
        if (total > 0) onPct(Math.floor((received / total) * 100));
        callback(null, chunk);
      },
    });
    const source = Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>);
    const failure = await pipeTracked(source, [measure], openSink, this.closing.signal);
    if (failure !== null) {
      if (failure.error instanceof InstallVerificationError) throw failure.error;
      if (failure.side === 'read') throw new Error(`could not download ${name}: the connection was lost`, { cause: failure.error });
      if (failure.side === 'write') {
        const message = failure.error instanceof Error ? failure.error.message : String(failure.error);
        throw knownWriteFailure(name, failure.error) ?? new Error(`could not install ${name}: ${message}`, { cause: failure.error });
      }
      throw failure.error;
    }
    return hash.digest('hex');
  }

  private async publishedChecksum(name: BinName, source: Source): Promise<string | null> {
    const text = await (await this.get(name, source.checksumsUrl as string, CHECKSUM_TIMEOUT_MS)).text();
    for (const line of text.split(/\r?\n/u)) {
      const [hash, file] = line.trim().split(/\s+/u);
      if (hash && file && file.replace(/^\*/u, '') === source.assetName && /^[0-9a-f]{64}$/iu.test(hash)) return hash;
    }
    return null;
  }

  private async get(name: BinName, url: string, timeoutMs: number): Promise<Response> {
    let res: Response;
    try {
      // Keep the deadline active through body consumption, including a stalled asset stream.
      const signal = AbortSignal.any([this.closing.signal, AbortSignal.timeout(timeoutMs)]);
      res = await this.fetchImpl(url, { redirect: 'follow', signal, credentials: 'omit' });
    } catch {
      throw new Error(`could not download ${name}: no connection`);
    }
    if (!res.ok) throw new Error(`could not download ${name}: server answered ${res.status}`);
    return res;
  }
}
