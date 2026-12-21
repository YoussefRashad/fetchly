import { Fragment } from 'react';
import type { ToastState } from '../model/toasts';
import { eventThumb } from '../model/thumbTile';
import { S } from '../strings';
import { toastParts, toastTitle } from '../toastText';
import { Icon } from './Icon';
import { Thumb } from './Thumb';

interface Props {
  toasts: ToastState;
  /** App's session map (4.2), read only. */
  thumbs: Map<string, string>;
  onPause(reason: 'hover' | 'focus', on: boolean): void;
  onDismiss(id: number): void;
}

/**
 * The completion toasts. Renders App's toast state and reports the pointer, focus and Dismiss; App owns the clock and
 * the timer. The region is always present (a polite live region that reads only an added toast) and takes no pointer
 * events itself, so hover means "the pointer is over a toast".
 */
export function Toasts({ toasts, thumbs, onPause, onDismiss }: Props) {
  return (
    <div
      className="toasts"
      role="status"
      aria-atomic="false"
      onMouseEnter={() => onPause('hover', true)}
      onMouseLeave={() => onPause('hover', false)}
      onFocus={() => onPause('focus', true)}
      onBlur={() => onPause('focus', false)}
    >
      {toasts.shown.map((toast) => {
        const thumb = eventThumb(toast.entry.event, thumbs);
        const title = toastTitle(toast.entry.event);
        return (
          <div className="toast" key={toast.id}>
            <span className="toast-thumb">
              <Thumb src={thumb.src} icon={thumb.icon} />
            </span>
            <span className="toast-text">
              <strong dir="auto" title={title}>
                {title}
              </strong>
              <span>
                {toastParts(toast.entry.event).map((part, i) => (
                  <Fragment key={i}>
                    {i > 0 && ' · '}
                    <bdi>{part}</bdi>
                  </Fragment>
                ))}
              </span>
            </span>
            <button
              type="button"
              className="icon-btn"
              aria-label={S.toast.dismiss}
              title={S.toast.dismiss}
              disabled={toasts.dialog}
              onClick={() => onDismiss(toast.id)}
            >
              <Icon name="close" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
