import type { GroupVerb, JobVerb, Result } from '../../shared/types';
import type { QueueError } from './errors';

type QueueCommand = { jobIds: readonly string[] } & (
  | { kind: 'job'; id: string; verb: JobVerb | 'openFile' | 'openFolder' }
  | { kind: 'group'; id: string; verb: GroupVerb }
  | { kind: 'failed'; verb: 'retry' }
);

export interface CommandEvent {
  command: QueueCommand;
  phase: 'sent' | 'accepted' | 'failed';
}

const observers = new Set<(event: CommandEvent) => void>();

export function observeQueueCommands(observer: (event: CommandEvent) => void): () => void {
  observers.add(observer);
  return () => { observers.delete(observer); };
}

/** Each invocation has its own identity. A resolved IPC call alone does not prove a state change. */
export async function runQueueCommand(
  subject: QueueCommand,
  invoke: () => Promise<Result<null>>,
  onError: (info: QueueError) => void,
): Promise<void> {
  const command = { ...subject };
  const notify = (phase: CommandEvent['phase']) => {
    for (const observer of observers) {
      // Optional feedback must never prevent a command or its error notice.
      try { observer({ command, phase }); } catch { /* ignore an unavailable observer */ }
    }
  };
  notify('sent');
  let result: Result<null>;
  try {
    result = await invoke();
  } catch {
    notify('failed');
    onError({ local: 'commandFailed' });
    return;
  }
  notify(result.ok ? 'accepted' : 'failed');
  if (!result.ok) onError(result);
}
