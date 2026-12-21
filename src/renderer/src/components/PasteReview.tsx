import { useEffect, useRef } from 'react';
import { updateRow, type Batch } from '../model/pasteBatch';
import { canSelect, canToggle, formatHint, hostPositions, pasteKey, restoreSkipped, selectRows, skipRow, toggleRow, type PasteRow } from '../model/smartPaste';
import { S } from '../strings';
import type { Inspection } from '../usePasteBatch';
import { Icon } from './Icon';
import { FileSelection } from './FileSelection';
import { useDialogFocus } from './useDialogFocus';
import '../paste.css';

// Offline artwork from the design study. No favicon requests or HTML from a pasted link.
function LinkMark({ row }: { row: PasteRow }) {
  const { host } = row;
  if (!host) return <span aria-hidden="true" />; // Invalid rows already have a warning beside the reason.
  const format = formatHint(row);
  if (format) return <bdi className="paste-format" dir="ltr">{format}</bdi>;
  let shape;
  switch (host) {
    case 'www.youtube.com':
    case 'youtube.com':
    case 'youtu.be':
      shape = (
        <>
          <rect x="1" y="5" width="22" height="15" rx="4" fill="#ff4852" />
          <path fill="white" d="M10 9v7l6-3.5Z" />
        </>
      );
      break;
    case 'vimeo.com':
    case 'www.vimeo.com':
      shape = (
        <path
          fill="#1ab7ea"
          d="M1 8Q8 0 10 5C11 7 11 14 13 15Q14 16 17 10Q18 7 14 9C16 1 24 1 23 7C22 12 14 21 11 21C7 21 6 9 5 8Q4 7 2 9Z"
        />
      );
      break;
    case 'soundcloud.com':
      shape = (
        <>
          <path fill="#ff884d" d="M11 18V6a6 6 0 0 1 9 5a3.5 3.5 0 0 1 0 7Z" />
          <path stroke="#ff884d" strokeWidth="1.6" strokeLinecap="round" d="M8.6 8v9M6 9v8M3.5 11v6M1 13v2" />
        </>
      );
      break;
    case 'archive.org':
      shape = <path fill="currentColor" d="M1 7l11-5 11 5ZM3 8h3v10H3zm5 0h3v10H8zm5 0h3v10h-3zm5 0h3v10h-3zM1 19h22v2H1z" />;
      break;
    default:
      return <Icon name={host.startsWith('files.') ? 'file' : 'link'} size={20} />;
  }
  return (
    <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24">
      {shape}
    </svg>
  );
}

const marks = {
  ready: 'check',
  known: 'list',
  repeat: 'stack',
  invalid: 'alert',
  failed: 'errorCircle',
  added: 'check',
  uncertain: 'alert',
} as const;

interface Props {
  batch: Batch;
  held: ReadonlySet<string>;
  inspection: Inspection;
  discard: boolean;
  replace: boolean;
  issue?: 'limit' | 'empty';
  edit?: string;
  setEdit(value: string): void;
  onEdit(): void;
  onChange(value: Batch): void;
  onPrepare(): void;
  toolsStarting: boolean;
  onCheckFiles(): void;
  onQueueFiles(): void;
  onBackToLinks(): void;
  onPark(): void;
  onInspect(): void;
  onDiscard(): void;
  onCancel(): void;
  onConfirm(): void;
  onApply(): void;
}

