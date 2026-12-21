import { useEffect, useId, useRef } from 'react';
import '../actionHint.css';

const target = (node: EventTarget | null) =>
  node instanceof Element ? node.closest<HTMLButtonElement>('button[data-hint]:enabled') : null;

function position(button: HTMLButtonElement, tip: HTMLElement) {
  const box = button.getBoundingClientRect();
  const { width, height } = tip.getBoundingClientRect();
  const edge = 8;
  const maxX = window.innerWidth - width - edge;
  const maxY = window.innerHeight - height - edge;
  const left = box.left + (box.width - width) / 2;
  const above = box.top - height - edge;
  const top = above >= edge ? above : box.bottom + edge;
  tip.style.left = Math.max(edge, Math.min(left, maxX)) + 'px';
  tip.style.top = Math.max(edge, Math.min(top, maxY)) + 'px';
}

/** One contextual hint for the window. The original filename remains part of the
 * button's accessible description even while a keyboard hint is showing. */
export function ActionHint() {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const tip = ref.current!;
    let anchor: HTMLButtonElement | null = null;
    let showTimer: number | undefined;
    let leaveTimer: number | undefined;

    function dismiss() {
      window.clearTimeout(showTimer);
      window.clearTimeout(leaveTimer);
      if (!anchor) return;
      observer.disconnect();
      const ids = anchor.getAttribute('aria-describedby')?.split(/\s+/).filter(token => token && token !== id);
      if (ids?.length) anchor.setAttribute('aria-describedby', ids.join(' '));
      else anchor.removeAttribute('aria-describedby');
      anchor = null;
      tip.hidden = true;
      tip.textContent = '';
    }

    function unavailable(button: HTMLButtonElement) {
      return !button.isConnected || button.disabled || button.closest('[inert], [hidden], [data-docked]') ||
        document.querySelector('[role="menu"], [aria-modal="true"]');
    }

    // Watch only the active button's ancestor chain. A progress update deep
    // in another row must not remeasure or rerender this hint.
    const observer = new MutationObserver(() => {
      if (anchor && (anchor.dataset.hint !== tip.textContent || unavailable(anchor))) dismiss();
    });

    function schedule(button: HTMLButtonElement, keyboard: boolean) {
      window.clearTimeout(leaveTimer);
      if (button === anchor) return;
      dismiss();
      if (!button.dataset.hint || unavailable(button)) return;
      anchor = button;
      tip.textContent = button.dataset.hint;
      const original = button.getAttribute('aria-describedby');
      button.setAttribute('aria-describedby', original ? original + ' ' + id : id);
      for (let node: HTMLElement | null = button; node; node = node.parentElement) {
        observer.observe(node, {
          childList: true, attributeFilter: ['inert', 'hidden', 'data-hint', 'disabled', 'data-docked'],
        });
      }
      showTimer = window.setTimeout(() => {
        if (unavailable(button) || !button.getClientRects().length) return dismiss();
        tip.hidden = false;
        position(button, tip);
      }, keyboard ? 250 : 420);
    }

    function onPointerOver(event: PointerEvent) {
      if (event.pointerType === 'touch') return;
      if (event.target === tip) return window.clearTimeout(leaveTimer);
      const button = target(event.target);
      if (button && target(event.relatedTarget) !== button) schedule(button, false);
    }

    function onPointerOut(event: PointerEvent) {
      if (!anchor || (event.target !== tip && target(event.target) !== anchor)) return;
      if (event.relatedTarget === tip || target(event.relatedTarget) === anchor) return;
      if (anchor.matches(':focus-visible')) return;
      if (tip.hidden) dismiss();
      else leaveTimer = window.setTimeout(dismiss, 180);
    }

    function onFocus(event: FocusEvent) {
      const button = target(event.target);
      if (button?.matches(':focus-visible')) schedule(button, true);
    }

    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') dismiss();
    }

    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    document.addEventListener('pointerover', onPointerOver, options);
    document.addEventListener('pointerout', onPointerOut, options);
    document.addEventListener('focusin', onFocus, options);
    document.addEventListener('focusout', dismiss, options);
    document.addEventListener('keydown', onKey, options);
    document.addEventListener('pointerdown', dismiss, options);
    document.addEventListener('click', dismiss, options);
    document.addEventListener('contextmenu', dismiss, options);
    document.addEventListener('scroll', dismiss, options);
    window.addEventListener('resize', dismiss, { signal: controller.signal });
    window.addEventListener('blur', dismiss, { signal: controller.signal });

    return () => {
      controller.abort();
      dismiss();
    };
  }, [id]);

  return <div className="action-hint" id={id} ref={ref} role="tooltip" hidden />;
}
