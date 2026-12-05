import type { ProbeResult } from '../../../shared/types';
import type { FinishedEvent } from './finished';
import type { IconName } from './icons';
import { acceptThumbnail, thumbFor } from './thumbnail';

/** What a thumbnail box shows: an accepted href, or null for the tile with `icon`. */
export interface ThumbView {
  src: string | null;
  icon: IconName;
}

/** The Add sheet's box: a media probe's accepted thumbnail on the film tile; a playlist's stack, a file's file tile. */
export function probeThumb(probe: ProbeResult): ThumbView {
  if (probe.kind === 'media') return { src: acceptThumbnail(probe.thumbnail), icon: 'film' };
  if (probe.kind === 'playlist') return { src: null, icon: 'stack' };
  return { src: null, icon: 'file' };
}

/**
 * A toast's box. A playlist has no thumbnail (stack tile). A job shows the thumbnail remembered for its url, on a tile
 * whose icon repeats the non-done branches of laneView's kindIcon (kindIcon returns `check` for every done job; C6 6.4).
 */
export function eventThumb(event: FinishedEvent, thumbs: Map<string, string>): ThumbView {
  if (event.kind === 'group') return { src: null, icon: 'stack' };
  const job = event.job;
  const src = thumbFor(thumbs, job);
  if (job.kind === 'file') return { src, icon: 'file' };
  if (job.quality?.kind === 'audio') return { src, icon: 'music' };
  return { src, icon: 'film' };
}
