import type { Job } from '../../../shared/types';
import { splitName } from '../model/presentation';
import { tileIcon } from '../model/thumbTile';
import { Thumb } from './Thumb';

interface Props {
  job: Job;
  src: string | null;
}

/** Decorative only. The row owns the full filename and actions in both layouts. */
export function GalleryTile({ job, src }: Props) {
  const icon = tileIcon(job);
  const extension = job.kind === 'file' ? splitName(job.fileName ?? '')[1].slice(1) : undefined;
  return (
    <div className="gallery-tile" data-kind={icon} aria-hidden="true">
      <Thumb src={src} icon={icon} />
      {extension && <bdi className="gallery-ext" dir="ltr">{extension}</bdi>}
    </div>
  );
}
