import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { AppStatus, DockMode, Settings, Snapshot } from '../../../shared/types';
import { clockText } from '../model/settingsDraft';
import { allowedVerbs, formatSpeed } from '../format';
import { canRun, dockDelay, dockDrop, dockRows, presets, speedChange } from '../model/dock';
import { isCloseKey } from '../model/dialogFocus';
import { kindIcon } from '../model/laneView';
import { runQueueCommand } from '../queueCommand';
import { noticeText, type QueueError } from '../errors';
import { S } from '../strings';
import { Icon } from './Icon';
import { TransferScene } from './TransferScene';
import { useDialogFocus } from './useDialogFocus';
import '../dock.css';

interface Props {
  mode: Exclude<DockMode, 'full'>;
  snapshot: Snapshot;
  settings: Settings;
  schedule: AppStatus['schedule'];
  reduced: boolean;
  moving: boolean;
  saving: boolean;
  speedLocked: boolean;
  onDismissNotice(): void;
  onMode(mode: DockMode): void;
  onSpeed(kbps: number): void;
  onCommandError(problem: QueueError | null): void;
  commandError: QueueError | null;
  onDropLinks(text: string, uriList: boolean): void;
  completed: number;
  notice: string | null;
}

function capLabel(value: number) {
  if (!value) return S.dock.unlimited;
  return presets.includes(value) ? `${value / 1024} MB/s` : `${value} KB/s`;
}

function SpeedWarning({ value, cancel, confirm }: { value: number; cancel(): void; confirm(): void }) {
  const root = useRef<HTMLDivElement>(null);
  const keyDown = useDialogFocus(root, cancel, ['.fd-cap', '.fd-toggle']);
  return (
    <div className="fd-warning" ref={root} onKeyDown={keyDown} role="alertdialog"
      aria-modal="true" aria-labelledby="fd-title" aria-describedby="fd-warning-text">
      <h2 id="fd-title" tabIndex={-1}>{S.dock.change}</h2>
      <bdi>{capLabel(value)}</bdi>
      <p id="fd-warning-text">{S.dock.warning}</p>
      <div>
        <button className="fd-cancel" onClick={cancel}>{S.verbs.cancel}</button>
        <button className="fd-confirm" onClick={confirm}>{S.dock.confirm}</button>
      </div>
    </div>
  );
}

