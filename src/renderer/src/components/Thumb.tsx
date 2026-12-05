import { useState } from 'react';
import type { IconName } from '../model/icons';
import { Icon } from './Icon';

interface Props {
  /** An href acceptThumbnail accepted, or null. */
  src: string | null;
  /** The kind icon of the fallback tile. */
  icon: IconName;
}

/**
 * The only place a remote image is drawn. It fills its parent, which owns the size, so the image, the tile and a failed
 * load all take the same box. Decorative: the title beside it names the item.
 */
export function Thumb({ src, icon }: Props) {
  // The src whose load failed; a new src is tried again.
  const [broken, setBroken] = useState<string | null>(null);
  if (src === null || broken === src) {
    return (
      <span className="thumb-tile">
        <Icon name={icon} size={20} />
      </span>
    );
  }
  return <img className="thumb-img" src={src} referrerPolicy="no-referrer" loading="lazy" decoding="async" alt="" onError={() => setBroken(src)} />;
}
