import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, writeSync } from 'node:fs';

/**
 * Writes `data` to `<path>.tmp` in `dir` (created if missing), flushes it to disk, then renames it over
 * `path`, so a crash leaves either the old file or the new one. Throws on any failure; the old file is
 * then left as it was.
 */
export function writeAtomic(dir: string, path: string, data: string): void {
  mkdirSync(dir, { recursive: true });
  const tmp = `${path}.tmp`;
  const fd = openSync(tmp, 'w');
  try {
    const bytes = Buffer.from(data, 'utf8');
    let offset = 0;
    while (offset < bytes.length) {
      const written = writeSync(fd, bytes, offset, bytes.length - offset);
      if (!(written > 0)) throw new Error('File write made no progress');
      offset += written;
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}
