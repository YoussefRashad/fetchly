import { useContext, useState, type ReactNode } from 'react';
import type { Snapshot } from '../../../shared/types';
import type { QueueError } from '../errors';
import type { Filter } from '../format';
import { gallerySource } from '../model/thumbTile';
import { searchItems } from '../model/queueSearch';
import { limitItems, queueSections, SECTIONS } from '../model/queueSections';
import { dayStamp, listItems, type ListItem } from '../rows';
import { S } from '../strings';
import { GalleryContext } from './galleryContext';
import { GroupRow } from './GroupRow';
import { JobRow } from './JobRow';
import { QueueFocusBoundary } from './QueueFocusBoundary';
import { ShowAllContext } from './showAllContext';
import '../jobList.css';

const DIALOG = '[role=dialog], [role=alertdialog]';

interface Props {
  snapshot: Snapshot;
  filter: Filter;
  /** The search of the list, blank for none. */
  search: string;
  /** The downloads and playlists that were last asked for. A limit never hides them. */
  shown: readonly string[];
  /** The focus went to another part of the window. */
  onLeave(): void;
  /** All failed downloads, playlist items included, as the Failed filter counts them. */
  failed: number;
  onShowFailed(): void;
  onConnect(): void;
  onError(info: QueueError): void;
}

export function JobList(props: Props) {
  return <QueueFocusBoundary><QueueContent {...props} /></QueueFocusBoundary>;
}

function QueueContent({ snapshot, filter, search, shown, onLeave, failed, onShowFailed, onConnect, onError }: Props) {
  const [focused, setFocused] = useState<string | null>(null);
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
        <button type="button" data-action="connect" onClick={onConnect}>{S.list.connect}</button>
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
  const matching = filter !== 'all' || search !== '';
  const row = (item: ListItem) => item.kind === 'job' ? (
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
      scope={matching ? filter + '\n' + search : ''}
      gallery={thumbs !== null}
      live={snapshot.live}
      today={today}
      onError={onError}
    />
  );
  // One list with keyed headings, so a row that moves to another section keeps its element, its focus and its flash.
  // A status filter is one section already.
  const list: ReactNode[] = [];
  if (filter !== 'all') list.push(...items.map(row));
  else {
    const sections = queueSections(items);
    for (const name of SECTIONS) {
      const all = sections[name];
      if (all.length === 0) continue;
      const some = name === 'attention' && !matching ? limitItems(all, new Set(focused === null ? shown : [...shown, focused])) : all;
      // Cards flow in one grid. A heading would leave most of a row empty.
      if (thumbs === null) list.push(<li key={`section:${name}`} className="list-heading" data-section={name}><h2>{S.list[name]}</h2></li>);
      list.push(...some.map(row));
      if (some.length < all.length) list.push(
        <li key="failed" className="list-more"><button type="button" data-action="showFailed" onClick={onShowFailed}>{S.list.allFailed(failed)}</button></li>);
    }
  }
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
      <ul className="jobs" onFocus={event => {
        // A row that gets the focus stays, even when it later moves past the limit.
        const top = event.target.closest('.jobs > li');
        setFocused(top instanceof HTMLElement ? top.dataset.queueId ?? null : null);
      }} onBlur={event => {
        // Not for a dialog, which gives the focus back, nor when the whole window loses it.
        const list = event.currentTarget;
        const to = event.relatedTarget;
        const leave = () => {
          setFocused(null);
          onLeave();
        };
        if (to) {
          if (!list.contains(to) && !to.closest(DIALOG)) leave();
          return;
        }
        // A press on an empty place gives the focus to nothing. See first that no row or dialog takes it.
        requestAnimationFrame(() => {
          if (list.isConnected && document.hasFocus() && document.activeElement === document.body &&
            !list.closest('[inert]') && !document.querySelector(DIALOG)) leave();
        });
      }}>{list}</ul>
    </>
  );
}
