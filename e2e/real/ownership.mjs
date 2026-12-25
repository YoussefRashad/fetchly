import { win32 } from 'node:path';

function uncertain() {
  throw new Error('Incomplete or ambiguous process inventory');
}

// Windows argv quoting: a run of backslashes is literal except immediately before a
// double quote. Reject ambiguous quoting rather than assuming the profile is free.
function windowsArgs(command) {
  const args = [];
  let quoted = false;
  let arg = '';
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (ch === '"') {
      const slashes = /\\*$/u.exec(arg)[0].length;
      if (slashes) arg = arg.slice(0, -Math.ceil(slashes / 2));
      if (slashes % 2) arg += '"';
      else if (quoted && command[i + 1] === '"') {
        arg += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (ch === ' ' || ch === '\t')) {
      if (arg) args.push(arg);
      arg = '';
    } else arg += ch;
  }
  if (quoted) uncertain();
  if (arg) args.push(arg);
  return args;
}

function absolute(path) {
  if (typeof path !== 'string' || !win32.isAbsolute(path)) uncertain();
  return win32.resolve(path).toLowerCase();
}

function usesProfile(command, profile) {
  const args = windowsArgs(command);
  let found;
  for (let i = 1; i < args.length; i++) {
    const arg = args[i].toLowerCase();
    if (arg !== '--user-data-dir' && !arg.startsWith('--user-data-dir=')) continue;
    if (found !== undefined) uncertain();
    found = absolute(arg === '--user-data-dir' ? args[++i] : arg.slice('--user-data-dir='.length));
  }
  return found === absolute(profile);
}

// This inventory can veto startup or disposal. It never confers authority to kill.
export function profileProcesses(rows, self, electron, profile) {
  const apps = [];
  const tools = [];
  const seen = new Set();
  const bin = absolute(win32.join(profile, 'bin')) + '\\';
  const appName = win32.basename(electron).toLowerCase();
  for (const row of rows) {
    const { Name: name, ProcessId: pid, ParentProcessId: ppid, CommandLine: cmd } = row ?? {};
    if (!Number.isInteger(pid) || pid <= 0 || seen.has(pid) || !name) uncertain();
    seen.add(pid);
    const path = absolute(row.ExecutablePath);
    if (path.startsWith(bin)) {
      tools.push({ pid, ppid, name, cmd: cmd ?? '' });
    } else if (name.toLowerCase() === appName || name.toLowerCase() === 'electron.exe' || /--user-data-dir/iu.test(cmd)) {
      if (!cmd?.trim()) uncertain();
      if (usesProfile(cmd, profile)) apps.push({ pid, ppid, name });
    }
  }
  if (!seen.has(self)) uncertain();
  return { apps, tools };
}

// Keep unrelated command lines out of Node. Include named candidates even if
// access to their executable path was denied. The caller must then fail closed.
export const processQuery = `
  $ErrorActionPreference = 'Stop'
  [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
  $apps = @('electron.exe',$env:FETCHLY_CHECK_EXE)
  $tools = @('yt-dlp.exe','aria2c.exe','ffmpeg.exe')
  Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object {
    $_.ProcessId -eq ${process.pid} -or $_.Name -in $apps -or
    (!$_.ExecutablePath -and $_.Name -in $tools) -or
    ([string]$_.ExecutablePath).StartsWith($env:FETCHLY_CHECK_BIN, [StringComparison]::OrdinalIgnoreCase) -or
    ($_.ProcessId -ne $PID -and $_.CommandLine -like '*--user-data-dir*' -and
      ([string]$_.CommandLine).Replace('/', '\\').IndexOf($env:FETCHLY_CHECK_PROFILE, [StringComparison]::OrdinalIgnoreCase) -ge 0)
  } | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine | ConvertTo-Json -Compress
`;
