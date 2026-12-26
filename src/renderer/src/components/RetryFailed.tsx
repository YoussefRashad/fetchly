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

/** Retries every failed download, playlist items included, in list order. Nothing when none failed. */
export function RetryFailed({ jobs, onError }: Props) {
  const [sending, setSending] = useState(false);
  const pending = useRef(false);
  const failed = jobs.filter((job) => allowedVerbs(job).includes('retry'));
  if (failed.length === 0) return null;

  async function retryAll() {
    if (pending.current) return;
    pending.current = true;
    setSending(true);
    try {
      await runQueueCommand(
        { kind: 'failed', jobIds: failed.map(job => job.id), verb: 'retry' },
        () => window.fetchly.retryFailed(), onError,
      );
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  return (
    <button type="button" className="retry-failed" data-action="retryFailed" disabled={sending} onClick={() => void retryAll()}>
      <Icon name="retry" size={15} />
      {S.groupVerbs.retry}
    </button>
  );
}
