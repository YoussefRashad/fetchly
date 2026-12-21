import { createContext, useEffect, useId, useRef, useState } from 'react';
import type { Job } from '../../../shared/types';
import { MEDIA_HEIGHTS, MEDIA_KINDS, type MediaHeight, type MediaRequest, type PageItem } from '../../../shared/mediaTasks';
import { formatBytes } from '../format';
import { mediaFailureText } from '../mediaStrings';
import { canEdit, clock, copyChange, initialClipEnd, parseClock, rangeIssue, videoLabels, type ToolTarget } from '../model/mediaTools';
import { S } from '../strings';
import { Icon } from './Icon';
import { useDialogFocus } from './useDialogFocus';
import '../mediaTools.css';

export const LibraryContext = createContext(false);
export const MediaContext = createContext<(target: ToolTarget) => void>(() => undefined);

type Props = {
  target: ToolTarget;
  jobs: Job[];
  inert: boolean;
  close(): void;
  resumeReview?: () => void;
  review(links: string[]): boolean;
};

function itemLabel(url: string) {
  const parsed = new URL(url);
  const name = parsed.pathname.split('/').pop() || parsed.hostname;
  try { return decodeURIComponent(name).replace(/[\p{Cc}\p{Cf}]/gu, ''); } catch { return name; }
}

function MediaName({ url }: { url: string }) {
  const name = itemLabel(url);
  const chars = Array.from(name);
  return <bdi title={name}>{chars.length <= 80 ? name :
    chars.slice(0, 44).join('') + '…' + chars.slice(-32).join('')}</bdi>;
}

type SavedCopy = { fileName: string; bytes: number; sourceBytes?: number };

function CopySummary({ file, conversion }: { file: SavedCopy; conversion: boolean }) {
  const t = S.mediaTools;
  const change = copyChange(file.sourceBytes, file.bytes);
  const difference = !change ? t.sizeMatch : change.percent === null ? t[change.direction] :
    change.direction === 'smaller' ? t.lessBy(change.percent) : t.moreBy(change.percent);
  return <div role="status" className="media-result">
    <div className="media-saved"><Icon name="check" size={26} /><bdi>{file.fileName}</bdi></div>
    <div className="media-sizes">
      {conversion && file.sourceBytes !== undefined && <dl>
        <dt>{t.originalSize}</dt><dd><bdi dir="ltr">{formatBytes(file.sourceBytes)}</bdi></dd>
      </dl>}
      <dl>
        <dt>{t.copySize}</dt><dd><bdi dir="ltr">{formatBytes(file.bytes)}</bdi></dd>
      </dl>
      {conversion && file.sourceBytes !== undefined &&
        <strong className="media-change" data-size={change?.direction}>{difference}</strong>}
    </div>
  </div>;
}

