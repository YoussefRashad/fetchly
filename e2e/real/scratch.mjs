import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// Some Vitest suites mock node:fs for failure injection.
const { lstatSync, mkdtempSync, renameSync, rmSync } = process.getBuiltinModule('node:fs');
const transient = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY', 'EACCES', 'EMFILE', 'ENFILE']);

/** Detach only our own directory. Retries must never target a replacement at the original path. */
export function ownScratch(parent, label) {
  if (!/^[a-z0-9-]+$/u.test(label)) throw new Error('Invalid scratch label');
  const root = mkdtempSync(join(parent, label + '-'));
  const original = lstatSync(root, { bigint: true });
  const detached = join(parent, '.dispose-' + randomUUID());
  let path = root;

  function owned() {
    const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!current) return null; // Already removed by an explicit teardown.
    if (!current.isDirectory() || current.dev !== original.dev || current.ino !== original.ino) {
      return false;
    }
    return true;
  }

  async function dispose() {
    for (let attempt = 0; ; attempt++) {
      try {
        const same = owned();
        if (same !== true) return same === null;
        if (path === root) {
          renameSync(root, detached);
          path = detached;
          if (!owned()) return false;
        }
        rmSync(path, { recursive: true, force: true });
        return true;
      } catch (error) {
        if (!transient.has(error.code) || attempt >= 5) throw error;
        await sleep(100 * (attempt + 1));
      }
    }
  }
  return { root, dispose };
}

/** Only the caller knows when the last writer has stopped. Never sweep a shared folder. */
export async function withScratch(parent, label, run, idle, { keep = false, saveEvidence } = {}) {
  const { root, dispose } = ownScratch(parent, label);
  async function cleanup(failure) {
    // A failed report write must leave the scenario available for inspection.
    if (saveEvidence) await saveEvidence(root, failure);
    if (!(await idle())) throw new Error('Scratch retained: a writer may still be active');
    const retain = typeof keep === 'function' ? keep() : keep;
    if (!retain && !(await dispose())) throw new Error('Scratch retained: directory identity changed');
  }

  let result;
  try {
    result = await run(root);
  } catch (failure) {
    try {
      await cleanup(failure);
    } catch (cleanupFailure) {
      throw combinedFailure(failure, cleanupFailure);
    }
    throw failure;
  }
  await cleanup();
  return result;
}

export function combinedFailure(primary, secondary) {
  return new AggregateError([primary, secondary], 'Check and cleanup both failed', { cause: primary });
}
