/**
 * A5 C11 to C14: the page probe's passes (frozen §5 passes table, A5 part). Pass 1 is A4's page call, unchanged. Pass 2
 * reads the page again with the hand-off's one-shot cookies, only after a pass-1 failure a sign-in may fix. A6 adds
 * pass 3 here, with the same getter pattern.
 */
import type { WireCookie } from '../../shared/protocol';
import type { ProbeResult } from '../../shared/types';
import { isAppReason, LOGIN_REQUIRED, PLAYLIST_SIGN_IN, UNREACHABLE } from '../appReason';
import type { ResolverDeps } from '../fallback';
import { ProbeError, type ProbeHeaders, type ProbeSignIn } from '../probe';

/** DR6, trigger (c): yt-dlp's own line for a 401 or 403 answer. */
const HTTP_DENIED = /\bHTTP Error 40[13]\b/u;

/** The tools of pass 2 for this pass-1 failure, or null when no trigger matches (C12 step 3). */
function trigger(e: ProbeError): ProbeSignIn['tools'] | null {
  if (e.reason === LOGIN_REQUIRED) return 'chain';
  if (e.fromFile && e.reason !== UNREACHABLE) return 'fileOnly';
  if (!e.fromFile && !isAppReason(e.reason) && HTTP_DENIED.test(e.reason)) return 'chain';
  return null;
}

/**
 * Pass 1, then pass 2 when C12 allows it. `cookies` is read at most once, and only when pass 2 is attempted; an
 * aborted signal, a failure that is not a ProbeError, a failure no trigger matches, and no cookies (null or empty) each
 * rethrow the pass-1 failure unchanged. Pass 2's own failure is rethrown unchanged; its playlist is refused with
 * ProbeError(PLAYLIST_SIGN_IN). A synchronous throw from `probe` becomes a rejection. `accept`, when given, goes to
 * both passes.
 */
export async function runPasses(
  probe: ResolverDeps['probe'],
  url: string,
  headers: ProbeHeaders,
  cookies: () => readonly WireCookie[] | null,
  signal: AbortSignal,
  accept?: (u: string) => boolean,
): Promise<{ probe: ProbeResult; pass: 1 | 2 }> {
  let first: ProbeResult;
  try {
    first = await (accept === undefined ? probe(url, headers, signal) : probe(url, headers, signal, accept));
  } catch (e) {
    if (signal.aborted) throw e;
    if (!(e instanceof ProbeError)) throw e;
    const tools = trigger(e);
    if (tools === null) throw e;
    const held = cookies();
    if (held === null || held.length === 0) throw e;
    const second = await probe(url, headers, signal, accept, { cookies: held, tools });
    if (second.kind === 'playlist') throw new ProbeError(PLAYLIST_SIGN_IN);
    return { probe: second, pass: 2 };
  }
  return { probe: first, pass: 1 };
}
