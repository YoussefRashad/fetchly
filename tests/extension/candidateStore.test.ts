/**
 * createCandidateStore({ idb, setTimer, clearTimer }): CandidateStore (one shared database open).
 * apply(tabId: number, event: Change, now: number), remove(tabId: number), clear(), sweep(now: number)
 * each return Promise<{ invalidate: boolean, recent: number | null }>. invalidate reports a committed
 * destructive change; recent is the stored eligible observation's firstSeen, otherwise null.
 * read(tabId: number, click: Click, now: number): Promise<Candidate[]>.
 * idb exposes IndexedDB open(name: string, version?: number), setTimer(fn: () => void, ms: number)
 * returns an opaque handle, and clearTimer(handle: unknown): void cancels it. Change, Click,
 * CandidateRecord and Observation have the shapes in candidateModel.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { createCandidateStore } from '../../extension/src/lib/candidateStore';
import type { CandidateRecord, Observation } from '../../extension/src/lib/candidateModel';
import { FakeClock, flush, track } from './clock';
import { FakeIdb } from './fakeIdb';

const time = 4_000_000;
const click = { frameId: 0, documentId: 'top', tabUrl: 'https://page.example/' };
const observation: Observation = {
  url: 'https://cdn.example/list.m3u8',
  kind: 'hls',
  size: null,
  contentType: null,
  referer: null,
  refererSeen: true,
  documentId: 'top',
  frameId: 0,
};
const add = (over: Partial<Observation> = {}) => ({ type: 'add' as const, entry: { ...observation, ...over } });
const record = (when = time): CandidateRecord => ({
  v: 1,
  epoch: 0,
  epochAt: when,
  pageKey: null,
  navAt: 0,
  writtenAt: when,
  deadDocs: [],
  entries: [{ ...observation, epoch: 0, firstSeen: when }],
});
function setup(idb = new FakeIdb({ ordered: true })) {
  const clock = new FakeClock();
  const store = createCandidateStore({ idb: idb.factory, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  const disk = () => {
    const tables = idb.backing.dbs.get('fetchly-candidates')?.stores;
    expect(tables?.size).toBe(1);
    return [...tables!.values()][0]!;
  };
  return { idb, clock, store, disk };
}
describe('Y13 IndexedDB ordering, contents and failure handling', () => {
  it('fake finishes after the final handler, refuses an asynchronous continuation, and serializes writers across connections', async () => {
    const idb = new FakeIdb({ ordered: true });
    const open = () =>
      new Promise<(typeof idb.connections)[number]>((resolve) => {
        const req = idb.factory.open('sample', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('rows');
        req.onsuccess = () => resolve(req.result);
      });
    const first = await open(),
      second = await open();
    const tx = first.transaction('rows', 'readwrite'),
      table = tx.objectStore('rows');
    let late: Promise<void> | undefined;
    const events: string[] = [];
    table.get(1).onsuccess = () => {
      events.push('first read');
      table.put('one', 1).onsuccess = () => {
        late = Promise.resolve().then(() => {
          expect(() => table.put('late', 2)).toThrow();
        });
      };
    };
    tx.oncomplete = () => {
      events.push('first complete');
    };
    const next = second.transaction('rows', 'readwrite');
    const get = next.objectStore('rows').get(1);
    get.onsuccess = () => {
      events.push(String(get.result));
    };
    await flush();
    expect(late).toBeDefined();
    await late;
    expect(events).toEqual(['first read', 'first complete', 'one']);
    expect(idb.backing.dbs.get('sample')?.stores.get('rows')?.has(2)).toBe(false);
  });
  it('keeps two overlapping adds and opens once; a navigation handed over before open cannot delete the subsequent add', async () => {
    const s = setup();
    await s.store.apply(7, add({ frameId: 2, documentId: 'old' }), time);
    const fresh = setup(new FakeIdb({ backing: s.idb.backing, ordered: true }));
    fresh.idb.sw.openHang = true;
    const changes = [
      fresh.store.apply(7, { type: 'sub_frame', frameId: 2 }, time + 1),
      fresh.store.apply(7, add({ frameId: 2, documentId: 'new' }), time + 2),
      fresh.store.apply(7, add({ url: 'https://cdn.example/extra' }), time + 3),
    ];
    await flush();
    expect(fresh.idb.log.filter((e) => e.op === 'open')).toHaveLength(1);
    fresh.idb.settleOpen();
    await Promise.all(changes);
    expect(fresh.disk().get(7)).toMatchObject({ deadDocs: ['old'], entries: [{ documentId: 'new' }, { documentId: 'top' }] });
  });
  it('each change uses one readwrite transaction and reports the cache effect after commit', async () => {
    const { idb, store, disk } = setup();
    async function check(op: () => ReturnType<typeof store.clear>, invalidate: boolean, recent: number | null) {
      idb.log.length = 0;
      expect(await op()).toEqual({ invalidate, recent });
      expect(idb.log.filter((e) => e.op === 'transaction').map((e) => e.mode)).toEqual(['readwrite']);
    }
    await check(() => store.apply(1, add({ refererSeen: false }), time), false, null);
    expect(disk().get(1)).toEqual({ ...record(), entries: [{ ...observation, refererSeen: false, firstSeen: time, epoch: 0 }] });
    await check(() => store.apply(1, add(), time + 1), false, time);
    await check(() => store.apply(1, add(), time + 2), false, time);
    expect(idb.log.filter((e) => e.op === 'put' || e.op === 'delete')).toEqual([]);
    await check(() => store.apply(1, add({ documentId: 'new', frameId: 2 }), time + 3), true, time + 3);
    await check(() => store.apply(1, add({ url: observation.url + '?v=2', documentId: 'new', frameId: 2 }), time + 4), true, time + 3);
    await check(() => store.apply(1, { type: 'address', url: click.tabUrl }, time + 5), true, null);
    await check(() => store.apply(1, { type: 'sub_frame', frameId: 2 }, time + 6), true, null);
    await store.apply(1, add(), time + 7);
    await check(() => store.apply(1, { type: 'main_frame', frameId: 0 }, time + 8), true, null);
    await check(() => store.remove(1), true, null);
    expect(disk().has(1)).toBe(false);
    await store.apply(2, add(), time);
    await check(() => store.clear(), true, null);
    expect(disk().size).toBe(0);
  });
  it.each([false, true])(
    'the 51st tab uses count, ordered keys and values in the same transaction (corruption %s)',
    async (corrupt) => {
      const { idb, store, disk } = setup();
      await store.apply(100, add(), time);
      const rows = disk();
      rows.clear();
      for (let tab = 50; tab >= 1; tab--) rows.set(tab, record(tab === 8 || tab === 3 ? time - 1 : time));
      if (corrupt) {
        rows.set(10, {});
        rows.set(27, null);
      }
      idb.log.length = 0;
      expect(await store.apply(51, add(), time + 1)).toEqual({ invalidate: true, recent: time + 1 });
      expect(idb.log.filter((e) => e.op === 'transaction')).toHaveLength(1);
      expect(idb.log.map((e) => e.op)).toEqual(expect.arrayContaining(['get', 'count', 'getAllKeys', 'getAll', 'delete', 'put']));
      expect(rows.has(51)).toBe(true);
      expect(rows.has(3)).toBe(corrupt);
      expect(rows.has(8)).toBe(true);
      expect(rows.has(10)).toBe(!corrupt);
      expect(rows.has(27)).toBe(!corrupt);
      expect(rows.size).toBe(corrupt ? 49 : 50);
    },
  );
  it('at 49 tabs adds without evicting; a full tab reports a drop or eviction according to what remained stored', async () => {
    const { store, disk } = setup();
    await store.apply(1, add(), time);
    for (let i = 2; i <= 49; i++) disk().set(i, record());
    expect(await store.apply(50, add(), time)).toEqual({ invalidate: false, recent: time });
    expect(disk().size).toBe(50);
    for (let i = 1; i < 40; i++) await store.apply(1, add({ url: observation.url + i }), time);
    expect(await store.apply(1, add({ url: observation.url + 'full' }), time)).toEqual({ invalidate: false, recent: null });
    await store.apply(1, { type: 'address', url: click.tabUrl }, time + 3000);
    expect(await store.apply(1, add({ url: observation.url + 'fits' }), time + 3001)).toEqual({
      invalidate: true,
      recent: time + 3001,
    });
  });
  it.each(['write', 'sweep'])('a %s deletes malformed records in full after a readonly click left them alone', async (how) => {
    const { idb, store, disk } = setup();
    await store.apply(1, add(), time);
    const r = record(),
      e = r.entries[0]!;
    const missing = (value: object, k: string) => Object.fromEntries(Object.entries(value).filter(([field]) => field !== k));
    const invalid: unknown[] = [
      null,
      [],
      { ...r, v: 2 },
      { ...r, extra: 1 },
      { ...r, epoch: -1 },
      { ...r, epoch: 0.5 },
      { ...r, epochAt: '1' },
      { ...r, navAt: null },
      { ...r, writtenAt: NaN },
      { ...r, pageKey: 3 },
      { ...r, deadDocs: [''] },
      { ...r, deadDocs: Array(33).fill('x') },
      { ...r, entries: Array(41).fill(e) },
      ...Object.keys(r).map((k) => missing(r, k)),
      ...[
        ...Object.keys(e).map((k) => missing(e, k)),
        { ...e, extra: 1 },
        { ...e, kind: 'audio' },
        { ...e, documentId: '' },
        { ...e, documentId: 'x'.repeat(65) },
        { ...e, refererSeen: 0 },
        { ...e, referer: 4 },
        { ...e, frameId: '0' },
        { ...e, firstSeen: '1' },
        { ...e, epoch: -1 },
        { ...e, size: -1 },
        { ...e, size: 1.5 },
        { ...e, contentType: '\u0001' },
        { ...e, contentType: 'x'.repeat(256) },
        { ...e, url: 'ftp://host/v' },
        { ...e, url: e.url.padEnd(4097, 'x') },
        { ...e, size: Number.MAX_SAFE_INTEGER + 1 },
        { ...e, frameId: 0.5 },
        { ...e, firstSeen: Infinity },
        { ...e, refererSeen: false, referer: 'https://page.example/' },
        { ...e, referer: 'https://page.example/?query' },
        { ...e, epoch: r.epoch + 1 },
      ].map((value) => ({ ...r, entries: [value] })),
    ];
    for (const bad of invalid) {
      disk().set(1, bad);
      idb.log.length = 0;
      expect(await store.read(1, click, time)).toEqual([]);
      expect(idb.log.filter((e) => e.op === 'transaction').map((e) => e.mode)).toEqual(['readonly']);
      expect(idb.log.filter((e) => ['get', 'put', 'delete', 'openCursor', 'clear'].includes(e.op)).map((e) => e.op)).toEqual(['get']);
      expect(disk().get(1)).toEqual(bad);
      const result = how === 'sweep' ? await store.sweep(time) : await store.apply(1, { type: 'main_frame', frameId: 0 }, time);
      expect(result.invalidate).toBe(true);
      expect(disk().has(1)).toBe(false);
    }
  });
  it('a click only filters; one cursor sweep visits every record and drops empty records', async () => {
    const { idb, store, disk } = setup();
    await store.apply(1, add(), time);
    const r = record();
    disk().set(1, { ...r, entries: [...r.entries, ...record(time - 1_800_000).entries] });
    for (const [id, when] of [
      [2, time - 1_800_000],
      [3, time + 300_001],
      [4, time - 1_799_999],
      [5, time + 300_000],
    ] as const)
      disk().set(id, record(when));
    idb.log.length = 0;
    expect(await store.read(1, click, time)).toHaveLength(1);
    expect(idb.log.filter((e) => e.op === 'transaction').map((e) => e.mode)).toEqual(['readonly']);
    expect(idb.log.filter((e) => e.op === 'get')).toHaveLength(1);
    expect((disk().get(1) as CandidateRecord).entries).toHaveLength(2);
    idb.log.length = 0;
    expect(await store.sweep(time)).toEqual({ invalidate: true, recent: null });
    expect(idb.log.filter((e) => e.op === 'transaction').map((e) => e.mode)).toEqual(['readwrite']);
    expect(idb.log.filter((e) => e.op === 'openCursor')).toHaveLength(1);
    expect([...disk().keys()]).toEqual([1, 4, 5]);
    expect(disk().get(1)).toMatchObject({ entries: r.entries });
    expect(await store.sweep(time)).toEqual({ invalidate: false, recent: null });
  });
  it.each(['openThrows', 'openError', 'transactionThrows', 'requestError', 'abortAt'] as const)(
    'contains %s and preserves previously committed records',
    async (fault) => {
      const old = setup();
      await old.store.apply(1, add(), time);
      const { idb, store, disk } = setup(new FakeIdb({ backing: old.idb.backing, ordered: true }));
      Object.assign(idb.sw, {
        [fault]: { openThrows: true, openError: 'UnknownError', transactionThrows: true, requestError: 'put', abortAt: 'write' }[
          fault
        ],
      });
      expect(await store.apply(2, add(), time)).toEqual({ invalidate: false, recent: null });
      expect(disk().has(2)).toBe(false);
      expect(disk().get(1)).toEqual(record());
      if (fault === 'requestError') idb.sw.requestError = 'get';
      if (fault === 'abortAt') idb.sw.abortAt = 'any';
      expect(await store.read(1, click, time)).toEqual([]);
    },
  );
  it.each(['read', 'write'] as const)('%s deadline covers both the open and the transaction, through 2999 and 3000 ms', async (op) => {
    const { idb, clock, store, disk } = setup();
    idb.sw.openHang = true;
    idb.sw.holdAt = 'any';
    const pending = track<unknown>(op === 'read' ? store.read(1, click, time) : store.apply(1, add(), time));
    await flush();
    clock.advance(2000);
    idb.settleOpen();
    await flush();
    clock.advance(999);
    await flush();
    expect(pending.state).toBe('pending');
    clock.advance(1);
    await flush();
    expect(pending.state).toBe('fulfilled');
    expect(pending.value).toEqual(op === 'read' ? [] : { invalidate: false, recent: null });
    idb.releaseHeld();
    await flush();
    expect(disk().size).toBe(0);
  });
});

it('a failed sweep rolls back every cursor write, including rows visited before the failure', async () => {
  const { store, disk, idb } = setup();
  await store.apply(1, add(), time);
  disk().set(2, record(time - 1_800_000));
  disk().set(3, record(time - 1_800_000));
  const before = structuredClone(disk());
  idb.sw.abortAt = 'write';
  expect(await store.sweep(time)).toEqual({ invalidate: false, recent: null });
  expect(disk()).toEqual(before);
  idb.sw.abortAt = 'none';
  expect(await store.sweep(time)).toEqual({ invalidate: true, recent: null });
  expect([...disk().keys()]).toEqual([1]);
});

it('a late open cannot write after the deadline and a later change can still commit', async () => {
  const { idb, clock, store, disk } = setup();
  idb.sw.openHang = true;
  const pending = track(store.apply(1, add(), time));
  await flush();
  clock.advance(2999);
  await flush();
  expect(pending.state).toBe('pending');
  clock.advance(1);
  await flush();
  expect(pending.value).toEqual({ invalidate: false, recent: null });
  idb.settleOpen();
  await flush();
  expect(idb.log.filter(e => e.op === 'transaction')).toHaveLength(0);
  idb.sw.openHang = false;
  expect(await store.apply(2, add(), time + 1)).toEqual({ invalidate: false, recent: time + 1 });
  expect([...disk().keys()]).toEqual([2]);
});

it('removing an absent tab and clearing an empty store report no committed change', async () => {
  const { store } = setup();
  expect(await store.remove(7)).toEqual({ invalidate: false, recent: null });
  expect(await store.clear()).toEqual({ invalidate: false, recent: null });
});

it.each(['invalid', 'https://page.example/watch?q=1#frame', 'https://user@page.example/watch'])(
  'review-1 #13: a click leaves non-reduced pageKey %s for the next sweep',
  async (pageKey) => {
    const { idb, store, disk } = setup();
    await store.apply(1, add(), time);
    const valid = { ...record(), pageKey: 'https://page.example/watch?q=1' };
    disk().set(0, valid);
    const bad = { ...valid, pageKey };
    disk().set(1, bad);
    idb.log.length = 0;
    expect.soft(await store.read(1, click, time)).toEqual([]);
    expect(idb.log.filter(e => e.op === 'transaction').map(e => e.mode)).toEqual(['readonly']);
    expect(disk().get(1)).toEqual(bad);
    await store.sweep(time);
    expect([...disk().entries()]).toEqual([[0, valid]]);
    expect(await store.read(0, click, time)).toHaveLength(1);
  },
);

it('review-1 #14: sweep removes fresh records with invalid tab keys', async () => {
  const { store, disk } = setup();
  await store.apply(0, add(), time);
  for (const key of ['1', 1.5, -1]) disk().set(key, record());
  await store.sweep(time);
  expect([...disk().keys()]).toEqual([0]);
});

it.each(['all strings', 'one fractional'] as const)('review-1 #14: at the cap invalid keys are the eviction victims (%s)', async (shape) => {
  const { idb, store, disk } = setup();
  await store.apply(0, add(), time);
  const rows = disk();
  rows.clear();
  for (let i = 0; i < 50; i++) {
    const key = shape === 'all strings' ? String(i) : i === 49 ? 49.5 : i;
    rows.set(key, record(time - 1));
  }
  idb.log.length = 0;
  await store.apply(50, add(), time);
  const transactions = idb.log.filter(e => e.op === 'transaction');
  expect(transactions.map(e => e.mode)).toEqual(['readwrite']);
  expect(rows.get(50)).toEqual(record());
  const kept = shape === 'all strings' ? [] : Array.from({ length: 49 }, (_, i) => i);
  expect([...rows.keys()]).toEqual([...kept, 50]);
  const writes = idb.log.filter(e => e.op === 'delete' || e.op === 'put');
  expect(new Set(writes.map(e => e.tx))).toEqual(new Set([transactions[0]!.tx]));
});

it.each(['close event', 'InvalidStateError'] as const)('review-1 #15: the operation after %s reopens the database', async (fault) => {
  const { idb, store, disk } = setup();
  await store.apply(1, add(), time);
  const db = idb.connections[0]!;
  if (fault === 'close event') idb.sw.holdAt = 'write';
  else db.close(); // No close event: transaction() is the first indication.
  const pending = store.apply(2, add(), time);
  if (fault === 'close event') {
    await flush();
    expect(idb.held.length).toBeGreaterThan(0);
    idb.forceClose(db);
    idb.sw.holdAt = 'none';
  }
  expect(await pending).toEqual({ invalidate: false, recent: null });
  expect([...disk().keys()]).toEqual([1]);
  expect(idb.connections).toHaveLength(1);
  expect(await store.apply(3, add(), time)).toEqual({ invalidate: false, recent: time });
  expect(idb.connections).toHaveLength(2);
  expect([...disk().keys()]).toEqual([1, 3]);
});
