import { useCallback, useLayoutEffect, useState } from 'react';

/** `also` lists rows that only get the mark. */
export type Destination = { also?: string[] } & (
  /** `closed` leaves the playlist as it is, instead of opening it. */
  | { kind: 'group'; id: string; closed?: boolean }
  /** `groupId` is the playlist to open when the item is folded away in it. */
  | { kind: 'job'; id: string; groupId: string | null });

/**
 * Shows one download or playlist in the list, focuses its name and marks it for a moment. The caller clears the filter
 * and the search first. A playlist opens when it, or one of its items, is asked for.
 * `shown` holds the rows of the list that were last asked for, for the caller to keep in view until it calls `forget`.
 */
export function useQueueReveal(): [reveal: (target: Destination) => void, shown: readonly string[], forget: () => void] {
  const [destination, setDestination] = useState<Destination | null>(null);
  const [shown, setShown] = useState<readonly string[]>([]);

  // Run once for the click, after React renders the new filter. Later progress
  // updates must not pull focus back to a previously revealed download.
  useLayoutEffect(() => {
    if (!destination) return;
    const { kind, id } = destination;
    const rows = () => [...document.querySelectorAll<HTMLElement>('main .jobs [data-queue-id]')];
    const find = () => rows().find(node => node.dataset.queueId === id && node.classList.contains(kind));
    let marked: Element[] = [];
    let timer: number | undefined;
    let frame: number | undefined;
    const clear = () => marked.forEach(row => row.removeAttribute('data-toast-target'));
    const show = (row: HTMLElement) => {
      if (row.closest('[inert]')) return;
      const target = kind === 'job' ? row : row.querySelector<HTMLElement>('.group-head');
      const control = target?.querySelector<HTMLElement>(kind === 'job' ? '.job-name' : '.twisty');
      if (!target || !control) return;
      if (kind === 'group' && !destination.closed && control.getAttribute('aria-expanded') === 'false') control.click();
      const also = rows().filter(node => destination.also?.includes(node.dataset.queueId ?? ''))
        .map(node => node.querySelector(':scope > .group-head') ?? node);
      marked = [target, ...also];
      marked.forEach(node => node.setAttribute('data-toast-target', ''));
      // Scroll the playlist itself, since its sticky header may already be visible over later members.
      row.scrollIntoView({ block: kind === 'group' ? 'start' : 'center', behavior: 'instant' });
      control.focus({ preventScroll: true });
      timer = window.setTimeout(clear, 2200);
    };
    const row = find();
    if (row) show(row);
    else if (destination.kind === 'job' && destination.groupId) {
      const twisty = [...document.querySelectorAll<HTMLElement>('main .jobs > .group')]
        .find(node => node.dataset.queueId === destination.groupId)?.querySelector<HTMLElement>('.twisty[aria-expanded=false]');
      twisty?.click();
      frame = requestAnimationFrame(() => {
        const opened = find();
        if (opened) show(opened);
      });
    }
    return () => {
      window.clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
      clear();
    };
  }, [destination]);

  // A new object each time, so asking twice for the same download shows it twice.
  const reveal = useCallback((target: Destination) => {
    setDestination({ ...target });
    setShown([target.kind === 'job' && target.groupId !== null ? target.groupId : target.id, ...target.also ?? []]);
  }, []);
  const forget = useCallback(() => setShown(old => old.length === 0 ? old : []), []);
  return [reveal, shown, forget];
}
