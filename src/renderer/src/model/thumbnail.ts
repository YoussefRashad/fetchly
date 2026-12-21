import type { Job } from '../../../shared/types';

const MAX_LENGTH = 2048;
const DEFAULT_CAP = 200;
/** A host the parser left as a dotted IPv4 address (it rewrites numeric and hex forms to this). */
const DOTTED_ADDRESS = /^\d+\.\d+\.\d+\.\d+$/u;

/**
 * The parsed href of a thumbnail URL that may be shown, or null: an https string with no surrounding white space,
 * at most 2048 characters as given, no user or password, and a parsed host that is neither an IP address nor
 * localhost or a name under .localhost.
 */
export function acceptThumbnail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (raw !== raw.trim()) return null;
  if (raw.length > MAX_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
  const host = url.hostname;
  if (host === 'localhost' || host === 'localhost.' || host.endsWith('.localhost') || host.endsWith('.localhost.')) return null;
  if (host.startsWith('[') || DOTTED_ADDRESS.test(host)) return null;
  return url.href;
}

/**
 * Stores the accepted thumbnail under `url` as the newest entry, then drops the oldest entries past `cap`
 * (200 when `cap` is not an integer >= 1). A thumbnail that is not accepted changes nothing.
 */
export function rememberThumb(map: Map<string, string>, url: string, thumb: unknown, cap = DEFAULT_CAP): void {
  const accepted = acceptThumbnail(thumb);
  if (accepted === null) return;
  const limit = Number.isInteger(cap) && cap >= 1 ? cap : DEFAULT_CAP;
  map.delete(url);
  map.set(url, accepted);
  while (map.size > limit) {
    const oldest = map.keys().next();
    if (oldest.done === true) break;
    map.delete(oldest.value);
  }
}

/** The remembered thumbnail for the job's url, or null. */
export function thumbFor(map: Map<string, string>, job: Job): string | null {
  return map.get(job.url) ?? null;
}
