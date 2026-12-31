import { Component, type ReactNode } from 'react';
import { focusOrder } from '../model/queueFocus';

interface FocusIntent {
  element: HTMLElement;
  action: string;
  order: string[];
  hadBanner: boolean;
  visible: boolean;
}

type Props = { children: ReactNode };
const rows = () => [...document.querySelectorAll<HTMLElement>('main .jobs [data-queue-id]')];
const key = (row: HTMLElement) => (row.classList.contains('group') ? 'group:' : 'job:') + row.dataset.queueId;

/**
 * Read focus immediately before React detaches a control. A layout effect alone would already
 * see document.body. Only the commit that displaced focus may restore it, never a late IPC reply.
 */
export class QueueFocusBoundary extends Component<Props, unknown, FocusIntent | null> {
  getSnapshotBeforeUpdate(): FocusIntent | null {
    const element = document.activeElement;
    if (!(element instanceof HTMLElement) || element.closest('[inert]')) return null;
    const row = element.closest<HTMLElement>('main .jobs [data-queue-id]');
    if (!row) return null;
    const box = element.getBoundingClientRect();
    return {
      element, action: element.dataset.action ?? '', order: focusOrder(rows().map(key), key(row)),
      hadBanner: !!document.querySelector('.banner'),
      visible: box.bottom > 0 && box.top < window.innerHeight,
    };
  }

  componentDidUpdate(_props: Props, _state: unknown, intent?: FocusIntent | null) {
    if (!intent || document.querySelector('main')?.closest('[inert]')) return;
    const { element, action, order } = intent;
    const active = document.activeElement;
    if (active !== document.body && active !== element) return;
    if (element.isConnected && !element.matches(':disabled')) {
      // The first or last banner can transfer scrolling between main and the app.
      // Keep an already visible control in view without taking focus from elsewhere.
      if (active === element && intent.visible && intent.hadBanner !== !!document.querySelector('.banner')) {
        const box = element.getBoundingClientRect();
        const mainTop = element.closest('main')?.getBoundingClientRect().top ?? 0;
        if (box.top < Math.max(0, mainTop) + 4 || box.bottom > window.innerHeight - 4) {
          element.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
      }
      return;
    }

    const current = new Map(rows().map(row => [key(row), row]));
    // Only the same download may offer its own next action. On another one, Enter must stay harmless.
    for (const id of order) {
      const row = current.get(id);
      if (!row) continue;
      const controls = [...row.querySelectorAll<HTMLButtonElement>('button[data-action]:enabled')]
        .filter(button => button.closest('[data-queue-id]') === row);
      const find = (verb: string) => controls.find(button => button.dataset.action === verb);
      const replacement = action === 'pause' ? 'resume' : action === 'resume' || action === 'retry' ? 'pause' : '';
      const same = id === order[0];
      const target = (same && (find(replacement) || (['pause', 'resume', 'retry', 'openFile'].includes(action) && find(action)))) ||
        find('more') || find('toggle');
      if (target) {
        target.focus();
        return;
      }
    }
    const fallback = document.querySelector<HTMLElement>('main .empty-filter button')
      ?? document.querySelector<HTMLElement>('.urlbar input');
    // Enter in a field with a text would act on that text.
    const typed = fallback instanceof HTMLInputElement && fallback.value !== '';
    (typed ? document.querySelector<HTMLElement>('.rail-filters [aria-pressed=true]') : fallback)?.focus();
  }

  render() {
    return this.props.children;
  }
}
