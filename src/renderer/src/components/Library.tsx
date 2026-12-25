import { useContext, useEffect, useRef, useState } from 'react';
import type { Snapshot } from '../../../shared/types';
import { isCommandKey } from '../model/commandPalette';
import { RAIL_ENTRIES } from '../frame';
import { allowedVerbs, filterCounts, formatSpeed, matchesFilter, type Filter } from '../format';
import { canEdit, libraryJobs } from '../model/mediaTools';
import { runQueueCommand } from '../queueCommand';
import type { QueueError } from '../errors';
import { dayStamp } from '../rows';
import { S } from '../strings';
import { Icon } from './Icon';
import { TransferScene } from './TransferScene';
import { LibraryContext, MediaContext } from './MediaDialog';
import { LibraryRows } from './JobList';
import { QueueFocusBoundary } from './QueueFocusBoundary';
import { RetryFailed } from './RetryFailed';

interface Props {
  snapshot: Snapshot;
  filter: Filter;
  onFilter(f: Filter): void;
  onError(e: QueueError): void;
  add(): void;
  resume: boolean;
  draft: string;
  speed: number;
  reduced: boolean;
  modal: boolean;
}

export function Library({ snapshot, filter, onFilter, onError, add, resume, draft, speed, reduced, modal }: Props) {
  const open = useContext(MediaContext);
  const t = S.mediaTools;
  const [search, setSearch] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);
  const jobs = libraryJobs(snapshot.jobs, search);
  const counts = filterCounts(jobs);
  const visible = jobs.filter(j => matchesFilter(j, filter));
  const firstVideo = snapshot.jobs.find(canEdit);
  const today = dayStamp(Date.now());
  const verb = snapshot.jobs.some(j => allowedVerbs(j).includes('pause')) ? 'pause' : 'resume';
  const targets = snapshot.jobs.filter(j => allowedVerbs(j).includes(verb));
  async function changeAll() {
    if (sending) return;
    setSending(true);
    try {
      // Releasing an active slot can start the next waiting job immediately.
      // Leave resume order intact and pause the waiting rows first.
      if (verb === 'pause') targets.sort((a, b) => Number(b.state === 'queued') - Number(a.state === 'queued'));
      for (const { id } of targets) {
        await runQueueCommand({ kind: 'job', id, jobIds: [id], verb }, () => window.fetchly.job(id, verb), onError);
      }
    } finally { setSending(false); }
  }
  useEffect(() => {
    if (modal) return;
    function key(e: KeyboardEvent) {
      if (!e.shiftKey && isCommandKey(e, false)) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    }
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [modal]);

  return <div className="library">
    <aside aria-label={t.library}>
      <nav aria-label={S.filterGroup}>
        {RAIL_ENTRIES.map(({ filter: f, icon }) => <button type="button" key={f}
          aria-pressed={filter === f} onClick={() => onFilter(f)}>
          <Icon name={icon} size={16} />{f === 'all' ? t.all : S.filters[f]}<b>{counts[f]}</b>
        </button>)}
      </nav>
      <strong>{t.tools}</strong>
      <button type="button" data-tool="remote" onClick={() => open({ mode: 'remote', url: draft })}>
        <Icon name="film" size={17} />{t.remote}</button>
      <button type="button" data-tool="convert" onClick={() => open({ mode: 'convert', jobId: firstVideo?.id ?? '' })}>
        <Icon name="retry" size={17} />{t.convert}</button>
      <button type="button" data-tool="find" onClick={() => open({ mode: 'find', url: draft })}>
        <Icon name="atlas" size={17} />{t.find}</button>
      <div className="library-speed">{S.globalSpeed}<strong dir="ltr">{formatSpeed(speed)}</strong>
        <div><TransferScene speed={speed} view="pulse" modal={modal} reduced={reduced} /></div>
      </div>
    </aside>
    <section className="library-main">
      <header>
        <label><input ref={input} dir={search ? 'auto' : undefined} type="search" aria-label={t.search} placeholder={t.search} value={search}
          aria-keyshortcuts="Control+k" onChange={e => setSearch(e.target.value)} /><kbd>Ctrl K</kbd></label>
        <button type="button" className="primary" data-tool="batch" onClick={add}>
          <Icon name="plus" size={16} />{resume ? t.resume : t.add}</button>
      </header>
      <div className="library-heading">
        <h1 tabIndex={-1}>{filter === 'all' ? t.all : S.filters[filter]}</h1>
        {!search && filter === 'all' && targets.length > 0 &&
          <button type="button" disabled={sending} onClick={() => void changeAll()}>
            <Icon name={verb === 'pause' ? 'pause' : 'play'} size={15} />{S.groupVerbs[verb]}
          </button>}
        {!search && filter === 'failed' && <RetryFailed jobs={snapshot.jobs} onError={onError} />}
        <button type="button" onClick={() => open({ mode: 'find', url: draft })}>
          <Icon name="atlas" size={16} />{t.find}</button>
      </div>
      <div className="library-scroll">
        <LibraryContext value={true}><QueueFocusBoundary>
          {!visible.length && <div className="empty"><h2>{snapshot.jobs.length ? t.noMatch : S.emptyTitle}</h2>
            <button type="button" onClick={() => {
              if (!snapshot.jobs.length) add();
              else { setSearch(''); onFilter('all'); }
            }}>{snapshot.jobs.length ? S.showAll : resume ? t.resume : t.add}</button></div>}
          {(['downloading', 'paused', 'failed', 'done'] as const).map(f => {
            const group = visible.filter(j => matchesFilter(j, f));
            return group.length > 0 && <section key={f}>
              <h2>{S.filters[f]} · {group.length}</h2>
              <LibraryRows jobs={group} snapshot={snapshot} today={today} onError={onError} />
            </section>;
          })}
        </QueueFocusBoundary></LibraryContext>
      </div>
    </section>
  </div>;
}