export function FetchlyDock({ mode, snapshot, settings, schedule, reduced, moving, saving, speedLocked, onMode, onSpeed,
  onDropLinks, completed, notice, onDismissNotice, commandError, onCommandError }: Props) {
  const pending = moving || saving;
  const expanded = mode === 'expanded';
  const { rows, active, speed, more } = dockRows(snapshot, allowedVerbs);
  const [rate, unit] = (formatSpeed(speed) || '0.0 MB/s').split(' ');
  const [pinned, setPinned] = useState(false);
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [problem, setProblem] = useState<'emptyDrop' | 'limit' | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [command, setCommand] = useState<string | null>(null);
  const busy = useRef(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const [seen, setSeen] = useState(completed);
  const flash = completed > seen;
  const warning = expanded && next !== null;
  const cap = settings.speedLimitKbps;
  const minute = schedule?.startMinute === undefined ? settings.startWindow?.startMinute : schedule.startMinute;
  const waiting = schedule?.startsAllowed === false && minute != null ? clockText(minute) : '';
  const text = S.dock;
  const alert = problem ? text[problem] : commandError ? noticeText(commandError) : notice;
  const label = expanded ? text.collapse : text.expand;

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setSeen(completed), 1600);
    return () => clearTimeout(timer);
  }, [flash, completed]);

  function resize(target: 'expanded' | 'compact') {
    if (target === 'compact') {
      setPinned(false);
      // Leave and re-enter before starting a new hover preview.
      setHover(false);
      if (focused) toggle.current?.focus({ preventScroll: true });
    }
    onMode(target);
  }

  const delay = dockDelay(expanded, {
    hover, pinned, focused, dragging, error: !!alert, pending: pending || !!command || warning,
  });
  const timedResize = useEffectEvent(() => resize(expanded ? 'compact' : 'expanded'));
  useEffect(() => {
    if (delay === null) return;
    const timer = setTimeout(timedResize, delay);
    return () => clearTimeout(timer);
  }, [delay]);

  const escape = useEffectEvent((event: KeyboardEvent) => {
    if (!expanded || warning || event.defaultPrevented || !isCloseKey(event)) return;
    event.preventDefault();
    resize('compact');
  });
  useEffect(() => {
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, []);

  // A completed or removed row can disappear while its action has keyboard focus.
  useLayoutEffect(() => {
    if (focused && document.activeElement === document.body && !warning) {
      toggle.current?.focus({ preventScroll: true });
    }
  }, [focused, snapshot, warning]);

  async function run(id: string, verb: 'pause' | 'resume') {
    if (pending || busy.current || !canRun(snapshot.jobs, id, verb, allowedVerbs)) return;
    busy.current = true;
    onCommandError(null);
    setCommand(id);
    setProblem(null);
    try {
      await runQueueCommand({ kind: 'job', id, jobIds: [id], verb },
        () => window.fetchly.job(id, verb), onCommandError);
    } finally {
      busy.current = false;
      setCommand(null);
    }
  }

  const open = (
    <button className="fd-open" title={text.open} aria-label={text.open} onClick={() => onMode('full')}>
      <span>{text.open}</span><Icon name="open" size={18} />
    </button>
  );

  return (
    <section className={['fd-shell', !active && 'fd-idle', dragging && 'fd-dropping', flash && 'fd-flash'].filter(Boolean).join(' ')}
      aria-label={text.enter} data-expanded={expanded} data-reduced={reduced}
      onPointerEnter={event => setHover(event.pointerType === 'mouse')}
      onPointerLeave={() => setHover(false)}
      onFocus={() => setFocused(true)}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
      onClick={event => {
        if (!expanded && !(event.target as Element).closest('button,.fd-handle')) resize('expanded');
      }}
      onDragOver={event => {
        event.preventDefault();
        if (!warning && !saving) setDragging(true);
      }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
      }}
      onDrop={event => {
        event.preventDefault();
        event.stopPropagation();
        setDragging(false);
        if (warning || saving) return;
        const data = event.dataTransfer;
        const result = dockDrop(data.files.length > 0 || data.types.includes('Files'),
          data.getData('text/uri-list'), data.getData('text/plain'));
        if (typeof result === 'string') {
          setProblem(result === 'limit' ? 'limit' : 'emptyDrop');
          return;
        }
        setProblem(null);
        onDropLinks(result.text, result.uriList);
      }}>
      <div inert={warning}>
        <div className="fd-handle" aria-hidden="true" />
        <header className="fd-head">
          <div className="fd-meter">
            <span className="fd-rate" dir="ltr"><b>{rate}</b> <small>{unit}</small></span>
            <span className="fd-count">{active ? <>{S.filters.downloading}<b>{active}</b></> : rows.length ? S.filters.paused : text.idle}</span>
          </div>
          <button className="fd-toggle" ref={toggle} aria-expanded={expanded} aria-controls="fd-controls"
            aria-label={label} title={label} aria-describedby="fd-hint" onClick={event => {
              resize(expanded ? 'compact' : 'expanded');
              if (event.detail > 0) event.currentTarget.blur();
            }}>
            <Icon name="chevronDown" size={20} />
          </button>
          {open}
        </header>
        <div className="fd-wave">
          <TransferScene view="pulse" speed={speed} reduced={reduced} modal={warning || dragging} />
        </div>
        <span className="fd-hint" id="fd-hint">{text.drop}</span>
        <div className="fd-panel" id="fd-controls" hidden={!expanded}>
          {expanded && <>
            <div className="fd-jobs">
              {!rows.length && <p>{text.empty}</p>}
              {rows.map(({ job, progress, role, verb }, index) => {
                const scope = job.kind !== 'media' || job.quality?.kind === 'audio' || progress === null ? ''
                  : role === 'video' ? text.videoStream : role === 'audio' ? text.audioStream
                    : role === 'muxed' ? text.combinedStream : S.lanes.part;
                const status = job.state === 'probing' ? S.status.starting : job.state === 'merging' ? S.status.finishing
                  : job.interrupted ? S.status.waitingForCheck : job.state === 'paused' ? S.filters.paused
                    : S.filters.downloading;
                const title = job.fileName || (job.index !== null && job.baseName) || job.title;
                const name = !title || /https?:\/\//iu.test(title) ? text.row(index + 1) : title;
                return (
                  <div key={job.id} className={job.state === 'paused' ? 'fd-job fd-paused' : 'fd-job'}>
                    <span className="fd-type"><Icon name={kindIcon(job)} size={20} /></span>
                    <div className="fd-info">
                      <div className="fd-meta">
                        <bdi title={name}>{name}</bdi>
                        <div className="fd-progress">
                          {progress !== null && <span className="fd-percent" dir="ltr">{progress}%</span>}
                          {scope && <span className="fd-scope">{scope}</span>}
                          <span className="fd-state">{status}</span>
                        </div>
                      </div>
                      <div className="fd-track" role="progressbar" aria-label={text.row(index + 1)}
                        aria-valuenow={progress ?? undefined}
                        aria-valuetext={scope ? `${scope} ${progress}%` : undefined}>
                        <div style={progress === null ? undefined : { width: progress + '%' }} />
                      </div>
                    </div>
                    {verb && <button className="fd-action" aria-label={S.verbs[verb] + ' ' + text.row(index + 1)}
                      title={S.verbs[verb]} aria-disabled={pending || !!command} aria-busy={command === job.id}
                      onClick={() => void run(job.id, verb)}>
                      <Icon name={verb === 'pause' ? 'pause' : 'play'} size={20} />
                    </button>}
                  </div>
                );
              })}
            </div>
            {schedule && (schedule.active || waiting) && (
              <div className="fd-schedule" role="status">
                {schedule.active && <span>{S.scheduler.active} <bdi>{capLabel(schedule.effectiveKbps)}</bdi></span>}
                {waiting && <span>{S.scheduler.waiting} <bdi dir="ltr">{waiting}</bdi></span>}
              </div>
            )}
            <footer className="fd-footer">
              <label className="fd-limit">
                <span>{text.capLabel}</span>
                <select className="fd-cap" aria-label={text.cap} title={text.cap} value={cap}
                  disabled={pending || speedLocked || !!command} onChange={event => {
                    const target = Number(event.target.value);
                    if (speedChange(cap, target)) setNext(target);
                  }}>
                  {!presets.includes(cap) && <option value={cap}>{capLabel(cap)}</option>}
                  {presets.map(value => <option key={value} value={value}>{capLabel(value)}</option>)}
                </select>
              </label>
              {more > 0 && <span>{text.more(more)}</span>}
              <button className="fd-pin" aria-label={text.pin} title={text.pin}
                aria-pressed={pinned} onClick={() => setPinned(!pinned)}>
                {text.pin}
                <span className="toggle-track" aria-hidden="true" />
              </button>
            </footer>
          </>}
        </div>
        <div className="fd-completion" role="status">{flash && <><Icon name="check" />{S.toast.jobDone}</>}</div>
        {alert && <div className="fd-notice" role="alert">{alert}
          {(problem || commandError || (!speedLocked && !saving)) && <button aria-label={S.toast.dismiss} onClick={() => {
            if (problem) setProblem(null);
            else if (commandError) onCommandError(null);
            else onDismissNotice();
          }}><Icon name="close" /></button>}
        </div>}
        {dragging && <div className="fd-drop"><Icon name="download" />{text.drop}</div>}
      </div>
      {warning && <SpeedWarning value={next} cancel={() => setNext(null)}
        confirm={() => {
          setNext(null);
          if (!pending && !speedLocked && speedChange(cap, next)) onSpeed(next);
        }} />}
    </section>
  );
}
