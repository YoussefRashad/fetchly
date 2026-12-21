import { useId, useRef } from 'react';
import { effectiveCap, type DailyWindow, type SpeedWindow } from '../../../shared/speedWindow';
import type { AppStatus, Settings } from '../../../shared/types';
import { clockText, minuteOfDay, windowIssue, windowSegments } from '../model/settingsDraft';
import { Icon } from './Icon';
import { S } from '../strings';

interface Props {
  settings: Settings;
  draft: Settings;
  schedule: AppStatus['schedule'];
  disabled: boolean;
  checked: boolean;
  onChange<K extends 'speedWindow' | 'startWindow'>(key: K, value: Settings[K]): void;
}

export function capLabel(value: number) {
  if (!value) return S.dock.unlimited;
  return value % 1024 === 0 ? value / 1024 + ' MB/s' : value + ' KB/s';
}

function Timeline({ value }: { value: DailyWindow }) {
  const text = S.scheduler;
  return (
    <div className="schedule-timeline">
      <div className="schedule-track" aria-hidden="true" dir="ltr">
        {windowSegments(value).map(([from, to]) => (
          <span key={from} style={{ left: from / 14.4 + '%', width: (to - from) / 14.4 + '%' }} />
        ))}
      </div>
      <div className="schedule-caption">
        {text.daily} <bdi dir="ltr">{clockText(value.startMinute)}–{clockText(value.endMinute)}</bdi>
        {value.endMinute < value.startMinute && <strong>{text.overnight}</strong>}
      </div>
    </div>
  );
}

interface FieldsProps {
  value: DailyWindow | SpeedWindow;
  disabled: boolean;
  checked: boolean;
  onTimes(patch: Partial<DailyWindow>): void;
  onLimit?(capKbps: number): void;
}

function WindowFields({ value, disabled, checked, onTimes, onLimit }: FieldsProps) {
  const id = useId();
  const issue = windowIssue(value);
  const text = S.scheduler;
  function validity(field: typeof issue) {
    const invalid = issue === field;
    return {
      'data-setting-invalid': invalid,
      'aria-invalid': invalid && checked,
      'aria-describedby': invalid && checked ? id : undefined,
    };
  }

  return (
    <>
      <div className="schedule-fields">
        {(['startMinute', 'endMinute'] as const).map(key => (
          <label key={key}>
            {key === 'startMinute' ? text.from : text.to}
            <input type="time" lang="en-GB" dir="ltr" required disabled={disabled} {...validity(key)}
              value={clockText(value[key])} onChange={event => onTimes({ [key]: minuteOfDay(event.target.value) })} />
          </label>
        ))}
        {'capKbps' in value && (
          <label>
            {text.cap}
            <input type="number" dir="ltr" required disabled={disabled} min={1} max={Number.MAX_SAFE_INTEGER}
              step={1} {...validity('capKbps')} value={Number.isFinite(value.capKbps) ? value.capKbps : ''}
              onChange={event => onLimit?.(event.target.valueAsNumber)} />
          </label>
        )}
      </div>
      {issue && checked && <small id={id} role="alert">{issue === 'capKbps' ? text.invalidCap : text.invalidTime}</small>}
      {!issue && <Timeline value={value} />}
    </>
  );
}

export function DownloadSchedule({ settings, draft, schedule, disabled, checked, onChange }: Props) {
  const text = S.scheduler;
  const id = useId();
  const speed = draft.speedWindow;
  const start = draft.startWindow;
  const base = draft.speedLimitKbps;
  // A status push can confirm a change even when both the save reply and the subsequent read were lost.
  const minute = schedule?.startMinute === undefined ? settings.startWindow?.startMinute : schedule.startMinute;
  const waiting = schedule?.startsAllowed === false && minute != null ? clockText(minute) : '';
  const showLimit = schedule?.active || !!settings.speedWindow;
  // A temporary toggle should not discard edits. Only Save persists a disabled window as null.
  const previousSpeed = useRef(speed ?? { startMinute: 540, endMinute: 1020, capKbps: 2048 });
  const previousStart = useRef(start ?? { startMinute: 1320, endMinute: 360 });
  const conflict = !!start && draft.autoResumeOnStart;
  return (
    <div className="download-schedule" role="group" aria-labelledby={id}>
      <strong id={id} data-jump="schedule" tabIndex={-1}><Icon name="clock" />{text.title}</strong>
      <small>{text.hint}</small>
      {schedule && (showLimit || waiting) && (
        <div className="schedule-live" role="status">
          {showLimit && <span>{schedule.active ? text.active : text.currentLimit} <bdi>{capLabel(schedule.effectiveKbps)}</bdi></span>}
          {waiting && <span>{text.waiting} <bdi dir="ltr">{waiting}</bdi></span>}
        </div>
      )}
      <div data-window="speed" role="group" aria-label={text.speed}>
        <label className="check">
          <input role="switch" type="checkbox" checked={!!speed} disabled={disabled} onChange={() => {
            if (speed) previousSpeed.current = speed;
            onChange('speedWindow', speed ? null : previousSpeed.current);
          }} />
          {text.speed}
        </label>
        {speed && <>
          <WindowFields value={speed} disabled={disabled} checked={checked}
            onTimes={patch => onChange('speedWindow', { ...speed, ...patch })}
            onLimit={capKbps => onChange('speedWindow', { ...speed, capKbps })} />
          {!windowIssue(speed) && Number.isSafeInteger(base) && base >= 0 && (
            <div className="schedule-caps">
              <span>{text.base} <bdi>{capLabel(base)}</bdi></span>
              <span>{text.during} <bdi>{capLabel(effectiveCap(base, speed, speed.startMinute))}</bdi></span>
            </div>
          )}
        </>}
      </div>
      <div data-window="start" role="group" aria-label={text.start}>
        <label className="check">
          <input role="switch" type="checkbox" checked={!!start} disabled={disabled || (!start && draft.autoResumeOnStart)}
            aria-describedby={draft.autoResumeOnStart ? id + '-conflict' : undefined} data-setting-invalid={conflict}
            aria-invalid={checked && conflict} onChange={() => {
              if (start) previousStart.current = start;
              onChange('startWindow', start ? null : previousStart.current);
            }} />
          {text.start}
        </label>
        {draft.autoResumeOnStart && <small id={id + '-conflict'} role={conflict ? 'alert' : undefined}>{text.conflict}</small>}
        {start && <>
          <WindowFields value={start} disabled={disabled} checked={checked}
            onTimes={patch => onChange('startWindow', { ...start, ...patch })} />
          <small>{text.startsHint}</small>
        </>}
        {settings.startWindow && !start && <small className="schedule-release" role="status">{text.release}</small>}
      </div>
    </div>
  );
}