export function MediaDialog({ target, jobs, inert, close, resumeReview, review }: Props) {
  const t = S.mediaTools;
  const [id] = useState(() => crypto.randomUUID());
  const [url, setUrl] = useState('url' in target ? target.url : '');
  const [jobId, setJobId] = useState('jobId' in target ? target.jobId : '');
  const [duration, setDuration] = useState(0);
  const [start, setStart] = useState('00:00');
  const [end, setEnd] = useState('00:30');
  const [height, setHeight] = useState<MediaHeight>(MEDIA_HEIGHTS[0]);
  const [results, setResults] = useState<{ items: PageItem[]; truncated: boolean } | null>(null);
  const [kind, setKind] = useState<'all' | PageItem['kind']>('all');
  const [indexes, setIndexes] = useState<number[]>([]);
  const [unavailable, setUnavailable] = useState<number[]>([]);
  const shown = results?.items.flatMap((item, i) => kind === 'all' || item.kind === kind ? [i] : []) ?? [];
  const labelsOnPage = results?.items.map(item => itemLabel(item.url)) ?? [];
  const allShown = shown.length > 0 && shown.every(i => indexes.includes(i));
  const blocked = indexes.some(i => unavailable.includes(i));
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<SavedCopy | null>(null);
  const [busy, setBusy] = useState<'checking' | 'saving' | 'wait' | null>(null);
  const [percent, setPercent] = useState<number | undefined>();
  const guard = useRef(false);
  const mounted = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const heading = useId();
  const onKey = useDialogFocus(root, dismiss, ['[data-control="library"]']);
  const { mode } = target;
  const resumeFirst = mode === 'find' ? resumeReview : undefined;
  const source = mode === 'convert' || mode === 'clip' ? jobs.filter(canEdit) : [];
  const labels = mode === 'convert' ? videoLabels(source) : [];
  const job = source.find(j => j.id === jobId);
  const online = mode === 'find' || mode === 'remote';
  const inspecting = !file && !results && !duration && mode !== 'convert';
  const from = parseClock(start), to = parseClock(end);
  const issue = duration ? rangeIssue(from, to, duration, mode === 'remote') : null;
  const title = mode === 'remote' ? t.remote : mode === 'find' ? t.find : mode === 'clip' ? t.local : t.convert;
  const apply = resumeFirst ? t.resume : file ? S.openFolder : results ? t.review : mode === 'find' ? t.scan : inspecting ? t.check :
    mode === 'convert' ? t.copy : t.clip;
  const disabled = resumeFirst || file ? false : results ? !indexes.length : online ? !url.trim() || !!issue : !job || !!issue;

  useEffect(() => {
    mounted.current = true;
    const off = window.fetchly.onMediaProgress((key, pct) => {
      if (key === id && mounted.current) setPercent(pct);
    });
    return () => {
      mounted.current = false;
      off();
      void window.fetchly.mediaTask({ id, action: 'forget' }).catch(() => undefined);
    };
  }, [id]);

  function dismiss() {
    if (!guard.current) return close();
    setBusy('wait');
    void window.fetchly.mediaTask({ id, action: 'cancel' }).catch(() => undefined);
  }

  async function submit() {
    if (disabled || guard.current || inert) return;
    if (resumeFirst) {
      close();
      resumeFirst();
      return;
    }
    let cmd: MediaRequest;
    if (file) cmd = { id, action: 'reveal' };
    else if (results) cmd = { id, action: 'review', indexes: [...indexes].sort((a, b) => a - b) };
    else if (mode === 'find') cmd = { id, action: 'find', url: url.trim() };
    else if (mode === 'convert') cmd = { id, action: 'convert', jobId, height };
    else if (inspecting) cmd = mode === 'remote' ? { id, action: 'inspectLink', url: url.trim() } :
      { id, action: 'inspectLocal', jobId };
    else if (from !== null && to !== null) cmd = mode === 'remote'
      ? { id, action: 'remote', url: url.trim(), startMs: from, endMs: to }
      : { id, action: 'clip', jobId, startMs: from, endMs: to };
    else return;
    guard.current = true;
    setError(null);
    setUnavailable([]);
    setPercent(undefined);
    setBusy(file || results || inspecting ? 'checking' : 'saving');
    try {
      const reply = await window.fetchly.mediaTask(cmd);
      if (!mounted.current) return;
      if (!reply.ok) {
        if (reply.unavailable?.length && results) {
          setUnavailable(reply.unavailable);
          setKind('all');
          root.current?.querySelector('.media-scroll')?.scrollTo(0, 0);
        } else if (reply.code === 'sourceChanged' && (cmd.action === 'clip' || cmd.action === 'remote')) {
          setDuration(0);
          setError(t.recheck);
        } else setError(mediaFailureText(t, reply.code));
      } else if ('durationMs' in reply) {
        const end = initialClipEnd(reply.durationMs, mode === 'remote');
        if (end === null) {
          setError(t.tooShort);
          return;
        }
        setDuration(reply.durationMs);
        setStart(clock(0));
        setEnd(clock(end));
      } else if ('items' in reply) {
        setResults(reply);
        setIndexes([]);
        setKind('all');
      } else if ('links' in reply) {
        if (!review(reply.links)) setError(t.parked);
      } else if ('fileName' in reply) setFile(reply);
    } catch {
      if (mounted.current) setError(t.errors.failed);
    } finally {
      guard.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  function boundary(which: 'start' | 'end', value: string, change: (s: string) => void) {
    function update(next: string) {
      change(next);
      setError(null);
    }
    return <div>
      <label>{t[which]}
        <input data-media={which} value={value} dir="ltr" maxLength={12} placeholder="00:00"
          onChange={e => update(e.target.value)} aria-invalid={!!issue} />
      </label>
      <input dir="ltr" type="range" min={0} max={duration} step={1} value={parseClock(value) ?? 0}
        aria-label={t[which]} aria-valuetext={value} onChange={e => update(clock(Number(e.target.value)))} />
    </div>;
  }

  return <div className="backdrop media-backdrop" role="dialog" aria-modal="true" aria-labelledby={heading}
    inert={inert} ref={root} onKeyDown={onKey}>
    <form className="dialog media-dialog" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <div className="media-heading">
        <h2 tabIndex={-1} id={heading}>{file ? t.saved : title}</h2>
        <button className="icon-btn" type="button" disabled={!!busy} onClick={dismiss} aria-label={S.close}><Icon name="close" /></button>
      </div>
      <div className="media-scroll">
        <fieldset className="media-fields" disabled={!!busy}>
          {resumeFirst ? <p>{t.parked}</p> : file ? <CopySummary file={file} conversion={mode === 'convert'} /> :
          <>
            {online ? inspecting ? <>
              <label>{mode === 'remote' ? t.direct : t.page}
                <input type="url" dir="ltr" value={url} placeholder="https://" maxLength={8192}
                  onChange={e => { setUrl(e.target.value); setError(null); }} />
              </label>
              <p>{mode === 'remote' ? t.remoteHint : t.pageHint}</p>
            </> : <div className="media-source">
              <bdi>{itemLabel(url.trim())}</bdi>
              <button type="button" onClick={() => { setResults(null); setDuration(0); setError(null); }}>{t.edit}</button>
            </div> : mode === 'convert' ? source.length ? <label>{t.select}
              <select value={job?.id ?? ''} onChange={e => { setJobId(e.target.value); setError(null); }}>
                {!job && <option value="" disabled>{t.select}</option>}
                {source.map((j, i) => <option key={j.id} value={j.id} dir="auto">{labels[i]}</option>)}
              </select>
            </label> : <p>{t.empty}</p> : <bdi>{job?.fileName ?? t.errors.sourceChanged}</bdi>}
            {mode === 'convert' && job && <>
              <p>{t.preserve}</p>
              <div className="media-presets">
                {MEDIA_HEIGHTS.map(h => <button type="button" key={h} data-height={h}
                  className="media-preset" aria-pressed={height === h} onClick={() => setHeight(h)}>
                  <strong dir="ltr">{h}p</strong>{t.presets[h]}
                </button>)}
              </div>
            </>}
            {duration > 0 && <>
              <div className="media-ruler" aria-hidden="true" dir="ltr">
                {!issue && <i style={{ left: (from! / duration * 100) + '%', width: ((to! - from!) / duration * 100) + '%' }} />}
              </div>
              <div className="media-time" dir="ltr"><span>00:00</span><span>{clock(duration)}</span></div>
              <div className="media-bounds">{boundary('start', start, setStart)}{boundary('end', end, setEnd)}</div>
              <p>{t.format}</p>
            </>}
            {(mode === 'convert' && job || duration > 0) && <p>{t.session}</p>}
            {results && (results.items.length === 0 ? <p role="status">{t.noResults}</p> : <>
              <div className="media-tabs">
                {(['all', ...MEDIA_KINDS] as const).map(k => <button key={k} type="button" aria-pressed={kind === k}
                  onClick={() => setKind(k)}>{k === 'all' ? S.filters.all : k === 'video' ? t.videos : t.images}
                  {' '}{results.items.filter(x => k === 'all' || x.kind === k).length}</button>)}
                <button type="button" data-media="toggle" disabled={!shown.length}
                  onClick={() => setIndexes(allShown ? indexes.filter(i => !shown.includes(i)) :
                    [...new Set([...indexes, ...shown])])}>{allShown ? t.clearShown : t.selectShown}</button>
              </div>
              {blocked && <div className="media-warning">
                <span role="alert">{t.problem}</span>
                <button type="button" data-media="skip"
                  onClick={() => setIndexes(indexes.filter(i => !unavailable.includes(i)))}>{t.skip}</button>
              </div>}
              <div className="media-grid">
                {results.items.map((item, index) => (kind === 'all' || item.kind === kind) && <label
                  key={index} className="media-choice">
                  <input type="checkbox" checked={indexes.includes(index)} onChange={e =>
                    setIndexes(e.target.checked ? [...indexes, index] : indexes.filter(i => i !== index))} />
                  <Icon name={item.kind === 'video' ? 'film' : 'atlas'} size={25} />
                  <span className="media-choice-info">
                    <MediaName url={item.url} />
                    <small dir="ltr">{new URL(item.url).hostname}</small>
                  </span>
                  <span className="media-choice-meta">
                    {unavailable.includes(index) && <strong className="media-error">{t.unavailable}</strong>}
                    {item.variant ? <small dir="ltr">{item.variant.replace(/x$/u, '×').replace(/w$/u, ' px')}</small> :
                      item.width && item.height ? <small dir="ltr">{item.width} × {item.height}</small> : null}
                    {labelsOnPage.indexOf(labelsOnPage[index]!) !== labelsOnPage.lastIndexOf(labelsOnPage[index]!) &&
                      <small dir="ltr">#{index + 1}</small>}
                  </span>
                </label>)}
              </div>
              <p>{results.truncated && t.truncated + ' '}{t.reviewHint}</p>
            </>)}
          </>}
          {busy === 'saving' && <progress max={100} value={percent} aria-label={t.saving} />}
        </fieldset>
      </div>
      {error && <p className="media-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <span role="status" className={issue ? 'media-error' : undefined}>{busy ? t[busy] : file ? '' :
          results ? indexes.length + ' ' + t.selected : issue ? t[issue] :
            duration ? <>{t.duration} <bdi dir="ltr">{clock(to! - from!)}</bdi></> : ''}</span>
        {busy && <button type="button" onClick={dismiss} disabled={busy === 'wait'}>{S.verbs.cancel}</button>}
        {!busy && <button className="primary" data-media="apply" disabled={disabled}>{apply}</button>}
      </div>
    </form>
  </div>;
}
