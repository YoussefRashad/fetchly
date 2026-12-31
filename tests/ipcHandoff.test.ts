import { cookie } from './logins/fixtures';
// A3 Task T7, diff M2 (plan 4.5, 4.6, 6, 10, 12): `add` with a `handoffId`, and the four hand-off handlers of ipc.ts, against the
// real slot (src/main/handoff.ts) on an injected clock and a probe the spec settles by hand. This file and the additions at the end
// of tests/ipc.test.ts ("add with a handoffId") are M2 and nothing else: they are reviewed apart from the rest of A3b.
//
// Enumeration:
//   `FetchlyApi` hand-off members (five): onHandoff (event, channel fetchly:handoff, no payload), handoffTake, handoffShown,
//   handoffDeclined, handoffClose (invoke). The four handlers of createHandlers carry the names of the four invoke members; the
//   preload exposes all five, and main maps each handler name to the channel `fetchly:<name>` (src/main/index.ts, existing loop).
//   `add` checks for a hand-off id: the id is a string or null (else badRequest, the slot not asked), the queue exists (else
//   today's engine text, the slot kept), the id is live and shown (else the fixed text, nothing added), then dir, quality,
//   selectedIndexes and subtitleLangs against the STORED probe (a failed check keeps the slot). Every one is a case below.
//   Not pinned, because the plan does not say: which of "no queue" and "id not live" answers first when both hold.
//   ids that fail: unknown, never shown (ready), reused, ended by declined / ack deadline / windowGone / quit / added / close,
//   the wire requestId, the empty string, a near miss. Non-string, non-null ids: 0, false, 5, true, NaN, {}, [], a String object.
//   keys of the offer take() gives: handoffId, url, probe (no referer, no User-Agent).
//
// TEST CONTRACT (the plan gives `add` and the four members but not how ipc.ts reaches the slot; the specs fix it):
//   HandlerDeps gains `handoff`: the object createHandoff returns (ipc.ts uses take, shown, declined, close, peek, added).
//   createHandlers(deps) returns four more members, named as the FetchlyApi members: handoffTake(), handoffShown(id),
//   handoffDeclined(id), handoffClose(id). Each answers the raw value of its signature (HandoffOffer | null, or boolean), not a
//   Result. A failed `add` for an id that is not live and shown answers
//     { ok: false, error: HANDOFF_GONE, code: 'linkProblem' }
//   with no detail: the text is a reason of src/shared/errors.ts kind 'reason' (the window looks it up in S.reasons, plan 10), so
//   it follows the error-code scheme and needs no new code.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Engine } from '../src/main/engines/engine';
import { vi } from 'vitest';
import { createResolver } from '../src/main/fallback';
import { FOLDER_NOT_FIXED } from '../src/main/extras';
import { WEB_PAGE } from '../src/main/appReason';
import { createHandoff } from '../src/main/handoff';
import { createHandlers, type HandlerDeps } from '../src/main/ipc';
import { Queue } from '../src/main/jobs/queue';
import { Store } from '../src/main/jobs/store';
import { parseSnapshotFile } from '../src/main/jobs/validate';
import { JAR_MARKER } from '../src/main/logins/cookieFile';
import { InvalidUrl, ProbeError, probeUrl, STOPPED_EARLY, validateUrl as realValidateUrl, type ProbeHeaders } from '../src/main/probe';
import { parseProbe } from '../src/main/ytdlp/parse';
import type { Handoff } from '../src/shared/protocol';
import type { AddRequest, EngineStatus, FetchlyApi, HandoffOffer, Job, ProbeResult } from '../src/shared/types';
import { appText, makeJob, makeSettings } from './helpers';
import { FakeClock, makeIpcServerFixture } from './server/fakes';

/** The text of plan 4.5 and 10 (A3b): sent by main, translated through S.reasons. */
const HANDOFF_GONE = 'This link from the browser is no longer open. Send it again from the browser.';
const GONE = { ok: false, error: HANDOFF_GONE, code: 'linkProblem' };
const BAD = { ok: false, error: 'That request is not valid', code: 'badRequest' };
const PAIRING = 'P'.repeat(22);
const ACK_MS = 10_000;
/** Stands for "the key is not there at all". */
const MISSING = Symbol('missing');

// ---------------------------------------------------------------------------------------------------------------------------
// Compile-time: the five FetchlyApi members and the request field, exactly as 4.1 writes them.
type Eq<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const API_SIGNATURES: [
  Eq<FetchlyApi['onHandoff'], (cb: () => void) => () => void>,
  Eq<FetchlyApi['handoffTake'], () => Promise<HandoffOffer | null>>,
  Eq<FetchlyApi['handoffShown'], (id: string) => Promise<boolean>>,
  Eq<FetchlyApi['handoffDeclined'], (id: string) => Promise<boolean>>,
  Eq<FetchlyApi['handoffClose'], (id: string) => Promise<boolean>>,
  Eq<HandoffOffer, { handoffId: string; url: string; probe: ProbeResult }>,
  Eq<AddRequest['handoffId'], string | null | undefined>,
] = [true, true, true, true, true, true, true];

// ---------------------------------------------------------------------------------------------------------------------------
// The rig: a real slot, a fake queue, every other HandlerDeps member a stub.

const MEDIA: ProbeResult = { kind: 'media', title: 'Stored talk', thumbnail: null, heights: [1080, 720] };
const WINDOW_MEDIA: ProbeResult = { kind: 'media', title: 'The window says so', thumbnail: null, heights: [360] };
const FILE: ProbeResult = { kind: 'file', fileName: 'stored.pdf', size: 10, resumable: true };
const LIST: ProbeResult = {
  kind: 'playlist',
  title: 'Stored course',
  entries: [
    { index: 1, url: 'https://stored.example/v/1', title: 'One', unavailable: false, reason: null },
    { index: 2, url: '', title: 'Two', unavailable: true, reason: 'private' },
    { index: 3, url: 'https://stored.example/v/3', title: 'Three', unavailable: false, reason: null },
  ],
};
const WINDOW_LIST: ProbeResult = {
  kind: 'playlist',
  title: 'Window course',
  entries: [
    { index: 1, url: 'https://window.example/v/1', title: 'W1', unavailable: false, reason: null },
    { index: 2, url: 'https://window.example/v/2', title: 'W2', unavailable: false, reason: null },
    { index: 5, url: 'https://window.example/v/5', title: 'W5', unavailable: false, reason: null },
  ],
};

const STORED: Handoff = {
  source: 'menu',
  url: 'https://stored.example/watch?v=1',
  pageTitle: 'Stored page',
  referer: 'https://stored.example/page',
  userAgent: 'Stored/1.0 (Windows NT 10.0)',
  candidates: [],
  cookies: null,
};

interface Call {
  url: string;
  headers: ProbeHeaders;
  signal: AbortSignal;
  resolve(r: ProbeResult): void;
  reject(e: unknown): void;
}

let dir: string;
let added: unknown[];
let queueReady: boolean;
let engine: EngineStatus;
let clock: FakeClock;
let calls: Call[];
let shows: number;
let slot: ReturnType<typeof createHandoff>;
let ids: number;

