import {
  closeSync, fstatSync, openSync, linkSync, lstatSync, mkdtempSync, readdirSync, realpathSync, rmdirSync, unlinkSync, type BigIntStats,
} from 'node:fs';
import { open, statfs } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { MEDIA_HEIGHTS } from '../shared/mediaTasks';
import { markFromInternet } from './fileSafety';
import { freeName, isStableLeaf, nameConflicts, sanitizeName } from './naming';
import { finishedLeaf } from './ownedLeaf';
import { isFixedDir } from './reservedDir';
import { encode, inspect, validateRange } from './mediaExportFfmpeg';
import { withRemote } from './mediaExportRemote';
import {
  checkSource, MAX_INPUT, MAX_OUTPUT, MediaExportError, type MediaExportRequest, type MediaRuntime,
} from './mediaExportTypes';

export { MediaExportError, type MediaExportRequest, type MediaRuntime } from './mediaExportTypes';

const changed = () => new MediaExportError('sourceChanged');
const info = (path: string) => lstatSync(path, { bigint: true });
const same = (a: BigIntStats, b: BigIntStats) =>
  a.dev !== 0n && a.ino !== 0n && a.dev === b.dev && a.ino === b.ino;
const stable = (a: BigIntStats, b: BigIntStats) =>
  same(a, b) && b.isFile() && b.nlink === 1n && a.size === b.size && a.mtimeNs === b.mtimeNs;

async function guarded<T>(rt: MediaRuntime, action: () => Promise<T>): Promise<T> {
  try {
    checkSource(rt);
    return await action();
  } catch (err) {
    if (rt.signal.aborted) throw new MediaExportError('cancelled');
    if (err instanceof MediaExportError) throw err;
    throw new MediaExportError((err as NodeJS.ErrnoException)?.code === 'ENOSPC' ? 'space' : 'failed');
  }
}

function directory(dir: string): () => void {
  if (!isAbsolute(dir) || (process.platform === 'win32' && (!isFixedDir(dir) || !/^[a-z]:[\\/]/iu.test(dir)))) {
    throw new MediaExportError('invalid');
  }
  const expected = info(dir);
  const check = () => {
    const stat = info(dir);
    if (!stat.isDirectory() || !same(expected, stat) ||
        realpathSync.native(dir).toLowerCase() !== resolve(dir).toLowerCase()) throw changed();
  };
  check();
  return check;
}

/** The held file is the only source for local snapshots. Never pass a download path to FFmpeg. */
async function snapshot(path: string, dest: string, rt: MediaRuntime, validate: () => void,
  remember: (name: string, stat: BigIntStats) => void) {
  const name = basename(path);
  if (!isStableLeaf(name) || extname(name).toLowerCase() !== '.mp4' || !finishedLeaf(dirname(path), name)) {
    throw new MediaExportError('unsupported');
  }
  const before = info(path);
  if (!stable(before, before) || before.size <= 0n || before.size > MAX_INPUT) throw new MediaExportError('unsupported');
  rt.identify?.([before.dev, before.ino, before.size, before.mtimeNs, before.ctimeNs].join(':'));
  const check = () => {
    validate();
    if (!stable(before, info(path))) throw changed();
  };
  const source = await open(path, 'r');
  try {
    if (!stable(before, await source.stat({ bigint: true }))) throw changed();
    check();
    const copy = await open(dest, 'wx', 0o600);
    try {
      const owned = await copy.stat({ bigint: true });
      remember(dest, owned);
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      let remaining = Number(before.size);
      while (remaining > 0) {
        if (rt.signal.aborted) throw new MediaExportError('cancelled');
        const { bytesRead } = await source.read(buffer, 0, Math.min(buffer.length, remaining), null);
        if (!bytesRead) throw changed();
        await copy.writeFile(buffer.subarray(0, bytesRead));
        remaining -= bytesRead;
      }
      const after = await copy.stat({ bigint: true });
      check();
      if (!same(owned, after) || after.size !== before.size || !stable(after, info(dest))) throw changed();
      return () => {
        check();
        if (!stable(after, info(dest))) throw changed();
      };
    } finally {
      await copy.close();
    }
  } finally {
    await source.close();
  }
}

async function withStage<T>(dir: string, source: string | undefined, rt: MediaRuntime, exporting: boolean,
  work: (stage: string, check: () => void, remember: (path: string, stat: BigIntStats) => void) => Promise<T>) {
  if (source && (!isAbsolute(source) || !isStableLeaf(basename(source)))) throw new MediaExportError('invalid');
  const validateDir = directory(dir);
  const fs = await statfs(dir);
  checkSource(rt);
  validateDir();
  const bytes = source ? Number(info(source).size) : 0;
  if (fs.bavail * fs.bsize < bytes + (exporting ? MAX_OUTPUT : 0) + 128 * 1024 ** 2) {
    throw new MediaExportError('space');
  }
  const stage = mkdtempSync(join(dir, '.fetchly-export-'));
  const validateStage = directory(stage);
  const owned = new Map<string, BigIntStats>();
  const remember = (path: string, stat: BigIntStats) => {
    const current = owned.get(path);
    if (current && !same(current, stat)) throw changed();
    owned.set(path, stat);
  };
  const check = () => {
    checkSource(rt);
    validateDir();
    validateStage();
  };
  try {
    const verify = source ? await snapshot(source, join(stage, 'input.mp4'), rt, check, remember) : check;
    verify();
    return await work(stage, verify, remember);
  } finally {
    try {
      validateDir();
      validateStage();
      for (const [path, expected] of owned) {
        const actual = info(path);
        if (actual.isFile() && same(actual, expected)) unlinkSync(path);
      }
      rmdirSync(stage);
    } catch {
      // Leave unknown entries and replaced or locked paths intact. Never recursively remove.
    }
  }
}

