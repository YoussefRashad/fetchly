import { useCallback, useRef, useState } from 'react';
import { knownIds } from './model/addedDownload';
import type { AddRequest, ProbeResult, Snapshot } from '../../shared/types';
import type { BatchDialog } from './components/AddDialog';
import { PasteReview } from './components/PasteReview';
import { begin, finishAdd, park, reconcile, settleProbe, startAdd, updateRow, type Batch } from './model/pasteBatch';
import { parsePaste, pasteKey, type ParsedPaste } from './model/smartPaste';
import { checkFiles, queueFiles } from './model/directBatch';

interface Props {
  snapshot: { readonly current: Snapshot };
  toolsStarting: boolean;
  onProbeStart(): number;
  onProbeEnd(token: number): boolean;
  invalidateProbe(): void;
  openAdding(next: { url: string; probe: ProbeResult; handoffId: null; batchId?: string; retry?: AddRequest }): void;
  onInspect(): Promise<boolean>;
  /** At least one file was added, so the list must show it. */
  onAdded(urls: string[], known: ReadonlySet<string>): void;
}

type Parsed = Extract<ParsedPaste, { ok: true }>;
export type Inspection = 'idle' | 'reading' | 'failed' | 'checked';

function useInspection(read: Props['onInspect']) {
  const [state, setState] = useState<Inspection>('idle');
  const attempt = useRef(0);
  function reset() {
    ++attempt.current;
    setState('idle');
  }
  async function inspect() {
    const id = ++attempt.current;
    setState('reading');
    const ok = await read().catch(() => false);
    if (id === attempt.current) setState(ok ? 'checked' : 'failed');
  }
  return { state, inspect, reset };
}

