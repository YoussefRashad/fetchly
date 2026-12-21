import { expect, it, vi } from 'vitest';
import type { AddRequest, Snapshot } from '../../src/shared/types';
import { parsePaste } from '../../src/renderer/src/model/smartPaste';
import { checkFiles, queueFiles, fileTotals, type FileReview } from '../../src/renderer/src/model/directBatch';
import type { Batch } from '../../src/renderer/src/model/pasteBatch';

const a = 'https://example.test/a.zip?source=1';
const b = 'https://example.test/b.zip';
const c = 'https://example.test/c.zip';
const empty: Snapshot = { jobs: [], groups: [] };
const preview = { dir: 'D:\\Downloads', ruleIndex: null, child: null, matched: null, askEveryTime: false };

function batch(...urls: string[]): Batch {
  const parsed = parsePaste(urls.join('\n'), empty);
  if (!parsed.ok) throw Error();
  return { ...parsed, phase: 'review', active: null, added: new Set() };
}

function deps() {
  return {
    probe: vi.fn(async (url: string) => ({ kind: 'file' as const, fileName: new URL(url).pathname.slice(1),
      size: url === a ? null : 500, resumable: true })),
    previewFolder: vi.fn(async () => ({ ok: true as const, value: preview })),
    snapshot: vi.fn(async () => empty),
    add: vi.fn<(request: AddRequest) => Promise<unknown>>(async () => ({ ok: true, value: null })),
    stopped: () => false,
    progress: vi.fn(),
  };
}

it('does not probe playlist aliases held for queue inspection while checking other selected files', async () => {
  const list = 'https://www.youtube.com/playlist?list=PL0123456789abcdefghij0123456789ab';
  const api = deps();
  const files = await checkFiles(batch(list + '&si=again', a, b), new Set([list]), empty, api);
  expect(api.probe.mock.calls.flat()).toEqual([a, b]);
  expect(files.map(file => file.line)).toEqual([2, 3]);
});

it('checks only selected eligible URLs in order and never starts an Add before confirmation', async () => {
  const state = batch(a, b, a, 'bad', c, a + '#repeat', 'https://example.test/file.zip', 'https://example.test/other');
  const api = deps();
  const held = new Set([c]);
  state.rows[6]!.selected = false;
  state.rows[7]!.status = 'known';
  const files = await checkFiles(state, held, empty, api);
  expect(api.add).not.toHaveBeenCalled();
  expect(api.probe.mock.calls.flat()).toEqual([a, b]);
  expect(files.map(f => f.line)).toEqual([1, 2, 6, 8]);
  expect(files.map(f => f.reason)).toEqual([undefined, undefined, 'known', 'known']);
  expect(fileTotals(files)).toEqual({ count: 2, bytes: 500, unknown: 1 });
  const result = await queueFiles(state, files, api);
  expect(result.rows.map(r => r.status)).toEqual(['added', 'added', 'repeat', 'invalid', 'ready', 'known', 'ready', 'known']);
  expect(api.add.mock.calls.map(([r]) => r.url)).toEqual([a, b]);
  expect(api.add.mock.calls[0]![0]).toMatchObject({ dir: preview.dir, quality: null, selectedIndexes: null,
    folderChoice: { mode: 'suggested', confirmed: false }, subtitleLangs: [] });
});

it('queues literal dollar and percent paths unchanged while holding an expansion marker for review', async () => {
  const api = deps();
  const state = batch(a, b, c);
  for (const dir of ['D:\\cost$5', 'D:\\100%\\%TEMP%', 'D:\\${name}']) {
    api.previewFolder.mockResolvedValueOnce({ ok: true, value: { ...preview, dir } });
  }
  const files = await checkFiles(state, new Set(), empty, api);
  expect(files.map(f => f.reason)).toEqual([undefined, undefined, 'folder']);
  await queueFiles(state, files, api);
  expect(api.add.mock.calls.map(([request]) => request.dir)).toEqual(['D:\\cost$5', 'D:\\100%\\%TEMP%']);
});

