import { stripFigures, type StripFigures } from '../format';
import { summaryTime, type Summary } from '../model/summary';
import type { View } from '../model/presentation';
import { TransferScene } from './TransferScene';
import { S } from '../strings';
import { Icon } from './Icon';
import '../dashboard.css';

interface Props {
  summary: Summary;
  view: View;
  reduced: boolean;
  modal: boolean;
  /** Opens the graph and the totals behind these figures. */
  insights: { disabled: boolean; open(): void };
}

const KEYS = ['speed', 'active', 'remaining', 'eta'] as const satisfies ReadonlyArray<keyof StripFigures>;

/**
 * The four figures over the list, on one line. What is seen is the figure's text ("~" before an estimate, "—" when not known);
 * a screen reader hears "about" and "not known" in their place. Not a live region: it changes up to four times a second.
 */
export function SummaryStrip({ summary, view, reduced, modal, insights }: Props) {
  const figs = stripFigures(summary);
  return (
    <section className="strip" aria-label={S.summaryTitle}>
      <div className="scene">
        <TransferScene view={view} speed={summary.speed} reduced={reduced} modal={modal} />
      </div>
      <dl>
        {KEYS.map((key) => {
          const fig = figs[key];
          return (
            <div key={key} className="strip-fig" title={S.summaryHints[key]}>
              <dt className={key === 'speed' ? 'sr-only' : undefined}>{key === 'speed' ? S.globalSpeed : S.summary[key]}</dt>
              <dd className="metric">
                {fig.value !== null ? (
                  <>
                    {fig.approx && <span className="sr-only">{S.about} </span>}
                    {key === 'eta' && summary.eta ? (
                      <>
                        <bdi dir="auto">
                          {fig.approx && <span aria-hidden="true">~</span>}
                          {summaryTime(summary.eta.seconds, S.summaryUnits)}
                        </bdi>
                        <span className="sr-only"> {S.summaryHints.eta}</span>
                      </>
                    ) : (
                      <bdi dir="ltr">
                        {fig.approx && <span aria-hidden="true">~</span>}
                        {key === 'speed' ? <>{fig.value.split(' ')[0]} <span className="speed-unit">{fig.value.split(' ')[1]}</span></> : fig.value}
                      </bdi>
                    )}
                  </>
                ) : (
                  <>
                    <span aria-hidden="true">—</span>
                    <span className="sr-only">{S.notKnown}</span>
                  </>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      <button type="button" data-control="insights" aria-label={S.insights.title} title={S.insights.title}
        disabled={insights.disabled} onClick={insights.open}><Icon name="chart" size={17} /></button>
    </section>
  );
}
