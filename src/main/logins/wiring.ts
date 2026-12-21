/**
 * A5 C31: the three small pieces of A5's composition in index.ts, here so they have unit specs; index.ts calls them and
 * keeps no logic of its own for them. No Electron import.
 */
import type { Job, ProbeResult } from '../../shared/types';
import type { RunExtras } from '../engines/engine';
import type { Exe } from '../engines/media';
import { composeExtras } from '../extras';
import type { ResolverDeps } from '../fallback';
import type { probeUrl as probeUrlFn } from '../probe';
import type { CookieFiles } from './cookieFile';
import { oneShotSignIn, type OneShot } from './oneShot';

/** QueueDeps.extrasFor with A5's sign-in step (it replaces A3's noSignIn). */
export function a5Extras(store: Pick<OneShot, 'get'>, isWorkFolder?: (dir: string) => boolean): (job: Job) => RunExtras | null {
  return composeExtras(oneShotSignIn(store), isWorkFolder);
}

export interface ResolverProbeDeps {
  getWorkFolder: () => string;
  /** probeUrl, as index.ts wraps it (under tools.shared). */
  probeUrl: (...args: Parameters<typeof probeUrlFn>) => Promise<ProbeResult>;
  /** yt-dlp as it is at the moment of the call. */
  exe(): Exe;
  fetch: typeof fetch;
  cookieFiles: CookieFiles;
}

/**
 * ResolverDeps.probe: probeUrl with a 30 s limit, the headers and the signal; `acceptFinalUrl` and `signIn` only when
 * given; `cookieFiles` only with `signIn` (it always comes from here, never from the sign-in).
 */
export function resolverProbe(deps: ResolverProbeDeps): ResolverDeps['probe'] {
  return (url, headers, signal, acceptFinalUrl, signIn) =>
    deps.probeUrl(url, deps.exe(), deps.fetch, 30000, {
      getWorkFolder: deps.getWorkFolder,
      headers,
      signal,
      ...(acceptFinalUrl === undefined ? {} : { acceptFinalUrl }),
      ...(signIn === undefined ? {} : { signIn, cookieFiles: deps.cookieFiles }),
    });
}

/**
 * Sweep leftover cookies and empty work folders only after confirmed stray cleanup.
 */
export function killThenSweep(kill: () => Promise<boolean>, sweepCookies: () => void, sweepWork: () => void): () => Promise<boolean> {
  return async () => {
    const cleared = await kill();
    if (cleared) {
      sweepCookies();
      sweepWork();
    }
    return cleared;
  };
}
