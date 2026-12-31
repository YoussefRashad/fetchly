import { useContext } from 'react';
import type { Snapshot } from '../../../shared/types';
import type { QueueError } from '../errors';
import type { Filter } from '../format';
import { gallerySource } from '../model/thumbTile';
import { searchItems } from '../model/queueSearch';
import { dayStamp, listItems } from '../rows';
import { S } from '../strings';
import { GalleryContext } from './galleryContext';
import { GroupRow } from './GroupRow';
import { JobRow } from './JobRow';
import { QueueFocusBoundary } from './QueueFocusBoundary';
import { ShowAllContext } from './showAllContext';

interface Props {
  snapshot: Snapshot;
  filter: Filter;
  /** The search of the list, blank for none. */
  search: string;
  onError(info: QueueError): void;
}

export function LibraryRows({ snapshot, jobs, today, onError }: Pick<Props, 'snapshot' | 'onError'> & {
  jobs: Snapshot['jobs']; today: number;
}) {
  return <ul className="jobs">{jobs.map(job => <JobRow key={job.id} job={job} today={today}
    live={snapshot.live?.[job.id]} onError={onError} />)}</ul>;
}

export function JobList(props: Props) {
  return <QueueFocusBoundary><QueueContent {...props} /></QueueFocusBoundary>;
}

function QueueContent({ snapshot, filter, search, onError }: Props) {
  const showAll = useContext(ShowAllContext);
  const thumbs = useContext(GalleryContext);
  const { jobs } = snapshot;
  if (jobs.length === 0) {
    return (
      <div className="empty">
        {/* Two static ghost lanes; nothing moves. */}
        <div className="ghost" aria-hidden="true">
          <i />
          <i />
        </div>
        <h2>{S.emptyTitle}</h2>
        <p>{S.emptyHint}</p>
      </div>
    );
  }

  // A playlist appears once, where its first item sits in the list.
  const items = searchItems(listItems(snapshot, filter), search);
  if (items.length === 0) {
    return (
      <div className="empty empty-filter">
        <p>{search ? S.mediaTools.noMatch : S.emptyFilter}</p>
        {showAll !== null && (
          <button type="button" onClick={showAll}>
            {S.showAll}
          </button>
        )}
      </div>
    );
  }
  // A new day re-renders every row once, so the date-added text is current.
  const today = dayStamp(Date.now());
  const c = S.columns;
  return (
    <>
      {/* The headings use the rows' own grid, so each one sits over its column in both directions. The status is on
          each row's second line and has no heading. */}
      <div className="jobs-head" aria-hidden="true">
        <span className="job-name">{c.name}</span>
        <span className="job-quality">{c.quality}</span>
        <span className="job-size">{c.size}</span>
        <span className="job-speed">{c.speed}</span>
        <span className="job-eta">{c.timeLeft}</span>
        <span className="job-added">{c.added}</span>
        <span className="job-actions" />
      </div>
      <ul className="jobs">
        {items.map((item) =>
          item.kind === 'job' ? (
            <JobRow
              key={`job:${item.job.id}`}
              job={item.job}
              thumbSrc={gallerySource(thumbs, item.job)}
              live={snapshot.live?.[item.job.id]}
              today={today}
              onError={onError}
            />
          ) : (
            <GroupRow
              key={`group:${item.group.id}`}
              group={item.group}
              members={item.members}
              visible={item.visible}
              gallery={thumbs !== null}
              live={snapshot.live}
              today={today}
              onError={onError}
            />
          ),
        )}
      </ul>
    </>
  );
}
