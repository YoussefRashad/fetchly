import { useEffect, useMemo, useRef, useState } from 'react';
import { channelSource, isChannelId } from '../../../shared/channel';
import type { AddRequest, Group, Job, ProbeResult, Quality, Settings } from '../../../shared/types';
import { errorText } from '../errors';
import { formatBytes } from '../format';
import { type PriorFolder, choiceReady, unsupportedFolder, editFolder, initialFolder, receiveFolder, resetFolder } from '../model/folderChoice';
import { probeThumb } from '../model/thumbTile';
import { classifyAdd, type Outcome } from '../model/pasteBatch';
import { browserSource, type PlaylistChoices } from '../model/smartPaste';
import { maxVideos, playlistId, playlistLink, syncReview } from '../model/playlistSync';
import { SavePlaylist, savedPlaylists } from './PlaylistSync';
import { knownIds } from '../model/addedDownload';
import { S } from '../strings';
import { decodeQuality, encodeQuality, parseLangs, qualityOptions } from './quality';
import { Thumb } from './Thumb';
import { useDialogFocus } from './useDialogFocus';

function CopyChannel({ id }: { id: string }) {
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);
  const text = S.destination;
  async function copy() {
    try {
      await navigator.clipboard.writeText(id);
      setResult('copied');
    } catch {
      setResult('failed');
    }
  }
  return <>
    <button type="button" className="channel-copy" onClick={() => void copy()}>{text.channelCopy}</button>
    <small role="status">
      {result === 'copied' && text.channelCopied}
      {result === 'failed' && <>{text.channelCopyFailed} {text.channelId} <bdi className="channel-value" dir="ltr">{id}</bdi></>}
    </small>
  </>;
}

export interface BatchDialog {
  playlist?: PlaylistChoices;
  select(selected: Set<number>): void;
  pending: boolean;
  start(): boolean;
  retryDir?: PriorFolder;
  finish(outcome: Outcome, retryDir?: PriorFolder): void;
}

interface Props {
  jobs: Job[];
  groups: Group[];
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
  onClip?(): void;
  /** `known` holds what the queue held just before the add. */
  onAdded(known: ReadonlySet<string>): void;
  onClose(): void;
}

/**
 * Where focus goes back when the sheet closes and its opener cannot take it: into the drawer when the sheet was over it,
 * else the link field (the Add button is disabled once the field is cleared).
 */
const ADD_RETURN_FOCUS: readonly string[] = ['.dialog.drawer h2', 'header.urlbar input'];

export function AddDialog({ jobs, groups, waiting, toolsStarting, requestedQuality, url, probe, handoffId, settings, onClip, onAdded, onClose, batch, retry, onUncertain }: Props) {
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
  // The first save takes a baseline without changing the choices in this sheet. Browser
  // offers and batch rows retain their existing, independent confirmation workflows.
  const listId = handoffId === null && !batch && probe.kind === 'playlist' ? playlistId(url) : null;
  const [saved] = useState(() => listId ? savedPlaylists.review(probe) : undefined);
  const sourceUrl = saved ? playlistLink(saved.id) : url;
  // The folder depends on the playlist title. Keep the sanitized preview stable
  // as jobs progress so it cannot reset a folder confirmation during review.
  const sourceProbe = useMemo(() => saved && probe.kind === 'playlist'
    ? { ...probe, entries: syncReview(probe.entries, saved.seen, []) } : probe, [probe, saved]);
  const entries = useMemo(() => {
    if (sourceProbe.kind !== 'playlist') return [];
    return saved ? syncReview(sourceProbe.entries, [], jobs) : sourceProbe.entries;
  }, [sourceProbe, jobs, saved]);
  const available = entries.filter(e => !e.unavailable);
  const [localSelection, setLocalSelection] = useState<Set<number>>(() => new Set(retry?.selectedIndexes ?? available.map((e) => e.index)));
  // A newer queue snapshot can make a previously ticked item ineligible during review.
  const selected = saved ? new Set(entries.filter(e => localSelection.has(e.index)).map(e => e.index))
    : batch?.playlist?.selected ?? localSelection;
  const overflow = !!saved && selected.size + saved.seen.length > maxVideos;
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
        const result = await window.fetchly.previewFolder({ url: sourceUrl, probe: sourceProbe, handoffId });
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
  }, [acknowledged, handoffId, sourceProbe, sourceUrl, revision]);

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
    if (busy || closing.current || submitting.current || nothingSelected || overflow || !ready || (batch && !batch.start())) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    const request: AddRequest = {
      url: sourceUrl,
      // Queue.add includes skipped placeholders regardless of selection. A sync has none.
      probe: saved && probe.kind === 'playlist' ? { ...probe, entries } : probe,
      quality: probe.kind === 'file' ? null : decodeQuality(quality),
      subtitleLangs: probe.kind === 'file' ? [] : parseLangs(langs),
      dir,
      folderChoice: { mode, confirmed },
      selectedIndexes: probe.kind === 'playlist' ? [...selected].sort((a, b) => a - b) : null,
      handoffId,
    };
    const known = knownIds({ jobs, groups });
    let res;
    try {
      res = await window.fetchly.add(request);
    } catch {
      res = null;
    }
    const outcome = classifyAdd(res);
    if (saved && outcome === 'added') savedPlaylists.record(saved, entries, selected);
    // Only main can resolve a browser hand-off through its original, single-use slot.
    if (handoffId === null && outcome === 'uncertain') {
      if (saved) savedPlaylists.check(sourceUrl, request.probe);
      onClose();
      if (batch) batch.finish(outcome, { dir, mode });
      else onUncertain(request);
    } else if (res?.ok) {
      onAdded(known);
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
              {onClip && probe.resumable && /\.mp4$/iu.test(probe.fileName) &&
                <button type="button" disabled={busy} onClick={onClip}>{S.mediaTools.remote}</button>}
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

          {listId && !saved && !retry && probe.kind === 'playlist' &&
            <SavePlaylist id={listId} entries={probe.entries} />}
          {saved && <div role="status">
            <strong>{S.playlistSync.review}</strong>
            <p className="note">{entries.length ? S.playlistSync.summary : S.playlistSync.empty}</p>
          </div>}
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
                {entries.map((entry) => (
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
              {probe.kind !== 'file' && isChannelId(probe.channelId) && channelSource(sourceUrl) &&
                <CopyChannel key={probe.channelId} id={probe.channelId} />}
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
        {(uncertain || error || overflow) && (
          <p className="error" role="alert">
            {uncertain ? S.browserCloseFailed : overflow ? S.playlistSync.tooMany : error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" disabled={busy} onClick={close}>
            {S.close}
          </button>
          <button type="button" className="primary" disabled={busy || nothingSelected || overflow || !ready} onClick={() => void submit()}>
            {S.download}
          </button>
        </div>
      </div>
    </div>
  );
}
