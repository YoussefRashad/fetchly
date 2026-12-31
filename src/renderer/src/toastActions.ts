import type { Snapshot } from '../../shared/types';
import type { Notice } from './errors';
import type { ShownToast, ToastAction } from './model/toasts';
import { runQueueCommand } from './queueCommand';
import { S } from './strings';
import type { Destination } from './useQueueReveal';

export function toastActions(
  snapshot: Snapshot,
  onError: (notice: Notice) => void,
  blocked: boolean,
  /** Clears what could hide the row, then shows it. */
  reveal: (target: Destination) => void,
) {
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
      reveal({ kind: 'group', id });
      return;
    }
    const job = snapshot.jobs.find(candidate => candidate.id === event.job.id);
    if (!job) {
      onError(S.reasons['download was removed']);
      return;
    }
    if (action === 'show') {
      reveal({ kind: 'job', id: job.id, groupId: job.groupId });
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
