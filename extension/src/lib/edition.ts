/** Replaced at build time by the first Vite pass. Tests use the full development edition. */
declare const __FETCHLY_STORE__: boolean;
export const STORE_EDITION = typeof __FETCHLY_STORE__ !== 'undefined' && __FETCHLY_STORE__;

export const RESTRICTED_HOSTS = ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'googlevideo.com'] as const;

export function restrictedHost(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    const host = new URL(value).hostname.toLowerCase().replace(/\.+$/u, '');
    return RESTRICTED_HOSTS.some(
      (domain) => host === domain || host.endsWith('.' + domain),
    );
  } catch {
    return true;
  }
}
