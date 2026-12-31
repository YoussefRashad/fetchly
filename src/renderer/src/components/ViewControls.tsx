import { views, type View } from '../model/presentation';
import { S } from '../strings';
import { Icon } from './Icon';

interface Props {
  view: View;
  setView(view: View): void;
  openInsights(): void;
  openDock(): void;
  dockDisabled: boolean;
}

export function ViewControls({ view: current, setView, openInsights, openDock, dockDisabled }: Props) {
  return (
    <>
      <div role="group" aria-label={S.view} className="view-switch">
        {views.map(view => (
          <button type="button" key={view} data-control={view} aria-pressed={current === view}
            onClick={() => setView(view)} title={S[view]}>
            <Icon name={view} size={18} />{S[view]}
          </button>
        ))}
      </div>
      <div className="preferences">
        <button type="button" data-control="insights" aria-label={S.insights.title} title={S.insights.title}
          disabled={dockDisabled} onClick={openInsights}><Icon name="chart" size={17} /></button>
        <button type="button" data-control="dock" aria-label={S.dock.enter} title={S.dock.enter}
          onClick={openDock} disabled={dockDisabled}>
          <Icon name="open" size={18} /><span>{S.dockLabel}</span>
        </button>
      </div>
    </>
  );
}
