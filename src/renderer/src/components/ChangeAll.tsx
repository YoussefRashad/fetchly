import { useRef, useState } from 'react';
import type { Job } from '../../../shared/types';
import type { QueueError } from '../errors';
import { allowedVerbs } from '../format';
import { runQueueCommand } from '../queueCommand';
import { S } from '../strings';
import { Icon } from './Icon';

interface Props {
  jobs: Job[];
  onError(info: QueueError): void;
}

/** Pause all while anything can pause, else Resume all. It acts on the whole queue, so only the unfiltered list has it. */
export function ChangeAll({ jobs, onError }: Props) {
  // Not `disabled`: a disabled button drops the keyboard focus, and the next action is this same button.
  const [sending, setSending] = useState(false);
  const pending = useRef(false);
  const verb = jobs.some(job => allowedVerbs(job).includes('pause')) ? 'pause' : 'resume';
  const targets = jobs.filter(job => allowedVerbs(job).includes(verb));
  if (targets.length === 0) return null;

  async function run() {
    if (pending.current) return;
    pending.current = true;
    setSending(true);
    try {
      // Pausing an active download can start the next waiting one, so the waiting ones pause first. Resume keeps the order.
      if (verb === 'pause') targets.sort((a, b) => Number(b.state === 'queued') - Number(a.state === 'queued'));
      for (const { id } of targets) {
        await runQueueCommand({ kind: 'job', id, jobIds: [id], verb }, () => window.fetchly.job(id, verb), onError);
      }
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  return (
    <button type="button" className="change-all" data-action="changeAll" data-verb={verb} aria-disabled={sending || undefined} onClick={() => void run()}>
      <Icon name={verb === 'pause' ? 'pause' : 'play'} size={15} />
      {S.groupVerbs[verb]}
    </button>
  );
}
