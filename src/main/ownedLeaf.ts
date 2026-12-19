import { lstatSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** A listed exact entry exists, but deleting it as a download would be unsafe. */
export class NotRegularFile extends Error {}

export function sameRegularFile(dir: string, a: string, b: string): boolean {
  const first = lstatSync(join(dir, a), { bigint: true });
  const second = lstatSync(join(dir, b), { bigint: true });
  return first.isFile() && second.isFile() && first.dev !== 0n && first.ino !== 0n &&
    first.dev === second.dev && first.ino === second.ino;
}

/** Exact entries win. A successful path lookup alone could be a short alias. I/O errors reach Remove. */
export function ownedLeaf(dir: string, name: string, listed: readonly string[]): string | null {
  if (listed.includes(name)) {
    if (!lstatSync(join(dir, name), { bigint: true }).isFile()) throw new NotRegularFile();
    return name;
  }
  const folded = name.toLowerCase();
  return listed.find(entry => entry.toLowerCase() === folded && sameRegularFile(dir, name, entry)) ?? null;
}

/** A failed check cannot provide evidence of a completed download. */
export function finishedLeaf(dir: string, name: string): string | null {
  try {
    return ownedLeaf(dir, name, readdirSync(dir));
  } catch {
    return null;
  }
}

/** After stop, leave an unverified or locked entry behind. Return whether ownership was established. */
export function discardLeaf(dir: string, name: string, listed: readonly string[]): boolean {
  let leaf: string | null;
  try {
    leaf = ownedLeaf(dir, name, listed);
  } catch {
    return false;
  }
  if (leaf === null) return false;
  try {
    rmSync(join(dir, leaf), { force: true });
  } catch {
    // Cleanup remains best effort even if the tool still has a handle open.
  }
  return true;
}
