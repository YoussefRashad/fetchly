import { useRef, useState } from 'react';
import type { Job } from '../../../shared/types';
import type { QueueError } from '../errors';
import { allowedVerbs } from '../format';
import { runQueueCommand } from '../queueCommand';
import { S } from '../strings';
import { Icon } from './Icon';

interface Props {
  jobs: Job[];
  /** It stays mounted while hidden, so work that is still being sent is never started twice. */
  visible: boolean;
  onError(info: QueueError): void;
}

/** Pause all while anything can pause, else Resume all. It acts on the whole queue, so only the unfiltered list has it. */
export function ChangeAll({ jobs, visible, onError }: Props) {
  // Not `disabled`: a disabled button drops the keyboard focus, and the next action is this same button.
  // The button keeps the action that it is sending.
  const [sending, setSending] = useState<'pause' | 'resume' | null>(null);
  const pending = useRef(false);
  /** What the button said when the press began. A press ends on release, and the queue can change in between. */
  const pressed = useRef<'pause' | 'resume' | null>(null);
  const verb = sending ?? (jobs.some(job => allowedVerbs(job).includes('pause')) ? 'pause' : 'resume');
  const targets = jobs.filter(job => allowedVerbs(job).includes(verb));
  if (!visible || (targets.length === 0 && sending === null)) return null;

  async function run() {
    const meant = pressed.current ?? verb;
    pressed.current = null;
    if (pending.current || meant !== verb) return;
    pending.current = true;
    setSending(verb);
    try {
      // Pausing an active download can start the next waiting one, so the waiting ones pause first. Resume keeps the order.
      if (verb === 'pause') targets.sort((a, b) => Number(b.state === 'queued') - Number(a.state === 'queued'));
      for (const { id } of targets) {
        await runQueueCommand({ kind: 'job', id, jobIds: [id], verb }, () => window.fetchly.job(id, verb), onError);
      }
    } finally {
      pending.current = false;
      setSending(null);
    }
  }

  return (
    <button type="button" className="change-all" data-action="changeAll" data-verb={verb} aria-disabled={sending !== null || undefined}
      // The action changes once it is done, so a held key or a double click must not start the opposite one.
      onKeyDown={event => { if (event.repeat) event.preventDefault(); else pressed.current = verb; }}
      onPointerDown={() => { pressed.current = verb; }} onBlur={() => { pressed.current = null; }}
      onClick={event => { if (event.detail < 2) void run(); }}>
      <Icon name={verb === 'pause' ? 'pause' : 'play'} size={15} />
      {S.groupVerbs[verb]}
    </button>
  );
}
