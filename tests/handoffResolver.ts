import type { Handoff } from '../src/shared/protocol';
import type { ProbeHeaders } from '../src/main/probe';
import type { ProbeResult } from '../src/shared/types';

export type Resolution = { url: string; referer: string | null; probe: ProbeResult };

/** Settle each resolver call by hand. Existing slot cases return a page result by default. */
export function controlledResolver(calls: ResolutionCall[]) {
  return (h: Handoff, signal: AbortSignal) => new Promise<Resolution>((finish, reject) => {
    const { url, referer, userAgent } = h;
    calls.push({ h, url, headers: { referer, userAgent }, signal, reject, finish,
      resolve: (probe) => finish({ url, referer, probe }),
    });
  });
}

export interface ResolutionCall {
  h: Handoff;
  url: string;
  headers: ProbeHeaders;
  signal: AbortSignal;
  reject(error: unknown): void;
  resolve(probe: ProbeResult): void;
  finish(value: Resolution): void;
}