export function inspectRemoteVideo(url: string, runtime: MediaRuntime): Promise<number> {
  return guarded(runtime, () => withRemote(url, runtime, async input => (await inspect(runtime, input, true)).durationMs));
}

export function inspectLocalVideo(path: string, runtime: MediaRuntime): Promise<number> {
  return guarded(runtime, () => withStage(dirname(path), path, runtime, false, async (stage, check) => {
    const facts = await inspect(runtime, join(stage, 'input.mp4'), false);
    check();
    return facts.durationMs;
  }));
}

function stamp(ms: number): string {
  if (ms === 86400000) return '24-00-00';
  return new Date(ms).toISOString().slice(11, 23).replaceAll(':', '-').replace(/\.000$/u, '');
}

function outputBase(req: MediaExportRequest): string {
  const base = req.kind === 'remote' ? 'Clip' : sanitizeName(basename(req.path).slice(0, -4).slice(0, 95));
  return req.kind === 'convert' ? base + ' ' + req.height + 'p' :
    base + ' ' + stamp(req.startMs) + ' - ' + stamp(req.endMs);
}

type ExportResult = { path: string; bytes: number; sourceBytes?: number };

export function exportVideo(req: MediaExportRequest, runtime: MediaRuntime): Promise<ExportResult> {
  return guarded(runtime, async () => {
    if (req.kind === 'convert' && !MEDIA_HEIGHTS.includes(req.height)) throw new MediaExportError('invalid');
    if (req.kind !== 'convert') validateRange(req.startMs, req.endMs, 86400000, req.kind === 'remote');
    const dir = req.kind === 'remote' ? req.dir : dirname(req.path);
    const source = req.kind === 'remote' ? undefined : req.path;
    return withStage(dir, source, runtime, true, async (stage, check, remember) => {
      const output = join(stage, 'export.part');
      let result: BigIntStats | undefined;
      const render = async (input: string, allowEncoding?: () => void) => {
        const facts = await inspect(runtime, input, req.kind === 'remote');
        if (req.kind !== 'convert') validateRange(req.startMs, req.endMs, facts.durationMs, req.kind === 'remote');
        check();
        allowEncoding?.();
        // Give the encoder an inherited, seekable file descriptor. Never adopt an
        // output just because it occupies our intended path after a child exits.
        const fd = openSync(output, 'wx+', 0o600);
        let openOutput = true;
        try {
          const owned = fstatSync(fd, { bigint: true });
          remember(output, owned);
          check();
          if (!stable(owned, info(output))) throw changed();
          await encode(runtime, req, input, output, facts, () => {
            check();
            openOutput = false;
            closeSync(fd);
            const initial = info(output);
            if (!same(owned, initial)) throw changed();
            if (!stable(initial, initial) || initial.size === 0n || initial.size > MAX_OUTPUT) {
              throw new MediaExportError('failed');
            }
            // Writing the NTFS zone stream can change the base file's mtime.
            markFromInternet(output, 'about:internet');
            result = info(output);
            if (!same(initial, result) || initial.size !== result.size || !stable(result, result)) throw changed();
          }, fd);
        } finally {
          if (openOutput) closeSync(fd);
        }
      };
      if (req.kind === 'remote') await withRemote(req.url, runtime, render);
      else await render(join(stage, 'input.mp4'));
      check();
      if (!result || !stable(result, info(output))) throw changed();
      const handle = await open(output, 'r+');
      try {
        if (!stable(result, await handle.stat({ bigint: true }))) throw changed();
        await handle.sync();
      } finally {
        await handle.close();
      }
      check();
      if (!stable(result, info(output))) throw changed();
      const disk = readdirSync(dir);
      let attempts = 0;
      const name = freeName(outputBase(req), 'mp4', candidate => {
        if (++attempts > 100) throw new MediaExportError('failed');
        return nameConflicts(candidate, [], disk) || !!runtime.reservesPath?.(join(dir, candidate));
      });
      const target = join(dir, name);
      check();
      if (!stable(result, info(output)) || runtime.reservesPath?.(target)) throw changed();
      // Measure the exact staged files before publication. No fallible I/O after the link.
      const bytes = Number(result.size);
      const sourceBytes = source ? Number(info(join(stage, 'input.mp4')).size) : undefined;
      // Synchronous no-replace commit point. A late cancellation cannot withdraw a published file.
      linkSync(output, target);
      return { path: target, bytes, sourceBytes };
    });
  });
}
