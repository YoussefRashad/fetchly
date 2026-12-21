import type { Job } from '../../../shared/types';
import { galleryArtwork } from '../model/presentation';
import { Thumb } from './Thumb';

interface Props {
  job: Job;
  src: string | null;
}

/** Decorative only. The row owns the full filename and actions in both layouts. */
export function GalleryTile({ job, src }: Props) {
  const { kind } = galleryArtwork(job);
  return (
    <div className="gallery-tile" data-kind={kind} aria-hidden="true">
      <Thumb src={src} icon={kind === 'archive' ? 'file' : kind} />
    </div>
  );
}
