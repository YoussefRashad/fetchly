import { useEffect, useMemo, useRef, useState } from 'react';
import type { AddRequest, ProbeResult, Quality, Settings } from '../../../shared/types';
import { errorText } from '../errors';
import { formatBytes } from '../format';
import { type PriorFolder, choiceReady, unsupportedFolder, editFolder, initialFolder, receiveFolder, resetFolder } from '../model/folderChoice';
import { probeThumb } from '../model/thumbTile';
import { classifyAdd, type Outcome } from '../model/pasteBatch';
import { browserSource, type PlaylistChoices } from '../model/smartPaste';
import { S } from '../strings';
import { decodeQuality, encodeQuality, parseLangs, qualityOptions } from './quality';
import { Thumb } from './Thumb';
import { useDialogFocus } from './useDialogFocus';

export interface BatchDialog {
  playlist?: PlaylistChoices;
  select(selected: Set<number>): void;
  pending: boolean;
  start(): boolean;
  retryDir?: PriorFolder;
  finish(outcome: Outcome, retryDir?: PriorFolder): void;
}

interface Props {
  waiting: string | null;
  toolsStarting: boolean;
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

export function AddDialog({ waiting, toolsStarting, requestedQuality, url, probe, handoffId, settings, onAdded, onClose, batch, retry, onUncertain }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);
  // Esc calls close(), so on a hand-off sheet it tells main exactly as the Close button does.
  const onKeyDown = useDialogFocus(root, close, ADD_RETURN_FOCUS);

