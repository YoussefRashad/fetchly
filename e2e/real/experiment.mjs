import { execFile, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { withScratch } from './scratch.mjs';

// A launcher can exit before its GUI or tools. Return only a status, never a command line.
export async function noScratchProcesses(root) {
  const query = `
    $ErrorActionPreference = 'Stop'
    $path = $env:FETCHLY_CHECK_ROOT
    $list = @(Get-CimInstance Win32_Process -ErrorAction Stop)
    if (!($list | Where-Object ProcessId -eq $PID)) { throw 'Incomplete process list' }
    $busy = $list | Where-Object {
      ([string]$_.ExecutablePath).StartsWith($path + '\\', [StringComparison]::OrdinalIgnoreCase) -or
      ([string]$_.CommandLine).Replace('/', '\\').IndexOf($path, [StringComparison]::OrdinalIgnoreCase) -ge 0
    }
    if ($busy) { 'busy' } else { 'idle' }
  `;
  const { stdout } = await promisify(execFile)('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', query],
    { windowsHide: true, timeout: 30000, env: { ...process.env, FETCHLY_CHECK_ROOT: resolve(root) } });
  return stdout.trim() === 'idle';
}

/** Local Windows experiments opt into cleanup by creating their workspace here. */
export async function withExperiment(parent, label, run, { keep = process.argv.includes('--keep-scratch') } = {}) {
  let root;
  let pending = 0;
  let evidence;
  function watch(handle) {
    pending++;
    handle.once('close', () => { pending--; });
    return handle;
  }
  const scope = {
    spawn(executable, args, options = {}) {
      // Portable launchers unpack additional files into the child process's temp directory.
      const temp = join(root, 'temp');
      mkdirSync(temp, { recursive: true });
      const env = { ...(options.env ?? process.env), TEMP: temp, TMP: temp, TMPDIR: temp };
      return watch(spawn(executable, args, { ...options, env, shell: false }));
    },
    async launch(start) {
      // A rejected Playwright launch may have started a process without returning a handle.
      pending++;
      const app = await start();
      watch(typeof app.process === 'function' ? app.process() : app);
      pending--;
      return app;
    },
    get evidence() {
      if (!evidence) {
        const path = root + '-evidence';
        mkdirSync(path);
        evidence = path;
        console.log('Evidence:', basename(path));
      }
      return evidence;
    },
  };
  async function idle() {
    for (let i = 0; pending && i < 40; i++) await sleep(100);
    return !pending && await noScratchProcesses(root);
  }
  return withScratch(parent, label, dir => {
    root = dir;
    if (keep) console.log('Retaining scratch:', basename(dir));
    return run(dir, scope);
  }, idle, { keep });
}
