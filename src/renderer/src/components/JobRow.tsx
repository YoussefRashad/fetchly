import { FollowContext } from './followContext';
import { canFollow } from '../model/followTransfer';
import { LibraryContext, MediaContext } from './MediaDialog';
import { canPlay } from '../../../shared/playable';
import { canEdit } from '../model/mediaTools';
import { Fragment, memo, useContext, useEffect, useId, useReducer, useRef, useState, type RefObject } from 'react';
import type { Job, JobLive, JobVerb } from '../../../shared/types';
import type { QueueError } from '../errors';
import { addedText, addedTitle, allowedVerbs, etaText, qualityLabel, reasonText, sizeParts, speedText, rowStatus, statusText } from '../format';
import { isDocumentHidden } from '../frame';
import { FLASH_IDLE, flashListening, flashOverlay, flashStep, type FlashEvent, type FlashState } from '../model/flash';
import type { IconName } from '../model/icons';
import { kindIcon, laneView } from '../model/laneView';
import { laneModel } from '../model/lanes';
import { runQueueCommand } from '../queueCommand';
import { sameRowProps } from '../rows';
import { S } from '../strings';
import { nameParts, splitName } from '../model/presentation';
import { RequestDeleteContext } from './DeleteFileDialog';
import { LanguageContext, WaitingUntilContext } from './languageContext';
import { MotionContext } from './motionContext';
import { GalleryTile } from './GalleryTile';
import { Icon } from './Icon';
import { FileMenu } from './FileMenu';
import { Lanes } from './Lanes';

const ICONS = { pause: 'pause', resume: 'play', retry: 'retry' } satisfies Record<string, IconName>;

interface MenuTarget {
  anchor: HTMLButtonElement;
  point: { x: number; y: number } | null;
  job: Job;
}

/** The query of C1's reduced-motion block (Windows "Animation effects" off). */
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** One action of the flash controller: the event and the clock read when it happened. */
interface FlashAction {
  event: FlashEvent;
  now: number;
}

const flashReducer = (state: FlashState, action: FlashAction): FlashState => flashStep(state, action.event, action.now);

function prefersReducedMotion(): boolean {
  return window.matchMedia(REDUCED_MOTION).matches;
}

/**
 * The row's contents are skipped by content-visibility now (B1). Read on .job-main: the li reads true while skipped, and
 * checkVisibility() without the option reads true always. A missing ref reads as not skipped.
 */
function isSkipped(mainRef: RefObject<HTMLDivElement | null>): boolean {
  return mainRef.current?.checkVisibility({ contentVisibilityAuto: true }) === false;
}

interface Props {
  job: Job;
  thumbSrc?: string | null;
  /** The job's live entry, passed on unchanged. Read only through laneModel. */
  live: JobLive | undefined;
  /** dayStamp of the render; a new day re-renders the row so the date-added text is current. */
  today: number;
  /** A failed action: App keeps it as a value and translates it at render. */
  onError(info: QueueError): void;
}

/** The size column: the done figure stands out; the slash, size and unit stay quiet. One left-to-right run. */
function SizeCell({ job }: { job: Job }) {
  const size = sizeParts(job);
  return (
    <span className="job-size" title={size !== null && job.kind === 'media' && job.state !== 'done' ? S.size.mediaHint : undefined}>
      {size !== null && (
        <bdi dir="ltr">
          {size.done !== null && <span className="size-done">{size.done}</span>}
          {size.done !== null && size.total !== null && ' / '}
          {size.total !== null && `${size.approx ? '~' : ''}${size.total}`} {size.unit}
        </bdi>
      )}
    </span>
  );
}

