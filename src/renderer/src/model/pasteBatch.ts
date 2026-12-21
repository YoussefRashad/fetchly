import type { PlaylistEntry, ProbeResult } from '../../../shared/types';
import { knownUrls, pasteKey, type Links, type PasteRow, type PlaylistChoices } from './smartPaste';
import type { FileReview } from './directBatch';

export type FileStage =
  | { phase: 'checking' | 'adding'; line: number; index: number; total: number; stopping?: boolean }
  | { phase: 'confirm'; files: FileReview[] };

export interface Batch {
  text: string;
  rows: PasteRow[];
  phase: 'parked' | 'review' | 'probing' | 'adding' | 'pending';
  active: { id: string; line: number } | null;
  added: Set<string>;
  files?: FileStage;
  notice?: 'match' | 'paused' | 'refused';
}

export function reconcile(entries: PlaylistEntry[], old?: PlaylistChoices): PlaylistChoices {
  const before = new Map(old?.entries.map((entry) => [entry.index, entry]));
  const selected = new Set<number>();
  let changed = old !== undefined && old.entries.length !== entries.length;
  for (const { index, url, unavailable } of entries) {
    const previous = before.get(index);
    if (old && (previous?.url !== url || previous.unavailable !== unavailable)) changed = true;
    else if (!unavailable && (!old || old.selected.has(index))) selected.add(index);
  }
  return { entries: entries.map(({ index, url, unavailable }) => ({ index, url, unavailable })), selected, changed };
}

export function updateRow(batch: Batch, line: number, changes: Partial<PasteRow>): Batch {
  return { ...batch, rows: batch.rows.map((row) => (row.line === line ? { ...row, ...changes } : row)) };
}

export function park(batch: Batch): Batch {
  if (batch.phase === 'pending' || batch.phase === 'adding') return batch;
  if (batch.files) return {
    ...batch, phase: 'parked', active: null,
    files: batch.files.phase === 'adding' ? { ...batch.files, stopping: true } : undefined,
  };
  return { ...batch, phase: 'parked', active: null };
}

export function begin(batch: Batch, snapshot: Links, id: string, held?: ReadonlySet<string>): Batch {
  if (batch.phase !== 'review' || batch.files || batch.rows.some((row) => row.status === 'uncertain')) return batch;
  const row = batch.rows.find((r) => r.selected && !held?.has(pasteKey(r.url)));
  if (!row) return batch;
  const key = pasteKey(row.url);
  if (row.status !== 'known' && (knownUrls(snapshot).has(key) || batch.added.has(key))) {
    return { ...updateRow(batch, row.line, { status: 'known', selected: false }), notice: 'match' };
  }
  return { ...batch, phase: 'probing', active: { id, line: row.line }, notice: undefined };
}

export function settleProbe(batch: Batch, id: string, success: boolean): Batch {
  if (batch.phase !== 'probing' || batch.active?.id !== id) return batch;
  if (success) return { ...batch, phase: 'adding' };
  return { ...updateRow(batch, batch.active.line, { status: 'failed' }), phase: 'review', active: null };
}

export function startAdd(batch: Batch, id: string): Batch {
  return batch.phase === 'adding' && batch.active?.id === id ? { ...batch, phase: 'pending' } : batch;
}

// These refusals precede queue mutation. A lost or unexpected reply must still be parked.
const validation = new Set([
  'badRequest', 'invalidLink', 'chooseFolder', 'subtitleLangs', 'selectOne', 'cannotWriteFolder',
  'toolsStarting', 'toolsNotInstalled', 'toolsStartFailed',
]);

export function classifyAdd(response: unknown) {
  if (response && typeof response === 'object' && 'ok' in response) {
    if (response.ok === true && 'value' in response && response.value === null) return 'added';
    if (response.ok === false && 'code' in response && typeof response.code === 'string' && validation.has(response.code)) {
      return 'validation';
    }
  }
  return 'uncertain';
}

export type Outcome = ReturnType<typeof classifyAdd> | 'closed';

export function finishAdd(batch: Batch, id: string, outcome: Outcome, kind: ProbeResult['kind']): Batch {
  if (batch.active?.id !== id || batch.phase !== (outcome === 'closed' ? 'adding' : 'pending')) return batch;
  if (outcome === 'validation') return { ...batch, phase: 'adding' };
  if (outcome === 'closed') return { ...batch, phase: 'parked', active: null, notice: 'paused' };
  const line = batch.active.line;
  const row = batch.rows.find((row) => row.line === line)!;
  const added = new Set(batch.added);
  if (outcome === 'added') {
    added.add(pasteKey(row.url));
    if (kind === 'playlist') {
      for (const entry of row.playlist?.entries ?? []) {
        if (row.playlist?.selected.has(entry.index)) added.add(pasteKey(entry.url));
      }
    }
  }
  return {
    ...updateRow(batch, line, { status: outcome, selected: false }),
    phase: outcome === 'added' ? 'review' : 'parked',
    active: null,
    added,
  };
}