it('leaves media, playlists, failed checks, folder prompts and collisions for manual review', async () => {
  const api = deps();
  const links = [a, b, c, 'https://example.test/d', 'https://example.test/e', 'https://example.test/A.zip'];
  const state = batch(...links);
  api.previewFolder.mockResolvedValueOnce({ ok: true, value: { ...preview, askEveryTime: true } });
  const files = await checkFiles(state, new Set(), empty, {
    ...api,
    probe: async url => {
      if (url === b) return { kind: 'media', title: 'demo', heights: [], thumbnail: null };
      if (url === c) return { kind: 'playlist', title: 'demo', entries: [] };
      if (url === links[3]) throw Error('private detail');
      return { ...await api.probe(url), fileName: url === links[4] ? 'a.zip' : 'A.zip' };
    },
  });
  expect(files.map(f => f.reason)).toEqual(['folder', 'manual', 'manual', 'failed', undefined, 'conflict']);
  expect(JSON.stringify(files)).not.toContain('private detail');
  const result = await queueFiles(state, files, api);
  expect(api.add).toHaveBeenCalledTimes(1);
  expect(result.rows.map(r => r.status)).toEqual(['ready', 'ready', 'ready', 'failed', 'added', 'ready']);
});

it('rechecks live queue matches, preserves different queries and survives lost Add replies without replay', async () => {
  const api = deps();
  const second = a.replace('source=1', 'source=2');
  const state = batch(a, b, c, second);
  const files = await checkFiles(state, new Set(), empty, {
    ...api, probe: async url => ({ ...await api.probe(url), fileName: url === second ? 'other.zip' : new URL(url).pathname.slice(1) }),
  });
  expect(fileTotals(files).count).toBe(4);
  api.snapshot.mockResolvedValueOnce(empty).mockResolvedValue({
    jobs: [{ url: a, id: 'accepted', dir: preview.dir, fileName: 'a.zip' } as Snapshot['jobs'][number]],
    groups: [{ url: b } as Snapshot['groups'][number]],
  });
  api.add.mockResolvedValueOnce({ ok: true, value: null }).mockRejectedValueOnce(Error('reply lost'));
  const result = await queueFiles(state, files, api);
  expect(result.rows.map(r => r.status)).toEqual(['added', 'known', 'uncertain', 'ready']);
  expect(result.rows[0]?.addedJobId).toBe('accepted');
  expect(result.rows[2]?.retryDir).toEqual({ dir: preview.dir, mode: 'suggested' });
  expect(api.add.mock.calls.map(([r]) => r.url)).toEqual([a, c]);
  expect(await checkFiles(result, new Set(), empty, api)).toEqual([]);
});

it('stops on cancellation during a probe or submission, retaining only the completed Add', async () => {
  const api = deps();
  const state = batch(a, b);
  let stop = false;
  const guarded = { ...api, stopped: () => stop };
  await checkFiles(state, new Set(), empty, { ...guarded, probe: async url => {
    stop = true;
    return api.probe(url);
  } });
  expect(api.probe).toHaveBeenCalledTimes(1);
  expect(api.previewFolder).not.toHaveBeenCalled();
  stop = false;
  const files = await checkFiles(state, new Set(), empty, guarded);
  api.add.mockImplementationOnce(async () => {
    stop = true;
    return { ok: true, value: null };
  });
  const result = await queueFiles(state, files, guarded);
  expect(api.add).toHaveBeenCalledTimes(1);
  expect(result.rows.map(r => r.status)).toEqual(['added', 'ready']);
});

it('keeps an unchecked row, a refused folder and an unreadable snapshot out of the queue', async () => {
  const api = deps();
  const state = batch(a, b, c);
  const files: FileReview[] = await checkFiles(state, new Set(), empty, api);
  files[1]!.selected = false;
  api.add.mockResolvedValueOnce({ ok: false, code: 'chooseFolder' });
  api.snapshot.mockResolvedValueOnce(empty).mockRejectedValueOnce(Error('private'));
  const result = await queueFiles(state, files, api);
  expect(api.add).toHaveBeenCalledTimes(1);
  expect(result.rows.map(r => r.status)).toEqual(['failed', 'ready', 'failed']);
  expect(result.rows[1]?.selected).toBe(false);
});

it('blocks an already accepted matching job before a same-name collision and parks a synchronous bridge failure', async () => {
  const api = deps();
  const state = batch(a, b, c);
  const files = await checkFiles(state, new Set(), empty, api);
  api.snapshot.mockResolvedValue({
    jobs: [{ url: a, id: 'accepted', dir: preview.dir, fileName: 'a.zip' } as Snapshot['jobs'][number]], groups: [],
  });
  api.add.mockImplementationOnce(() => { throw Error('bridge unavailable'); });
  const result = await queueFiles(state, files, api);
  expect(api.add.mock.calls.map(([request]) => request.url)).toEqual([b]);
  expect(result.rows.map(row => row.status)).toEqual(['known', 'uncertain', 'ready']);
  expect(result.rows[0]?.selected).toBe(false);
});
