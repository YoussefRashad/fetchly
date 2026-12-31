import { useCallback, useLayoutEffect, useState } from 'react';

export type Destination =
  | { kind: 'group'; id: string }
  /** `groupId` is the playlist to open when the item is folded away in it. */
  | { kind: 'job'; id: string; groupId: string | null };

/**
 * Shows one download or playlist in the list, focuses its name and marks it for a moment. The caller clears the filter
 * and the search first. A playlist opens when it, or one of its items, is asked for.
 */
export function useQueueReveal(): (target: Destination) => void {
  const [destination, setDestination] = useState<Destination | null>(null);

  // Run once for the click, after React renders the new filter. Later progress
  // updates must not pull focus back to a previously revealed download.
  useLayoutEffect(() => {
    if (!destination) return;
    const { kind, id } = destination;
    const find = () => [...document.querySelectorAll<HTMLElement>('main .jobs .' + kind + '[data-queue-id]')]
      .find(node => node.dataset.queueId === id);
    let marked: HTMLElement | null = null;
    let timer: number | undefined;
    let frame: number | undefined;
    const clear = () => marked?.removeAttribute('data-toast-target');
    const show = (row: HTMLElement) => {
      if (row.closest('[inert]')) return;
      const target = kind === 'job' ? row : row.querySelector<HTMLElement>('.group-head');
      const control = target?.querySelector<HTMLElement>(kind === 'job' ? '.job-name' : '.twisty');
      if (!target || !control) return;
      if (kind === 'group' && control.getAttribute('aria-expanded') === 'false') control.click();
      marked = target;
      target.setAttribute('data-toast-target', '');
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
  return useCallback((target: Destination) => setDestination({ ...target }), []);
}
