import { Fragment, memo, useContext, useId, useState, type CSSProperties } from 'react';
import type { GroupVerb } from '../../../shared/types';
import { addedText, addedTitle, formatSpeed, groupView } from '../format';
import { runQueueCommand } from '../queueCommand';
import { groupImpact } from '../model/queueInteraction';
import { groupStatusParts, sameGroupProps, type GroupProps } from '../rows';
import { S } from '../strings';
import { Icon } from './Icon';
import { GroupCancelContext } from './groupCancelContext';
import { FileMenu } from './FileMenu';
import { JobRow } from './JobRow';
import { LanguageContext } from './languageContext';

function GroupRowView({ group, members, visible, scope, gallery, live, today, onError }: GroupProps) {
  const matching = scope !== '';
  // Closed in the whole list and open among matches. Closing it holds for that filter and search only, so that it never
  // hides what another one finds.
  const [openInList, setOpenInList] = useState(false);
  const [closedIn, setClosedIn] = useState('');
  const open = matching ? closedIn !== scope : openInList;
  const toggle = () => matching ? setClosedIn(open ? scope : '') : setOpenInList(!open);
  const [menu, setMenu] = useState<HTMLButtonElement | null>(null);
  useContext(LanguageContext);
  const id = useId();
  const nameId = `${id}-name`;
  const scopeId = `${id}-scope`;
  const cancelGroup = useContext(GroupCancelContext);
  const view = groupView(members);
  const impact = groupImpact(members, visible, open);
  const speed = formatSpeed(view.speed);
  // Commands reach the whole playlist. Say so when a filter hides some of it, and when a safety check holds an item back.
  const waits = impact.interrupted > 0;
  const description = matching || waits ? `${nameId} ${scopeId}` : nameId;
  // The menu offers what the playlist can do now. When that changes, it closes instead of changing under the pointer.
  const offers = [view.canPause, view.canResume, view.canRetry, view.unfinished, impact.eligible > 0, impact.interrupted > 0].join();
  const [offered, setOffered] = useState(offers);
  if (offered !== offers) {
    setOffered(offers);
    setMenu(null);
  }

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
          onClick={toggle}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-label={group.title}
          aria-describedby={matching || waits ? scopeId : undefined}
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
        {!view.unfinished && <span className="job-added" title={addedTitle(group.createdAt)}>
          <bdi>{addedText(group.createdAt)}</bdi>
        </span>}
        <span className="job-actions">
          <button type="button" data-action="show" aria-expanded={open} aria-controls={open ? id : undefined}
            aria-describedby={nameId} onClick={toggle}>
            <Icon name={open ? 'chevronDown' : 'chevronEnd'} size={14} />
            <span className="transfer-label">{open ? S.list.hide : S.list.show}</span>
          </button>
          <button type="button" className="icon-btn" data-action="more" aria-haspopup="menu" aria-expanded={menu !== null}
            aria-label={S.moreActions} aria-describedby={description} onClick={event => setMenu(menu ? null : event.currentTarget)}>
            <span aria-hidden="true">⋯</span>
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
      {(matching || waits) && <div className="group-scope" id={scopeId}>
        {matching && <span>{S.groupScope(impact)}</span>}
        {waits && <span>{S.resumeScope(impact)}</span>}
      </div>}
      {menu && <FileMenu anchor={menu} point={null} label={S.moreActions} onClose={() => setMenu(null)} actions={[
        ...(view.canPause ? [{ id: 'pause', label: S.groupVerbs.pause, run: () => void act('pause') }] : []),
        ...(view.canResume ? [{ id: 'resume', label: S.groupVerbs.resume, run: () => void act('resume'),
          ...(impact.eligible === 0 && { blocked: S.resumeScope(impact) }) }] : []),
        ...(view.canRetry ? [{ id: 'retry', label: S.groupVerbs.retry, run: () => void act('retry') }] : []),
        { id: 'cancel', label: view.unfinished ? S.groupVerbs.cancel : S.verbs.remove, run: () => void act('cancel'),
          ...(impact.interrupted > 0 && { blocked: S.status.waitingForCheck }) },
      ]} />}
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

/** Renders again only when the group, one of its members or a live entry changes by value. */
export const GroupRow = memo(GroupRowView, sameGroupProps);