function JobRowView({ job, live, onError, thumbSrc }: Props) {
  const name = job.fileName ?? (job.index !== null && job.baseName ? job.baseName : job.title);
  const [stem, suffix] = nameParts(name);
  const extension = splitName(name)[1];
  const canOpen = job.state === 'done' && job.fileName !== null;
  const view = laneView(laneModel(job, live), job);
  useContext(LanguageContext);
  const waiting = useContext(WaitingUntilContext);
  const waitLabel = waiting && job.state === 'queued' ? S.destination.waiting + ' ' + waiting : null;
  const follow = useContext(FollowContext);
  const edit = useContext(MediaContext);
  const library = useContext(LibraryContext);
  const badge = library && /^\.[a-z0-9]{2,4}$/iu.test(extension) ? extension.slice(1).toUpperCase() : '';
  const requestDelete = useContext(RequestDeleteContext);
  const { motion, reduced } = useContext(MotionContext);
  const quality = qualityLabel(job);
  const nameId = useId();
  const more = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const verbs = allowedVerbs(job);
  const primary = verbs.find(verb => verb === 'pause' || verb === 'resume' || verb === 'retry');
  // Progress ticks may replace the job object. Close only when the target or legal actions change.
  if (menu && (menu.job.id !== job.id || menu.job.state !== job.state || menu.job.interrupted !== job.interrupted ||
    menu.job.fileName !== job.fileName || menu.job.dir !== job.dir)) setMenu(null);

  const simpleProgress = (job.state === 'downloading' || job.state === 'paused') &&
    job.resumable && !job.interrupted && view.rows.length === 1 && view.rows[0]?.kind === 'bar';
  const partProgress = view.rows.length === 1 && view.rows[0]?.kind === 'bar' && view.rows[0].label === 'part';
  const hasDetails = job.state === 'failed' || job.state === 'skipped';

  // The one-shot "just done" flash (D4; plan 4.2, amendment 1 A2 to A4, amendment 2 B1). The rules live in model/flash.ts;
  // the row only wires them to React and the DOM. The clock, the visibility, the reduced-motion query and the skip are
  // read here at the moment of each event and travel in the action. No timer is used: a hidden window throttles timers.
  const [flash, dispatchFlash] = useReducer(flashReducer, FLASH_IDLE);
  const listening = flashListening(flash);
  const overlay = flashOverlay(flash);
  const prevState = useRef(job.state);
  const rowRef = useRef<HTMLLIElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLElement>(null);

  // The job's state changed while the row is mounted. A row that mounts sees no change, so it never flashes (4.2).
  useEffect(() => {
    const prev = prevState.current;
    prevState.current = job.state;
    if (!motion) {
      if (listening) dispatchFlash({ event: { type: 'motionOff' }, now: performance.now() });
      return;
    }
    if (prev === job.state) return;
    dispatchFlash({
      event: { type: 'state', prev, next: job.state, hidden: isDocumentHidden(document.visibilityState), reduced: reduced || prefersReducedMotion(), skipped: isSkipped(mainRef) },
      now: performance.now(),
    });
  }, [job.state, motion, reduced, listening]);

  // FN-1 (amendment 1): from the finish until the flash settles, every return to visible is judged against the finish.
  // One listener for the whole flash: the key does not change between held and playing. It checks once when it starts
  // (FN-2), so a return between the finish and this effect is not missed.
  useEffect(() => {
    if (!listening) return;
    const onVisibility = () =>
      dispatchFlash({
        event: { type: 'visibility', hidden: isDocumentHidden(document.visibilityState), reduced: reduced || prefersReducedMotion(), skipped: isSkipped(mainRef) },
        now: performance.now(),
      });
    document.addEventListener('visibilitychange', onVisibility);
    onVisibility();
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [listening, reduced]);

  // While the overlay is mounted: its animation ending or being cancelled, reduced motion turned on (A3 rule 3), and the
  // row becoming skipped by content-visibility (B1 point 3) each remove it. The query and the skip are read once when the
  // listeners start, so a change between the render and this effect is not missed.
  useEffect(() => {
    if (!overlay) return;
    const row = rowRef.current;
    const flashElement = overlayRef.current;
    const query = window.matchMedia(REDUCED_MOTION);
    const send = (event: FlashEvent) => dispatchFlash({ event, now: performance.now() });
    const onReduce = () => {
      if (query.matches) send({ type: 'reduce' });
    };
    const onSkip = (event: Event) => {
      if ((event as ContentVisibilityAutoStateChangeEvent).skipped) send({ type: 'skip' });
    };
    const onEnd = () => send({ type: 'animationEnd' });
    const onCancel = () => send({ type: 'animationCancel' });
    query.addEventListener('change', onReduce);
    row?.addEventListener('contentvisibilityautostatechange', onSkip);
    flashElement?.addEventListener('animationend', onEnd);
    flashElement?.addEventListener('animationcancel', onCancel);
    onReduce();
    if (isSkipped(mainRef)) send({ type: 'skip' });
    return () => {
      query.removeEventListener('change', onReduce);
      row?.removeEventListener('contentvisibilityautostatechange', onSkip);
      flashElement?.removeEventListener('animationend', onEnd);
      flashElement?.removeEventListener('animationcancel', onCancel);
    };
  }, [overlay]);

  async function act(verb: JobVerb) {
    if (verb === 'cancel' && !window.confirm(S.confirmCancel(name, job.dir))) return;
    if (verb === 'removeWithFile') return requestDelete(job);
    await runQueueCommand({ kind: 'job', id: job.id, jobIds: [job.id], verb }, () => window.fetchly.job(job.id, verb), onError);
  }

  async function open(kind: 'file' | 'folder') {
    const verb = kind === 'file' ? 'openFile' : 'openFolder';
    await runQueueCommand({ kind: 'job', id: job.id, jobIds: [job.id], verb }, () => window.fetchly[verb](job.id), onError);
  }

  return (
    <li className={`job state-${job.state}${job.groupId ? ' in-group' : ''}`} ref={rowRef} data-simple-progress={simpleProgress || undefined} data-current-part={partProgress || undefined} data-queue-id={job.id}
      onContextMenu={event => {
        if (!more.current) return;
        event.preventDefault();
        if ((event.target as Element).closest('[role="menu"]')) return;
        const point = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : null;
        setMenu({ anchor: more.current, point, job });
      }}
      onKeyDown={event => {
        if (!more.current || !(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
        event.preventDefault();
        if (!menu) setMenu({ anchor: more.current, point: null, job });
      }}
      onDoubleClick={event => {
        if (canOpen && !(event.target as Element).closest('button, [role="menu"]')) void open('file');
      }}>
      {thumbSrc !== undefined && <GalleryTile job={job} src={thumbSrc} />}
      <div className="job-main" ref={mainRef}>
        {badge ? <span aria-hidden="true" className="job-kind library-type" data-kind={badge}>{badge}</span> :
          <Icon name={kindIcon(job)} className="job-kind" />}
        <span className="job-name" title={name} tabIndex={0}>
          <bdi dir="auto" className="job-name-text" id={nameId}>
            <span className="name-stem">{stem}</span>{suffix && <bdi dir="ltr" className="name-suffix">{suffix}</bdi>}
          </bdi>
        </span>
        <span className="job-quality">{quality !== '' ? <bdi dir="ltr">{quality}</bdi> : '—'}</span>
        <SizeCell job={job} />
        <span className="job-status" title={waitLabel ?? statusText(job)} tabIndex={hasDetails ? 0 : undefined} aria-describedby={hasDetails ? nameId : undefined}>
          {waitLabel ? <span>{S.destination.waiting} <bdi dir="ltr">{waiting}</bdi></span> : job.state === 'failed' ? (
            <>
              <span className="failure-label">{S.filters.failed}</span>
              {job.reason && <bdi className="failure-reason">{reasonText(job.reason)}</bdi>}
            </>
          ) : rowStatus(job, view).map((part, i) => (
            <Fragment key={i}>
              {i > 0 && ' · '}
              <bdi>{part}</bdi>
            </Fragment>
          ))}
        </span>
        <span className="job-speed">{speedText(job) !== '' && <bdi dir="ltr">{speedText(job)}</bdi>}</span>
        <span className="job-eta">{etaText(job) !== '' && <><bdi dir="ltr">{etaText(job)}</bdi><span className="eta-caption"> {S.etaLeft}</span></>}</span>
        <span className="job-added" title={addedTitle(job.createdAt)}>
          <bdi>{addedText(job.createdAt)}</bdi>
        </span>
        <span className="job-actions">
          {library && canEdit(job) && <>
            <button type="button" className="library-video" aria-describedby={nameId}
              onClick={() => edit({ mode: 'clip', jobId: job.id })}>{S.mediaTools.local}</button>
            <button type="button" className="library-video" aria-describedby={nameId}
              onClick={() => edit({ mode: 'convert', jobId: job.id })}>{S.mediaTools.convert}</button>
          </>}
          <button type="button" className="icon-btn" data-action="openFolder" aria-describedby={nameId} onClick={() => void open('folder')} data-hint={S.actionHints.openFolder} aria-label={S.openFolder}>
            <Icon name="folder" />
          </button>
          {canOpen && (
            <button type="button" data-action="openFile" data-hint={S.actionHints.openFile} aria-describedby={nameId} onClick={() => void open('file')}>
              {S.openFile}
            </button>
          )}
          {primary && (
            <button key={primary} type="button" data-action={primary} aria-describedby={nameId} data-hint={S.actionHints[primary]}
              aria-label={S.verbs[primary]} onClick={() => void act(primary)}>
              <Icon name={ICONS[primary]} size={14} />
              <span className="transfer-label">{S.verbs[primary]}</span>
            </button>
          )}
          <button ref={more} type="button" className="icon-btn" data-action="more" aria-haspopup="menu"
            aria-expanded={!!menu} aria-label={S.moreActions} aria-describedby={nameId} aria-keyshortcuts="Shift+F10"
            data-hint={verbs.includes('cancel') ? S.actionHints.moreWithCancel : S.actionHints.more}
            onClick={event => setMenu(menu ? null : { anchor: event.currentTarget, point: null, job })}>
            <span aria-hidden="true">⋯</span>
          </button>
        </span>
      </div>
      <Lanes view={view} />
      {menu && <FileMenu anchor={menu.anchor} point={menu.point} label={S.moreActions}
        onClose={() => setMenu(null)}
        actions={[
          ...(canOpen ? [{ id: 'openFile', label: S.openFile, run: () => void open('file') }] : []),
          { id: 'openFolder', label: S.openFolder, run: () => void open('folder') },
          ...(follow && canFollow(job) ? [
            { id: 'follow', label: S.dock.follow, run: () => follow(job.id, menu.anchor, 'follow') },
          ] : []),
          ...(follow && canPlay(job) ? [
            { id: 'play', label: S.player.play, run: () => follow(job.id, menu.anchor, 'play') },
          ] : []),
          ...(canEdit(job) ? [
            { id: 'clip', label: S.mediaTools.local, run: () => edit({ mode: 'clip', jobId: job.id }) },
            { id: 'convert', label: S.mediaTools.convert, run: () => edit({ mode: 'convert', jobId: job.id }) },
          ] : []),
          ...verbs.map(verb => ({ id: verb, label: S.verbs[verb], run: () => void act(verb) })),
        ]} />}
      {overlay && <i className="job-flash" aria-hidden="true" ref={overlayRef} />}
    </li>
  );
}

/** Re-renders only when the job or its live entry changes by value, the day changes, or the handler changes. */
export const JobRow = memo(JobRowView, sameRowProps);
