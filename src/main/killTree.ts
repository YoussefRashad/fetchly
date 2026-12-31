import { systemTool } from './systemTool';
import { execFile, type ChildProcess } from 'node:child_process';

/**
 * Ends a process tree: taskkill /T /F on the child's pid, falling back to child.kill() when taskkill fails. False: only
 * the child itself was asked to end, so a process that it started may still run.
 */
export function killTree(child: ChildProcess): Promise<boolean> {
  const { pid } = child;
  if (pid === undefined) return Promise.resolve(true);
  // yt-dlp starts ffmpeg; /T takes the children down with it.
  const taskkill = systemTool('taskkill.exe');
  if (!taskkill) {
    child.kill();
    return Promise.resolve(false);
  }
  return new Promise(resolve => {
    execFile(taskkill, ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, (err) => {
      if (err) child.kill();
      resolve(!err);
    });
  });
}
