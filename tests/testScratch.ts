import { tmpdir } from 'node:os';
import { onTestFinished } from 'vitest';
import { ownScratch } from '../e2e/real/scratch.mjs';

/** Wait for afterEach, including engine shutdown. Retain on timeout or incomplete teardown. */
export function testScratch(label: string, finish: typeof onTestFinished = onTestFinished): string {
  if (!/^[a-z0-9-]+$/.test(label)) throw new Error('Invalid scratch label');
  const { root, dispose } = ownScratch(tmpdir(), 'fetchly-' + label);
  finish(async ({ signal, task }) => {
    const shutdown = task.result?.hooks?.afterEach;
    if (signal.aborted || (shutdown && shutdown !== 'pass')) {
      throw new Error('Scratch retained: test cancelled or shutdown incomplete');
    }
    await dispose();
  });
  return root;
}
