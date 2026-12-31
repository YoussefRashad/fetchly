import { win32 } from 'node:path';

export type Env = Readonly<Record<string, string>>;

function lookup(env: Env, name: string): string | undefined {
  const upper = name.toUpperCase();
  return Object.entries(env).find(([key]) => key.toUpperCase() === upper)?.[1];
}

function expanduser(path: string, env: Env): string {
  if (!path.startsWith('~')) return path;
  const home = lookup(env, 'HOME') || lookup(env, 'USERPROFILE');
  if (home === undefined) return path;
  const separator = path.search(/[\\/]/u);
  const end = separator === -1 ? path.length : separator;
  const user = path.slice(1, end);
  const base = user ? win32.dirname(home).replace(/[\\/]$/u, '') + '\\' + user : home;
  return base + path.slice(end);
}

// Windows ntpath.expandvars (Python 3.12). Advance over the input, never over a substituted value.
function expandvars(path: string, env: Env): string {
  let result = '';
  let i = 0;
  while (i < path.length) {
    const ch = path.charAt(i);
    const next = path.charAt(i + 1);
    if (ch === "'") {
      const end = path.indexOf("'", i + 1);
      if (end === -1) return result + path.slice(i);
      result += path.slice(i, end + 1);
      i = end + 1;
    } else if ((ch === '%' || ch === '$') && ch === next) {
      result += ch;
      i += 2;
    } else if (ch === '%' || (ch === '$' && next === '{')) {
      const start = i + (ch === '%' ? 1 : 2);
      const end = path.indexOf(ch === '%' ? '%' : '}', start);
      if (end === -1) return result + path.slice(i);
      result += lookup(env, path.slice(start, end)) ?? path.slice(i, end + 1);
      i = end + 1;
    } else if (ch === '$') {
      let end = i + 1;
      while (/[a-zA-Z0-9_-]/u.test(path.charAt(end))) end++;
      const name = path.slice(i + 1, end);
      result += name ? (lookup(env, name) ?? path.slice(i, end)) : '$';
      i = end;
    } else {
      result += ch;
      i++;
    }
  }
  return result;
}

export function expandPath(p: string, env: Env): string {
  return expandvars(expanduser(p, env), env);
}

export function outputName(o: string, ext: string, env: Env): string {
  const sentinel = 'ZqXwSentinelZqXwSentinelZqXwSent';
  const protectedPairs = o.replaceAll('%%', '%' + sentinel + '%').replaceAll('$$', () => '$' + sentinel + '$');
  const template = expandPath(protectedPairs, env).replaceAll(sentinel, '');
  // A single scan keeps escaped percent signs and substituted defaults from becoming fields.
  return template.replace(/%%|%\(ext\)s|%\(format_id\)\.100B|%\(\w+\|([^)]*)\)s/gu, (field, fallback: string | undefined) => {
    if (field === '%%') return '%';
    if (field === '%(ext)s') return ext;
    if (field === '%(format_id).100B') return '22';
    return fallback ?? '';
  });
}
