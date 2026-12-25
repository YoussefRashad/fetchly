import { Fragment, useContext, useId, useState, type CSSProperties } from 'react';
import type { Group, GroupVerb, Job, JobLive } from '../../../shared/types';
import type { QueueError } from '../errors';
import { addedText, addedTitle, formatSpeed, groupView } from '../format';
import { runQueueCommand } from '../queueCommand';
import { groupImpact } from '../model/queueInteraction';
import { groupStatusParts } from '../rows';
import { S } from '../strings';
import { Icon } from './Icon';
import { GroupCancelContext } from './groupCancelContext';
import { JobRow } from './JobRow';

interface Props {
  group: Group;
  /** every job of the group, for the head */
  members: Job[];
  /** the members that pass the current filter */
  visible: Job[];
  /** Playlist members use only local type tiles. */
  gallery: boolean;
  /** The snapshot's live map, passed on unchanged; a member's entry is live?.[job.id]. */
  live: Record<string, JobLive> | undefined;
  today: number;
  onError(info: QueueError): void;
}

export function GroupRow({ group, members, visible, gallery, live, today, onError }: Props) {
  const [open, setOpen] = useState(true);
  const id = useId();
  const nameId = `${id}-name`;
  const scopeId = `${id}-scope`;
  const resumeId = `${id}-resume`;
  const description = `${nameId} ${scopeId}`;
  const cancelGroup = useContext(GroupCancelContext);
  const view = groupView(members);
  const impact = groupImpact(members, visible, open);
  const speed = formatSpeed(view.speed);

  async function act(verb: GroupVerb) {
    if (verb === 'cancel' && !window.confirm(S.confirmCancelGroup(group.title, impact))) return;
    await runQueueCommand(
      { kind: 'group', id: group.id, verb, jobIds: members.map((job) => job.id) },
      () => verb === 'cancel' ? cancelGroup(group.id) : window.fetchly.group(group.id, verb),
      onError,
    );
  }

  return (
    <li className="group" data-queue-id={group.id} data-open={open ? '' : undefined}>
      {/* The head sticks to the top of the list while its members scroll under it; its lane stays in view with it. */}
      <div className="group-head">
        <button
          type="button"
          className="twisty"
          data-action="toggle"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-label={group.title}
          aria-describedby={scopeId}
        >
          {open ? <Icon name="chevronDown" /> : <Icon name="chevronEnd" />}
        </button>
        <span className="job-name" title={group.title}>
          <bdi dir="auto" className="job-name-text" id={nameId}>
            {group.title}
          </bdi>
        </span>
        <span className="job-quality">
          <bdi dir="ltr">{S.items(view.done, view.total)}</bdi>
        </span>
        <span className="job-status">
          {groupStatusParts(view).map((part, i) => (
            <Fragment key={i}>
              {i > 0 && ' · '}
              <bdi>{part}</bdi>
            </Fragment>
          ))}
        </span>
        <span className="job-speed">{speed !== '' && <bdi dir="ltr">{speed}</bdi>}</span>
        <span className="job-added" title={addedTitle(group.createdAt)}>
          <bdi>{addedText(group.createdAt)}</bdi>
        </span>
        <span className="job-actions">
          {view.canPause && (
            <button
              type="button"
              className="icon-btn"
              data-action="pause"
              onClick={() => void act('pause')}
              title={S.groupVerbs.pause}
              aria-label={S.groupVerbs.pause}
              aria-describedby={description}
            >
              <Icon name="pause" />
            </button>
          )}
          {view.canResume && (
            <button
              type="button"
              className="icon-btn"
              data-action="resume"
              disabled={impact.eligible === 0}
              onClick={() => void act('resume')}
              title={S.groupVerbs.resume}
              aria-label={S.groupVerbs.resume}
              aria-describedby={`${description} ${resumeId}`}
            >
              <Icon name="play" />
            </button>
          )}
          {view.canRetry && (
            <button
              type="button"
              className="icon-btn"
              data-action="retry"
              onClick={() => void act('retry')}
              title={S.groupVerbs.retry}
              aria-label={S.groupVerbs.retry}
              aria-describedby={description}
            >
              <Icon name="retry" />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            data-action="cancel"
            disabled={impact.interrupted > 0}
            onClick={() => void act('cancel')}
            title={impact.interrupted > 0 ? S.status.waitingForCheck : view.unfinished ? S.groupVerbs.cancel : S.verbs.remove}
            aria-label={view.unfinished ? S.groupVerbs.cancel : S.verbs.remove}
            aria-describedby={impact.interrupted > 0 ? `${description} ${resumeId}` : description}
          >
            <Icon name="close" />
          </button>
        </span>
        <div
          className="group-lane"
          role="progressbar"
          aria-label={S.group.progress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={view.percent}
          aria-valuetext={S.group.progressText(view.done, view.total)}
        >
          <i className="lane-fill" style={{ '--f': view.percent / 100 } as CSSProperties} />
        </div>
      </div>
      <div className="group-scope">
        <span id={scopeId}>{S.groupScope(impact)}</span>
        {view.canResume && <span id={resumeId}>{S.resumeScope(impact)}</span>}
      </div>
      {open && (
        <ul className="group-members" id={id}>
          {visible.map((job) => (
            <JobRow
              key={`job:${job.id}`}
              job={job}
              thumbSrc={gallery ? null : undefined}
              live={live?.[job.id]}
              today={today}
              onError={onError}
            />
          ))}
        </ul>
      )}
    </li>
  );
}
