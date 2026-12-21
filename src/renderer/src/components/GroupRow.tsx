import { Fragment, useContext, useId, useState, type CSSProperties } from 'react';
import type { ErrorInfo, Group, GroupVerb, Job, JobLive } from '../../../shared/types';
import { addedText, addedTitle, formatSpeed, groupView } from '../format';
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
  /** The snapshot's live map, passed on unchanged; a member's entry is live?.[job.id]. */
  live: Record<string, JobLive> | undefined;
  today: number;
  onError(info: ErrorInfo): void;
}

export function GroupRow({ group, members, visible, live, today, onError }: Props) {
  const [open, setOpen] = useState(true);
  const id = useId();
  const cancelGroup = useContext(GroupCancelContext);
  const view = groupView(members);
  const speed = formatSpeed(view.speed);

  async function act(verb: GroupVerb) {
    if (verb === 'cancel' && !window.confirm(S.confirmCancelGroup(group.title))) return;
    const res = verb === 'cancel' ? await cancelGroup(group.id) : await window.fetchly.group(group.id, verb);
    if (!res.ok) onError(res);
  }

  return (
    <li className="group" data-open={open ? '' : undefined}>
      {/* The head sticks to the top of the list while its members scroll under it; its lane stays in view with it. */}
      <div className="group-head">
        <button type="button" className="twisty" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={open ? id : undefined} aria-label={group.title}>
          {open ? <Icon name="chevronDown" /> : <Icon name="chevronEnd" />}
        </button>
        <span className="job-name" title={group.title}>
          <bdi dir="auto" className="job-name-text">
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
            <button type="button" className="icon-btn" onClick={() => void act('pause')} title={S.groupVerbs.pause} aria-label={S.groupVerbs.pause}>
              <Icon name="pause" />
            </button>
          )}
          {view.canResume && (
            <button type="button" className="icon-btn" onClick={() => void act('resume')} title={S.groupVerbs.resume} aria-label={S.groupVerbs.resume}>
              <Icon name="play" />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={() => void act('cancel')}
            title={view.unfinished ? S.groupVerbs.cancel : S.verbs.remove}
            aria-label={view.unfinished ? S.groupVerbs.cancel : S.verbs.remove}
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
      {open && (
        <ul className="group-members" id={id}>
          {visible.map((job) => (
            <JobRow key={job.id} job={job} live={live?.[job.id]} today={today} onError={onError} />
          ))}
        </ul>
      )}
    </li>
  );
}