const settle = (): Promise<void> => new Promise((r) => setImmediate(r));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fetchly-ipc-handoff-'));
  added = [];
  queueReady = true;
  engine = { state: 'ready' };
  clock = new FakeClock(7_000_000);
  calls = [];
  shows = 0;
  ids = 0;
  slot = createHandoff({
    resolve: createResolver({
    probe: (url, headers, signal) =>
      new Promise<ProbeResult>((resolve, reject) => {
        calls.push({ url, headers, signal, resolve, reject });
      }),
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    }),
    hasQueue: () => true,
    showWindow: () => void (shows += 1),
    notify: () => undefined,
    randomId: () => `H${String((ids += 1)).padStart(21, '0')}`,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function deps(): HandlerDeps {
  const server = makeIpcServerFixture();
  const base = {
    queue: () =>
      queueReady
        ? {
            add: (r: unknown) => void added.push(r),
            job: async () => ({ ok: true as const, value: null }),
            group: async () => ({ ok: true as const, value: null }),
            retryFailed: async () => ({ ok: true as const, value: null }),
            confirmStraysGone: () => undefined,
            snapshot: () => ({ jobs: [], groups: [] }),
            setSettings: () => undefined,
          }
        : null,
    status: () => ({ engine, saveError: null, server: server.state.current }),
    ...server.deps,
    retryEngines: async () => undefined,
    getSettings: () => makeSettings({ downloadDir: dir }),
    saveSettings: () => undefined,
    validateUrl: (raw: string) => {
      if (!raw.trim().startsWith('http')) throw new InvalidUrl();
      return raw.trim();
    },
    probe: async () => MEDIA,
    binaries: { status: async () => [], ensureAll: async () => undefined, updateYtDlp: async () => '1' },
    onInstallProgress: () => undefined,
    afterInstall: async () => undefined,
    pickFolder: async () => null,
    openPath: async () => undefined,
    confirmOpenRunnable: async () => false,
    showItem: () => undefined,
    startupNotice: async () => null,
    oneShot: { hold: () => undefined },
    handoff: slot,
  };
  return base as unknown as HandlerDeps;
}

const handlers = () => createHandlers(deps());

/** Accepts `h`, lets its probe give `probe`, and has the window acknowledge it. Returns both ids. */
async function shown(h: Handoff = STORED, probe: ProbeResult = MEDIA): Promise<{ requestId: string; handoffId: string }> {
  const res = slot.accept(h, PAIRING);
  if (!res.ok) throw new Error(`accept was refused: ${res.error}`);
  calls.at(-1)?.resolve(probe);
  await settle();
  const offer = slot.take();
  if (offer === null) throw new Error('the slot is not ready');
  expect(slot.shown(offer.handoffId)).toBe(true);
  return { requestId: res.requestId, handoffId: offer.handoffId };
}

/** Accepts `h` and has the probe give `probe`, but the window has not acknowledged: the slot is `ready`. */
async function ready(h: Handoff = STORED, probe: ProbeResult = MEDIA): Promise<{ requestId: string; handoffId: string }> {
  const res = slot.accept(h, PAIRING);
  if (!res.ok) throw new Error(`accept was refused: ${res.error}`);
  calls.at(-1)?.resolve(probe);
  await settle();
  const offer = slot.take();
  if (offer === null) throw new Error('the slot is not ready');
  return { requestId: res.requestId, handoffId: offer.handoffId };
}

/** What the window sends for a hand-off dialog: its own url and probe, which main must ignore. */
const request = (handoffId: unknown, over: Partial<AddRequest> = {}): AddRequest =>
  ({
    url: 'https://window.example/other',
    probe: WINDOW_MEDIA,
    folderChoice: { mode: 'manual', confirmed: true },
    quality: { kind: 'best' },
    subtitleLangs: [],
    dir,
    selectedIndexes: null,
    handoffId,
    ...over,
  }) as AddRequest;

const ACCEPTED = { ok: true, value: null };

/** The slot as the window side sees it: unchanged by a failed add. */
function slotIsKept(handoffId: string, requestId: string): void {
  expect(slot.take()).not.toBeNull();
  expect(slot.peek(handoffId)).not.toBeNull();
  expect(slot.result(requestId, PAIRING)).toStrictEqual({ state: 'done', outcome: 'opened', message: '' });
}

// ---------------------------------------------------------------------------------------------------------------------------

describe('the API of 4.1 (B1)', () => {
  it('has the signatures of the plan (a compile-time check: API_SIGNATURES must be all true)', () => {
    expect(API_SIGNATURES).toEqual([true, true, true, true, true, true, true]);
  });

  it('createHandlers carries the four invoke members, each a function that answers a promise', async () => {
    const h = handlers();
    for (const name of ['handoffTake', 'handoffShown', 'handoffDeclined', 'handoffClose'] as const) {
      expect(typeof h[name], name).toBe('function');
    }
    expect(h.handoffTake()).toBeInstanceOf(Promise);
    expect(h.handoffShown('x')).toBeInstanceOf(Promise);
    expect(h.handoffDeclined('x')).toBeInstanceOf(Promise);
    expect(h.handoffClose('x')).toBeInstanceOf(Promise);
  });

  it('createHandlers has no handler for onHandoff: an event has no handler, it is sent by main', () => {
    expect(Object.keys(handlers())).not.toContain('onHandoff');
  });

  it('the preload exposes all five members on the names and channels of the plan', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'preload', 'index.ts'), 'utf8');
    for (const name of ['handoffTake', 'handoffShown', 'handoffDeclined', 'handoffClose']) {
      expect(src, name).toMatch(new RegExp(`${name}:\\s*call\\('${name}'\\)`, 'u'));
    }
    expect(src).toMatch(/onHandoff:/u);
    expect(src).toContain("'fetchly:handoff'");
  });
});

describe('add with a live, shown handoffId uses the stored values (X9, 6)', () => {
  it('a pass-1 hand-off queues the stored url, probe, referer and User-Agent although the request holds others, and passes oneShotLogin false', async () => {
    const { handoffId } = await shown();
    const res = await handlers().add(
      request(handoffId, { referer: 'https://evil.example/p', userAgent: 'Evil/1.0', oneShotLogin: true } as Partial<AddRequest>),
    );
    expect(res).toEqual(ACCEPTED);
    expect(added).toHaveLength(1);
    expect(added[0]).toStrictEqual({
      listings: new Map([[dir, []]]),
      url: STORED.url,
      probe: MEDIA,
      quality: { kind: 'best' },
      subtitleLangs: [],
      dir,
      selectedIndexes: null,
      referer: STORED.referer,
      userAgent: STORED.userAgent,
      oneShotLogin: false,
    });
  });

  it.each<[string, ProbeResult, Partial<AddRequest>, Record<string, unknown>]>([
    ['a media probe', MEDIA, {}, { quality: { kind: 'best' }, selectedIndexes: null }],
    ['a media probe and the window\'s own quality', MEDIA, { quality: { kind: 'max', height: 720 } }, { quality: { kind: 'max', height: 720 }, selectedIndexes: null }],
    ['a file probe: no quality, whatever the window sends', FILE, { quality: { kind: 'best' } }, { quality: null, selectedIndexes: null }],
    ['a playlist probe with the window\'s selection', LIST, { selectedIndexes: [1, 3] }, { quality: { kind: 'best' }, selectedIndexes: [1, 3] }],
    ['a playlist probe with no selection: every available entry of the stored list', LIST, { selectedIndexes: null }, { quality: { kind: 'best' }, selectedIndexes: [1, 3] }],
  ])('%s: the stored probe decides what is checked and queued', async (_name, probe, over, expected) => {
    const { handoffId } = await shown(STORED, probe);
    // The window holds a different probe of another kind; its selection and quality are only checked against the stored one.
    expect(await handlers().add(request(handoffId, over))).toEqual(ACCEPTED);
    expect(added[0]).toMatchObject({ url: STORED.url, probe, referer: STORED.referer, userAgent: STORED.userAgent, oneShotLogin: false, ...expected });
  });

  it('keeps nulls as nulls: a button hand-off queues referer null and User-Agent null', async () => {
    const { handoffId } = await shown({ ...STORED, source: 'button', referer: null, userAgent: null });
    expect(await handlers().add(request(handoffId))).toEqual(ACCEPTED);
    expect(added[0]).toMatchObject({ referer: null, userAgent: null, oneShotLogin: false });
  });

  it('a stored media probe ignores a playlist selection the window sends with its own playlist', async () => {
    const { handoffId } = await shown(STORED, MEDIA);
    expect(await handlers().add(request(handoffId, { probe: WINDOW_LIST, selectedIndexes: [1, 2] }))).toEqual(ACCEPTED);
    expect(added[0]).toMatchObject({ probe: MEDIA, selectedIndexes: null });
  });

  it('a selection is checked against the stored playlist, not the window\'s: 5 is only in the window\'s list', async () => {
    const { handoffId, requestId } = await shown(STORED, LIST);
    expect(await handlers().add(request(handoffId, { probe: WINDOW_LIST, selectedIndexes: [1, 5] }))).toEqual(BAD);
    expect(added).toEqual([]);
    slotIsKept(handoffId, requestId);
    expect(await handlers().add(request(handoffId, { probe: WINDOW_LIST, selectedIndexes: [1, 3] }))).toEqual(ACCEPTED);
    expect(added[0]).toMatchObject({ probe: LIST, selectedIndexes: [1, 3] });
  });

  it('a stored entry that is unavailable cannot be selected (index 2 of the stored list)', async () => {
    const { handoffId } = await shown(STORED, LIST);
    expect(await handlers().add(request(handoffId, { selectedIndexes: [2] }))).toEqual(BAD);
    expect(added).toEqual([]);
  });

  it('on success only the slot ends: the result stays opened and the id is spent', async () => {
    const { handoffId, requestId } = await shown();
    expect(await handlers().add(request(handoffId))).toEqual(ACCEPTED);
    expect(slot.take()).toBeNull();
    expect(slot.peek(handoffId)).toBeNull();
    expect(slot.shown(handoffId)).toBe(false);
    expect(slot.result(requestId, PAIRING)).toStrictEqual({ state: 'done', outcome: 'opened', message: '' });
    expect(slot.accept(STORED, PAIRING).ok).toBe(true); // the slot is free
  });
});

