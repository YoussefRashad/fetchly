import type { ReactNode } from 'react';
import type { Filter } from '../format';
import { RAIL_ENTRIES, countText } from '../frame';
import { S } from '../strings';
import { Icon } from './Icon';
import { LogoMark } from './LogoMark';

interface FilterProps {
  /** Shown beside the heading: an action for what the filter lists. */
  children?: ReactNode;
  filter: Filter;
  counts: Record<Filter, number>;
  onFilter(f: Filter): void;
}

interface Props {
  children: ReactNode;
  onOpenSettings(): void;
  settingsDisabled?: boolean;
  updateAvailable?: boolean;
  /** True while a dialog is open: the rail can then take no focus and no click. */
  inert: boolean;
}

/**
 * Keep navigation outside the scrollable queue and the filter order after the link field.
 */
export function Rail({ children, onOpenSettings, inert, settingsDisabled, updateAvailable }: Props) {
  return (
    <nav className="rail" aria-label={S.railLabel} inert={inert}>
      <div className="rail-brand">
        <LogoMark size={32} />
        <span className="rail-name">{S.appName}</span>
      </div>
      {children}
      <button type="button" className="rail-item rail-settings" disabled={settingsDisabled} aria-label={S.settings} aria-description={updateAvailable ? S.updates.badge : undefined} title={updateAvailable ? S.updates.badge : S.settings} data-update={updateAvailable || undefined} onClick={onOpenSettings}>
        <Icon name="gear" size={19} /><span>{S.settings}</span>
      </button>
    </nav>
  );
}

export function QueueFilters({ children, filter, counts, onFilter }: FilterProps) {
  return (
    <div className="queue-heading">
      <h1 tabIndex={-1}>{S.downloads}</h1>
      {children}
      <div className="rail-filters" role="group" aria-label={S.filterGroup}>
        {RAIL_ENTRIES.map(({ filter: f, icon }) => {
          const n = counts[f];
          return (
            <button
              key={f}
              type="button"
              className="rail-item"
              data-filter={f}
              aria-pressed={f === filter}
              aria-label={S.filters[f]}
              title={f === 'downloading' ? S.downloadingFilterHint : S.filters[f]}
              aria-describedby={`rail-count-${f}`}
              onClick={() => onFilter(f)}
            >
              <Icon name={icon} />
              <span className="rail-label">{S.filters[f]}</span>
              <span className="rail-count metric" aria-hidden="true">
                <bdi dir="ltr">{countText(n)}</bdi>
              </span>
              <span className="sr-only" id={`rail-count-${f}`}>
                {S.railCount(n)}{f === 'downloading' && ` · ${S.downloadingFilterHint}`}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
