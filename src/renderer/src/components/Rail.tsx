import type { ReactNode } from 'react';
import type { Filter } from '../format';
import { RAIL_ENTRIES, countText } from '../frame';
import { S } from '../strings';
import { Icon } from './Icon';
import { LogoMark } from './LogoMark';

interface FilterProps {
  filter: Filter;
  counts: Record<Filter, number>;
  onFilter(f: Filter): void;
}

interface Props {
  children: ReactNode;
  onOpenSettings(): void;
  /** True while a dialog is open: the rail can then take no focus and no click. */
  inert: boolean;
}

/**
 * Keep navigation outside the scrollable queue and the filter order after the link field.
 */
export function Rail({ children, onOpenSettings, inert }: Props) {
  return (
    <nav className="rail" aria-label={S.railLabel} inert={inert}>
      <div className="rail-brand">
        <LogoMark size={32} />
        <span className="rail-name">{S.appName}</span>
      </div>
      {children}
      <button type="button" className="rail-item rail-settings" aria-label={S.settings} title={S.settings} onClick={onOpenSettings}>
        <Icon name="gear" size={20} />
      </button>
    </nav>
  );
}

export function QueueFilters({ filter, counts, onFilter }: FilterProps) {
  return (
    <div className="queue-heading">
      <h1>{S.downloads}</h1>
      <div className="rail-filters" role="group" aria-label={S.filterGroup}>
        {RAIL_ENTRIES.map(({ filter: f, icon }) => {
          const n = counts[f];
          return (
            <button
              key={f}
              type="button"
              className="rail-item"
              aria-pressed={f === filter}
              aria-label={S.filters[f]}
              title={S.filters[f]}
              aria-describedby={`rail-count-${f}`}
              onClick={() => onFilter(f)}
            >
              <Icon name={icon} />
              <span className="rail-label">{S.filters[f]}</span>
              <span className="rail-count metric" aria-hidden="true">
                <bdi dir="ltr">{countText(n)}</bdi>
              </span>
              <span className="sr-only" id={`rail-count-${f}`}>
                {S.railCount(n)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