describe('add checks dir, quality and selectedIndexes against the stored probe; a failed check keeps the slot (X9)', () => {
  /** [name, the request, the answer of a refused add]. */
  const FAILS: [string, (id: string) => AddRequest, Record<string, unknown>, ProbeResult][] = [
    ['a quality that is not valid', (id) => request(id, { quality: { kind: 'max', height: 999 } as never }), BAD, MEDIA],
    ['no quality for a media probe', (id) => request(id, { quality: null }), BAD, MEDIA],
    ['a relative folder', (id) => request(id, { dir: 'downloads' }), { ok: false, error: 'Choose a download folder', code: 'chooseFolder' }, MEDIA],
    ['a subtitle language that is not a code', (id) => request(id, { subtitleLangs: ['en', '--exec calc'] }), { ok: false, error: 'Subtitle languages must be codes like en or ar', code: 'subtitleLangs' }, MEDIA],
    ['a selection that holds an index not in the stored playlist', (id) => request(id, { selectedIndexes: [1, 7] }), BAD, LIST],
    ['an empty selection', (id) => request(id, { selectedIndexes: [] }), { ok: false, error: 'Select at least one item', code: 'selectOne' }, LIST],
    ['a selection with a hole', (id) => request(id, { selectedIndexes: [1, undefined as never] }), BAD, LIST],
  ];

  it.each(FAILS)('%s: refused, nothing queued, the slot kept, and a second add succeeds', async (_name, make, answer, probe) => {
    const { handoffId, requestId } = await shown(STORED, probe);
    const h = handlers();
    expect(await h.add(make(handoffId))).toEqual(answer);
    expect(added).toEqual([]);
    slotIsKept(handoffId, requestId);
    expect(await h.add(request(handoffId))).toEqual(ACCEPTED);
    expect(added).toHaveLength(1);
    expect(slot.take()).toBeNull();
  });

  it('a folder that cannot be created is refused, the slot kept, and a second add into a good folder succeeds', async () => {
    const { handoffId, requestId } = await shown();
    writeFileSync(join(dir, 'blocker'), 'a file, not a folder');
    const h = handlers();
    expect(await h.add(request(handoffId, { dir: join(dir, 'blocker', 'sub') }))).toEqual({ ok: false, error: 'cannot write to folder', code: 'cannotWriteFolder' });
    expect(added).toEqual([]);
    slotIsKept(handoffId, requestId);
    expect(await h.add(request(handoffId))).toEqual(ACCEPTED);
  });

  it('a failed add changes nothing about the ack: no timer is started again, the result is not rewritten', async () => {
    const { handoffId, requestId } = await shown();
    await handlers().add(request(handoffId, { dir: 'downloads' }));
    expect(clock.pending()).toEqual([]);
    clock.advance(10 * ACK_MS);
    slotIsKept(handoffId, requestId);
  });
});

describe('add with an id that is not live and shown fails with the fixed text and adds nothing (X9, 12)', () => {
  it('an id the slot never issued', async () => {
    const { handoffId, requestId } = await shown();
    expect(await handlers().add(request('X'.repeat(22)))).toStrictEqual(GONE);
    expect(added).toEqual([]);
    slotIsKept(handoffId, requestId); // the live slot is not touched by a wrong id
  });

  it.each([
    ['the empty string', ''],
    ['a text with spaces', 'not an id'],
    ['a very long text', 'a'.repeat(5000)],
  ])('%s is a string: the fixed text, not a malformed request', async (_name, id) => {
    await shown();
    expect(await handlers().add(request(id))).toStrictEqual(GONE);
    expect(added).toEqual([]);
  });

  it('a near miss of the live id', async () => {
    const { handoffId } = await shown();
    expect(await handlers().add(request(`${handoffId.slice(0, -1)}x`))).toStrictEqual(GONE);
    expect(await handlers().add(request(handoffId.slice(1)))).toStrictEqual(GONE);
    expect(await handlers().add(request(`${handoffId}x`))).toStrictEqual(GONE);
    expect(await handlers().add(request(handoffId.toLowerCase() === handoffId ? handoffId.toUpperCase() : handoffId.toLowerCase()))).toStrictEqual(GONE);
    expect(added).toEqual([]);
  });

  it('a ready but not shown id: nothing is added and the slot stays ready (not shown by the add)', async () => {
    const { handoffId, requestId } = await ready();
    expect(await handlers().add(request(handoffId))).toStrictEqual(GONE);
    expect(added).toEqual([]);
    expect(slot.peek(handoffId)).toBeNull();
    expect(slot.take()).not.toBeNull();
    expect(slot.result(requestId, PAIRING)).toStrictEqual({ state: 'pending' });
    expect(slot.shown(handoffId)).toBe(true); // it can still be acknowledged and then added
    expect(await handlers().add(request(handoffId))).toEqual(ACCEPTED);
  });

  it('a probing slot has no id yet: any id fails', async () => {
    slot.accept(STORED, PAIRING);
    for (const id of ['H'.repeat(22), `H${'0'.repeat(20)}1`, `H${'0'.repeat(20)}2`]) expect(await handlers().add(request(id))).toStrictEqual(GONE);
    expect(added).toEqual([]);
  });

  it('the wire requestId is not a handoffId', async () => {
    const { requestId } = await shown();
    expect(await handlers().add(request(requestId))).toStrictEqual(GONE);
    expect(added).toEqual([]);
  });

  it('a reused id: the second add with the same id fails, and adds nothing more', async () => {
    const { handoffId } = await shown();
    const h = handlers();
    expect(await h.add(request(handoffId))).toEqual(ACCEPTED);
    expect(await h.add(request(handoffId))).toStrictEqual(GONE);
    expect(added).toHaveLength(1);
  });

  /** Every way a slot ends, each from the phase it can end from: [name, the phase it starts in, how it ends]. */
  const ENDS: [string, 'ready' | 'shown', (id: string) => void][] = [
    ['declined', 'ready', (id) => void slot.declined(id)],
    ['the ack deadline', 'ready', () => clock.advance(ACK_MS)],
    ['windowGone while ready', 'ready', () => slot.windowGone()],
    ['quit while ready', 'ready', () => slot.quit()],
    ['windowGone while shown', 'shown', () => slot.windowGone()],
    ['quit while shown', 'shown', () => slot.quit()],
    ['close', 'shown', (id) => void slot.close(id)],
    ['an add that was accepted earlier', 'shown', (id) => void slot.added(id)],
  ];

  it.each(ENDS)('an id ended by %s fails with the fixed text', async (_name, phase, end) => {
    const { handoffId } = phase === 'ready' ? await ready() : await shown();
    end(handoffId);
    expect(slot.take()).toBeNull(); // the slot really ended
    expect(await handlers().add(request(handoffId))).toStrictEqual(GONE);
    expect(added).toEqual([]);
  });

  it('an old id does not open the next slot: the second hand-off\'s add needs its own id', async () => {
    const a = await shown();
    slot.close(a.handoffId);
    const b = await shown({ ...STORED, url: 'https://stored.example/second' });
    expect(await handlers().add(request(a.handoffId))).toStrictEqual(GONE);
    expect(added).toEqual([]);
    expect(await handlers().add(request(b.handoffId))).toEqual(ACCEPTED);
    expect(added[0]).toMatchObject({ url: 'https://stored.example/second' });
  });

  it('the answer never holds a request value, a stored value or either id', async () => {
    const { requestId } = await shown({ ...STORED, url: 'https://stored.example/MARKER_URL', referer: 'https://stored.example/MARKER_REF', userAgent: 'MARKER_UA' });
    const res = await handlers().add(request('MARKER_ID_NOT_LIVE', { url: 'https://window.example/MARKER_WINDOW' }));
    expect(JSON.stringify(res)).not.toContain('MARKER');
    expect(JSON.stringify(res)).not.toContain(requestId);
  });
});

