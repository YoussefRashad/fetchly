import { formatBytes } from '../format';
import { fileTotals, type FileReview } from '../model/directBatch';
import type { FileStage } from '../model/pasteBatch';
import type { PasteRow } from '../model/smartPaste';
import { S } from '../strings';
import { Icon } from './Icon';
import '../fileSelection.css';

interface Props {
  stage: FileStage;
  toolsStarting: boolean;
  rows: PasteRow[];
  onBack(): void;
  onPark(): void;
  onAdd(): void;
  onSelect(files: FileReview[]): void;
}

export function FileSelection({ stage, toolsStarting, rows, onBack, onPark, onAdd, onSelect }: Props) {
  const t = S.paste.files;
  if (stage.phase !== 'confirm') {
    const adding = stage.phase === 'adding';
    return (
      <>
        <div className="file-progress" role="status" aria-atomic="true">
          <strong>{stage.stopping ? t.stopping : t[stage.phase](stage.index + 1, stage.total)}</strong>
          <span>{S.paste.line(stage.line)}</span>
          <progress aria-hidden="true" value={stage.index} max={stage.total} />
        </div>
        <footer>
          <button data-paste="stop-files" disabled={stage.stopping} onClick={adding ? onPark : onBack}>
            {adding ? t.stop : S.paste.stop}
          </button>
        </footer>
      </>
    );
  }
  const { files } = stage;
  const { count, bytes, unknown } = fileTotals(files);
  const ready = files.filter(file => file.request).length;
  return (
    <>
      <div className="file-controls">
        <div className="file-summary" role="status" aria-atomic="true">
          <strong>{ready ? S.paste.selected(count, ready) : t.none}</strong>
          {count > unknown && <bdi dir="ltr">{formatBytes(bytes)}</bdi>}
          {unknown > 0 && <span>{t.more(unknown)}</span>}
        </div>
        {ready > 1 && <button type="button" data-paste="toggle-files"
          onClick={() => onSelect(files.map(f => f.request ? { ...f, selected: count !== ready } : f))}>
          {count === ready ? S.paste.clear : S.paste.select}
        </button>}
      </div>
      <div className="paste-list file-list">
        {files.map(({ line, request, reason, selected }) => (
          <label key={line} className="file-choice" data-line={line}>
            <input type="checkbox" disabled={!request} checked={selected}
              onChange={() => onSelect(files.map(file => file.line === line ? { ...file, selected: !selected } : file))} />
            <span>{S.paste.line(line)}</span>
            {request ? (
              <>
                <span className="file-target">
                  <bdi dir="auto">{request.probe.fileName}</bdi>
                  <bdi dir="ltr">{request.dir}</bdi>
                </span>
                {request.probe.size === null ? <span>{t.unknown}</span> : <bdi dir="ltr">{formatBytes(request.probe.size)}</bdi>}
              </>
            ) : (
              <>
                <bdi dir="ltr">{rows.find(row => row.line === line)?.host}</bdi>
                <span>{t[reason]}</span>
              </>
            )}
          </label>
        ))}
      </div>
      {toolsStarting && ready > 0 && <span role="status">{S.errors.toolsStarting}</span>}
      <footer>
        <button data-paste="back-files" onClick={onBack}>{t.back}</button>
        {ready > 0 && (
          <button className="primary" data-paste="queue-files" disabled={!count || toolsStarting} onClick={onAdd}>
            <Icon name="plus" />{t.add(count)}
          </button>
        )}
      </footer>
    </>
  );
}
