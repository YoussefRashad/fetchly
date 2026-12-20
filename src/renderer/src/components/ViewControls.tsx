import { views, type Presentation, type View } from '../model/presentation';
import { S } from '../strings';
import { Icon } from './Icon';

interface Props {
  presentation: Presentation;
  setView(view: View): void;
  toggleMotion(): void;
  toggleSound(): void;
  soundFailed: boolean;
  osReduced: boolean;
}

export function ViewControls({ presentation, setView, toggleMotion, toggleSound, soundFailed, osReduced }: Props) {
  const sound = soundFailed ? S.retrySound : S.sound;
  const motion = osReduced ? S.osMotion : S.motion;
  return (
    <>
      <div role="group" aria-label={S.view} className="view-switch">
        {views.map(view => (
          <button type="button" key={view} data-control={view} aria-pressed={presentation.view === view}
            onClick={() => setView(view)} title={S[view]}>
            <Icon name={view} size={18} />{S[view]}
          </button>
        ))}
      </div>
      <div className="preferences">
        <button type="button" data-control="motion" aria-pressed={presentation.motion && !osReduced}
          title={motion} aria-label={motion} disabled={osReduced} onClick={toggleMotion}>
          <Icon name="motion" size={19} />
        </button>
        <button type="button" data-control="sound" aria-pressed={presentation.sound}
          title={sound} aria-label={sound} onClick={toggleSound}>
          <Icon name={presentation.sound ? 'sound' : 'muted'} size={19} />
        </button>
        {soundFailed && <span role="status" className="sound-failure">{S.retrySound}</span>}
      </div>
    </>
  );
}