describe('a handoffId that is not a string or null is a malformed request (X9)', () => {
  const NOT_STRINGS: [string, unknown][] = [
    ['zero', 0],
    ['false', false],
    ['one', 1],
    ['a number', 5],
    ['true', true],
    ['NaN', Number.NaN],
    ['an empty object', {}],
    ['an object holding an id', { id: 'x' }],
    ['an empty array', []],
  ];

  it.each(NOT_STRINGS)('%s: badRequest, nothing queued, and the slot is not asked (the live slot stays shown)', async (_name, value) => {
    const { handoffId, requestId } = await shown();
    expect(await handlers().add(request(value))).toEqual(BAD);
    expect(added).toEqual([]);
    slotIsKept(handoffId, requestId);
  });

  it('a live id inside an array or a String object does not count as the id', async () => {
    const { handoffId } = await shown();
    expect(await handlers().add(request([handoffId]))).toEqual(BAD);
    expect(await handlers().add(request(new String(handoffId)))).toEqual(BAD);
    expect(added).toEqual([]);
  });
});

describe('a handoffId that is absent or null is the path of M1 (X9)', () => {
  it.each([
    ['absent', MISSING],
    ['undefined', undefined],
    ['null', null],
  ])('%s: the window\'s url and probe are queued with referer null, User-Agent null and oneShotLogin false, and a live slot is untouched', async (_name, value) => {
    const { handoffId, requestId } = await shown();
    const req = request(value);
    if (value === MISSING) delete (req as unknown as Record<string, unknown>)['handoffId'];
    expect(await handlers().add(req)).toEqual(ACCEPTED);
    expect(added[0]).toStrictEqual({
      listings: new Map([[dir, []]]),
      url: 'https://window.example/other',
      probe: WINDOW_MEDIA,
      quality: { kind: 'best' },
      subtitleLangs: [],
      dir,
      selectedIndexes: null,
      referer: null,
      userAgent: null,
      oneShotLogin: false,
    });
    slotIsKept(handoffId, requestId);
  });
});

describe('add with no queue answers today\'s engine text and keeps the slot (4.3)', () => {
  it.each<[string, EngineStatus, Record<string, unknown>]>([
    ['the tools are not installed', { state: 'notInstalled' }, { ok: false, error: 'Install the download tools first', code: 'toolsNotInstalled' }],
    ['the tools are starting', { state: 'starting' }, { ok: false, error: 'The download tools are still starting', code: 'toolsStarting' }],
  ])('%s', async (_name, status, answer) => {
    const { handoffId, requestId } = await shown();
    queueReady = false;
    engine = status;
    expect(await handlers().add(request(handoffId))).toEqual(answer);
    expect(added).toEqual([]);
    slotIsKept(handoffId, requestId);
    queueReady = true;
    engine = { state: 'ready' };
    expect(await handlers().add(request(handoffId))).toEqual(ACCEPTED); // the slot waited for it
  });

  it('an engine error status passes its own text and code', async () => {
    const { handoffId, requestId } = await shown();
    queueReady = false;
    engine = { state: 'error', message: 'The download tools could not be started: boom', code: 'toolsStartFailed', detail: 'boom' };
    expect(await handlers().add(request(handoffId))).toEqual({ ok: false, error: 'The download tools could not be started: boom', code: 'toolsStartFailed', detail: 'boom' });
    slotIsKept(handoffId, requestId);
  });

});

describe('handoffTake (X5, 6)', () => {
  it('answers null with no slot and while the probe runs', async () => {
    expect(await handlers().handoffTake()).toBeNull();
    slot.accept(STORED, PAIRING);
    expect(await handlers().handoffTake()).toBeNull();
  });

  it('answers the offer, the same each time, while the slot is ready or shown, and null after', async () => {
    const { handoffId } = await ready();
    const h = handlers();
    const first = await h.handoffTake();
    expect(first).toEqual({ handoffId, url: STORED.url, probe: MEDIA });
    expect(await h.handoffTake()).toEqual(first);
    expect(await h.handoffTake()).toEqual(first);
    expect(await h.handoffShown(handoffId)).toBe(true);
    expect(await h.handoffTake()).toEqual(first);
    expect(await h.handoffClose(handoffId)).toBe(true);
    expect(await h.handoffTake()).toBeNull();
  });

  it('never returns a referer or a User-Agent: exactly the keys handoffId, url and probe, and none of their values anywhere', async () => {
    await ready({ ...STORED, referer: 'https://stored.example/MARKER_REF', userAgent: 'MARKER_UA/9.9', pageTitle: 'MARKER_TITLE' });
    const offer = await handlers().handoffTake();
    expect(Object.keys(offer ?? {}).sort()).toEqual(['handoffId', 'probe', 'url']);
    expect(JSON.stringify(offer)).not.toContain('MARKER');
    expect(offer).not.toHaveProperty('referer');
    expect(offer).not.toHaveProperty('userAgent');
  });

  it('for a button hand-off (null referer and User-Agent) the offer has the same three keys', async () => {
    await ready({ ...STORED, source: 'button', referer: null, userAgent: null });
    expect(Object.keys((await handlers().handoffTake()) ?? {}).sort()).toEqual(['handoffId', 'probe', 'url']);
  });

  it('is a Result-free answer: the offer itself or null, never { ok }', async () => {
    await ready();
    const offer = await handlers().handoffTake();
    expect(offer).not.toHaveProperty('ok');
    expect(offer).not.toHaveProperty('value');
  });
});

