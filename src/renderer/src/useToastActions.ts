import { useLayoutEffect, useState } from 'react';
import type { Snapshot } from '../../shared/types';
import type { Notice } from './errors';
import { matchesFilter, type Filter } from './format';
import type { ShownToast, ToastAction } from './model/toasts';
import { runQueueCommand } from './queueCommand';
import { S } from './strings';

interface Destination {
  kind: 'job' | 'group';
  id: string;
}

export function useToastActions(
  snapshot: Snapshot,
  filter: Filter,
  setFilter: (filter: Filter) => void,
  onError: (notice: Notice) => void,
  blocked: boolean,
  revealQueue: () => void,
) {
  const [destination, setDestination] = useState<Destination | null>(null);

  // Run once for the click, after React renders the new filter. Later progress
  // updates must not pull focus back to a previously revealed download.
  useLayoutEffect(() => {
    if (!destination) return;
    const { kind, id } = destination;
    const rows = document.querySelectorAll<HTMLElement>('main .jobs > .' + kind);
    const row = Array.from(rows).find(node => node.dataset.queueId === id);
    if (!row || row.closest('[inert]')) return;
    const target = kind === 'job' ? row : row.querySelector<HTMLElement>('.group-head');
    const control = target?.querySelector<HTMLElement>(kind === 'job' ? '.job-name' : '.twisty');
    if (!target || !control) return;
    if (kind === 'group' && control.getAttribute('aria-expanded') === 'false') control.click();
    target.setAttribute('data-toast-target', '');
    // Scroll the playlist itself, since its sticky header may already be visible over later members.
    row.scrollIntoView({ block: kind === 'group' ? 'start' : 'center', behavior: 'instant' });
    control.focus({ preventScroll: true });
    const clear = () => target.removeAttribute('data-toast-target');
    const timer = window.setTimeout(clear, 2200);
    return () => {
      window.clearTimeout(timer);
      clear();
    };
  }, [destination]);

  return (toast: ShownToast, action: ToastAction) => {
    if (blocked) return;
    const event = toast.entry.event;
    if (event.kind === 'group') {
      if (action !== 'show') return;
      const id = event.group.id;
      if (!snapshot.groups.some(group => group.id === id) || !snapshot.jobs.some(job => job.groupId === id)) {
        onError(S.reasons['download was removed']);
        return;
      }
      // Library flattens playlists and can hide rows behind its own search.
      revealQueue();
      setFilter('all');
      setDestination({ kind: 'group', id });
      return;
    }
    const job = snapshot.jobs.find(candidate => candidate.id === event.job.id);
    if (!job) {
      onError(S.reasons['download was removed']);
      return;
    }
    if (action === 'show') {
      revealQueue();
      if (!matchesFilter(job, filter)) setFilter('all');
      setDestination({ kind: 'job', id: job.id });
      return;
    }
    // Delegate to the same main-process validation and confirmation as JobRow.
    void runQueueCommand(
      { kind: 'job', id: job.id, jobIds: [job.id], verb: action },
      () => window.fetchly[action](job.id),
      onError,
    );
  };
}