export function PasteReview(props: Props) {
  const { batch, discard, replace, edit, onChange, onPark } = props;
  const { rows, phase } = batch;
  const root = useRef<HTMLDivElement>(null);
  const onKeyDown = useDialogFocus(root, onPark, ['header.urlbar input']);
  const t = S.paste;
  const positions = hostPositions(rows);
  const held = new Set(rows.filter(row => props.held.has(pasteKey(row.url))));
  const selected = rows.filter((row) => row.selected && !held.has(row));
  const checking = phase === 'probing';
  const uncertain = rows.find((row) => row.status === 'uncertain');
  const first = selected[0];
  const skipped = rows.find(row => row.status === 'skipped' && !held.has(row));
  const skip = uncertain ?? first;
  const failed = first?.status === 'failed';
  const confirming = discard || replace;
  const editing = edit !== undefined;
  const title = batch.files ? t.files.title : replace ? t.replaceTitle : discard ? t.confirm : editing ? t.editing : t.title;
  const canBundle = !uncertain && !checking && selected.length > 1 && selected.some(row => row.status !== 'known');
  const following = selected[1];
  const exceptions = (['skipped', 'repeat', 'invalid'] as const)
    .map(status => ({ status, count: rows.filter(row => row.status === status).length }))
    .filter(item => item.count > 0);
  const hasChoices = rows.some(row => canToggle(row) && !held.has(row));

  useEffect(() => {
    const selector = editing && !confirming ? 'textarea' : 'h2';
    root.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }, [editing, confirming, checking, batch.files?.phase]);

  function focusRow(line: number) {
    const input = root.current?.querySelector<HTMLInputElement>('.paste-row[data-line="' + line + '"] input:enabled');
    (input ?? root.current?.querySelector('h2'))?.focus();
  }

  function update(row: PasteRow, change: Partial<PasteRow>) {
    onChange({ ...updateRow(batch, row.line, change), notice: undefined });
  }

  function linkHost(row: PasteRow) {
    if (!row.host) return <span>{t.hidden}</span>;
    const position = positions.get(row.line);
    return (
      <span className="paste-host">
        <bdi dir="ltr">{row.host}</bdi>
        {position && <small className="paste-host-position">{t.hostLink(position.index, position.total)}</small>}
      </span>
    );
  }

  return (
    <div className="backdrop" ref={root} tabIndex={-1} onKeyDown={onKeyDown} role="dialog" aria-modal="true" aria-labelledby="paste-title">
      <section className="dialog paste-review">
        <header>
          <span className="paste-art" aria-hidden="true">
            <i />
            <i />
            <i>
              <Icon name="link" size={21} />
            </i>
          </span>
          <div>
            <h2 id="paste-title" tabIndex={-1}>
              {title}
            </h2>
            {!confirming && !editing && <p>{batch.files ? t.files.hint : t.hint}</p>}
          </div>
          <button type="button" aria-label={t.close} onClick={onPark}>
            <Icon name="close" />
          </button>
        </header>
        {batch.files ? (
          <FileSelection stage={batch.files} toolsStarting={props.toolsStarting} rows={rows} onBack={props.onBackToLinks} onPark={onPark}
            onAdd={props.onQueueFiles} onSelect={files => onChange({ ...batch, files: { phase: 'confirm', files } })} />
        ) : confirming ? (
          <>
            <p>{t.abandon}</p>
            <footer>
              <button onClick={props.onCancel}>{t.back}</button>
              <button className="primary" data-paste={replace ? 'replace' : 'confirm'} onClick={props.onConfirm}>
                {replace ? t.replace : t.discard}
              </button>
            </footer>
          </>
        ) : editing ? (
          <>
            <textarea
              dir="ltr"
              value={edit}
              rows={9}
              spellCheck={false}
              aria-label={t.editing}
              onChange={(event) => props.setEdit(event.currentTarget.value)}
            />
            {props.issue && (
              <p className="error" role="alert">
                {t[props.issue]}
              </p>
            )}
            <footer>
              <button onClick={props.onCancel}>{t.cancel}</button>
              <button className="primary" data-paste="apply" onClick={props.onApply}>
                {t.apply}
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="paste-tools">
              <strong role="status">{t.selected(selected.length, rows.length)}</strong>
              {skipped && (
                <button data-paste="restore" disabled={checking} onClick={() => {
                  focusRow(skipped.line);
                  onChange({ ...batch, rows: restoreSkipped(rows, props.held), notice: undefined });
                }}>
                  {t.restore}
                </button>
              )}
              <button
                data-paste="select"
                disabled={checking || !rows.some(row => canSelect(row) && !held.has(row))}
                onClick={() => onChange({ ...batch, rows: selectRows(rows, true, props.held), notice: undefined })}
              >
                {t.select}
              </button>
              <button
                data-paste="clear"
                disabled={checking || !first}
                onClick={() => onChange({ ...batch, rows: selectRows(rows, false) })}
              >
                {t.clear}
              </button>
            </div>
            <div className="paste-list">
              {rows.map((row) => (
                <label key={row.line} className="paste-row" data-line={row.line} data-state={row.status}
                  aria-current={row === skip ? 'step' : undefined}>
                  <input
                    type="checkbox"
                    checked={row.selected && !held.has(row)}
                    disabled={checking || held.has(row) || !canToggle(row)}
                    onChange={() => update(row, toggleRow(row))}
                  />
                  <span className="paste-number">{t.line(row.line)}</span>
                  <LinkMark row={row} />
                  {linkHost(row)}
                  <span className="paste-state">
                    {row.status !== 'skipped' && !(checking && batch.active?.line === row.line) && <Icon name={marks[row.status]} />}
                    {checking && batch.active?.line === row.line
                      ? S.checking
                      : row.repeatedLine
                        ? t.repeatedLine(row.repeatedLine)
                        : held.has(row) ? t.uncertain : t[row.status]}
                  </span>
                </label>
              ))}
            </div>
            {!uncertain && (first || hasChoices || exceptions.length > 0) && (
              <div className="paste-order" role="status" aria-atomic="true">
                {first ? (
                  <>
                    <span>{checking ? t.checkingLine : t.next} <strong>{t.line(first.line)}</strong></span>
                    {following && (
                      <>
                        <Icon name="chevronEnd" size={15} />
                        <span>{t.then} <b>{t.line(following.line)}</b></span>
                      </>
                    )}
                    {selected.length > 2 && <span className="paste-more">{t.more(selected.length - 2)}</span>}
                  </>
                ) : skipped ? t.recover : hasChoices ? t.choose : null}
                {exceptions.length > 0 && (
                  <span className="paste-exceptions">
                    {exceptions.map(({ status, count }) => (
                      <span key={status}>{t.counts[status]} <bdi dir="ltr">{count}</bdi></span>
                    ))}
                  </span>
                )}
              </div>
            )}
            {uncertain ? (
              <p role="alert">{props.inspection === 'failed' ? t.inspectFailed : t.warning}</p>
            ) : batch.notice === 'refused' && !checking ? (
              <p role="alert">{t.files.refused}</p>
            ) : failed && !checking ? (
              <p role="alert">{t.failedHint}</p>
            ) : (
              batch.notice && batch.notice !== 'refused' && <p role="status">{t[batch.notice]}</p>
            )}
            <footer>
              {checking ? (
                <button data-paste="stop" onClick={onPark}>
                  {t.stop}
                </button>
              ) : (
                <>
                  <button data-paste="discard" onClick={props.onDiscard}>
                    {t.discard}
                  </button>
                  {!uncertain && (
                    <button data-paste="edit" onClick={props.onEdit}>
                      {t.edit}
                    </button>
                  )}
                  <span />
                  {skip && (
                    <button data-paste="skip" onClick={() => {
                      if (uncertain || selected.length === 1) focusRow(skip.line);
                      update(skip, skipRow(skip));
                    }}>
                      {t.skipLine(skip.line)}
                    </button>
                  )}
                  {uncertain ? (
                    props.inspection === 'checked' ? (
                      <button className="primary" data-paste="retry" onClick={() => update(uncertain, { status: 'known', selected: true })}>
                        {t.confirmRetry}
                      </button>
                    ) : (
                      <button className="primary" data-paste="inspect" disabled={props.inspection === 'reading'} onClick={props.onInspect}>
                        {props.inspection === 'reading' ? t.inspecting : t.inspect}
                      </button>
                    )
                  ) : (
                    <button className={canBundle ? undefined : 'primary'} data-paste={failed ? 'retry' : 'prepare'} disabled={!first} onClick={props.onPrepare}>
                      {failed ? t.retry : first ? t.prepareLine(first.line) : t.prepare}
                      <Icon name="chevronEnd" />
                    </button>
                  )}
                  {canBundle && (
                    <button className="primary" data-paste="files" onClick={props.onCheckFiles}>
                      <Icon name="stack" />{t.files.start}
                    </button>
                  )}
                </>
              )}
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