describe('handoffShown, handoffDeclined and handoffClose', () => {
  const NOT_STRING_IDS: [string, unknown][] = [
    ['a number', 5],
    ['zero', 0],
    ['null', null],
    ['undefined', undefined],
    ['false', false],
    ['true', true],
    ['an object', {}],
    ['an empty array', []],
    ['NaN', Number.NaN],
  ];

  it('a live id wrapped in an array or a String object is not the id: all three answer false, the slot is unchanged', async () => {
    const { handoffId, requestId } = await ready();
    const h = handlers();
    for (const wrapped of [[handoffId], new String(handoffId), { toString: () => handoffId }]) {
      expect(await h.handoffShown(wrapped as unknown as string)).toBe(false);
      expect(await h.handoffDeclined(wrapped as unknown as string)).toBe(false);
      expect(await h.handoffClose(wrapped as unknown as string)).toBe(false);
    }
    expect(slot.result(requestId, PAIRING)).toStrictEqual({ state: 'pending' });
    expect(slot.peek(handoffId)).toBeNull();
  });

  it.each(NOT_STRING_IDS)('a non-string id (%s): all three answer false and change nothing, a ready slot stays ready', async (_name, id) => {
    const { handoffId, requestId } = await ready();
    const h = handlers();
    expect(await h.handoffShown(id as string)).toBe(false);
    expect(await h.handoffDeclined(id as string)).toBe(false);
    expect(await h.handoffClose(id as string)).toBe(false);
    expect(slot.result(requestId, PAIRING)).toStrictEqual({ state: 'pending' });
    expect(slot.take()?.handoffId).toBe(handoffId);
    expect(slot.peek(handoffId)).toBeNull();
    expect(clock.pending()).toEqual([ACK_MS]);
  });

  it.each(NOT_STRING_IDS)('a non-string id (%s) on a shown slot: close answers false and does not end it', async (_name, id) => {
    const { handoffId, requestId } = await shown();
    expect(await handlers().handoffClose(id as string)).toBe(false);
    expect(await handlers().handoffDeclined(id as string)).toBe(false);
    slotIsKept(handoffId, requestId);
  });

  it('handoffShown on a ready slot is true and opens it; again it is true; the result is opened', async () => {
    const { handoffId, requestId } = await ready();
    const h = handlers();
    expect(await h.handoffShown(handoffId)).toBe(true);
    expect(await h.handoffShown(handoffId)).toBe(true);
    expect(slot.result(requestId, PAIRING)).toStrictEqual({ state: 'done', outcome: 'opened', message: '' });
  });

  it('handoffShown on an ended slot is false (4.6): after the ack deadline, after decline, after close', async () => {
    const a = await ready();
    clock.advance(ACK_MS);
    expect(await handlers().handoffShown(a.handoffId)).toBe(false);
    const b = await ready();
    expect(await handlers().handoffDeclined(b.handoffId)).toBe(true);
    expect(await handlers().handoffShown(b.handoffId)).toBe(false);
    const c = await shown();
    expect(await handlers().handoffClose(c.handoffId)).toBe(true);
    expect(await handlers().handoffShown(c.handoffId)).toBe(false);
  });

  it('handoffDeclined on a ready slot is true and the result is app_busy; on a shown slot it is false and changes nothing', async () => {
    const a = await ready();
    expect(await handlers().handoffDeclined(a.handoffId)).toBe(true);
    expect(slot.result(a.requestId, PAIRING)).toStrictEqual({ state: 'done', outcome: 'app_busy', message: '' });
    const b = await shown();
    expect(await handlers().handoffDeclined(b.handoffId)).toBe(false);
    slotIsKept(b.handoffId, b.requestId);
  });

  it('handoffClose on a shown slot is true and ends it, the result stays opened; on a ready slot it is false (the dialog closed before it acked)', async () => {
    const a = await ready();
    expect(await handlers().handoffClose(a.handoffId)).toBe(false);
    expect(slot.take()).not.toBeNull(); // the ack deadline ends the slot
    clock.advance(ACK_MS);
    expect(slot.result(a.requestId, PAIRING)).toStrictEqual({ state: 'done', outcome: 'app_unresponsive', message: '' });
    const b = await shown();
    expect(await handlers().handoffClose(b.handoffId)).toBe(true);
    expect(slot.result(b.requestId, PAIRING)).toStrictEqual({ state: 'done', outcome: 'opened', message: '' });
    expect(slot.take()).toBeNull();
  });

  it('answer a plain boolean, not a Result', async () => {
    const { handoffId } = await ready();
    const h = handlers();
    expect(typeof (await h.handoffShown(handoffId))).toBe('boolean');
    expect(typeof (await h.handoffDeclined('x'))).toBe('boolean');
    expect(typeof (await h.handoffClose('x'))).toBe('boolean');
  });

  it('an id the slot never issued and the other kind of id answer false', async () => {
    const { requestId } = await ready();
    const h = handlers();
    for (const id of ['X'.repeat(22), requestId, '']) {
      expect(await h.handoffShown(id)).toBe(false);
      expect(await h.handoffDeclined(id)).toBe(false);
      expect(await h.handoffClose(id)).toBe(false);
    }
    expect(slot.take()).not.toBeNull();
  });
});

describe('the handlers hold no hand-off state of their own', () => {
  it('two createHandlers over one slot agree: an id shown through one is added through the other', async () => {
    const { handoffId } = await ready();
    expect(await handlers().handoffShown(handoffId)).toBe(true);
    expect(await handlers().add(request(handoffId))).toEqual(ACCEPTED);
  });

  it('a probe that failed leaves nothing for add: its id never existed', async () => {
    slot.accept(STORED, PAIRING);
    calls[0]?.reject(new ProbeError(appText('private')));
    await settle();
    expect(await handlers().add(request('H'.repeat(22)))).toStrictEqual(GONE);
  });
});

