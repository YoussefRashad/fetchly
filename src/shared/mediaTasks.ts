export const MEDIA_HEIGHTS = [720, 480, 360] as const;
export type MediaHeight = typeof MEDIA_HEIGHTS[number];
export const MEDIA_KINDS = ['video', 'image'] as const;
export type PageItem = { url: string; kind: typeof MEDIA_KINDS[number]; width?: number; height?: number; variant?: string };
type TimeRange = { startMs: number; endMs: number };
export type MediaRequest = { id: string } & (
  | { action: 'find'; url: string }
  | { action: 'inspectLink'; url: string }
  | { action: 'review'; indexes: number[] }
  | { action: 'inspectLocal'; jobId: string }
  | ({ action: 'remote'; url: string } & TimeRange)
  | ({ action: 'clip'; jobId: string } & TimeRange)
  | { action: 'convert'; jobId: string; height: MediaHeight }
  | { action: 'cancel' } | { action: 'reveal' } | { action: 'forget' }
);

export type MediaFailure = 'decode' | 'capacity' | 'invalid' | 'unsupported' | 'network' | 'sourceChanged' | 'cancelled' | 'busy'
  | 'failed' | 'space' | 'folder' | 'scheduled' | 'limit';
export type MediaReply =
  | { ok: false; code: MediaFailure; unavailable?: number[] }
  | { ok: true; items: PageItem[]; truncated: boolean }
  | { ok: true; links: string[] }
  | { ok: true; durationMs: number }
  | { ok: true; fileName: string; bytes: number; sourceBytes?: number }
  | { ok: true; acknowledged: true };
