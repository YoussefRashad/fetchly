import { useEffect, useMemo, useRef, useState } from 'react';
import type { AddRequest, ProbeResult, Quality, Settings } from '../../../shared/types';
import { errorText } from '../errors';
import { formatBytes } from '../format';
import { probeThumb } from '../model/thumbTile';
import { classifyAdd, type Outcome } from '../model/pasteBatch';
import type { PlaylistChoices } from '../model/smartPaste';
import { S } from '../strings';
import { decodeQuality, encodeQuality, parseLangs, qualityOptions } from './quality';
import { Thumb } from './Thumb';
import { useDialogFocus } from './useDialogFocus';

export interface BatchDialog {
  playlist?: PlaylistChoices;
  select(selected: Set<number>): void;
  pending: boolean;
  start(): boolean;
  finish(outcome: Outcome): void;
}

interface Props {
  batch?: BatchDialog;
  requestedQuality?: Quality;
  retry?: AddRequest;
  onUncertain(request: AddRequest): void;
  url: string;
  probe: ProbeResult;
  /** The browser hand-off this dialog shows (main then uses its stored link); null for a pasted link. */
  handoffId: string | null;
  settings: Settings;
  /** The add succeeded (called just before onClose): App remembers the probe's thumbnail for the toast. */
  onAdded(): void;
  onClose(): void;
}

/**
 * Where focus goes back when the sheet closes and its opener cannot take it: into the drawer when the sheet was over it,
 * else the link field (the Add button is disabled once the field is cleared).
 */
const ADD_RETURN_FOCUS: readonly string[] = ['.dialog.drawer h2', 'header.urlbar input'];

