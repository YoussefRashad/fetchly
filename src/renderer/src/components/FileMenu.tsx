import { useEffectEvent, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import type { IconName } from '../model/icons';
import { Icon } from './Icon';
import '../fileMenu.css';

interface Props {
  anchor: HTMLButtonElement;
  point: { x: number; y: number } | null;
  label: string;
  /** `blocked` says why an action cannot run now. It stays in the menu, so the reason can be read. */
  actions: readonly { id: string; label: string; blocked?: string; run(): void }[];
  onClose(): void;
}

const icons: Record<string, IconName> = {
  follow: 'open', play: 'play', clip: 'film', convert: 'retry', openFolder: 'folder', openFile: 'open', pause: 'pause', resume: 'play',
  retry: 'retry', cancel: 'close', remove: 'list', removeWithFile: 'trash',
  review: 'stack', saved: 'list', find: 'globe', remote: 'film',
};

function usable(anchor: HTMLButtonElement) {
  return anchor.isConnected && !anchor.disabled && !anchor.closest('[inert], [data-docked="true"]');
}

// A native popover escapes the clipped row without leaving its focus boundary or inert subtree.
export function FileMenu({ anchor, point, label, actions, onClose }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const dismiss = useEffectEvent(onClose);
  const x = point?.x;
  const y = point?.y;

  useLayoutEffect(() => {
    const menu = root.current;
    if (!menu || !usable(anchor)) {
      dismiss();
      return;
    }
    function place() {
      if (!menu || !usable(anchor)) {
        dismiss();
        return;
      }
      const box = anchor.getBoundingClientRect();
      const rtl = getComputedStyle(anchor).direction === 'rtl';
      const { width, height } = menu.getBoundingClientRect();
      const left = x === undefined ? (rtl ? box.left : box.right - width) : (rtl ? x - width : x);
      const below = y ?? box.bottom + 4;
      const top = below + height <= window.innerHeight - 6 ? below : (y ?? box.top - 4) - height;
      const clampedTop = Math.max(6, Math.min(top, window.innerHeight - height - 6));
      let clampedLeft = Math.max(6, Math.min(left, window.innerWidth - width - 6));
      // A tall menu may fit neither above nor below. Keep the trigger clear of file actions.
      if (clampedTop < box.bottom && clampedTop + height > box.top &&
          clampedLeft < box.right && clampedLeft + width > box.left) {
        const before = box.left - width - 4;
        const after = box.right + 4;
        const side = (rtl ? [after, before] : [before, after])
          .find(value => value >= 6 && value + width <= window.innerWidth - 6);
        if (side !== undefined) clampedLeft = side;
      }
      menu.style.left = clampedLeft + 'px';
      menu.style.top = clampedTop + 'px';
    }
    function outside(event: Event) {
      const node = event.target;
      if (node instanceof Node && !menu?.contains(node) && !anchor.contains(node)) dismiss();
    }
    const blur = () => dismiss();
    // Focusing an offscreen trigger can queue a scroll event before the
    // popover opens. Only dismiss when the list actually moves afterwards.
    const queue = anchor.closest('main');
    const initialTop = queue?.scrollTop;
    const initialLeft = queue?.scrollLeft;
    const scroll = (event: Event) => {
      if (event.target === queue && queue?.scrollTop === initialTop && queue?.scrollLeft === initialLeft) return;
      if (event.target instanceof Node && !menu.contains(event.target)) dismiss();
    };
    menu.showPopover();
    place();
    menu.querySelector('button')?.focus({ preventScroll: true });
    const size = new ResizeObserver(place);
    size.observe(menu);
    size.observe(anchor);
    const state = new MutationObserver(() => { if (!usable(anchor)) dismiss(); });
    state.observe(anchor, { attributes: true, attributeFilter: ['disabled'] });
    for (const selector of ['.frame', '.app']) {
      const container = anchor.closest(selector);
      if (container) state.observe(container, { attributes: true, attributeFilter: ['inert', 'data-docked'] });
    }
    window.addEventListener('resize', place);
    window.addEventListener('blur', blur);
    document.addEventListener('scroll', scroll, true);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => {
      size.disconnect();
      state.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('blur', blur);
      document.removeEventListener('scroll', scroll, true);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      if (menu.matches(':popover-open')) menu.hidePopover();
    };
  }, [anchor, x, y]);

  function finish() {
    // The delete dialog records its return target on mount, before the menu item vanishes.
    if (usable(anchor)) anchor.focus({ preventScroll: true });
    onClose();
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Tab') {
      finish(); // Let the browser continue from the trigger, in either direction.
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish();
      return;
    }
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll('button')];
    const index = items.findIndex(item => item === document.activeElement);
    let next;
    switch (event.key) {
      case 'ArrowDown': next = (index + 1) % items.length; break;
      case 'ArrowUp': next = (index + items.length - 1) % items.length; break;
      case 'Home': next = 0; break;
      case 'End': next = items.length - 1; break;
      default: return;
    }
    event.preventDefault();
    items[next]?.focus();
  }

  return (
    <div ref={root} popover="manual" className="file-menu" role="menu" aria-label={label} onKeyDown={keyDown}
      onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
      onDoubleClick={event => event.stopPropagation()}>
      {actions.map(action => (
        <button type="button" role="menuitem" tabIndex={-1} key={action.id} data-menu-action={action.id}
          aria-disabled={action.blocked !== undefined || undefined} title={action.blocked} aria-description={action.blocked}
          onClick={() => {
            if (action.blocked !== undefined) return;
            if (!usable(anchor)) return onClose();
            finish();
            action.run();
          }}>
          <Icon name={icons[action.id] ?? 'file'} size={17} />
          {action.label}
        </button>
      ))}
    </div>
  );
}
