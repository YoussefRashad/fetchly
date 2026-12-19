import { win32 } from 'node:path';

/** Avoid executable lookup in the app's launch directory. */
export function systemTool(tool: 'taskkill.exe' | 'powershell.exe'): string | null {
  const root = process.env.SystemRoot;
  if (!root || !/^[A-Za-z]:[\\/][^\\/]/u.test(root)) return null;
  const parts = root.slice(3).split(/[\\/]/u);
  if (parts.at(-1) === '') parts.pop();
  if (parts.some(part => !part || /[<>:"|?*\p{Cc}]|[. ]$/u.test(part))) return null;
  return win32.join(root, 'System32', tool === 'powershell.exe' ? 'WindowsPowerShell\\v1.0' : '', tool);
}
