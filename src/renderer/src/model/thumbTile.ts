import type { Job, ProbeResult } from '../../../shared/types';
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
  if (probe.kind === 'file') return { src: null, icon: 'file' };
  return probe satisfies never;
}

/** A URL may have belonged to another job. Only a standalone media job can borrow its session image. */
function jobSource(thumbs: Map<string, string>, job: Job): string | null {
  return job.kind === 'media' && job.groupId === null ? thumbFor(thumbs, job) : null;
}

/** Undefined omits the tile in Pulse. In Atlas, null draws the local file or media icon. */
export function gallerySource(thumbs: Map<string, string> | null, job: Job): string | null | undefined {
  return thumbs === null ? undefined : jobSource(thumbs, job);
}

/** Use the file type even when the row's status icon has changed to a completion check. */
export function tileIcon(job: Job): IconName {
  if (job.kind === 'file') return 'file';
  return job.quality?.kind === 'audio' ? 'music' : 'film';
}

export function eventThumb(event: FinishedEvent, thumbs: Map<string, string>): ThumbView {
  if (event.kind === 'group') return { src: null, icon: 'stack' };
  return { src: jobSource(thumbs, event.job), icon: tileIcon(event.job) };
}
