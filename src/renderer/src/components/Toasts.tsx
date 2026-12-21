import { Fragment } from 'react';
import type { ShownToast, ToastAction, ToastState } from '../model/toasts';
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
  onAction(toast: ShownToast, action: ToastAction): void;
}

/**
 * The completion toasts. Renders App's toast state and reports the pointer, focus and actions; App owns the clock and
 * the timer. The region is always present (a polite live region that reads only an added toast) and takes no pointer
 * events itself, so hover means "the pointer is over a toast".
 */
export function Toasts({ toasts, thumbs, onPause, onDismiss, onAction }: Props) {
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
        const { event } = toast.entry;
        const thumb = eventThumb(event, thumbs);
        const title = toastTitle(event);
        const nameId = 'toast-title-' + toast.id;
        const statusId = 'toast-status-' + toast.id;
        return (
          <div className="toast" key={toast.id}>
            <button
              type="button"
              className="toast-show"
              data-toast-action="show"
              aria-label={S.toast.showInQueue}
              aria-describedby={nameId + ' ' + statusId}
              title={S.toast.showInQueue}
              disabled={toasts.dialog}
              onClick={() => {
                onAction(toast, 'show');
                onDismiss(toast.id);
              }}
            >
              <span className="toast-thumb">
                <Thumb src={thumb.src} icon={thumb.icon} />
              </span>
              <span className="toast-text">
                <strong dir="auto" id={nameId} title={title}>
                  {title}
                </strong>
                <span id={statusId}>
                  {toastParts(event).map((part, i) => (
                    <Fragment key={i}>
                      {i > 0 && ' · '}
                      <bdi>{part}</bdi>
                    </Fragment>
                  ))}
                </span>
              </span>
            </button>
            {event.kind === 'job' && (['openFile', 'openFolder'] as const).map(action => (
              <button
                key={action}
                type="button"
                className="icon-btn"
                data-toast-action={action}
                aria-label={action === 'openFile' ? S.openFile : S.openFolder}
                aria-describedby={nameId}
                title={S[action]}
                disabled={toasts.dialog}
                onClick={() => onAction(toast, action)}
              >
                <Icon name={action === 'openFolder' ? 'folder' : event.job.kind === 'media' ? 'play' : 'open'} />
              </button>
            ))}
            <button
              type="button"
              className="icon-btn"
              data-toast-action="dismiss"
              aria-label={S.toast.dismiss}
              aria-describedby={nameId}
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