export function usePasteBatch({ snapshot, toolsStarting, onProbeStart, onProbeEnd, invalidateProbe, openAdding, onInspect, onAdded }: Props) {
  const generation = useRef(0);
  const current = useRef<Batch | null>(null);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [revision, setRevision] = useState(0);
  const [issue, setIssue] = useState<'empty' | 'limit'>();
  const [replacement, setReplacement] = useState<Parsed>();
  const [edit, setEdit] = useState<string>();
  const [editing, setEditing] = useState(false);
  // A single link can be added while another review is parked. Keep their choices separate.
  const [singles, setSingles] = useState<AddRequest[]>([]);
  const single = singles[0];
  const held = new Set(singles.map(request => pasteKey(request.url)));
  const ordinary = useInspection(onInspect);
  const inspection = useInspection(onInspect);
  const [discard, setDiscard] = useState(false);

  // Event handlers, IPC replies and the next click must see the same owner before React commits.
  const save = useCallback((next: Batch | null) => {
    current.current = next;
    setBatch(next);
  }, []);

  const preempt = useCallback(() => {
    const state = current.current;
    if (!state || state.phase === 'adding' || state.phase === 'pending') return;
    if (state.phase === 'probing' || state.files?.phase === 'checking') invalidateProbe();
    setEditing(false);
    // The field already gave these links away, so the question waits with the review.
    setDiscard(false);
    setIssue(undefined);
    save(park(state));
  }, [save, invalidateProbe]);

  function interruptInspection() {
    if (inspection.state === 'reading') inspection.reset();
    if (ordinary.state === 'reading') ordinary.reset();
  }

  function resume() {
    const state = current.current;
    if (state?.phase !== 'parked') return;
    interruptInspection();
    invalidateProbe();
    setRevision((n) => n + 1);
    setIssue(undefined);
    if (!state.rows.length) setEditing(true);
    save({ ...state, phase: 'review' });
  }

  function openLinks() {
    if (current.current) return false;
    invalidateProbe();
    setRevision(n => n + 1);
    setEdit('');
    setEditing(true);
    setIssue(undefined);
    save({ text: '', rows: [], phase: 'review', active: null, added: new Set() });
    return true;
  }

  function replace(parsed: Parsed) {
    setReplacement(undefined);
    setEdit(undefined);
    inspection.reset();
    if (ordinary.state === 'reading') ordinary.reset();
    save({ text: parsed.text, rows: parsed.rows, phase: 'review', active: null, added: new Set() });
  }

  function acceptDrop(text: string, uriList = false) {
    const state = current.current;
    if (state && (state.phase !== 'parked' || state.files?.phase === 'adding')) return false;
    let parsed = parsePaste(text, snapshot.current, [], uriList);
    // Links that still wait for an answer stay with the new ones.
    if (parsed.ok && replacement) parsed = parsePaste(replacement.text + '\n' + parsed.text, snapshot.current);
    if (!parsed.ok) {
      setIssue(parsed.reason);
      return false;
    }
    if (state) {
      resume();
      setReplacement(parsed);
    } else {
      invalidateProbe();
      setRevision((n) => n + 1);
      setIssue(undefined);
      replace(parsed);
    }
    return true;
  }

  async function checkSelected() {
    const state = current.current;
    if (!state || state.phase !== 'review' || state.files || state.rows.some(r => r.status === 'uncertain')) return;
    let owner = state;
    const files = await checkFiles(state, held, snapshot.current, {
      stopped: () => owner !== current.current,
      progress(line, index, total) {
        owner = { ...state, files: { phase: 'checking', line, index, total } };
        save(owner);
      },
      async probe(url) {
        const token = onProbeStart();
        const result = await window.fetchly.probe(url, token).catch(() => null);
        if (!onProbeEnd(token) && owner === current.current) preempt();
        return result?.ok ? result.value : null;
      },
      previewFolder: input => window.fetchly.previewFolder(input),
    });
    if (owner === current.current && files.length) save({ ...state, files: { phase: 'confirm', files } });
  }

  function backToLinks() {
    const state = current.current;
    if (!state?.files || state.files.phase === 'adding') return;
    if (state.files.phase === 'checking') invalidateProbe();
    save({ ...state, files: undefined });
  }

  async function queueSelected() {
    if (toolsStarting) return;
    const state = current.current;
    if (state?.phase !== 'review' || state.files?.phase !== 'confirm') return;
    const known = knownIds(snapshot.current);
    const result = await queueFiles(state, state.files.files, {
      stopped: () => current.current?.phase !== 'review' ||
        (current.current.files?.phase === 'adding' && !!current.current.files.stopping),
      progress: (line, index, total) => save({ ...state, files: { phase: 'adding', line, index, total } }),
      snapshot: () => window.fetchly.snapshot(),
      add: request => window.fetchly.add(request),
    });
    const live = current.current;
    if (live?.files?.phase !== 'adding') return;
    const added = result.rows.filter((row, i) => row.status === 'added' && state.rows[i]?.status !== 'added');
    if (added.length > 0) onAdded(added.map(row => row.url), known);
    if (result.rows.every(row => ['added', 'repeat', 'invalid'].includes(row.status))) {
      setEdit(undefined);
      inspection.reset();
      return save(null);
    }
    const uncertain = result.rows.some(row => row.status === 'uncertain');
    if (uncertain) inspection.reset();
    save({ ...result, phase: uncertain ? 'parked' : live.phase, files: undefined });
  }

  async function prepare() {
    const state = current.current;
    if (!state || state.phase !== 'review') return;
    const id = String(++generation.current);
    const next = begin(state, snapshot.current, id, held);
    save(next);
    if (!next.active) return;
    const row = next.rows.find((r) => r.line === next.active?.line)!;
    const token = onProbeStart();
    let probe: ProbeResult | null = null;
    try {
      const result = await window.fetchly.probe(row.url, token);
      if (result.ok) probe = result.value;
    } catch {
      // Probe failures are safe to retry, but their text can contain the original link.
    }
    const owns = onProbeEnd(token);
    const live = current.current;
    if (!live || live.active?.id !== id) return;
    if (!owns) return save(park(live));
    const settled = settleProbe(live, id, !!probe);
    if (!probe) return save(settled);
    save(probe.kind === 'playlist'
      ? updateRow(settled, row.line, { playlist: reconcile(probe.entries, row.playlist) })
      : settled);
    openAdding({ url: row.url, probe, handoffId: null, batchId: id });
  }

  function addProps(id: string | undefined, probe: ProbeResult): { batch?: BatchDialog } {
    if (!id || batch?.active?.id !== id) return {};
    const line = batch.active.line;
    const playlist = probe.kind === 'playlist' ? batch.rows.find((row) => row.line === line)?.playlist : undefined;
    return {
      batch: {
        playlist,
        retryDir: batch.rows.find(row => row.line === line)?.retryDir,
        pending: batch.phase === 'pending',
        select(selected) {
          const live = current.current;
          if (playlist && live?.phase === 'adding' && live.active?.id === id) {
            save(updateRow(live, line, { playlist: { ...playlist, selected } }));
          }
        },
        start() {
          const live = current.current;
          if (!live) return false;
          const next = startAdd(live, id);
          if (next === live) return false;
          save(next);
          return true;
        },
        finish(outcome, retryDir) {
          const live = current.current;
          if (!live) return;
          const next = finishAdd(live, id, outcome, probe.kind);
          if (next === live) return;
          // A zero selection alone can still hide retryable or skipped work.
          if (outcome === 'added' && next.rows.every(({ status }) =>
            status === 'added' || status === 'repeat' || status === 'invalid')) {
            setEdit(undefined);
            inspection.reset();
            save(null);
            return;
          }
          save(outcome === 'uncertain' ? updateRow(next, line, { retryDir }) : next);
          if (outcome === 'uncertain') inspection.reset();
          if (outcome === 'added') void prepare();
        },
      },
    };
  }

  function inspect() {
    preempt();
    void inspection.inspect();
  }

  const visible = batch?.phase === 'review' || batch?.phase === 'probing';
  const uncertain = batch?.rows.find((row) => row.status === 'uncertain');
  const review = visible && (
    <PasteReview
      toolsStarting={toolsStarting}
      batch={batch}
      held={held}
      inspection={inspection.state}
      discard={discard}
      replace={!!replacement}
      issue={issue}
      edit={editing ? edit : undefined}
      setEdit={setEdit}
      onInspect={inspect}
      onEdit={() => {
        setEdit(edit ?? batch.text);
        setEditing(true);
      }}
      onPark={() => {
        if (!batch.rows.length && !edit && !replacement) {
          setEditing(false);
          setIssue(undefined);
          save(null);
        } else preempt();
      }}
      onCheckFiles={() => void checkSelected()}
      onQueueFiles={() => void queueSelected()}
      onBackToLinks={backToLinks}
      onPrepare={() => void prepare()}
      onChange={next => {
        // Restoring a skipped, unconfirmed Add must never reuse another row's queue check.
        if (next.rows.find(row => row.status === 'uncertain')?.url !== uncertain?.url) inspection.reset();
        save(next);
      }}
      onDiscard={() => setDiscard(true)}
      onCancel={() => {
        setReplacement(undefined);
        setDiscard(false);
        setIssue(undefined);
        if (!replacement && !discard) {
          setEditing(false);
          if (!batch.rows.length) {
            setEdit(undefined);
            save(null);
          }
        }
      }}
      onConfirm={() => {
        if (replacement) replace(replacement);
        else {
          setDiscard(false);
          setEdit(undefined);
          save(null);
        }
      }}
      onApply={() => {
        if (edit === undefined) return;
        const parsed = parsePaste(edit, snapshot.current, batch.rows);
        if (!parsed.ok) return setIssue(parsed.reason);
        setEditing(false);
        setEdit(undefined);
        setIssue(undefined);
        save({ ...batch, text: parsed.text, rows: parsed.rows, notice: undefined });
      }}
    />
  );
  const urlProps = {
    reviewRevision: revision,
    onReview: acceptDrop,
    resumeReview: batch?.phase === 'parked' ? resume : undefined,
    inspectQueue: inspect,
    uncertainUrl: uncertain?.url,
    held,
    inspection: uncertain && batch?.phase === 'parked' ? { state: inspection.state, line: uncertain.line } : undefined,
    single: single && {
      inspection: ordinary.state,
      inspect: ordinary.inspect,
      skip: clearSingle,
      retry() {
        if (ordinary.state !== 'checked') return;
        invalidateProbe();
        openAdding({ url: single.url, probe: single.probe, handoffId: null, retry: single });
      },
    },
    pasteIssue: visible ? undefined : issue,
  };
  function parkSingle(request: AddRequest) {
    ordinary.reset();
    const key = pasteKey(request.url);
    setSingles(previous => [request, ...previous.filter(item => pasteKey(item.url) !== key)]);
  }
  function clearSingle() {
    if (!single) return;
    ordinary.reset();
    setSingles(previous => previous.filter(item => item !== single));
  }
  return { visible, review, urlProps, addProps, preempt, interruptInspection, acceptDrop, parkSingle, clearSingle,
    openLinks, canStart: !batch };
}