// M2-B1 (A3b review, BLOCKING). The probe a slot stores is a tool's output, and parseProbe keeps any non-empty entry url. `add` must
// check it like a window-sent probe (validProbe with deps.validateUrl) before anything is queued, or one bad entry makes parseJob
// reject the whole jobs.json on the next load. The cases with a recording slot are in tests/ipc.test.ts ("the stored probe is validated
// like a window-sent one"); these run the real slot, and then the real parseProbe, Queue, Store and parseSnapshotFile.
//
// TEST CONTRACT: the stored probe is checked after peek and before the folder, quality, language and selection checks. A refused one
// answers badRequest, queues nothing, and does not tell the slot: the hand-off stays `shown`, its result stays `opened`, and the
// dialog can still be closed.
describe('a stored probe is validated before it is queued (M2-B1)', () => {
  const asProbe = (v: unknown): ProbeResult => v as ProbeResult;
  const BARE_ID_LIST = asProbe({
    kind: 'playlist',
    title: 'Stored course',
    entries: [{ index: 1, url: 'abc123', title: 'Item', unavailable: false, reason: null }],
  });
  const FTP_LIST = asProbe({
    kind: 'playlist',
    title: 'Stored course',
    entries: [
      { index: 1, url: 'https://stored.example/v/1', title: 'One', unavailable: false, reason: null },
      { index: 2, url: 'ftp://files.example/v/2', title: 'Two', unavailable: false, reason: null },
    ],
  });

  it.each<[string, ProbeResult]>([
    ['a playlist entry with a bare id', BARE_ID_LIST],
    ['a playlist entry with an ftp link, next to a good one', FTP_LIST],
    ['a media probe with a height of 0', asProbe({ kind: 'media', title: 'Talk', thumbnail: null, heights: [0] })],
    ['a file probe with a name that holds a path', asProbe({ kind: 'file', fileName: 'dir/report.pdf', size: 10, resumable: true })],
  ])('%s: badRequest, nothing queued, the hand-off stays shown and can be closed, even for another try', async (_name, probe) => {
    const { handoffId, requestId } = await shown(STORED, probe);
    const h = handlers();
    expect(await h.add(request(handoffId))).toEqual(BAD);
    expect(await h.add(request(handoffId))).toEqual(BAD); // the same answer again: nothing was spent
    expect(added).toEqual([]);
    slotIsKept(handoffId, requestId);
    expect(slot.peek(handoffId)).toMatchObject({ url: STORED.url, referer: STORED.referer, userAgent: STORED.userAgent });
    expect(clock.pending()).toEqual([]);
    expect(slot.close(handoffId)).toBe(true);
    expect(slot.result(requestId, PAIRING)).toStrictEqual({ state: 'done', outcome: 'opened', message: '' });
    expect(slot.accept(STORED, PAIRING).ok).toBe(true); // the slot is free again
  });

  it('a refused stored probe wins over a bad folder, quality and language: the check comes right after peek', async () => {
    const { handoffId, requestId } = await shown(STORED, BARE_ID_LIST);
    expect(await handlers().add(request(handoffId, { dir: 'downloads', quality: null, subtitleLangs: ['--exec calc'] }))).toEqual(BAD);
    expect(added).toEqual([]);
    slotIsKept(handoffId, requestId);
  });

  it('a refused stored probe is refused whatever the window sends with it, and a valid stored probe whatever the window\'s is', async () => {
    const bad = await shown(STORED, BARE_ID_LIST);
    expect(await handlers().add(request(bad.handoffId, { probe: WINDOW_MEDIA }))).toEqual(BAD);
    expect(await handlers().add(request(bad.handoffId, { probe: asProbe('not a probe') }))).toEqual(BAD);
    slot.close(bad.handoffId);
    const good = await shown(STORED, MEDIA);
    expect(await handlers().add(request(good.handoffId, { probe: asProbe(null) }))).toEqual(ACCEPTED);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ probe: MEDIA });
  });

  describe('with the real parseProbe, Queue, Store and parseSnapshotFile', () => {
    const DOWNLOADS = 'C:\\Users\\me\\Downloads';
    let dataDir: string;

    beforeEach(() => {
      dataDir = mkdtempSync(join(tmpdir(), 'fetchly-ipc-handoff-data-'));
    });
    afterEach(() => {
      rmSync(dataDir, { recursive: true, force: true });
    });

    /** An engine that does nothing: these cases are about what reaches the stored list. */
    class QuietEngine implements Engine {
      started: Job[] = [];
      on(): void {
        return;
      }
      start(job: Job): void {
        this.started.push(job);
      }
      async stop(): Promise<void> {
        return;
      }
      async discard(): Promise<void> {
        return;
      }
      async setRateLimit(): Promise<boolean> {
        return true;
      }
    }

    function realQueue(over: Partial<Pick<ConstructorParameters<typeof Queue>[0], 'initial' | 'extrasFor' | 'media'>> = {}): Queue {
      return new Queue({
        store: new Store(dataDir, DOWNLOADS),
        media: new QuietEngine(),
        file: new QuietEngine(),
        initial: { jobs: [], groups: [] },
        settings: makeSettings({ downloadDir: dir }),
        straysCleared: true,
        extrasFor: () => null,
        setTimer: () => undefined,
        ...over,
      });
    }
    const realHandlers = (queue: Queue) => createHandlers({ ...deps(), queue: () => queue, validateUrl: realValidateUrl });

    /** What the browser hand-off of a link that yt-dlp described as `json` is: the real parser's output, acknowledged by the window. */
    const handOff = (json: string) => shown(STORED, parseProbe(json));

    it('queues the resolved candidate and reloads its full 8192-unit href and 512-unit bidi title', async () => {
      const queue = realQueue();
      const add = vi.spyOn(queue, 'add');
      const href = 'https://cdn.example/video?sig='.padEnd(8192, 'x');
      const pageTitle = 'Page\u202e\u2069'.padEnd(512, 'a');
      const referer = 'https://player.example/embed';
      const h: Handoff = {
        ...STORED, source: 'button', pageTitle, referer: null,
        candidates: [{ url: href.replace('cdn.example', 'CDN.EXAMPLE'), kind: 'hls', referer, contentType: null, size: null }],
      };
      const accepted = slot.accept(h, PAIRING);
      expect(accepted.ok).toBe(true);
      calls[0]?.reject(new ProbeError(WEB_PAGE));
      await settle();
      expect(calls[1]?.url).toBe(href);
      calls[1]?.resolve(MEDIA);
      await settle();
      const ipc = realHandlers(queue);
      const offer = await ipc.handoffTake();
      if (!offer) throw new Error('expected candidate offer');
      expect(await ipc.handoffShown(offer.handoffId)).toBe(true);
      writeFileSync(join(dir, 'unrelated-marker.log'), 'x');
      expect(await ipc.add(request(offer.handoffId))).toEqual(ACCEPTED);
      const expected = { kind: 'media', url: href, title: pageTitle, referer, userAgent: h.userAgent, oneShotLogin: false };
      expect(add.mock.calls).toStrictEqual([[{
        url: href, probe: { ...MEDIA, title: pageTitle }, quality: { kind: 'best' }, subtitleLangs: [],
        dir, selectedIndexes: null, referer, userAgent: h.userAgent, oneShotLogin: false,
        listings: new Map([[dir, ['unrelated-marker.log']]]),
      }]]);
      expect(queue.snapshot().jobs).toHaveLength(1);
      expect(queue.snapshot().jobs[0]).toMatchObject(expected);
      const parsed = parseSnapshotFile(JSON.parse(readFileSync(join(dataDir, 'jobs.json'), 'utf8')) as unknown);
      expect(parsed?.jobs).toHaveLength(1);
      expect(parsed?.jobs[0]).toMatchObject(expected);
      for (const saved of [readFileSync(join(dataDir, 'jobs.json'), 'utf8'), JSON.stringify(queue.snapshot()), JSON.stringify(reloaded().snapshot)]) {
        expect(saved).not.toMatch(/"listings"|unrelated-marker/u);
      }
      expect(reloaded().recoveredCorrupt).toBeNull();
    });

    const reloaded = () => new Store(dataDir, DOWNLOADS).load();
    const setAside = (): string[] => readdirSync(dataDir).filter((f) => f.includes('.corrupt-'));

    const BAD_JSONS: [string, string][] = [
      ['the review\'s example: a bare id', '{"_type":"playlist","entries":[{"url":"abc123","title":"Item"}]}'],
      ['an ftp link', '{"_type":"playlist","entries":[{"url":"ftp://files.example/v/1","title":"Item"}]}'],
      ['a javascript: link that comes from webpage_url', '{"_type":"playlist","entries":[{"webpage_url":"javascript:alert(1)","title":"Item"}]}'],
      ['a bad entry after a good one', '{"_type":"playlist","entries":[{"url":"https://a.example/v/1","title":"One"},{"url":"abc123","title":"Two"}]}'],
      ['a link with a NUL character', '{"_type":"playlist","entries":[{"url":"https://a.example/v/1\\u0000","title":"Item"}]}'],
    ];

    it.each(BAD_JSONS)('%s: refused, and the saved list still loads, because nothing was added', async (_name, json) => {
      const queue = realQueue();
      const h = realHandlers(queue);
      // A job saved earlier, so that jobs.json exists and a bad job would sit next to a good one.
      expect(await h.add(request(null, { url: 'https://window.example/earlier' }))).toEqual(ACCEPTED);
      const earlier = queue.snapshot().jobs.map((j) => j.id);
      expect(earlier).toHaveLength(1);

      const { handoffId, requestId } = await handOff(json);
      const answer = await h.add(request(handoffId));

      // What it would do to the user first: the whole list set aside at the next load.
      const parsed = parseSnapshotFile(JSON.parse(readFileSync(join(dataDir, 'jobs.json'), 'utf8')) as unknown);
      expect(parsed, 'jobs.json no longer parses').not.toBeNull();
      expect(parsed?.jobs.map((j) => j.id)).toEqual(earlier);
      const { snapshot, recoveredCorrupt } = reloaded();
      expect(recoveredCorrupt).toBeNull();
      expect(setAside()).toEqual([]);
      expect(snapshot.jobs.map((j) => j.id)).toEqual(earlier);

      expect(answer).toEqual(BAD);
      expect(queue.snapshot().jobs.map((j) => j.id)).toEqual(earlier);
      slotIsKept(handoffId, requestId);
    });

    it('C19-C20 a pass-2 menu file reaches the first engine start with held cookies', async () => {
      const { createOneShot } = await import('../src/main/logins/oneShot');
      const { a5Extras } = await import('../src/main/logins/wiring');
      const oneShot = createOneShot();
      const media = new QuietEngine();
      const firstStart = vi.spyOn(media, 'start');
      const queue = realQueue({ media, extrasFor: a5Extras(oneShot) });
      const ipc = createHandlers({ ...deps(), oneShot, queue: () => queue });
      const cookies = [{ ...cookie, domain: 'stored.example' }];
      expect(slot.accept({ ...STORED, cookies }, PAIRING).ok).toBe(true);
      calls[0]?.reject(new ProbeError(appText('login required')));
      await settle();
      expect(calls).toHaveLength(2);
      calls[1]!.resolve({ kind: 'file', fileName: 'report.zip', size: 20, resumable: true });
      await settle();
      const offer = await ipc.handoffTake();
      expect(offer).not.toBeNull();
      for (const marker of [cookie.name, cookie.value]) expect(JSON.stringify(offer)).not.toContain(marker);
      expect(await ipc.handoffShown(offer!.handoffId)).toBe(true);
      expect(await ipc.add(request(offer!.handoffId))).toEqual(ACCEPTED);
      expect(firstStart).toHaveBeenCalledWith(expect.objectContaining({ kind: 'file', oneShotLogin: true }),
        expect.objectContaining({ extras: { referer: STORED.referer, userAgent: STORED.userAgent, cookies: { origin: 'oneShot', cookies } } }));
      const raw = readFileSync(join(dataDir, 'jobs.json'), 'utf8');
      for (const marker of [cookie.name, cookie.value]) expect(raw).not.toContain(marker);
      expect(parseSnapshotFile(JSON.parse(raw))?.jobs[0]?.oneShotLogin).toBe(true);
    });

    it('C19 persists and reloads a public link handed off with cookies as a normal job', async () => {
      const queue = realQueue();
      const { handoffId } = await shown({ ...STORED, cookies:[cookie] });
      expect(slot.peek(handoffId)?.oneShotCookies).toBeNull();
      expect(await realHandlers(queue).add(request(handoffId))).toEqual(ACCEPTED);
      await queue.shutdown();
      const loaded = reloaded();
      expect(loaded.recoveredCorrupt).toBeNull();
      expect(loaded.snapshot.jobs[0]).toMatchObject({ oneShotLogin:false, url:STORED.url });
      const fresh = new QuietEngine();
      const rebuilt = realQueue({ initial:loaded.snapshot, media:fresh });
      await rebuilt.job(loaded.snapshot.jobs[0]!.id,'resume');
      expect(fresh.started).toHaveLength(1);
      for (const marker of [cookie.name, cookie.value]) expect(readFileSync(join(dataDir,'jobs.json'),'utf8')).not.toContain(marker);
    });

    it('a hand-off whose playlist is fine is queued and loads again, with its Referer and User-Agent (the check refuses nothing it should not)', async () => {
      const queue = realQueue();
      const { handoffId } = await handOff(
        '{"_type":"playlist","title":"Course","entries":[{"url":"https://a.example/v/1","title":"One"},{"url":"https://a.example/v/2","title":"Two"}]}',
      );
      expect(await realHandlers(queue).add(request(handoffId))).toEqual(ACCEPTED);
      const { snapshot, recoveredCorrupt } = reloaded();
      expect(recoveredCorrupt).toBeNull();
      expect(snapshot.jobs.map((j) => j.url)).toEqual(['https://a.example/v/1', 'https://a.example/v/2']);
      for (const job of snapshot.jobs) expect(job, job.url).toMatchObject({ referer: STORED.referer, userAgent: STORED.userAgent, oneShotLogin: false });
      expect(slot.take()).toBeNull();
    });

    it('a playlist with placeholders (a private video, a deleted one with a bare id) is queued and loads again: they are skipped, not refused', async () => {
      const queue = realQueue();
      const { handoffId } = await handOff(
        '{"_type":"playlist","entries":[{"url":"https://a.example/v/1","title":"One"},{"title":"[Private video]"},{"url":"abc123","title":"[Deleted video]"}]}',
      );
      expect(await realHandlers(queue).add(request(handoffId))).toEqual(ACCEPTED);
      const { snapshot, recoveredCorrupt } = reloaded();
      expect(recoveredCorrupt).toBeNull();
      expect(setAside()).toEqual([]);
      expect(snapshot.jobs).toHaveLength(3);
      expect(snapshot.jobs.filter((j) => j.state === 'skipped')).toHaveLength(2);
    });
  });
});

