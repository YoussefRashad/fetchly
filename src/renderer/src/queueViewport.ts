// Viewport coordinates include sticky playlist headers. Keep their height out of the
// usable area when folding an Atlas tile into a shorter Pulse row.
export interface QueueAnchor {
  row: HTMLElement;
  offset: number;
  pinned: boolean;
}

/** Null for a playlist that stands for itself, closed. */
function playlistHeader(row: Element) {
  return row.matches('.group') ? null : row.closest('.group')?.querySelector<HTMLElement>('.group-head');
}

export function queueAnchor(): QueueAnchor | null {
  const main = document.querySelector('main');
  if (!main || main.scrollTop <= 0) return null;
  const top = main.getBoundingClientRect().top;
  for (const row of main.querySelectorAll<HTMLElement>('.job, .group:not([data-open])')) {
    const box = row.getBoundingClientRect();
    if (box.bottom <= top) continue;
    const head = playlistHeader(row);
    const header = head?.getBoundingClientRect();
    const pinned = !!(head && header && header.top <= top + 1 && getComputedStyle(head).position === 'sticky');
    const start = pinned && header ? Math.max(top, header.bottom) : top;
    if (box.bottom > start) return { row, offset: box.top - start, pinned };
  }
  return null;
}

export function restoreQueueAnchor({ row, offset, pinned }: QueueAnchor) {
  const main = row.closest('main');
  if (!row.isConnected || !main) return;
  const box = row.getBoundingClientRect();
  const headerHeight = pinned ? playlistHeader(row)?.getBoundingClientRect().height ?? 0 : 0;
  const start = main.getBoundingClientRect().top + headerHeight;
  main.scrollTop += box.top - start - Math.max(offset, Math.min(0, 48 - box.height));
}

// Dock against the logical end by default. A centered control in a short
// window can intersect both vertical positions on the same side.
export function watchToastPlacement(stack: HTMLElement) {
  const container = stack.closest('.app');
  const rail = container?.querySelector('.rail');
  let frame = 0;
  function place() {
    const node = document.activeElement;
    if (!node || stack.contains(node)) return;
    const box = node.getBoundingClientRect();
    const { width, height } = stack.getBoundingClientRect();
    const top = Math.max(16, rail?.getBoundingClientRect().bottom ?? 0);
    const bottom = window.innerHeight - height - 16;
    const right = window.innerWidth - width - 16;
    const rtl = document.documentElement.dir === 'rtl';
    const clear = (x: number, y: number) => node === document.body || box.top >= window.innerHeight ||
      box.bottom <= y - 4 || box.top >= y + height + 4 || box.right <= x - 4 || box.left >= x + width + 4;

    const end = rtl ? 16 : right;
    const start = rtl ? right : 16;
    const candidates = [
      { x: end, y: bottom }, { x: end, y: top },
      { x: start, y: bottom }, { x: start, y: top },
      // If there is no room below the rail, keep the Settings corner clear.
      { x: start, y: 16 },
    ];
    const position = candidates.find(p => clear(p.x, p.y)) ?? candidates[0]!;
    stack.toggleAttribute('data-above', position.y !== bottom);
    stack.toggleAttribute('data-opposite', position.x !== end);
    stack.style.setProperty('--toast-top', position.y + 'px');
  }
  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(place);
  }

  place();
  const size = new ResizeObserver(schedule);
  size.observe(stack);
  container?.addEventListener('scroll', schedule, true);
  document.addEventListener('focusin', schedule);
  window.addEventListener('resize', schedule);
  return () => {
    size.disconnect();
    container?.removeEventListener('scroll', schedule, true);
    document.removeEventListener('focusin', schedule);
    window.removeEventListener('resize', schedule);
    cancelAnimationFrame(frame);
    stack.removeAttribute('data-above');
    stack.removeAttribute('data-opposite');
    stack.style.removeProperty('--toast-top');
  };
}
