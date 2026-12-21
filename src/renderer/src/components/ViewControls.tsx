import { views, type Presentation, type View } from '../model/presentation';
import { S } from '../strings';
import { Icon } from './Icon';

interface Props {
  openCommands(): void;
  openInsights(): void;
  library: boolean;
  libraryDisabled: boolean;
  openLibrary(): void;
  presentation: Presentation;
  setView(view: View): void;
  toggleMotion(): void;
  toggleSound(): void;
  soundFailed: boolean;
  osReduced: boolean;
  openDock(): void;
  dockDisabled: boolean;
}

export function ViewControls({ openCommands, openInsights, library, libraryDisabled, openLibrary, presentation, setView, toggleMotion, toggleSound, soundFailed, osReduced, openDock, dockDisabled }: Props) {
  const sound = soundFailed ? S.retrySound : S.sound;
  const motion = osReduced ? S.osMotion : S.motion;
  const motionEnabled = presentation.motion && !osReduced;
  return (
    <>
      <div role="group" aria-label={S.view} className="view-switch">
        {views.map(view => (
          <button type="button" key={view} data-control={view} aria-pressed={!library && presentation.view === view}
            onClick={() => setView(view)} title={S[view]}>
            <Icon name={view} size={18} />{S[view]}
          </button>
        ))}
        <button type="button" data-control="library" aria-pressed={library} disabled={libraryDisabled}
          title={S.mediaTools.library} onClick={openLibrary}>
          <Icon name="stack" size={18} />{S.mediaTools.library}
        </button>
      </div>
      <div className="preferences">
        <button type="button" data-control="commands" aria-label={S.commands.title}
          title={S.commands.title + (library ? ' (Ctrl+Shift+K)' : ' (Ctrl+K)')}
          aria-keyshortcuts={library ? 'Control+Shift+K' : 'Control+K Control+Shift+K'}
          disabled={dockDisabled} onClick={openCommands}>
          <Icon name="search" size={18} /><kbd dir="ltr" aria-hidden="true">{library ? 'Ctrl+Shift+K' : 'Ctrl+K'}</kbd>
        </button>
        <button type="button" data-control="insights" aria-label={S.insights.title} title={S.insights.title}
          disabled={dockDisabled} onClick={openInsights}><Icon name="chart" size={17} /></button>
        <button type="button" data-control="dock" aria-label={S.dock.enter} title={S.dock.enter}
          onClick={openDock} disabled={dockDisabled}>
          <Icon name="open" size={18} /><span>{S.dockLabel}</span>
        </button>
        <button type="button" data-control="motion" aria-pressed={motionEnabled}
          title={motion} aria-label={motionEnabled ? S.motionOn : S.motionOff} aria-description={osReduced ? motion : undefined} disabled={osReduced} onClick={toggleMotion}>
          <Icon name={motionEnabled ? 'motion' : 'motionOff'} size={18} />
          <span>{S.motionLabel}</span><i aria-hidden="true" className="toggle-track" />
        </button>
        <button type="button" data-control="sound" aria-pressed={presentation.sound}
          title={sound} aria-label={soundFailed ? S.soundOff + '. ' + sound : presentation.sound ? S.soundOn : S.soundOff} onClick={toggleSound}>
          <Icon name={presentation.sound ? 'sound' : 'muted'} size={18} />
          <span>{S.soundLabel}</span><i aria-hidden="true" className="toggle-track" />
        </button>
        {soundFailed && <span role="status" className="sound-failure">{S.retrySound}</span>}
      </div>
    </>
  );
}
