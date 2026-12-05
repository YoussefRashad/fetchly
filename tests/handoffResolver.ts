import type { Handoff, WireCookie } from '../src/shared/protocol';
import type { ProbeHeaders } from '../src/main/probe';
import type { ProbeResult } from '../src/shared/types';

import type { Resolution } from '../src/main/fallback';
export type { Resolution };

/** Settle each resolver call by hand. Existing slot cases return a page result by default. */
export function controlledResolver(calls: ResolutionCall[]) {
  return (h: Handoff, signal: AbortSignal, getCookies: () => readonly WireCookie[] | null) => new Promise<Resolution>((finish, reject) => {
    const { url, referer, userAgent } = h;
    calls.push({ h, getCookies, url, headers: { referer, userAgent }, signal, reject, finish,
      resolve: (probe) => finish({ url, referer, probe, pass: 1 }),
    });
  });
}

export interface ResolutionCall {
  h: Handoff;
  getCookies(): readonly WireCookie[] | null;
  url: string;
  headers: ProbeHeaders;
  signal: AbortSignal;
  reject(error: unknown): void;
  resolve(probe: ProbeResult): void;
  finish(value: Resolution): void;
}
