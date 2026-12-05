import type { CSSProperties } from 'react';
import type { BarView, LaneView, MapView, MergeView } from '../model/laneView';
import { laneTexts } from '../rows';

interface Props {
  view: LaneView;
}

/** The fill's scale as the one custom property the style sheet reads. */
const scaleStyle = (scale: number) => ({ '--f': scale }) as CSSProperties;

/** A plain lane: a progressbar named by its label; an unknown size has no value (indeterminate). */
function Bar({ row }: { row: BarView }) {
  const texts = laneTexts(row);
  return (
    <div className={`lane lane-${row.color} tone-${row.tone} fill-${row.fill}`}>
      <span className="lane-label" aria-hidden="true">
        {texts.label}
      </span>
      <span
        className="lane-track"
        role="progressbar"
        aria-label={texts.label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={row.fill === 'unknown' ? undefined : (row.percent ?? 0)}
        aria-valuetext={texts.aria}
      >
        <i className="lane-fill" style={scaleStyle(row.scale)} />
      </span>
      <span className="lane-value metric" aria-hidden="true">
        {texts.value !== '' && <bdi dir="ltr">{texts.value}</bdi>}
      </span>
    </div>
  );
}

/** The merge lane: one or two strands and the travelling marker; an indeterminate progressbar. */
function Merge({ row }: { row: MergeView }) {
  const texts = laneTexts(row);
  return (
    <div className={`lane lane-merge lane-${row.color}`}>
      <span className="lane-label" aria-hidden="true">
        {texts.label}
      </span>
      <span className="lane-track" role="progressbar" aria-label={texts.label}>
        {row.strands === 2 ? (
          <>
            <i className="lane-fill lane-merge-v" />
            <i className="lane-fill lane-merge-a" />
          </>
        ) : (
          <i className="lane-fill" />
        )}
        <i className="lane-zip" />
      </span>
      <span className="lane-value" />
    </div>
  );
}

/** The segment map: every cell, in file order, each filled by its own share; one sheen over the map while active. */
function SegmentMap({ row, sheen }: { row: MapView; sheen: boolean }) {
  const texts = laneTexts(row);
  return (
    <div className={`lane lane-map tone-${row.tone}`}>
      <span className="lane-label" aria-hidden="true">
        <bdi>{texts.label}</bdi>
      </span>
      <span className="segs" role="img" aria-label={texts.aria}>
        {row.scales.map((scale, i) => (
          <span key={i} className="seg">
            <i style={scaleStyle(scale)} />
          </span>
        ))}
        {sheen && <i className="segs-sheen" />}
      </span>
      <span className="lane-value metric" aria-hidden="true">
        <bdi dir="ltr">{texts.value}</bdi>
      </span>
    </div>
  );
}

/** Draws a row's lanes, every form; the block is always there, so every row has the same height. Nothing in it is focusable. */
export function Lanes({ view }: Props) {
  return (
    <div className={`lanes lanes-${view.form}`}>
      {view.rows.map((row, i) =>
        row.kind === 'bar' ? (
          <Bar key={i} row={row} />
        ) : row.kind === 'merge' ? (
          <Merge key={i} row={row} />
        ) : (
          <SegmentMap key={i} row={row} sheen={view.motion === 'sheen'} />
        ),
      )}
    </div>
  );
}
