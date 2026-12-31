import { spawn } from 'node:child_process';
import { lstatSync, statSync } from 'node:fs';
import { win32 } from 'node:path';
import { isStableLeaf } from '../naming';
import { isFixedDir } from '../reservedDir';
import { systemTool } from '../systemTool';

/** Only for an unsupported hard-link probe inside the private staging directory. */
export function supportsStageMove(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return process.platform === 'win32' && typeof code === 'string' &&
    ['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EINVAL', 'EPERM'].includes(code) && systemTool('powershell.exe') !== null;
}

function missing(path: string): boolean {
  try {
    lstatSync(path);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
  }
}

/** The files that Fetchly and its tools finish inside a private folder. */
const PRIVATE_LEAF = /^(?:p|payload\.(?:part|bin)|media\.[^\\/:]+)$/u;

// File.Move without overwrite on the same volume is a rename. Paths are data only.
// Wait for permission so starting PowerShell does not widen the ownership-check window.
const MOVE = [
  "$ErrorActionPreference='Stop'",
  "[Console]::Out.Write('R')",
  "[Console]::Out.Flush()",
  "if ([Console]::ReadLine() -cne 'GO') { exit 1 }",
  'try { [IO.File]::Move($env:FETCHLY_SOURCE, $env:FETCHLY_TARGET) }',
  'catch { if ([IO.File]::Exists($env:FETCHLY_TARGET)) { exit 17 }; exit 1 }',
].join('\n');

const failed = () => new Error('Could not confirm file move');

export async function moveStagedFile(source: string, target: string, verify: () => boolean): Promise<void> {
  const tool = systemTool('powershell.exe');
  const parent = win32.dirname(target);
  const stage = win32.dirname(source);
  if (process.platform !== 'win32' || !tool || !isFixedDir(parent) ||
      !isStableLeaf(win32.basename(target)) || win32.dirname(stage) !== parent ||
      !/^\.fetchly-[a-zA-Z0-9_-]{16}$/u.test(win32.basename(stage)) || !PRIVATE_LEAF.test(win32.basename(source)) ||
      win32.resolve(source) !== source || win32.resolve(target) !== target) throw failed();

  const original = lstatSync(source, { bigint: true });
  if (!original.isFile() || !original.dev || !original.ino) throw failed();
  await new Promise<void>((resolve, reject) => {
    const child = spawn(tool, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', MOVE], {
      shell: false, windowsHide: true, timeout: 5000, stdio: ['pipe', 'pipe', 'ignore'],
      env: { SystemRoot: process.env.SystemRoot, FETCHLY_SOURCE: source, FETCHLY_TARGET: target },
    });
    let authorized = false;
    child.stdin.on('error', () => { /* A closed pipe cannot authorize a failed move. */ });
    child.stdout.on('error', () => { /* Timeout and close settle a failed handshake. */ });
    child.once('error', () => reject(failed()));
    child.once('close', code => {
      if (authorized && code === 0) resolve();
      else reject(code === 17 ? Object.assign(failed(), { code: 'EEXIST' }) : failed());
    });
    child.stdout.once('data', (ready: Buffer) => {
      try {
        const current = lstatSync(source, { bigint: true });
        authorized = ready.toString() === 'R' && current.isFile() && current.dev === original.dev &&
          current.ino === original.ino && current.birthtimeNs === original.birthtimeNs && current.size === original.size &&
          current.mtimeNs === original.mtimeNs &&
          lstatSync(stage).isDirectory() && statSync(parent, { bigint: true }).dev === original.dev &&
          missing(target) && missing(target + '.aria2') && verify();
      } catch { /* No proof, no permission. */ }
      child.stdin.end(authorized ? 'GO\n' : '');
    });
  });

  // FAT file IDs can change on rename. Do not remove either name on an ambiguous result.
  const final = lstatSync(target, { bigint: true });
  if (!final.isFile() || final.dev !== original.dev || final.size !== original.size ||
      final.birthtimeNs !== original.birthtimeNs || final.mtimeNs !== original.mtimeNs ||
      !missing(source) || !missing(target + '.aria2')) throw failed();
}