  const [acknowledged, setAcknowledged] = useState(handoffId === null);
  const closing = useRef(false);
  const [closePending, setClosePending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  // A rejected response can arrive after main recorded the acknowledgement.
  useEffect(() => {
    if (handoffId === null) return;
    let current = true;
    void window.fetchly.handoffShown(handoffId).then(
      (live) => {
        if (!current) return;
        if (live) setAcknowledged(true);
        else onClose();
      },
      () => {
        if (current) setUncertain(true);
      },
    );
    return () => {
      current = false;
    };
    // Once per hand-off: onClose is a new function on every render of the parent.
  }, [handoffId]);

  function close() {
    if (submitting.current || closing.current || batch?.pending) return;
    if (handoffId === null) {
      batch?.finish('closed');
      onClose();
      return;
    }
    closing.current = true;
    setClosePending(true);
    void finishBrowserClose(handoffId);
  }

  async function finishBrowserClose(id: string) {
    const api = window.fetchly;
    // Only a shown slot accepts close. An unacknowledged ready slot accepts decline.
    const ended = await api.handoffClose(id).then(
      closed => closed || api.handoffDeclined(id),
    ).catch(() => false);
    if (ended || await api.handoffTake().then(offer => offer?.handoffId !== id, () => false)) {
      onClose();
      return;
    }
    setUncertain(true);
    closing.current = false;
    setClosePending(false);
  }

  const maxHeight = probe.kind === 'media' && probe.heights.length > 0 ? Math.max(...probe.heights) : null;
  const options = useMemo(() => qualityOptions(maxHeight), [maxHeight]);
  const preferred = encodeQuality(retry?.quality ?? requestedQuality ?? settings.defaultQuality);

  const [quality, setQuality] = useState(options.some((o) => o.value === preferred) ? preferred : 'best');
  const [folder, setFolder] = useState(() => initialFolder(retry ? { dir: retry.dir, mode: retry.folderChoice.mode } : batch?.retryDir));
  const [checking, setChecking] = useState(true);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [picking, setPicking] = useState(false);
  const { dir, preview, mode, confirmed } = folder;
  const blockedPath = unsupportedFolder(dir);
  const changed = mode === 'suggested' && preview && preview.dir !== dir;
  const ask = preview?.askEveryTime ?? settings.askEveryTime;
  const ready = !toolsStarting && !uncertain && !checking && !previewFailed && !picking && choiceReady(folder, ask);
  const destination = S.destination;
  const [langs, setLangs] = useState((retry?.subtitleLangs ?? settings.subtitleLangs).join(', '));
  const available = probe.kind === 'playlist' ? probe.entries.filter((e) => !e.unavailable) : [];
  const [localSelection, setLocalSelection] = useState<Set<number>>(() => new Set(retry?.selectedIndexes ?? available.map((e) => e.index)));
  const selected = batch?.playlist?.selected ?? localSelection;
  const setSelected = batch?.select ?? setLocalSelection;
  const [sending, setBusy] = useState(false);
  const busy = closePending || sending || !!batch?.pending;
  const [error, setError] = useState<string | null>(null);

  const title = probe.kind === 'file' ? probe.fileName : probe.title;
  const thumb = probeThumb(probe);
  const source = handoffId === null ? null : browserSource(url);
  const nothingSelected = probe.kind === 'playlist' && selected.size === 0;

  // A new handoff or paste row remounts this sheet. A late preview cannot replace a manual edit.
  useEffect(() => {
    if (!acknowledged) return;
    let active = true;
    async function check() {
      try {
        const result = await window.fetchly.previewFolder({ url, probe, handoffId });
        if (!active) return;
        if (result.ok) setFolder(last => receiveFolder(last, result.value));
        else setPreviewFailed(true);
      } catch {
        if (active) setPreviewFailed(true);
      } finally {
        if (active) setChecking(false);
      }
    }
    void check();
    return () => { active = false; };
  }, [acknowledged, handoffId, probe, url, revision]);

  function refresh() {
    setChecking(true);
    setPreviewFailed(false);
    setError(null);
    setFolder(last => ({ ...last, confirmed: false }));
    setRevision(last => last + 1);
  }

  function toggle(index: number) {
    const next = new Set(selected);
    if (!next.delete(index)) next.add(index);
    setSelected(next);
  }

  async function browse() {
    setPicking(true);
    try {
      const picked = await window.fetchly.pickFolder();
      if (picked) {
        setFolder(last => editFolder(last, picked, true));
        setError(null);
      }
    } catch {
      setError(S.paste.folderFailed);
    } finally {
      setPicking(false);
    }
  }

  async function submit() {
    if (busy || closing.current || submitting.current || nothingSelected || !ready || (batch && !batch.start())) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    const request: AddRequest = {
      url,
      probe,
      quality: probe.kind === 'file' ? null : decodeQuality(quality),
      subtitleLangs: probe.kind === 'file' ? [] : parseLangs(langs),
      dir,
      folderChoice: { mode, confirmed },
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
      if (batch) batch.finish(outcome, { dir, mode });
      else onUncertain(request);
    } else if (res?.ok) {
      onAdded();
      onClose();
      batch?.finish('added');
    } else {
      submitting.current = false;
      setBusy(false);
      batch?.finish('validation');
      if (res && (res.code === 'chooseFolder' || res.code === 'cannotWriteFolder')) refresh();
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

          {source && <p className="note browser-source">{S.browserSource} <bdi dir="ltr">{source}</bdi></p>}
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

          {waiting && <small className="note">{S.destination.starts} <bdi dir="ltr">{waiting}</bdi></small>}
          {!uncertain && <div className="destination">
            <div className="dest-caption">
              <label htmlFor="add-dir">{S.folder}</label>
              <small role="status">
                {checking ? destination.checking : previewFailed ? destination.failed :
                  changed ? destination.changed : mode === 'manual' ? destination.custom : preview?.matched ?
                    <>{destination[preview.matched.kind]} · <bdi dir="ltr">{preview.matched.value}</bdi></> : destination.default}
              </small>
            </div>
            <div className="row">
              <input id="add-dir" type="text" dir="ltr" value={dir} disabled={picking}
                aria-invalid={blockedPath} aria-describedby={blockedPath ? 'add-dir-warning' : undefined}
                onChange={e => { setFolder(editFolder(folder, e.target.value)); setError(null); }} spellCheck={false} />
              <button type="button" disabled={picking} onClick={() => void browse()}>{S.browse}</button>
            </div>
            {blockedPath && <small className="folder-warning" role="alert" id="add-dir-warning">{destination.unsupported}</small>}
            {preview?.child && <small className="dest-child">{destination.child} · <bdi>{preview.child}</bdi></small>}
            <div className="dest-actions">
              {previewFailed && <button type="button" onClick={refresh}>{destination.refresh}</button>}
              {(changed || mode === 'manual') && preview && !previewFailed && (
                <button type="button" disabled={checking || picking}
                  onClick={() => { setFolder(resetFolder(folder)); setError(null); }}>{destination.reset}</button>
              )}
              {ask && !previewFailed && !changed && (
                <button type="button" className="confirm-folder" disabled={blockedPath || confirmed || !dir.trim() || checking || picking}
                  onClick={() => setFolder({ ...folder, confirmed: true })}>
                  {confirmed ? destination.confirmed : destination.confirm}
                </button>
              )}
            </div>
          </div>}
        </div>

        {toolsStarting && !uncertain && !error && <p className="note" role="status">{S.errors.toolsStarting}</p>}
        {(uncertain || error) && (
          <p className="error" role="alert">
            {uncertain ? S.browserCloseFailed : error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" disabled={busy} onClick={close}>
            {S.close}
          </button>
          <button type="button" className="primary" disabled={busy || nothingSelected || !ready} onClick={() => void submit()}>
            {S.download}
          </button>
        </div>
      </div>
    </div>
  );
}
