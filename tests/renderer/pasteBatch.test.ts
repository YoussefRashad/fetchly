import { expect, it } from 'vitest';
import { parsePaste, restoreSkipped, selectRows, skipRow } from '../../src/renderer/src/model/smartPaste';
import { begin, finishAdd, classifyAdd, park, settleProbe, reconcile, startAdd, type Batch } from '../../src/renderer/src/model/pasteBatch';

const url = 'https://example.test/list';
const next = 'https://example.test/two';
const empty = { jobs: [], groups: [] };
function review(): Batch {
  const parsed = parsePaste([url, next].join('\n'), empty);
  if (!parsed.ok) throw Error();
  return { ...parsed, phase: 'review', active: null, added: new Set() };
}
function entry(index: number, url: string, unavailable = false) {
  return { index, url, unavailable, title: '', reason: null };
}

const list = 'https://www.youtube.com/playlist?list=PL0123456789abcdefghij0123456789ab';

it('reserves a lost sync Add across playlist aliases while unrelated links can still proceed', () => {
  const held = new Set([list]);
  for (const alias of [list + '&si=again', list.replace('www.', 'm.'), list.replace('?list', '?index=5&list')]) {
    const parsed = parsePaste([alias, next].join('\n'), empty);
    if (!parsed.ok) throw Error();
    const batch: Batch = { ...parsed, phase: 'review', active: null, added: new Set() };
    expect(begin(batch, empty, '1', held).active?.line).toBe(2);
    expect(selectRows(parsed.rows, true, held).map(row => row.selected)).toEqual([false, true]);
    expect(restoreSkipped(parsed.rows.map(skipRow), held).map(row => row.selected)).toEqual([false, true]);
    expect(begin(batch, empty, '2', new Set()).active?.line).toBe(1);
  }
});

it('compares playlists by ID on entry, edit and pre-probe queue checks, retaining the latest pasted URL', () => {
  const variant = list + '&si=ignored';
  const other = list.slice(0, -1) + 'c';
  const snapshot = { jobs: [], groups: [{ url: variant }] };
  const parsed = parsePaste([list, variant, other].join('\n'), snapshot);
  if (!parsed.ok) throw Error();
  expect(parsed.rows.map(row => row.status)).toEqual(['known', 'repeat', 'ready']);
  const edited = parsePaste(variant, empty, [{ ...parsed.rows[0]!, status: 'uncertain' }]);
  expect(edited).toMatchObject({ rows: [{ url: variant, status: 'uncertain', selected: false }] });
  const fresh = parsePaste(list, empty);
  if (!fresh.ok) throw Error();
  expect(begin({ ...fresh, phase: 'review', active: null, added: new Set() }, snapshot, '1').rows[0])
    .toMatchObject({ status: 'known', selected: false });
});

it('invalidates a stale response after stop, a browser offer, a newer probe or replacement', () => {
  const first = begin(review(), empty, '1');
  expect(first.phase).toBe('probing');
  expect(begin(first, empty, '2')).toBe(first);
  const parked = park(first);
  const second = begin({ ...parked, phase: 'review' }, empty, '2');
  for (const state of [parked, second, review()]) {
    expect(settleProbe(state, '1', true)).toBe(state);
    expect(settleProbe(state, '1', false)).toBe(state);
  }
});

it('keeps one owner through retry, submit, rejection of double submit, and partial success', () => {
  const failed = settleProbe(begin(review(), empty, '1'), '1', false);
  expect(failed.rows[0]?.status).toBe('failed');
  const dialog = settleProbe(begin(failed, empty, '2'), '2', true);
  expect(finishAdd(dialog, '2', 'closed', 'media').phase).toBe('parked');
  expect(startAdd(dialog, 'old')).toBe(dialog);
  const pending = startAdd(dialog, '2');
  expect(pending.phase).toBe('pending');
  expect(park(pending)).toBe(pending);
  expect(startAdd(pending, '2')).toBe(pending);
  expect(finishAdd(pending, '2', 'closed', 'media')).toBe(pending);
  expect(finishAdd(pending, 'old', 'added', 'media')).toBe(pending);
  expect(finishAdd(pending, '2', 'validation', 'media').phase).toBe('adding');
  const success = finishAdd(pending, '2', 'added', 'media');
  expect(success.rows[0]).toMatchObject({ status: 'added', selected: false });
  const second = begin(success, empty, '3');
  expect(second.active?.line).toBe(2);
  expect(park(second).rows[0]?.status).toBe('added');
});

it('pauses for fresh confirmation on a new group or job match and a successful member', () => {
  for (const snapshot of [
    { jobs: [{ url }], groups: [] },
    { jobs: [], groups: [{ url }] },
  ]) {
    const state = begin(review(), snapshot, '1');
    expect(state.phase).toBe('review');
    expect(state.rows[0]).toMatchObject({ status: 'known', selected: false });
    state.rows[0]!.selected = true;
    expect(begin(state, snapshot, '2').phase).toBe('probing');
  }
  const batch = review();
  batch.rows[0]!.playlist = reconcile([entry(1, next)]);
  const pending = startAdd(settleProbe(begin(batch, empty, '1'), '1', true), '1');
  expect(begin(finishAdd(pending, '1', 'added', 'media'), empty, '2').active?.line).toBe(2);
  const success = finishAdd(pending, '1', 'added', 'playlist');
  expect(begin(success, empty, '2').rows[1]).toMatchObject({ status: 'known', selected: false });
});

it('parks uncertain Add even if a job appeared and cannot replay it', () => {
  const pending = startAdd(settleProbe(begin(review(), empty, '1'), '1', true), '1');
  const result = finishAdd(pending, '1', 'uncertain', 'media');
  expect(result.phase).toBe('parked');
  expect(result.rows[0]).toMatchObject({ status: 'uncertain', selected: false });
  expect(begin({ ...result, phase: 'review' }, { jobs: [{ url }], groups: [] }, '2').phase).toBe('review');
});

it.each([undefined, null, { ok: false }, { ok: false, code: 'unexpected' }, { ok: false, code: 'other' }, { ok: true }])(
  'does not infer a safe retry from %j',
  (value) => expect(classifyAdd(value)).toBe('uncertain'),
);
it.each(['toolsStarting', 'toolsNotInstalled', 'toolsStartFailed'])('keeps the review open when main has no queue (%s)', code => {
  expect(classifyAdd({ ok: false, code })).toBe('validation');
});

it('accepts success or specific known validation failures only', () => {
  expect(classifyAdd({ ok: true, value: null })).toBe('added');
  expect(classifyAdd({ ok: false, code: 'chooseFolder' })).toBe('validation');
});

it('keeps only identical index, URL and availability across re-probe and remount', () => {
  const entries = [entry(1, 'a'), entry(2, 'b'), entry(3, 'c'), entry(4, 'd', true), entry(5, 'e')];
  const old = reconcile(entries);
  old.selected.delete(2);
  expect([...reconcile(entries, old).selected]).toEqual([1, 3, 5]);
  const fresh = reconcile([entry(1, 'z'), entry(2, 'b'), entry(3, 'c'), entry(4, 'd'), entry(5, 'f'), entry(6, 'e')], old);
  expect([...fresh.selected]).toEqual([3]);
  expect(fresh.changed).toBe(true);
  expect([...reconcile([entry(1, 'c'), entry(2, 'b'), entry(3, 'a')], old).selected]).toEqual([]);
});
