import { createContext, useId, useRef } from 'react';
import type { Job } from '../../../shared/types';
import type { DeleteTarget } from '../model/deleteFile';
import { S } from '../strings';
import { Icon } from './Icon';
import { useDialogFocus } from './useDialogFocus';
import '../deleteFile.css';

export const RequestDeleteContext = createContext<(job: Job) => void>(() => undefined);

interface Props {
  target: DeleteTarget;
  cancel(): void;
  confirm(): void;
}

export function DeleteFileDialog({ target, cancel, confirm }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const onKeyDown = useDialogFocus(root, cancel, ['.urlbar input']);
  const heading = useId();
  const detail = useId();
  return (
    <div ref={root} className="backdrop delete-backdrop" onKeyDown={onKeyDown} role="alertdialog"
      aria-modal="true" aria-labelledby={heading} aria-describedby={detail}>
      <section className="dialog delete-dialog">
        <h2 id={heading} tabIndex={-1}><Icon name="trash" size={22} />{S.deleteFile.title}</h2>
        <div id={detail} className="delete-detail" tabIndex={0}>
          <p>{S.deleteFile.warning}</p>
          <dl>
            <dt>{S.columns.name}</dt>
            <dd><bdi dir="auto">{target.fileName}</bdi></dd>
            <dt>{S.deleteFile.folder}</dt>
            <dd><bdi dir="ltr">{target.dir}</bdi></dd>
          </dl>
        </div>
        <div className="dialog-actions">
          <button type="button" autoFocus onClick={cancel}>{S.verbs.cancel}</button>
          <button type="button" className="delete-confirm" onClick={confirm}>{S.verbs.removeWithFile}</button>
        </div>
      </section>
    </div>
  );
}
