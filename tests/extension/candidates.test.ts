/**
 * registerCandidates({ webRequest, tabs, runtime, store, now }): void.
 * First three dependencies expose only the addListener methods in §3.1–3.2. store is the
 * apply/remove/clear/sweep subset of CandidateStore; now(): number is wall time in ms.
 * A new registration models a fresh worker over the same database. No cache-inspection API.
 * Review-2 B adds a readonly store.connectionGeneration counter. Losing the current connection
 * advances it; the collector clears its recent set before looking up a hit in a new generation.
 */
import { describe, expect, it, vi } from 'vitest';
import { registerCandidates } from '../../extension/src/lib/candidates';
import { createCandidateStore } from '../../extension/src/lib/candidateStore';
import * as candidateModel from '../../extension/src/lib/candidateModel';
import type { CandidateRecord } from '../../extension/src/lib/candidateModel';
import { candidateEvents, createFakeChrome, tabSender, type RequestDetails } from '../fakes/fake-chrome';
import { FakeIdb } from './fakeIdb';
import { FakeClock, flush } from './clock';

const base = 'https://cdn.example/';
const event = (over: Partial<RequestDetails> = {}): RequestDetails => ({
  tabId: 7,
  frameId: 0,
  documentId: 'top',
  requestId: 'r',
  method: 'GET',
  statusCode: 200,
  type: 'media',
  url: base + 'player.m3u8',
  ...over,
});
const click = { frameId: 0, documentId: 'top', tabUrl: 'https://page.example/watch?q=1' };
function world() {
  const clock = new FakeClock(),
    idb = new FakeIdb({ ordered: true });
  const store = createCandidateStore({ idb: idb.factory, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  const apply = vi.spyOn(store, 'apply'),
    sweep = vi.spyOn(store, 'sweep');
  const start = () => {
    const events = candidateEvents();
    registerCandidates({ ...events, now: clock.wallNow, store });
    return events;
  };
  const events = start();
  const disk = () => [...(idb.backing.dbs.get('fetchly-candidates')?.stores.values() ?? [])][0]!;
  const record = (tab = 7) => disk().get(tab) as CandidateRecord | undefined;
  return { clock, idb, events, start, disk, record, store, apply, sweep };
}
type World = ReturnType<typeof world>;
async function observe(w: World, over: Partial<RequestDetails> = {}) {
  const d = event(over);
  w.events.webRequest.onSendHeaders.dispatch(d);
  w.events.webRequest.onHeadersReceived.dispatch(d);
  await flush(1);
}

describe('A4b listener wiring and Referer correlation', () => {
  it('registers all eight listeners and starts the sweep before yielding; no listener returns a value', () => {
    const w = world();
    const { webRequest, tabs, runtime } = w.events;
    const tabHooks: Record<keyof Parameters<typeof registerCandidates>[0]['tabs'], true> = { onUpdated: true, onRemoved: true };
    expect(Object.keys(tabHooks).sort()).toEqual(['onRemoved', 'onUpdated']);
    expect(w.sweep).toHaveBeenCalledTimes(1);
    for (const [name, listener] of Object.entries(webRequest)) {
      expect(listener.registrations).toHaveLength(1);
      const [filter, ...extra] = listener.registrations[0]!.options;
      expect(filter).toEqual({
        urls: ['http://*/*', 'https://*/*'],
        types: ['media', 'xmlhttprequest', 'other', 'main_frame', 'sub_frame'],
      });
      expect(extra).toEqual(
        name === 'onSendHeaders' ? [['requestHeaders', 'extraHeaders']] : name === 'onHeadersReceived' ? [['responseHeaders']] : [],
      );
      expect(listener.dispatch(event())).toEqual([undefined]);
    }
    expect(tabs.onUpdated.dispatch(7, {})).toEqual([undefined]);
    expect(tabs.onRemoved.dispatch(7)).toEqual([undefined]);
    expect(runtime.onInstalled.dispatch()).toEqual([undefined]);
    expect(runtime.onStartup.dispatch()).toEqual([undefined]);
  });
  it.each(['onSendHeaders', 'onHeadersReceived', 'onCompleted', 'onErrorOccurred', 'onUpdated', 'onRemoved'] as const)(
    '%s checks the sweep even on excluded events, including rollback and failed sweeps',
    async (name) => {
      const w = world(),
        d = event({ url: base + 's.ts' });
      const fire = () =>
        name === 'onUpdated'
          ? w.events.tabs.onUpdated.dispatch(8, {})
          : name === 'onRemoved'
            ? w.events.tabs.onRemoved.dispatch(8)
            : w.events.webRequest[name].dispatch(d);
      await flush();
      w.clock.advance(299999);
      fire();
      expect(w.sweep).toHaveBeenCalledTimes(1);
      w.idb.sw.abortAt = 'any';
      w.clock.advance(1);
      fire();
      fire();
      expect(w.sweep).toHaveBeenCalledTimes(2);
      await flush();
      fire();
      expect(w.sweep).toHaveBeenCalledTimes(2);
      w.clock.skew({ wall: -1 });
      fire();
      expect(w.sweep).toHaveBeenCalledTimes(3);
    },
  );
  it('a segment flood does no store work and cannot consume or create Referer slots', async () => {
    const w = world(),
      wr = w.events.webRequest;
    await flush();
    wr.onSendHeaders.dispatch(event({ requestId: 'keep', requestHeaders: [{ name: 'Referer', value: click.tabUrl }] }));
    const n = w.idb.log.length;
    for (let i = 0; i < 500; i++) {
      const d = event({ requestId: String(i), url: base + i + '.ts' });
      wr.onSendHeaders.dispatch(d);
      wr.onHeadersReceived.dispatch(d);
    }
    await flush();
    expect(w.idb.log).toHaveLength(n);
    wr.onHeadersReceived.dispatch(event({ requestId: 'keep' }));
    wr.onHeadersReceived.dispatch(event({ requestId: '499', url: base + 'other.m3u8' }));
    await flush();
    expect(w.record()?.entries).toMatchObject([
      { refererSeen: true, referer: 'https://page.example/watch' },
      { refererSeen: false, referer: null },
    ]);
  });
  it('Y1 exclusions never access the store between sweeps', async () => {
    const w = world();
    await flush();
    const n = w.idb.log.length;
    for (const over of [
      { tabId: -1 },
      { type: 'image' },
      { documentId: undefined },
      { documentId: '' },
      { documentId: 'a'.repeat(65) },
      { documentLifecycle: 'cached' },
      { documentLifecycle: 'prerender' },
      { method: 'POST' },
      { statusCode: 304 },
      { type: 'xmlhttprequest', responseHeaders: [{ name: 'Content-Type', value: 'video/mp4' }] },
    ])
      w.events.webRequest.onHeadersReceived.dispatch(event(over));
    await flush();
    expect(w.idb.log).toHaveLength(n);
  });
  it('reads only the last hop and retains the distinction between absent, withheld and reduced Referers', async () => {
    const w = world(),
      wr = w.events.webRequest;
    const sent = (id: string, ref?: string) =>
      wr.onSendHeaders.dispatch(event({ requestId: id, requestHeaders: ref ? [{ name: 'rEfErEr', value: ref }] : [] }));
    sent('a', 'https://first.example/');
    sent('b', 'https://other.example/?q=2');
    sent('a', 'https://last.example/p?q=1#x');
    sent('c', 'https://first.example/');
    sent('c');
    sent('d', 'https://user@example.com/');
    for (const id of ['a', 'b', 'c', 'd', 'missing']) wr.onHeadersReceived.dispatch(event({ requestId: id, url: base + id + '.mpd' }));
    await flush();
    expect(w.record()?.entries.map((e) => [e.refererSeen, e.referer])).toEqual([
      [true, 'https://last.example/p'],
      [true, 'https://other.example/'],
      [true, null],
      [true, null],
      [false, null],
    ]);
    expect(JSON.stringify(w.record())).not.toContain('?q=');
  });
  it.each(['onCompleted', 'onErrorOccurred', 'restart'] as const)('%s forgets the previous request observation', async (name) => {
    const w = world(),
      d = event();
    w.events.webRequest.onSendHeaders.dispatch(d);
    const next = name === 'restart' ? w.start() : w.events;
    if (name !== 'restart') next.webRequest[name].dispatch(d);
    next.webRequest.onHeadersReceived.dispatch(d);
    await flush();
    expect(w.record()?.entries[0]).toMatchObject({ refererSeen: false, referer: null });
  });
  it('the 201st Referer displaces only the oldest, across tabs', async () => {
    const w = world(),
      wr = w.events.webRequest;
    for (let i = 0; i < 200; i++) wr.onSendHeaders.dispatch(event({ requestId: String(i), tabId: i === 0 ? 7 : 8 }));
    wr.onHeadersReceived.dispatch(event({ requestId: '0', url: base + 'at-cap.m3u8' }));
    wr.onSendHeaders.dispatch(event({ requestId: '200', tabId: 8 }));
    for (const id of [0, 1, 200])
      wr.onHeadersReceived.dispatch(event({ requestId: String(id), tabId: id === 0 ? 7 : 8, url: base + id + '.mpd' }));
    await flush();
    expect(w.record()?.entries.map((e) => e.refererSeen)).toEqual([true, false]);
    expect(w.record(8)?.entries.map((e) => e.refererSeen)).toEqual([true, true]);
  });
  it.each(['main_frame', 'sub_frame'] as const)('wires %s navigation, including POST, before candidate collection', async (type) => {
    const w = world();
    for (const method of ['GET', 'POST']) {
      await observe(w, { frameId: 2, documentId: method, url: base + method + '.mpd' });
      w.events.webRequest.onSendHeaders.dispatch(event({ type, method, frameId: type === 'main_frame' ? 0 : 2 }));
      await flush();
      expect(w.record()?.deadDocs).toContain(method);
      expect(w.record()?.entries ?? []).toEqual([]);
    }
  });
  it('ignores updates without url, closes only the removed tab, clears all tabs on startup and install', async () => {
    const w = world();
    for (const cleanup of ['onStartup', 'onInstalled'] as const) {
      for (const tabId of [7, 8, 9]) await observe(w, { tabId });
      w.apply.mockClear();
      w.events.tabs.onUpdated.dispatch(7, {});
      expect(w.apply).not.toHaveBeenCalled();
      w.events.tabs.onUpdated.dispatch(7, { url: click.tabUrl });
      w.events.tabs.onRemoved.dispatch(8);
      await flush();
      expect(w.record()?.pageKey).toBe(click.tabUrl);
      expect(w.record(8)).toBeUndefined();
      expect(w.record(9)).toBeDefined();
      w.events.runtime[cleanup].dispatch();
      await flush();
      expect(w.disk().size).toBe(0);
    }
  });
});

describe('Y10 recent set', () => {
  it('caches only committed entries with observed Referers; a failed append never becomes a hit', async () => {
    const w = world(),
      wr = w.events.webRequest,
      d = event();
    await flush();
    wr.onHeadersReceived.dispatch(d);
    await flush();
    wr.onHeadersReceived.dispatch(d);
    await flush();
    expect(w.apply).toHaveBeenCalledTimes(2);
    w.idb.sw.holdAt = 'write';
    wr.onSendHeaders.dispatch(d);
    wr.onHeadersReceived.dispatch(d);
    await flush();
    wr.onHeadersReceived.dispatch(d);
    expect(w.apply).toHaveBeenCalledTimes(4);
    w.idb.sw.holdAt = 'none';
    w.idb.releaseHeld();
    await flush();
    wr.onHeadersReceived.dispatch(d);
    expect(w.apply).toHaveBeenCalledTimes(4);
    w.idb.sw.abortAt = 'write';
    await observe(w, { url: base + 'fail.mpd' });
    w.idb.sw.abortAt = 'none';
    await observe(w, { url: base + 'fail.mpd' });
    expect(w.apply).toHaveBeenCalledTimes(6);
  });
  it('uses stored firstSeen rather than cache insertion time for both age boundaries', async () => {
    for (const [age, hit] of [
      [1_799_999, true],
      [1_800_000, false],
      [-300_000, true],
      [-300_001, false],
    ] as const) {
      const w = world();
      await flush();
      // A new worker can fill a Referer on an older persisted entry without an intervening sweep.
      w.clock.advance(100);
      const first = w.clock.wall - age;
      const original = await w.store.apply(
        7,
        {
          type: 'add',
          entry: {
            frameId: 0,
            url: event().url,
            kind: 'hls',
            documentId: 'top',
            referer: null,
            refererSeen: false,
            size: null,
            contentType: null,
          },
        },
        first,
      );
      expect(original.recent).toBeNull();
      // Fill just inside the age boundary, then click the clock across it without a due sweep.
      const at = age > 0 ? -1 : 1;
      w.clock.skew({ wall: at });
      await observe(w);
      const count = w.apply.mock.calls.length;
      w.clock.skew({ wall: -at });
      await observe(w);
      expect(w.apply.mock.calls.length - count, String(age)).toBe(hit ? 0 : 1);
    }
  });
  it('holds 500 recent keys across tabs; the 501st append displaces the oldest key', async () => {
    const w = world();
    const row = (i: number) => ({ tabId: Math.floor(i / 20), url: base + i + '.mpd', requestId: String(i) });
    for (let i = 0; i < 500; i++) await observe(w, row(i));
    w.apply.mockClear();
    await observe(w, row(0));
    expect(w.apply).not.toHaveBeenCalled();
    await observe(w, row(500));
    await observe(w, row(1));
    expect(w.apply).toHaveBeenCalledTimes(1);
    await observe(w, row(0));
    expect(w.apply).toHaveBeenCalledTimes(2);
  });
  it.each([false, true])('a live playlist remains selectable after 36 minutes (rotating query %s)', async (rotate) => {
    const w = world();
    let last = '';
    for (let i = 0; i <= 432; i++) {
      last = event().url + (rotate ? '?v=' + i : '');
      await observe(w, { url: last });
      if (i !== 432) w.clock.advance(5000);
    }
    const selected = await w.store.read(7, click, w.clock.wall);
    expect(selected.map((e) => e.url)).toEqual([last]);
  });
  it('all invalidations miss on the next repeat, and clearing the cache before every event leaves the same disk', async () => {
    async function script(force: boolean) {
      const w = world(),
        snapshots: unknown[] = [];
      const sentinel = { tabId: 100, url: base + 'remember.mpd' };
      const uncached = () => {
        if (force) w.events.tabs.onRemoved.dispatch(9999);
      };
      async function see(over: Partial<RequestDetails> = {}) {
        const d = event(over);
        uncached();
        w.events.webRequest.onSendHeaders.dispatch(d);
        await flush(1);
        uncached();
        w.events.webRequest.onHeadersReceived.dispatch(d);
        await flush(1);
      }
      async function invalidation(action: () => void | Promise<void>) {
        await see(sentinel);
        uncached();
        await action();
        await flush(1);
        const n = w.apply.mock.calls.length;
        await see(sentinel);
        expect(w.apply.mock.calls.length).toBe(n + 1);
        snapshots.push(structuredClone(w.disk()));
      }
      await see();
      for (const type of ['main_frame', 'sub_frame'])
        await invalidation(() => {
          w.events.webRequest.onSendHeaders.dispatch(event({ type, frameId: type === 'main_frame' ? 0 : 3 }));
        });
      await invalidation(() => {
        w.events.tabs.onUpdated.dispatch(7, { url: click.tabUrl });
      });
      await invalidation(() => see({ url: event().url + '?two' }));
      await invalidation(() => see({ url: event().url + '?two', documentId: 'other' }));
      for (let i = 1; i < 40; i++) await see({ url: base + i + '.mpd' });
      // A discarded new URL is never cached, even after repeated observations.
      const dropped = { url: base + 'overflow.mpd' };
      const n = w.apply.mock.calls.length;
      await see(dropped);
      await see(dropped);
      expect(w.apply.mock.calls.length - n).toBe(2);
      w.clock.advance(3000);
      w.events.tabs.onUpdated.dispatch(7, { url: base + 'new-page' });
      await flush(1);
      await invalidation(() => see(dropped));
      for (let tabId = 101; tabId < 149; tabId++) await see({ tabId });
      await invalidation(() => see({ tabId: 149 }));
      w.disk().set(148, { v: 0 });
      await invalidation(() => see({ tabId: 148, url: base + 'repair.mpd' }));
      const expired = w.record(149)!;
      w.disk().set(149, { ...expired, entries: expired.entries.map((e) => ({ ...e, firstSeen: w.clock.wall - 1_800_000 })) });
      await invalidation(() => {
        w.clock.advance(300_000);
        w.events.webRequest.onCompleted.dispatch(event());
      });
      await invalidation(() => {
        w.events.tabs.onRemoved.dispatch(149);
      });
      for (const key of ['onStartup', 'onInstalled'] as const)
        await invalidation(() => {
          w.events.runtime[key].dispatch();
        });
      return snapshots;
    }
    expect(await script(false)).toEqual(await script(true));
  });
});

it('the service worker wires collection without pairing and reads the clicked document from the same store', async () => {
  const chrome = createFakeChrome();
  const events = candidateEvents();
  const idb = new FakeIdb({ ordered: true });
  const client = await import('../../extension/src/lib/client');
  const original = client.createClient;
  const call = vi.fn<(path: string, body: object) => Promise<{ ok: false; kind: 'not_paired' }>>(async () => ({
    ok: false,
    kind: 'not_paired',
  }));
  const spy = vi.spyOn(client, 'createClient').mockImplementation((deps) => ({ ...original(deps), call }));
  vi.stubGlobal('chrome', {
    ...chrome,
    webRequest: events.webRequest,
    tabs: { ...chrome.tabs, ...events.tabs },
    runtime: { ...chrome.runtime, ...events.runtime },
  });
  vi.stubGlobal('indexedDB', idb.factory);
  try {
    // The worker entry uses browser globals. The node tsconfig intentionally excludes that entry.
    const worker = '../../extension/src/service-worker';
    await import(worker);
    const frame = event({ frameId: 4, documentId: 'child' });
    events.webRequest.onHeadersReceived.dispatch(frame);
    await flush();
    expect(call).not.toHaveBeenCalled();
    const sender = tabSender(chrome, { frameId: 4, tabId: frame.tabId, url: click.tabUrl, frameUrl: base });
    await chrome.runtime.onMessage.dispatch({ type: 'fetchly:handoff' }, { ...sender, documentId: 'child' }).reply;
    expect(call.mock.calls).toEqual([
      [
        '/v1/handoff',
        expect.objectContaining({
          url: click.tabUrl,
          candidates: [
            {
              url: frame.url,
              referer: 'https://page.example/watch',
              kind: 'hls',
              size: null,
              contentType: null,
            },
          ],
        }),
      ],
    ]);
    for (const [i, documentId] of [undefined, '', 'a'.repeat(65), 123].entries()) {
      const tabId = 20 + i;
      events.webRequest.onHeadersReceived.dispatch({ ...frame, tabId });
      await flush();
      await chrome.runtime.onMessage.dispatch(
        { type: 'fetchly:handoff' },
        { ...sender, tab: { ...sender.tab, id: tabId }, documentId },
      ).reply;
      expect(call.mock.calls.at(-1)).toEqual(['/v1/handoff', expect.objectContaining({ candidates: [] })]);
    }
    expect(call).toHaveBeenCalledTimes(5);
  } finally {
    spy.mockRestore();
    vi.unstubAllGlobals();
  }
});

it.each(['main_frame', 'sub_frame'])('ignores prerendered %s navigations even when a stored tab has sub-frames', async (type) => {
  const w = world();
  await observe(w, { frameId: 3, documentId: 'child' });
  const before = structuredClone(w.record());
  w.events.webRequest.onSendHeaders.dispatch(event({ type, frameId: type === 'main_frame' ? 0 : 3, documentLifecycle: 'prerender' }));
  await flush();
  expect(w.record()).toEqual(before);
});

it.each(['main_frame', 'sub_frame', 'address', 'remove', 'startup', 'install', 'sweep'] as const)(
  'empties the recent set before handing %s to the store',
  async (signal) => {
    const w = world();
    await observe(w);
    const observeAgain = () => w.events.webRequest.onHeadersReceived.dispatch(event());
    const before = w.apply.mock.calls.length;
    const result = { invalidate: false, recent: null };
    if (signal === 'remove') {
      vi.spyOn(w.store, 'remove').mockImplementationOnce(async () => {
        observeAgain();
        return result;
      });
      w.events.tabs.onRemoved.dispatch(90);
    } else if (signal === 'startup' || signal === 'install') {
      vi.spyOn(w.store, 'clear').mockImplementationOnce(async () => {
        observeAgain();
        return result;
      });
      w.events.runtime[signal === 'startup' ? 'onStartup' : 'onInstalled'].dispatch();
    } else if (signal === 'sweep') {
      w.sweep.mockImplementationOnce(async () => {
        observeAgain();
        return result;
      });
      w.clock.advance(300_000);
      w.events.webRequest.onCompleted.dispatch(event());
    } else {
      w.apply.mockImplementationOnce(async () => {
        observeAgain();
        return result;
      });
      if (signal === 'address') w.events.tabs.onUpdated.dispatch(90, { url: base });
      else w.events.webRequest.onSendHeaders.dispatch(event({ tabId: 90, type: signal }));
    }
    expect(w.apply.mock.calls.slice(before).some(([id, action]) => id === 7 && action.type === 'add')).toBe(true);
    await flush();
  },
);

it('takes the event fields and reduced Referer at dispatch, before open and request completion', async () => {
  const w = world(),
    req = event({ requestHeaders: [{ name: 'Referer', value: click.tabUrl }] });
  w.idb.sw.openHang = true;
  w.events.webRequest.onSendHeaders.dispatch(req);
  w.events.webRequest.onHeadersReceived.dispatch(req);
  w.events.webRequest.onCompleted.dispatch(req);
  Object.assign(req, { documentId: 'other', frameId: 9, url: base + 'changed.mpd' });
  req.requestHeaders![0]!.value = base;
  w.clock.advance(100);
  await flush();
  w.idb.settleOpen();
  await flush();
  expect(w.record()?.entries).toMatchObject([
    {
      url: event().url,
      frameId: 0,
      documentId: 'top',
      firstSeen: w.clock.wall - 100,
      refererSeen: true,
      referer: 'https://page.example/watch',
    },
  ]);
});

it('review-1 #1: a pending refresh cannot hide the last observation of the same URL', async () => {
  const w = world();
  await observe(w, { requestId: 'a1' });
  expect(w.record()?.entries).toMatchObject([{ documentId: 'top' }]);
  w.idb.sw.holdAt = 'write';
  await observe(w, { requestId: 'b', frameId: 2, documentId: 'child' });
  expect(w.idb.held.length).toBeGreaterThan(0);
  await observe(w, { requestId: 'a2' });
  w.idb.sw.holdAt = 'none';
  w.idb.releaseHeld();
  await flush();
  expect.soft(w.apply).toHaveBeenCalledTimes(3);
  expect(w.record()?.entries).toMatchObject([{ documentId: 'top', frameId: 0 }]);
});

it('review-1 #17: a committed recent hit skips classification and response headers', async () => {
  const w = world();
  const response = event({ responseHeaders: [{ name: 'Content-Type', value: 'application/vnd.apple.mpegurl' }] });
  const readHeaders = vi.fn(() => response.responseHeaders);
  const repeat = Object.defineProperty(event(), 'responseHeaders', { get: readHeaders });
  await observe(w);
  w.apply.mockClear();
  const classify = vi.spyOn(candidateModel, 'classify');
  try {
    w.events.webRequest.onHeadersReceived.dispatch(repeat);
    expect.soft(classify).not.toHaveBeenCalled();
    expect.soft(readHeaders).not.toHaveBeenCalled();
    expect(w.apply).not.toHaveBeenCalled();
    Object.assign(repeat, { documentId: 'new' });
    w.events.webRequest.onHeadersReceived.dispatch(repeat);
    expect(readHeaders).toHaveBeenCalled();
    expect(w.apply).toHaveBeenCalledTimes(1);
    await flush();
  } finally {
    classify.mockRestore();
  }
});

it('review-2 A: tab 1 keeps its repeated manifest when tab 51 has an eviction pending', async () => {
  async function clickAfterRepeat(holdInsertion: boolean) {
    const w = world();
    for (let tabId = 1; tabId <= 50; tabId++) {
      await observe(w, { tabId });
      w.clock.advance(1); // Tab 1 is the unique oldest record.
    }
    expect(w.disk().size).toBe(50);
    w.apply.mockClear();
    await observe(w, { tabId: 1 });
    expect(w.apply).not.toHaveBeenCalled();

    if (holdInsertion) w.idb.sw.holdAt = 'write';
    await observe(w, { tabId: 51 });
    if (holdInsertion) expect(w.idb.held).toHaveLength(1);
    else expect(w.record(1)).toBeUndefined();
    await observe(w, { tabId: 1 });
    w.idb.sw.holdAt = 'none';
    w.idb.releaseHeld();
    await flush();
    return w.store.read(1, click, w.clock.wall);
  }

  const committedFirst = await clickAfterRepeat(false);
  expect(committedFirst).toMatchObject([{ url: event().url }]);
  expect(await clickAfterRepeat(true)).toEqual(committedFirst);
});

it.each(['forced close', 'InvalidStateError'] as const)('review-2 B: a cached stream is restored after %s', async (fault) => {
  const w = world();
  await observe(w);
  const selected = await w.store.read(7, click, w.clock.wall);
  expect(selected).toMatchObject([{ url: event().url }]);
  w.apply.mockClear();
  await observe(w);
  expect(w.apply).not.toHaveBeenCalled();

  const db = w.idb.connections[0]!;
  if (fault === 'forced close') w.idb.forceClose(db);
  else db.close();
  w.idb.backing.dbs.delete('fetchly-candidates');
  await flush();
  // A silent close becomes visible only when a transaction is attempted.
  if (fault === 'InvalidStateError') await w.store.read(7, click, w.clock.wall);

  await observe(w);
  expect(await w.store.read(7, click, w.clock.wall)).toEqual(selected);
  expect(w.apply).toHaveBeenCalledTimes(1);
});

it('review-3 #3: an add committed after a version change cannot suppress a repeat on the new connection', async () => {
  const w = world();
  await flush();
  const generation = w.store.connectionGeneration;
  w.idb.sw.holdAt = 'write';
  await observe(w);
  expect(w.idb.held).toHaveLength(1);
  w.idb.triggerVersionChange();
  expect(w.store.connectionGeneration).toBeGreaterThan(generation);

  // Advance the listener's generation before the old add settles. This response is
  // classified but stores nothing, so it cannot invalidate a stale hit afterwards.
  await observe(w, { requestId: 'other', url: base + 'other.bin' });
  expect(w.apply).toHaveBeenCalledTimes(1);
  w.idb.sw.holdAt = 'none';
  w.idb.releaseHeld();
  await flush();
  expect(w.record()?.entries).toMatchObject([{ url: event().url }]);

  // Empty the backing data without notifying the collector, as during replacement.
  w.disk().clear();
  await observe(w, { requestId: 'repeat' });
  expect(await w.store.read(7, click, w.clock.wall)).toMatchObject([{ url: event().url }]);
  expect(w.apply).toHaveBeenCalledTimes(2);
});

it.each([
  ['64 KiB POST/304', { method: 'POST', statusCode: 304, url: base.padEnd(64 * 1024, 'x') }],
  ['POST', { method: 'POST' }],
  ['304', { statusCode: 304 }],
  ['4097-unit URL', { url: base.padEnd(4097, 'x') }],
  ['URL containing a space', { url: base + 'live stream.m3u8' }],
  ['segment path (Y5, review-3 #1)', { url: base + 'chunk.ts?x=1' }],
] as const)('review-2 D: %s skips URL serialization and response headers', async (_reason, over) => {
  const w = world();
  await flush();
  const readHeaders = vi.fn(() => []);
  const response = Object.defineProperty(event(over), 'responseHeaders', { get: readHeaders });
  const serialize = vi.spyOn(JSON, 'stringify');
  let serializedUrl: boolean;
  try {
    w.events.webRequest.onHeadersReceived.dispatch(response);
    serializedUrl = serialize.mock.results.some(result => result.type === 'return' && result.value?.includes(response.url));
  } finally {
    serialize.mockRestore();
  }
  expect(readHeaders).not.toHaveBeenCalled();
  expect(w.apply).not.toHaveBeenCalled();
  expect(serializedUrl).toBe(false);
});

describe('a redirected player', () => {
  const first = 'https://page.example/play/1',
    middle = 'https://hop.example/2',
    last = base + 'movie.mp4?sig=1';
  const media = { url: last, frameId: 3, documentId: 'child', responseHeaders: [{ name: 'Content-Type', value: 'video/mp4' }] };
  /** One request through every address, as the browser reports it: each hop is sent, only the last one answers 200. */
  async function redirected(w: World, addresses: string[], over: Partial<RequestDetails> = {}) {
    for (const url of addresses) {
      const d = event({ ...media, ...over, url });
      w.events.webRequest.onSendHeaders.dispatch(d);
      w.events.webRequest.onHeadersReceived.dispatch({ ...d, statusCode: url === addresses.at(-1) ? 200 : 302 });
    }
    w.events.webRequest.onCompleted.dispatch(event({ ...media, ...over, url: addresses.at(-1)! }));
    await flush(1);
  }
  const chosen = async (w: World, mediaUrl: string, over: object = {}) =>
    (await w.store.read(7, { ...click, frameId: 3, documentId: 'child', mediaUrl, ...over }, w.clock.wallNow())).map((c) => c.url);

  async function pageWithPlayer() {
    const w = world();
    await redirected(w, [base + 'existing.mp4'], { requestId: 'existing' });
    w.events.tabs.onUpdated.dispatch(7, { url: click.tabUrl });
    await flush();
    return w;
  }

  it.each([false, true])('does not let a previous page redirect select or replace the new player (delayed response %s)', async delayed => {
    const w = await pageWithPlayer();
    const { webRequest, tabs } = w.events;
    const old = event({ ...media, requestId: 'old' });
    webRequest.onSendHeaders.dispatch({ ...old, url: first });
    webRequest.onSendHeaders.dispatch({ ...old, requestHeaders: [{ name: 'Referer', value: click.tabUrl }] });
    tabs.onUpdated.dispatch(7, { url: click.tabUrl + '2' });
    const current = base + 'current.mp4';
    if (delayed) await redirected(w, [first, current], { requestId: 'new' });
    webRequest.onHeadersReceived.dispatch(old);
    webRequest.onCompleted.dispatch(old);
    await flush();
    expect(await chosen(w, first)).toEqual(delayed ? [current] : []);
    expect(await chosen(w, last)).toEqual([]);
    expect(w.record()?.entries.some(e => e.url === last)).toBe(false);
  });

  it('ignores every remaining hop of an old request, without affecting other tabs or new requests', async () => {
    const w = await pageWithPlayer();
    for (const tabId of [7, 8]) w.events.webRequest.onSendHeaders.dispatch(event({ ...media, tabId, requestId: 'req' + tabId, url: first }));
    w.events.tabs.onUpdated.dispatch(7, { url: click.tabUrl + '2' });
    w.events.tabs.onUpdated.dispatch(7, { url: click.tabUrl });
    await flush();
    for (const tabId of [7, 8]) await redirected(w, [middle, last], { tabId, requestId: 'req' + tabId });
    expect(await chosen(w, first)).toEqual([]);
    expect(await chosen(w, middle)).toEqual([]);
    expect(await chosen(w, last)).toEqual([]);
    expect(w.record(8)?.entries[0]?.firstUrls).toEqual([first]);
    await redirected(w, [first, last], { requestId: 'fresh' });
    expect(await chosen(w, first)).toEqual([last]);
  });

  it.each([false, true])('preserves an in-flight redirect on same-page and hash-only updates (new worker %s)', async restart => {
    const w = await pageWithPlayer();
    const { webRequest, tabs } = restart ? w.start() : w.events;
    webRequest.onSendHeaders.dispatch(event({ ...media, url: first }));
    tabs.onUpdated.dispatch(7, { url: click.tabUrl });
    tabs.onUpdated.dispatch(7, { url: click.tabUrl + '#t=1' });
    webRequest.onSendHeaders.dispatch(event(media));
    webRequest.onHeadersReceived.dispatch(event(media));
    tabs.onUpdated.dispatch(7, { url: click.tabUrl + '#t=2' });
    webRequest.onCompleted.dispatch(event(media));
    await flush();
    expect(await chosen(w, first)).toEqual([last]);
  });

  it('rejects a late response even before the first candidate record exists', async () => {
    const w = world();
    w.events.webRequest.onSendHeaders.dispatch(event({ ...media, url: first }));
    w.events.tabs.onUpdated.dispatch(7, { url: click.tabUrl });
    await redirected(w, [last]);
    expect(await chosen(w, first)).toEqual([]);
  });
  it.each(['close', 'startup', 'install', 'frame', 'failed update'] as const)('retires an unfinished redirect on %s', async change => {
    const w = change === 'frame' ? world() : await pageWithPlayer();
    w.events.webRequest.onSendHeaders.dispatch(event({ ...media, url: first }));
    if (change === 'close') w.events.tabs.onRemoved.dispatch(7);
    if (change === 'startup') w.events.runtime.onStartup.dispatch();
    if (change === 'install') w.events.runtime.onInstalled.dispatch();
    if (change === 'frame') w.events.webRequest.onSendHeaders.dispatch(event({ type: 'sub_frame', frameId: 3, requestId: 'frame' }));
    if (change === 'failed update') {
      w.idb.sw.abortAt = 'write';
      w.events.tabs.onUpdated.dispatch(7, { url: click.tabUrl + '2' });
      await flush();
      w.idb.sw.abortAt = 'none';
    }
    await redirected(w, [middle, last]);
    expect(await chosen(w, first)).toEqual([]);
    expect(await chosen(w, last)).toEqual([]);
  });

  it('is found by its first address through several hops, and answers with the last', async () => {
    const w = world();
    await redirected(w, [first, middle, last]);
    expect(await chosen(w, first)).toEqual([last]);
    expect(await chosen(w, last)).toEqual([last]);
    expect(await chosen(w, middle)).toEqual([]);
    expect(await chosen(w, first, { frameId: 0 })).toEqual([]);
    expect(await chosen(w, first, { documentId: 'other' })).toEqual([]);
  });
  it('keeps two players of one grid apart', async () => {
    const w = world();
    await redirected(w, [first, last], { requestId: 'a' });
    await redirected(w, [first + '2', base + 'second.mp4'], { requestId: 'b' });
    expect(await chosen(w, first)).toEqual([last]);
    expect(await chosen(w, first + '2')).toEqual([base + 'second.mp4']);
  });
  it('stores a new first address for a known stream, and writes nothing for a repeat', async () => {
    const w = world();
    await redirected(w, [last]);
    await redirected(w, [first, last]);
    expect(await chosen(w, first)).toEqual([last]);
    await redirected(w, [first, last]);
    const before = w.apply.mock.calls.length;
    await redirected(w, [first, last]);
    await redirected(w, [last]);
    expect(w.apply).toHaveBeenCalledTimes(before);
  });
  it('stores a dropped first address again when it comes back', async () => {
    const w = world();
    for (let i = 0; i < 5; i++) await redirected(w, [first + '?t=' + i, last]);
    expect(await chosen(w, first + '?t=0')).toEqual([]);
    await redirected(w, [first + '?t=0', last]);
    expect(await chosen(w, first + '?t=0')).toEqual([last]);
  });
  it('keeps no first address for a script request, so polling writes nothing new', async () => {
    const w = world();
    const manifest = { type: 'xmlhttprequest' as const, responseHeaders: [] };
    await redirected(w, [first, base + 'live.m3u8'], manifest);
    const before = w.apply.mock.calls.length;
    for (let i = 0; i < 6; i++) await redirected(w, [first + '?t=' + i, base + 'live.m3u8'], manifest);
    expect(w.apply).toHaveBeenCalledTimes(before);
    expect(w.record()?.entries[0]).not.toHaveProperty('firstUrls');
  });
  it('finds only an observed address when the worker restarts between hops', async () => {
    const w = world();
    w.events.webRequest.onSendHeaders.dispatch(event({ ...media, url: first }));
    const next = w.start();
    next.webRequest.onSendHeaders.dispatch(event(media));
    next.webRequest.onHeadersReceived.dispatch(event(media));
    await flush(1);
    expect(await chosen(w, first)).toEqual([]);
    expect(await chosen(w, last)).toEqual([last]);
  });
  it('does not take a later hop for the first address when the first cannot be stored', async () => {
    const w = world();
    await redirected(w, ['https://page.example/'.padEnd(4097, 'a'), middle, last]);
    expect(await chosen(w, middle)).toEqual([]);
    expect(await chosen(w, last)).toEqual([last]);
  });
  it('forgets the first address with its request, and falls back to the last after a worker restart', async () => {
    const w = world();
    await redirected(w, [first, last]);
    await redirected(w, [base + 'other.mp4']);
    expect(await chosen(w, first)).toEqual([last]);
    const restarted = world();
    restarted.events.webRequest.onHeadersReceived.dispatch(event(media));
    await flush(1);
    expect(await chosen(restarted, first)).toEqual([]);
    expect(await chosen(restarted, last)).toEqual([last]);
  });
});