it.each(['absent','stale file','mkdir failure','work folder launches'])('C29 startup with %s still wires the pasted-link probe directly', async mode => {
  vi.resetModules();
  const tmp = join(dir,'tmp');
  if (mode === 'stale file') {
    mkdirSync(tmp);
    writeFileSync(join(tmp, `c-${'a'.repeat(32)}.txt`), JAR_MARKER);
    writeFileSync(join(tmp, 'old.txt'), 'user download');
  }
  if (mode === 'mkdir failure') writeFileSync(tmp,'occupied');
  let boot: (() => Promise<void>) | undefined;
  let ipc: ReturnType<typeof createHandlers> | undefined;
  const stop = new Error('captured handlers');
  let browserResolve: Parameters<typeof createHandoff>[0]['resolve'] | undefined;
  const resolveHandoff = vi.fn(async (h: Handoff) => ({ url: h.url, referer: h.referer, probe: MEDIA, pass: 1 as const }));
  const direct = vi.fn<typeof import('../src/main/probe').probeUrl>(async () => MEDIA);
  let failWorkFolder = false;
  let cleared = false;
  let killAndSweep: (() => Promise<boolean>) | undefined;
  let lifecycle: import('../src/main/queueLifecycle').QueueLifecycleDeps | undefined;
  let mediaGetter: (() => string) | undefined;
  let binariesGetter: (() => string) | undefined;
  vi.doMock('../src/main/strays', () => ({ killStrays: async () => cleared }));
  vi.doMock('../src/main/engineHost', async importOriginal => {
    const original = await importOriginal<typeof import('../src/main/engineHost')>();
    return { EngineHost: class extends original.EngineHost<Queue> {
      constructor(deps: import('../src/main/engineHost').EngineHostDeps<Queue>) {
        super(deps);
        killAndSweep = deps.killStrays;
      }
    } };
  });
  vi.doMock('../src/main/queueLifecycle', async importOriginal => {
    const original = await importOriginal<typeof import('../src/main/queueLifecycle')>();
    return { createQueueLifecycle: (deps: import('../src/main/queueLifecycle').QueueLifecycleDeps) => {
      lifecycle = deps;
      return original.createQueueLifecycle(deps);
    } };
  });
  vi.doMock('../src/main/binaries', async importOriginal => {
    const original = await importOriginal<typeof import('../src/main/binaries')>();
    return { ...original, Binaries: class extends original.Binaries {
      constructor(...args: ConstructorParameters<typeof original.Binaries>) {
        super(...args);
        binariesGetter = args[1]?.getWorkFolder;
      }
    } };
  });
  vi.doMock('../src/main/engines/media', async importOriginal => {
    const original = await importOriginal<typeof import('../src/main/engines/media')>();
    return { ...original, MediaEngine: class extends original.MediaEngine {
      constructor(...args: ConstructorParameters<typeof original.MediaEngine>) {
        super(...args);
        mediaGetter = args[2]?.getWorkFolder;
      }
    } };
  });
  vi.doMock('../src/main/workFolder', async importOriginal => {
    const work = await importOriginal<typeof import('../src/main/workFolder')>();
    return { ...work, createWorkFolder: (data: string) => {
      const get = work.createWorkFolder(data);
      return () => {
        if (failWorkFolder) throw Object.assign(Error('work folder'), { code: 'ENOENT' });
        return get();
      };
    } };
  });
  const factory = vi.fn<(deps: Parameters<typeof createResolver>[0]) => typeof resolveHandoff>(() => resolveHandoff);
  const setAppUserModelId = vi.fn();
  const protocol = { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() };
  vi.doMock('electron', () => ({
    protocol,
    app: {
      setAppUserModelId,
      requestSingleInstanceLock: () => true, on: () => {}, getPath: () => dir, getVersion: () => '1',
      whenReady: () => ({ then: (fn: () => Promise<void>) => { boot = fn; } }),
    },
    nativeTheme: { on: () => {} }, powerMonitor: { on: () => {}, removeListener: () => {} },
  }));
  vi.doMock('../src/main/handoff', () => ({ createHandoff: (deps: Parameters<typeof createHandoff>[0]) => {
    browserResolve = deps.resolve;
    return createHandoff(deps);
  } }));
  vi.doMock('../src/main/fallback', async (original) => ({ ...await original<typeof import('../src/main/fallback')>(), createResolver: factory }));
  vi.doMock('../src/main/probe', async (original) => ({ ...await original<typeof import('../src/main/probe')>(), probeUrl: direct }));
  vi.doMock('../src/main/server/server', async (original) => ({ ...await original<typeof import('../src/main/server/server')>(), start: async () => {
    if (mode === 'stale file') {
      expect(readdirSync(tmp)).toEqual(['old.txt']);
      expect(readFileSync(join(tmp, 'old.txt'), 'utf8')).toBe('user download');
    } else if (mode === 'absent') expect(readdirSync(tmp)).toEqual([]);
    else expect(existsSync(tmp)).toBe(true);
    return {};
  } }));
  vi.doMock('../src/main/ipc', () => ({ createHandlers: (d: HandlerDeps) => {
    ipc = createHandlers(d);
    throw stop;
  } }));
  try {
    await import('../src/main/index');
    if (process.platform === 'win32') {
      expect(setAppUserModelId).toHaveBeenCalledWith('io.github.youssefrashad.fetchly');
    } else {
      expect(setAppUserModelId).not.toHaveBeenCalled();
    }
    if (!boot) throw new Error('main was not registered');
    expect(protocol.registerSchemesAsPrivileged).toHaveBeenCalledExactlyOnceWith([{
      scheme: 'fetchly-video', privileges: { standard: true, secure: true, stream: true },
    }]);
    expect(protocol.handle).not.toHaveBeenCalled();
    await expect(boot()).rejects.toBe(stop);
    expect(protocol.handle).toHaveBeenCalledExactlyOnceWith('fetchly-video', expect.any(Function));
    const serve = protocol.handle.mock.calls[0]![1];
    expect((await serve(new Request('fetchly-video://local/no-window'))).status).toBe(404);
    if (!ipc) throw new Error('main did not wire IPC');
    expect(await ipc.probe('https://pasted.example/')).toStrictEqual({ ok: true, value: MEDIA });
    expect(direct).toHaveBeenCalledTimes(1);
    expect(direct.mock.calls[0]).toContain('https://pasted.example/');
    expect(direct.mock.calls[0]?.[4]?.net).toBeUndefined();
    expect(resolveHandoff).not.toHaveBeenCalled();

    // The same main composition gives probeUrl the resolver's final URL policy and the checked requests of a hand-off.
    if (!browserResolve) throw new Error('main did not wire the hand-off resolver');
    const browserSignal = new AbortController().signal;
    await browserResolve(STORED, browserSignal, () => null);
    expect(resolveHandoff).toHaveBeenCalledTimes(1);
    const boundProbe = factory.mock.calls.at(-1)?.[0].probe;
    if (!boundProbe) throw new Error('main did not wire the resolver probe');
    const headers = { referer: 'https://player.example/', userAgent: 'Browser/1' };
    const signal = new AbortController().signal;
    const policy = (u: string) => u === 'https://cdn.example/video';
    await boundProbe('https://cdn.example/video', headers, signal, policy);
    const call = direct.mock.calls.at(-1);
    expect(call?.[0]).toBe('https://cdn.example/video');
    expect(call?.[4]?.headers).toStrictEqual(headers);
    expect(call?.[4]?.signal).toBe(signal);
    expect(call?.[4]?.net).toStrictEqual({ mayStart: expect.any(Function), request: expect.any(Function) });
    const accept = call?.[4]?.acceptFinalUrl;
    expect(accept?.('https://cdn.example/video')).toBe(true);
    expect(accept?.('http://localhost/')).toBe(false);
    if (mode === 'work folder launches') {
      const log = join(dir, 'cwd.log');
      writeFileSync(join(dir, 'deno.exe'), 'inert pre-A5 download');
      vi.stubEnv('FAKE_YTDLP', 'probe-video');
      vi.stubEnv('FAKE_YTDLP_CWD', log);
      vi.stubEnv('FAKE_REQUIRE_NO_PLUGINS', '1');
      vi.stubEnv('YTDLP_NO_PLUGINS', '');
      const exe = { command: process.execPath, prefixArgs: [resolve('tests/fakes/fake-ytdlp.mjs')] };
      direct.mockImplementation((url, _exe, fetchImpl, timeout, options) => probeUrl(url, exe, fetchImpl, timeout, options));
      expect(await ipc.probe('https://pasted.example/')).toMatchObject({ ok: true });
      await boundProbe('https://cdn.example/video', headers, signal);
      await boundProbe('https://cdn.example/video', headers, signal, undefined, { tools: 'chain', cookies: [cookie] });
      const [pasted, handoff, signed] = readFileSync(log, 'utf8').trimEnd().split('\n');
      const [work] = readdirSync(dir).filter(name => /^ytdlp-work-[A-Za-z0-9]{6}$/u.test(name));
      expect(work).toBeDefined();
      expect([pasted, handoff, signed]).toEqual(Array(3).fill(join(dir, work!)));
      expect(existsSync(join(pasted!, 'deno.exe'))).toBe(false);

      if (!lifecycle || !killAndSweep) throw Error('main did not wire the queue and stray cleanup');
      lifecycle.engines({ rpc: { call: vi.fn(async () => undefined) }, alive: () => true, onExit: vi.fn(), stop: vi.fn() });
      const getWorkFolder = direct.mock.calls.at(-1)?.[4]?.getWorkFolder;
      expect(getWorkFolder).toBeTypeOf('function');
      expect(mediaGetter).toBe(getWorkFolder);
      expect(binariesGetter).toBe(getWorkFolder);
      expect(() => lifecycle!.extrasFor(makeJob({ dir: pasted! }))).toThrow(FOLDER_NOT_FIXED);
      const old = join(dir, 'ytdlp-work-abc123');
      mkdirSync(old);
      expect(await killAndSweep()).toBe(false);
      expect(existsSync(old)).toBe(true);
      cleared = true;
      expect(await killAndSweep()).toBe(true);
      // Only the cookie sweep is safe here. Preserve old paths, even empty ones.
      expect(existsSync(old)).toBe(true);
      expect(() => lifecycle!.extrasFor(makeJob({ dir: old }))).toThrow(FOLDER_NOT_FIXED);
      expect(existsSync(pasted!)).toBe(true);
      renameSync(pasted!, join(dir, 'moved'));
      mkdirSync(pasted!);
      const spawn = vi.fn(() => { throw Error('unexpected launch'); });
      const write = vi.fn(() => { throw Error('unexpected jar'); });
      direct.mockImplementation((url, _exe, fetchImpl, timeout, options) => probeUrl(url, exe, fetchImpl, timeout, {
        ...options, spawn, ...(options?.cookieFiles && { cookieFiles: { ...options.cookieFiles, write } }),
      }));
      await expect(boundProbe('https://cdn.example/video', headers, signal, undefined, { tools: 'chain', cookies: [cookie] })).rejects.toMatchObject({ reason: STOPPED_EARLY });
      failWorkFolder = true;
      expect(await ipc.probe('https://pasted.example/')).toMatchObject({ ok: false, error: STOPPED_EARLY });
      for (const auth of [undefined, { tools: 'chain' as const, cookies: [cookie] }]) {
        await expect(boundProbe('https://cdn.example/video', headers, signal, undefined, auth)).rejects.toMatchObject({ reason: STOPPED_EARLY });
      }
      expect(spawn).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    }
  } finally {
    vi.unstubAllEnvs();
    for (const id of ['strays', 'engineHost', 'queueLifecycle', 'binaries', 'engines/media']) vi.doUnmock('../src/main/' + id);
    vi.doUnmock('../src/main/workFolder');
    vi.doUnmock('../src/main/ipc');
    vi.doUnmock('../src/main/server/server');
    vi.doUnmock('../src/main/probe');
    vi.doUnmock('../src/main/fallback');
    vi.doUnmock('../src/main/handoff');
    vi.doUnmock('electron');
  }
});

