import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SpawnFn } from '../../src/main/probe';
import { waitFor } from '../wait';

/** One fake process tree per scratch directory. The detached child inherits fd 3,
 * so close waits for it even when probeUrl destroys both of the output streams. */
export function probeTree(dir: string, launch: SpawnFn = spawn) {
  const pidFile = join(dir, 'pids.json');
  let closed = true;
  const start: SpawnFn = (command, args, options) => {
    const child = launch(command, args, {
      ...options,
      env: { ...options.env, FAKE_YTDLP_PIDFILE: pidFile },
      stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
    });
    closed = false;
    child.once('close', () => { closed = true; });
    return child;
  };
  async function stop() {
    if (closed) return;
    // The fixture alone watches this path. A recorded PID may already belong to another process.
    writeFileSync(pidFile + '.stop', '', { flag: 'wx' });
    await waitFor(() => closed);
  }
  return { pidFile, spawn: start, stop };
}
