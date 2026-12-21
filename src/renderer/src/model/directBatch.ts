import type { AddRequest, FetchlyApi, ProbeResult, Snapshot } from '../../../shared/types';
import { unsupportedFolder } from './folderChoice';
import { classifyAdd, updateRow, type Batch } from './pasteBatch';
import { eligible, knownUrls, pasteKey } from './smartPaste';

export type FileReview = {
  line: number;
  selected: boolean;
} & (
  | { reason: 'failed' | 'manual' | 'known' | 'folder' | 'conflict'; request?: never }
  | { reason?: never; request: AddRequest & { probe: Extract<ProbeResult, { kind: 'file' }> } }
);

type Run = {
  stopped(): boolean;
  progress(line: number, index: number, total: number): void;
};

export function fileTotals(files: readonly FileReview[]) {
  let count = 0;
  let bytes = 0;
  let unknown = 0;
  for (const { request, selected } of files) {
    if (!selected || !request) continue;
    count++;
    if (request.probe.size === null) unknown++;
    else bytes += request.probe.size;
  }
  return { count, bytes, unknown };
}

// Fragments do not reach the HTTP server. Preserve the query, including parameter order.
function key(url: string) {
  try {
    const target = new URL(pasteKey(url));
    target.hash = '';
    return target.href;
  } catch {
    return url;
  }
}

function destination(dir: string, name: string) {
  return dir.replaceAll('/', '\\').replace(/\\+$/u, '').toLowerCase() + '\\' + name.toLowerCase();
}

function targets(snapshot: Snapshot) {
  return new Set(snapshot.jobs.flatMap(j => j.fileName ? [destination(j.dir, j.fileName)] : []));
}

export async function checkFiles(
  batch: Batch, held: ReadonlySet<string>, snapshot: Snapshot,
  api: Run & Pick<FetchlyApi, 'previewFolder'> & { probe(url: string): Promise<ProbeResult | null> },
): Promise<FileReview[]> {
  if (batch.phase !== 'review' || batch.rows.some(row => row.status === 'uncertain')) return [];
  const taken = new Set([...knownUrls(snapshot), ...batch.added, ...held].map(key));
  const reserved = targets(snapshot);
  const files: FileReview[] = [];
  const selected = batch.rows.filter(row => row.selected && !held.has(pasteKey(row.url)));
  // The foreground IPC has a single cancellable probe slot. Preserve source order and
  // never issue a new probe before the previous one has released its token.
  for (const [index, row] of selected.entries()) {
    if (api.stopped()) break;
    const { line, url } = row;
    api.progress(line, index, selected.length);
    const skip = (reason: NonNullable<FileReview['reason']>) => files.push({ line, selected: false, reason });
    if (!eligible(row) || taken.has(key(url))) {
      skip('known');
      continue;
    }
    if (row.playlist || row.retryDir) {
      skip('manual');
      continue;
    }
    try {
      const probe = await api.probe(url);
      if (api.stopped()) break;
      if (!probe || probe.kind !== 'file') {
        skip(probe ? 'manual' : 'failed');
        continue;
      }
      const folder = await api.previewFolder({ url, probe, handoffId: null });
      if (api.stopped()) break;
      if (!folder.ok || folder.value.askEveryTime || !folder.value.dir.trim() || unsupportedFolder(folder.value.dir)) {
        skip('folder');
        continue;
      }
      const { dir } = folder.value;
      const path = destination(dir, probe.fileName);
      if (reserved.has(path)) {
        skip('conflict');
        continue;
      }
      reserved.add(path);
      taken.add(key(url));
      files.push({
        line, selected: true,
        request: {
          url, probe, dir, handoffId: null, quality: null, selectedIndexes: null, subtitleLangs: [],
          folderChoice: { mode: 'suggested', confirmed: false },
        },
      });
    } catch {
      skip('failed');
    }
  }
  return files;
}

export async function queueFiles(
  batch: Batch, files: readonly FileReview[],
  api: Run & Pick<FetchlyApi, 'snapshot'> & { add(request: AddRequest): Promise<unknown> },
): Promise<Batch> {
  if (batch.phase !== 'review' || batch.rows.some(row => row.status === 'uncertain')) return batch;
  let result: Batch = { ...batch, notice: undefined, added: new Set(batch.added) };
  const total = fileTotals(files).count;
  let done = 0;
  for (const { line, request, reason, selected } of files) {
    if (api.stopped()) break;
    const row = result.rows.find(r => r.line === line);
    if (!row?.selected || !eligible(row)) continue;
    if (!request || !selected) {
      if (reason === 'known') result = updateRow(result, line, { status: 'known', selected: false });
      if (reason === 'failed') result = updateRow(result, line, { status: 'failed' });
      if (request) result = updateRow(result, line, { selected: false });
      continue;
    }
    if (row.url !== request.url || result.added.has(pasteKey(row.url))) continue;
    api.progress(line, done++, total);
    const snapshot = await api.snapshot().catch(() => null);
    if (api.stopped()) break;
    if (snapshot && [...knownUrls(snapshot)].some(url => key(url) === key(request.url))) {
      result = updateRow(result, line, { status: 'known', selected: false });
      continue;
    }
    if (!snapshot || targets(snapshot).has(destination(request.dir, request.probe.fileName))) {
      result = { ...updateRow(result, line, { status: 'failed' }), notice: 'refused' };
      continue;
    }
    // Main revalidates current Smart Folders and the ask-every-time policy on each Add.
    // Once submitted, settle this row even if the user parks the review during the call.
    let response: unknown;
    try {
      response = await api.add(request);
    } catch {
      // The command may already have reached main. Require inspection even for a synchronous bridge error.
    }
    const outcome = classifyAdd(response);
    if (outcome === 'validation') {
      result = { ...updateRow(result, line, { status: 'failed' }), notice: 'refused' };
    } else if (outcome === 'uncertain') {
      result = updateRow(result, line, { status: 'uncertain', selected: false, retryDir: { dir: request.dir, mode: 'suggested' } });
      break;
    } else {
      result.added.add(pasteKey(request.url));
      result = updateRow(result, line, { status: 'added', selected: false });
    }
  }
  // Add returns no ID. Retain only unambiguous file IDs from the queue, never
  // converting a failed post-Add read into a replay of a confirmed request.
  if (result.added.size > batch.added.size) {
    const latest = await api.snapshot().catch(() => null);
    if (latest) result.rows = result.rows.map(row => {
      if (!result.added.has(pasteKey(row.url)) || batch.added.has(pasteKey(row.url))) return row;
      const found = latest.jobs.filter(j => j.url === row.url);
      return found.length === 1 ? { ...row, addedJobId: found[0]!.id } : row;
    });
  }
  return result;
}