it('review-1 #7: a file candidate with an unrepresentable range total passes the real Add validator', async () => {
  const candidate = { url: 'https://cdn.example/movie.mp4', kind: 'file' as const, size: null, contentType: null, referer: null };
  expect(slot.accept({ ...STORED, source: 'button', referer: null, candidates: [candidate] }, PAIRING).ok).toBe(true);
  calls[0]!.reject(new ProbeError(WEB_PAGE));
  await settle();
  const attempt = calls[1]!;
  expect(attempt.url).toBe(candidate.url);
  const exe = { command: process.execPath, prefixArgs: [resolve('tests/fakes/fake-ytdlp.mjs')] };
  const headers = { 'content-range': 'bytes 0-0/' + '9'.repeat(309) };
  vi.stubEnv('FAKE_YTDLP', 'probe-direct');
  try {
    attempt.resolve(await probeUrl(attempt.url, exe, async () => new Response(null, { status: 206, headers })));
  } finally {
    vi.unstubAllEnvs();
  }
  await settle();
  const ipc = handlers();
  const offer = await ipc.handoffTake();
  if (!offer) throw new Error('expected a file candidate offer');
  expect(await ipc.handoffShown(offer.handoffId)).toBe(true);
  expect(await ipc.add(request(offer.handoffId))).toEqual(ACCEPTED);
  expect(added).toMatchObject([{ url: candidate.url, probe: { kind: 'file', size: null, resumable: true } }]);
});
