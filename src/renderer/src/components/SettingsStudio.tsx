import { useLayoutEffect } from 'react';
import { cues } from '../model/sound';
import { choices, defaults, type Studio } from '../model/studio';
import { S } from '../strings';
import type { StudioControls } from '../useSound';
import { Icon } from './Icon';
import { TransferScene } from './TransferScene';
import '../studio.css';

interface Props {
  controls: StudioControls;
  value: Studio;
  disabled: boolean;
  onChange(value: Studio): void;
}

export function SettingsStudio({ controls, value, disabled, onChange }: Props) {
  const t = S.studio;
  const { preview, endPreview } = controls;
  useLayoutEffect(() => preview(value), [preview, value]);
  useLayoutEffect(() => endPreview, [endPreview, value.pack, disabled]);

  function group(field: keyof Studio) {
    return (
      <div className="studio-group" role="group" aria-label={t[field]}>
        <span>{t[field]}</span>
        <div className="studio-choices">
          {choices[field].map(option => (
            <button key={option} type="button" data-studio-option={option} disabled={disabled}
              aria-pressed={option === value[field]} onClick={() => onChange({ ...value, [field]: option })}>
              {field === 'accent' && <i aria-hidden="true" />}
              {t[option]}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="studio">
      <div className="studio-heading">
        <strong>{t.title}</strong>
        <button type="button" data-studio-reset="" disabled={disabled} onClick={() => onChange(defaults)}>
          <Icon name="retry" />{t.reset}
        </button>
      </div>
      <div className="studio-sample" aria-hidden="true">
        <TransferScene view="pulse" speed={2 * 1024 ** 2} reduced modal />
      </div>
      {group('accent')}
      {group('background')}
      {group('scene')}
      <div className="studio-sounds">
        {group('pack')}
        <button type="button" data-studio-sound="" aria-pressed={controls.enabled} disabled={disabled}
          onClick={controls.toggle}>
          <Icon name={controls.enabled ? 'sound' : 'muted'} />{t.session}
        </button>
        <small>{t.hint}</small>
        {controls.failed && <small role="alert">{S.retrySound}</small>}
        <div className="studio-group" role="group" aria-label={t.preview}>
          <span>{t.preview}</span>
          <div className="studio-choices">
            {cues.map(cue => (
              <button key={cue} type="button" data-studio-cue={cue} disabled={disabled || !controls.enabled}
                onClick={() => controls.play(cue, value.pack)}>
                <Icon name="play" size={14} />{t[cue]}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
