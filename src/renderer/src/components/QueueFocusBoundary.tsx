import { Component, type ReactNode } from 'react';
import { focusOrder } from '../model/queueFocus';

interface FocusIntent {
  element: HTMLElement;
  action: string;
  order: string[];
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
    return { element, action: element.dataset.action ?? '', order: focusOrder(rows().map(key), key(row)) };
  }

  componentDidUpdate(_props: Props, _state: unknown, intent?: FocusIntent | null) {
    if (!intent || document.querySelector('main')?.closest('[inert]')) return;
    const { element, action, order } = intent;
    const active = document.activeElement;
    if (active !== document.body && active !== element) return;
    if (element.isConnected && !element.matches(':disabled')) return;

    const current = new Map(rows().map(row => [key(row), row]));
    for (const id of order) {
      const row = current.get(id);
      if (!row) continue;
      const controls = [...row.querySelectorAll<HTMLButtonElement>('button[data-action]:enabled')]
        .filter(button => button.closest('[data-queue-id]') === row);
      const find = (verb: string) => controls.find(button => button.dataset.action === verb);
      const replacement = action === 'pause' ? 'resume' : action === 'resume' || action === 'retry' ? 'pause' : '';
      const target = (id === order[0] && find(replacement)) ||
        (['pause', 'resume', 'retry', 'toggle', 'openFile'].includes(action) && find(action)) ||
        find('openFolder') || find('toggle');
      if (target) {
        target.focus();
        return;
      }
    }
    const fallback = document.querySelector<HTMLElement>('main .empty-filter button, main .jobs button:enabled')
      ?? document.querySelector<HTMLElement>('.urlbar input');
    fallback?.focus();
  }

  render() {
    return this.props.children;
  }
}
