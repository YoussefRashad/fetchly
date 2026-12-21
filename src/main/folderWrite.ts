import { randomUUID } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, realpathSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { folderIdentity } from './reservedDir';

/**
 * Windows access(W_OK) does not check the directory ACL. After the live reservation checks,
 * try one exclusive create in the resolved directory. Never remove a collision or an entry
 * whose identity we cannot verify against our still-open handle.
 */
export function writableFolderIdentity(dir: string, unsafeFolder: (dir: string) => boolean): string | null {
  try {
    const identity = folderIdentity(dir);
    if (identity === null) return null;
    const parent = realpathSync.native(dir);
    if (folderIdentity(parent) !== identity || unsafeFolder(parent)) return null;
    const path = join(parent, '.fetchly-' + randomUUID() + '.tmp');
    const fd = openSync(path, 'wx', 0o600);
    try {
      const owned = fstatSync(fd, { bigint: true });
      if (!owned.isFile() || !owned.ino || !owned.dev) return null;
      let written = false;
      try {
        written = writeSync(fd, '.') === 1;
      } catch {
        // A full disk or ACL failure still leaves an exclusively created file to clean up.
      }
      if (folderIdentity(parent) !== identity) return null;
      const entry = lstatSync(path, { bigint: true });
      if (!entry.isFile() || entry.ino !== owned.ino || entry.dev !== owned.dev) return null;
      unlinkSync(path);
      return written && folderIdentity(dir) === identity ? identity : null;
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}
