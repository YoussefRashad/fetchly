import type { Filter } from '../format';
import { RAIL_ENTRIES, countText } from '../frame';
import { S } from '../strings';
import { Icon } from './Icon';
import { LogoMark } from './LogoMark';

interface Props {
  filter: Filter;
  counts: Record<Filter, number>;
  onFilter(f: Filter): void;
  onOpenSettings(): void;
  /** True while a dialog is open: the rail can then take no focus and no click. */
  inert: boolean;
}

/**
 * The rail on the start side: the mark, the five filters with their counts, and Settings. The DOM is the same at
 * every width; below 900px the CSS shows icons and badges only. Each filter's name is its aria-label at every width,
 * and its exact count is its description.
 */
export function Rail({ filter, counts, onFilter, onOpenSettings, inert }: Props) {
  return (
    <nav className="rail" aria-label={S.railLabel} inert={inert}>
      <div className="rail-brand">
        <LogoMark />
        <span className="rail-name">{S.appName}</span>
      </div>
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
      <button type="button" className="rail-item rail-settings" aria-label={S.settings} title={S.settings} onClick={onOpenSettings}>
        <Icon name="gear" />
        <span className="rail-label">{S.settings}</span>
      </button>
    </nav>
  );
}