export function AddDialog({ requestedQuality, url, probe, handoffId, settings, onAdded, onClose, batch, retry, onUncertain }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);
  // Esc calls close(), so on a hand-off sheet it tells main exactly as the Close button does.
  const onKeyDown = useDialogFocus(root, close, ADD_RETURN_FOCUS);

  // A hand-off dialog tells main it is showing; false means that hand-off has ended, so the dialog closes. A failed call
  // closes it too: main cannot have recorded the dialog as shown.
  useEffect(() => {
    if (handoffId === null) return;
    let current = true;
    void window.fetchly.handoffShown(handoffId).then(
      (live) => {
        if (current && !live) onClose();
      },
      () => {
        if (current) onClose();
      },
    );
    return () => {
      current = false;
    };
    // Once per hand-off: onClose is a new function on every render of the parent.
  }, [handoffId]);

  function close() {
    if (submitting.current || batch?.pending) return;
    batch?.finish('closed');
    // A failed close is ignored: the dialog closes either way.
    if (handoffId !== null) void window.fetchly.handoffClose(handoffId).catch(() => undefined);
    onClose();
  }

  const maxHeight = probe.kind === 'media' && probe.heights.length > 0 ? Math.max(...probe.heights) : null;
  const options = useMemo(() => qualityOptions(maxHeight), [maxHeight]);
  const preferred = encodeQuality(retry?.quality ?? requestedQuality ?? settings.defaultQuality);

  const [quality, setQuality] = useState(options.some((o) => o.value === preferred) ? preferred : 'best');
  const [dir, setDir] = useState(retry?.dir ?? settings.downloadDir);
  const [langs, setLangs] = useState((retry?.subtitleLangs ?? settings.subtitleLangs).join(', '));
  const available = probe.kind === 'playlist' ? probe.entries.filter((e) => !e.unavailable) : [];
  const [localSelection, setLocalSelection] = useState<Set<number>>(() => new Set(retry?.selectedIndexes ?? available.map((e) => e.index)));
  const selected = batch?.playlist?.selected ?? localSelection;
  const setSelected = batch?.select ?? setLocalSelection;
  const [sending, setBusy] = useState(false);
  const busy = sending || !!batch?.pending;
  const [error, setError] = useState<string | null>(null);

  const title = probe.kind === 'file' ? probe.fileName : probe.title;
  const thumb = probeThumb(probe);
  const nothingSelected = probe.kind === 'playlist' && selected.size === 0;

  function toggle(index: number) {
    const next = new Set(selected);
    if (!next.delete(index)) next.add(index);
    setSelected(next);
  }

  async function browse() {
    try {
      const picked = await window.fetchly.pickFolder();
      if (picked) {
        setDir(picked);
        setError(null);
      }
    } catch {
      setError(S.paste.folderFailed);
    }
  }

  async function submit() {
    if (busy || submitting.current || nothingSelected || !dir.trim() || (batch && !batch.start())) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    const request: AddRequest = {
      url,
      probe,
      quality: probe.kind === 'file' ? null : decodeQuality(quality),
      subtitleLangs: probe.kind === 'file' ? [] : parseLangs(langs),
      dir,
      selectedIndexes: probe.kind === 'playlist' ? [...selected].sort((a, b) => a - b) : null,
      handoffId,
    };
    let res;
    try {
      res = await window.fetchly.add(request);
    } catch {
      res = null;
    }
    const outcome = classifyAdd(res);
    // Only main can resolve a browser hand-off through its original, single-use slot.
    if (handoffId === null && outcome === 'uncertain') {
      onClose();
      if (batch) batch.finish(outcome);
      else onUncertain(request);
    } else if (res?.ok) {
      onAdded();
      onClose();
      batch?.finish('added');
    } else {
      submitting.current = false;
      setBusy(false);
      batch?.finish('validation');
      setError(res ? errorText(res) : S.commandFailed);
    }
  }

  return (
    <div className="backdrop" ref={root} tabIndex={-1} onKeyDown={onKeyDown} role="dialog" aria-modal="true" aria-label={S.addTitle}>
      <div className="dialog sheet">
        <h2 tabIndex={-1}>{S.addTitle}</h2>
        <div className="dialog-body" inert={busy}>
          <div className="probe-head">
            {/* A fixed 16:9 box for every probe kind, so the header height does not depend on the image. */}
            <span className="probe-thumb">
              <Thumb src={thumb.src} icon={thumb.icon} />
            </span>
            <strong dir="auto" title={title}>
              {title}
            </strong>
          </div>

          {probe.kind === 'file' ? (
            <>
              <p>
                {S.fileSize}: <bdi dir="ltr">{formatBytes(probe.size)}</bdi>
              </p>
              {!probe.resumable && <p className="note">{S.cannotResume}</p>}
            </>
          ) : (
            <>
              <label>
                {S.quality}
                <select value={quality} onChange={(e) => setQuality(e.target.value)}>
                  {options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {S.subtitles}
                <input type="text" dir="ltr" value={langs} onChange={(e) => setLangs(e.target.value)} spellCheck={false} />
                <small>{S.subtitlesHint}</small>
              </label>
            </>
          )}

          {probe.kind === 'playlist' && (
            <fieldset className="entries">
              <legend>{S.selected(selected.size, available.length)}</legend>
              {batch?.playlist?.changed && <p role="status">{S.paste.changed}</p>}
              <div className="entries-actions">
                <button type="button" onClick={() => setSelected(new Set(available.map((e) => e.index)))}>
                  {S.selectAll}
                </button>
                <button type="button" onClick={() => setSelected(new Set())}>
                  {S.selectNone}
                </button>
              </div>
              <ul>
                {probe.entries.map((entry) => (
                  <li key={entry.index} className={entry.unavailable ? 'muted' : undefined}>
                    <label>
                      <input
                        type="checkbox"
                        disabled={entry.unavailable}
                        checked={!entry.unavailable && selected.has(entry.index)}
                        onChange={() => toggle(entry.index)}
                      />
                      <span className="num">{entry.index}</span>
                      <span dir="auto">{entry.title}</span>
                      {entry.unavailable && <em>{S.entryReasons[entry.reason ?? 'unavailable']}</em>}
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          )}

          <label>
            {S.folder}
            <span className="row">
              <input type="text" dir="ltr" value={dir} onChange={(e) => setDir(e.target.value)} spellCheck={false} />
              <button type="button" onClick={() => void browse()}>
                {S.browse}
              </button>
            </span>
          </label>
        </div>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" disabled={busy} onClick={close}>
            {S.close}
          </button>
          <button type="button" className="primary" disabled={busy || nothingSelected || dir.trim() === ''} onClick={() => void submit()}>
            {S.download}
          </button>
        </div>
      </div>
    </div>
  );
}
