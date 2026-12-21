import { stripFigures, type StripFigures } from '../format';
import type { Summary } from '../model/summary';
import { S } from '../strings';

interface Props {
  summary: Summary;
}

const KEYS = ['speed', 'active', 'remaining', 'eta'] as const satisfies ReadonlyArray<keyof StripFigures>;

/**
 * The four figures over the list. What is seen is the figure's text ("~" before an estimate, "—" when not known);
 * a screen reader hears "about" and "not known" in their place. Not a live region: it changes up to four times a second.
 */
export function SummaryStrip({ summary }: Props) {
  const figs = stripFigures(summary);
  return (
    <section className="strip" aria-label={S.summaryTitle}>
      <dl>
        {KEYS.map((key) => {
          const fig = figs[key];
          return (
            <div key={key} className="strip-fig" title={S.summaryHints[key]}>
              <dt>{S.summary[key]}</dt>
              <dd className="metric">
                {fig.value !== null ? (
                  <>
                    {fig.approx && <span className="sr-only">{S.about} </span>}
                    <bdi dir="ltr">
                      {fig.approx && <span aria-hidden="true">~</span>}
                      {fig.value}
                    </bdi>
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
    </section>
  );
}
