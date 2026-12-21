import type { MediaHeight } from '../shared/mediaTasks';
import type { publicGet } from './publicHttp';

export type MediaExportRequest =
  | { kind: 'convert'; path: string; height: MediaHeight }
  | { kind: 'clip'; path: string; startMs: number; endMs: number }
  | { kind: 'remote'; url: string; dir: string; startMs: number; endMs: number };

export interface MediaRuntime {
  ffmpeg: string;
  signal: AbortSignal;
  rateKbps?: () => number;
  /** Compare the source observed during inspection to the one used for export. Main process only. */
  identify?: (identity: string) => void;
  onProgress?: (percent: number) => void;
  reservesPath?: (path: string) => boolean;
  sourceValid?: () => boolean;
  /** A trusted test transport may substitute a synthetic origin. Never supplied by IPC. */
  publicGet?: typeof publicGet;
}

type Failure = 'decode' | 'unsupported' | 'invalid' | 'network' | 'cancelled' | 'failed' | 'space' | 'sourceChanged';

export class MediaExportError extends Error {
  constructor(readonly code: Failure) {
    super(code);
  }
}

export function checkSource(rt: MediaRuntime): void {
  if (rt.signal.aborted) throw new MediaExportError('cancelled');
  if (rt.sourceValid && !rt.sourceValid()) throw new MediaExportError('sourceChanged');
}

export const MAX_INPUT = 2 * 1024 ** 3;
export const MAX_OUTPUT = 512 * 1024 ** 2;
