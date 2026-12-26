/**
 * classify(details: ResponseDetails, seen: { referer: string | null } | null): Observation | null
 * change(record: CandidateRecord | null, event: Change, now: number): CandidateRecord | null
 * select(record: CandidateRecord | null, click: Click, now: number): Candidate[]
 * Observation = Candidate & { frameId: number; documentId: string; refererSeen: boolean }.
 * CandidateRecord = { v: 1; epoch: number; epochAt: number; pageKey: string | null; navAt: number;
 * writtenAt: number; deadDocs: string[]; entries: (Observation & { epoch: number; firstSeen: number })[] };
 * a redirected request's entry has firstUrls: string[] in place of the observation's firstUrl.
 * Change is { type: 'add', entry: Observation }, { type: 'main_frame' | 'sub_frame', frameId: number,
 * documentLifecycle?: string } or { type: 'address', url: string }. Click has frameId, tabUrl and optional
 * unknown documentId. ResponseDetails = { type: string; method: string; url: string; tabId: number;
 * frameId: number; statusCode?: number; documentId?: string; documentLifecycle?: string;
 * responseHeaders?: { name: string; value?: string }[] }. Click.tabUrl is a string.
 */
import { describe, expect, it } from 'vitest';
import { change, classify, parseRecord, select, type CandidateRecord, type Click, type Observation } from '../../extension/src/lib/candidateModel';

const time = 4_000_000;
const base = 'https://cdn.example/';
const url = base + 'stream.m3u8';
const details = { tabId: 0, frameId: 0, documentId: 'top', method: 'GET', type: 'media', statusCode: 200, url };
const header = (name: string, value: string) => ({ name, value });
const entry = (over: Partial<Observation> = {}): Observation => ({
  url,
  kind: 'hls',
  frameId: 0,
  documentId: 'top',
  refererSeen: true,
  referer: null,
  contentType: null,
  size: null,
  ...over,
});
const click = { frameId: 0, documentId: 'top', tabUrl: 'https://page.example/watch?q=1#v' };
function add(record: CandidateRecord | null, over: Partial<Observation> = {}, now = time): CandidateRecord {
  const next = change(record, { type: 'add', entry: entry(over) }, now);
  if (!next) throw new Error('expected a record');
  return next;
}
const urls = (r: CandidateRecord | null, sender: Click = click, now = time) => select(r, sender, now).map((c) => c.url);
const address = (r: CandidateRecord | null, value: string, now = time) => change(r, { type: 'address', url: value }, now);
const file = { kind: 'file' as const, url: base + 'movie.mp4' };

describe('Y1–Y9 response classification', () => {
  const found = (path: string, mime: string | undefined, type = 'media') =>
    classify(
      {
        ...details,
        type,
        url: base + path,
        responseHeaders: mime === undefined ? [] : [header('cOnTeNt-TyPe', mime)],
      },
      null,
    )?.kind ?? null;

  it.each(['media', 'xmlhttprequest', 'other'])('%s classifies manifests by path and by MIME', (type) => {
    for (const mime of ['application/vnd.apple.mpegurl', 'application/x-mpegurl', 'audio/mpegurl', 'audio/x-mpegurl'])
      expect(found('list', '  ' + mime.toUpperCase() + '; charset=UTF-8 ', type), mime).toBe('hls');
    expect(found('list', 'application/dash+xml', type)).toBe('dash');
    expect(found('list.m3u8?key=v', undefined, type)).toBe('hls');
    expect(found('list.mpd#v', undefined, type)).toBe('dash');
    expect(found('list?name=.m3u8', undefined, type)).toBeNull();
    for (const mime of ['video/mp4', 'video/webm']) expect(found('movie', mime, type)).toBe(type === 'media' ? 'file' : null);
    for (const suffix of ['mp4', 'm4v', 'webm', 'mkv', 'mov']) {
      for (const mime of [undefined, 'application/octet-stream'])
        expect(found('movie.' + suffix, mime, type)).toBe(type === 'media' ? 'file' : null);
      expect(found('movie.' + suffix, 'application/json', type)).toBeNull();
    }
  });
  it.each(['ts', 'm4s', 'm4f', 'cmfv', 'cmfa', 'aac', 'vtt', 'key'])('excludes .%s even when labeled HLS', (suffix) => {
    expect(found('segment.' + suffix + '?next=.m3u8', 'application/x-mpegurl')).toBeNull();
  });
  it.each(['video/mp2t', 'video/iso.segment', 'text/html', 'audio/mp4'])('excludes %s before path classification', (mime) => {
    expect(found('v.m3u8', mime)).toBeNull();
    expect(found('v.mpd', mime)).toBeNull();
  });
  it.each(['xmlhttprequest', 'other'])('excludes MSE %s even on a manifest path', (type) => {
    expect(found('v.m3u8', 'video/mp4', type)).toBeNull();
  });
  it.each([
    ...['main_frame', 'sub_frame', 'image', undefined].map((type) => ({ type })),
    ...['POST', 'HEAD', undefined].map((method) => ({ method })),
    ...[201, 204, 304, 404, undefined].map((statusCode) => ({ statusCode })),
    ...[-1, undefined].map((tabId) => ({ tabId })),
    ...['prerender', 'cached', 'pending_deletion', ''].map((documentLifecycle) => ({ documentLifecycle })),
    ...[undefined, null, '', 'x'.repeat(65), 4].map((documentId) => ({ documentId })),
    ...[
      undefined,
      '',
      'not a URL',
      'ftp://example.com/v.m3u8',
      base + 'a b.m3u8',
      base + 'é.m3u8',
      base + 'x\u007f.m3u8',
      'https://user@example.com/v.m3u8',
      'https://:p@example.com/v.m3u8',
    ].map((url) => ({ url })),
  ])('ignores ineligible details %j', (over) => {
    expect(classify({ ...details, ...over } as typeof details, null)).toBeNull();
  });
  it.each([200, 206])('accepts status %i, active or absent lifecycle and either document id boundary', (statusCode) => {
    for (const documentId of ['a', 'a'.repeat(64)])
      for (const life of [{}, { documentLifecycle: 'active' }])
        expect(classify({ ...details, statusCode, documentId, ...life }, null)).toMatchObject({ kind: 'hls', documentId });
  });
  it.each([4096, 4097])('retains the exact final URL at %i units only inside the cap', (n) => {
    const url = (base + 'v.m3u8?q=').padEnd(n, 'x');
    expect(classify({ ...details, url }, null)?.url ?? null).toBe(n === 4096 ? url : null);
  });
  it.each([200, 206])('status %i uses its own size header, an unsigned safe integer only', (statusCode) => {
    const length = statusCode === 200;
    for (const [digits, expected] of [
      [undefined, null],
      ['', null],
      ['0', 0],
      ['0012', 12],
      ['12x', null],
      ['1.5', null],
      ['-2', null],
      ['+2', null],
      ['*', null],
      ['9007199254740991', Number.MAX_SAFE_INTEGER],
      ['9007199254740992', null],
    ] as const) {
      const responseHeaders = [header(length ? 'Content-Range' : 'Content-Length', length ? 'bytes 0-4/37' : '37')];
      if (digits !== undefined)
        responseHeaders.push(header(length ? 'content-Length' : 'content-Range', length ? digits : 'bytes 0-4/' + digits));
      expect(classify({ ...details, statusCode, responseHeaders }, null)?.size, String(digits)).toBe(expected);
    }
    if (!length) expect(classify({ ...details, statusCode, responseHeaders: [header('Content-Range', '42')] }, null)?.size).toBeNull();
  });
  it('preserves trimmed printable contentType through 255 characters, else stores null', () => {
    for (const [raw, expected] of [
      ['  Video/MP4; q=1  ', 'Video/MP4; q=1'],
      ['x'.repeat(255), 'x'.repeat(255)],
      ['x'.repeat(256), null],
      ['', null],
      ['a\u0001b', null],
      ['é', null],
    ] as const)
      expect(classify({ ...details, responseHeaders: [header('Content-Type', raw)] }, null)?.contentType).toBe(expected);
  });
});

describe('Y10, Y11, Y15, Y16, Y28, Y31 and Y32 record changes and selection', () => {
  it('binds an exact grid choice to the same document and frame before the ordinary selection limit', () => {
    let record = add(null, { ...file, url: base + 'first.mp4' });
    for (let i = 0; i < 22; i++) record = add(record, { ...file, url: base + i + '.mp4' });
    record = add(record, file);
    const target = { ...click, mediaUrl: file.url };
    expect(urls(record, target)).toEqual([file.url]);
    expect(urls(record, { ...target, frameId: 1 })).toEqual([]);
    expect(urls(record, { ...target, documentId: 'different' })).toEqual([]);
    expect(urls(record, target, time + 1_800_000)).toEqual([]);
  });
  it('creates exactly the Y13 value without mutating its input on the next change', () => {
    const r = add(null);
    expect(r).toEqual({
      v: 1,
      epoch: 0,
      epochAt: time,
      pageKey: null,
      navAt: 0,
      writtenAt: time,
      deadDocs: [],
      entries: [{ ...entry(), epoch: 0, firstSeen: time }],
    });
    const before = structuredClone(r);
    add(r, { url: base + 'other.mpd' });
    expect(r).toEqual(before);
  });
  it('fills a previously unseen Referer once, without changing the other fields or time of first sight', () => {
    const r = add(null, { refererSeen: false });
    const filled = add(r, { referer: base, size: 10 }, time + 5);
    expect(filled.entries).toEqual([{ ...entry({ referer: base }), epoch: 0, firstSeen: time }]);
    expect(add(filled, { referer: null, size: 30 }, time + 20)).toEqual(filled);
  });
  it('refreshes the same URL for another document, even across frames', () => {
    const r = add(add(null), { frameId: 3, documentId: 'sub', referer: base, size: 6, contentType: 'a' }, time + 1);
    expect(r.entries).toEqual([
      { ...entry({ frameId: 3, documentId: 'sub', referer: base, size: 6, contentType: 'a' }), epoch: 0, firstSeen: time + 1 },
    ]);
  });
  it.each([1_799_999, 1_800_000, -300_000, -300_001])('applies the age rule consistently at offset %i', (age) => {
    const then = time - age;
    const current = age < 1_800_000 && age >= -300_000;
    const r = add(null, {}, then);
    expect(urls(r)).toEqual(current ? [url] : []);
    expect(add(r, {}, time).entries[0]?.firstSeen).toBe(current ? then : time);
    const rotated = add(r, { url: url + '?v=2', size: 42, refererSeen: false, contentType: 'new' });
    expect(rotated.entries).toEqual([
      {
        ...entry({ url: url + '?v=2', size: 42, refererSeen: false, contentType: 'new' }),
        epoch: 0,
        firstSeen: current ? then : time,
      },
    ]);
    expect(urls(rotated)).toEqual([url + '?v=2']);
    expect(add(r, file).entries.length).toBe(current ? 1 : 2);
  });
  it.each(['hls', 'dash'] as const)('%s suppresses only later files from its own live document and epoch', (kind) => {
    const r = add(null, { kind });
    expect(add(r, file)).toEqual(r);
    expect(add(r, { ...file, documentId: 'another' }).entries).toHaveLength(2);
    expect(add(address(r, base, time + 4000), file, time + 4001).entries).toHaveLength(2);
    expect(add(add(null, file), { kind }).entries.map((e) => e.kind)).toEqual(['file', kind]);
  });
  it('folds rotating manifests in place only for matching origin, path, kind, document and epoch', () => {
    const r = add(add(null, { url: url + '?one' }), { url: base + 'second.mpd', kind: 'dash' });
    const q = url + '?two';
    expect(add(r, { url: q }).entries.map((e) => e.url)).toEqual([q, base + 'second.mpd']);
    for (const over of [
      { kind: 'dash' as const },
      { documentId: 'sub' },
      { url: 'http://cdn.example/stream.m3u8?two' },
      { url: base + 'other/stream.m3u8?two' },
    ])
      expect(add(r, { url: q, ...over }).entries).toHaveLength(3);
    expect(add(address(r, base, time + 4000), { url: q }, time + 4000).entries).toHaveLength(3);
    expect(add(add(null, file), { ...file, url: file.url + '?two' }).entries).toHaveLength(2);
  });
  it('refreshes a previous player into the new epoch, including its newly seen URLs (R1)', () => {
    const r = address(add(null), base, time + 3000);
    expect(urls(r)).toEqual([]);
    const next = add(add(r, {}, time + 4000), { url: base + 'new' }, time + 4001);
    expect(next.entries[0]).toMatchObject({ epoch: 1, firstSeen: time + 4000 });
    expect(urls(next)).toEqual([url, base + 'new']);
  });
  it('main-frame navigation leaves top entries and marks all removed sub-documents dead', () => {
    const r = add(add(add(null), { url: base + 'a', frameId: 3, documentId: 'a' }), { url: base + 'b', frameId: 4, documentId: 'b' });
    const next = change(r, { type: 'main_frame', frameId: 0 }, time + 1);
    expect(next).toMatchObject({ entries: r.entries.slice(0, 1), navAt: time + 1 });
    expect(next?.deadDocs.toSorted()).toEqual(['a', 'b']);
    for (const documentLifecycle of ['prerender', 'cached'])
      expect(change(r, { type: 'main_frame', frameId: 0, documentLifecycle }, time + 1)).toEqual(r);
    const sub = change(r, { type: 'sub_frame', frameId: 3 }, time + 1);
    expect(sub?.entries.map((e) => e.url)).toEqual([url, base + 'b']);
    expect(sub?.deadDocs).toEqual(['a']);
    expect(add(sub, { url: base + 'late', frameId: 3, documentId: 'a' })).toEqual(sub);
  });
  it('keeps the newest 32 dead ids and permits the evicted document again', () => {
    let r = add(null);
    for (let i = 0; i < 33; i++) {
      r = add(r, { url: base + 'sub', frameId: 2, documentId: String(i) });
      r = change(r, { type: 'sub_frame', frameId: 2 }, time)!;
      if (i === 31) expect(r.deadDocs).toHaveLength(32);
    }
    expect(r.deadDocs).toEqual(Array.from({ length: 32 }, (_, i) => String(i + 1)));
    expect(add(r, { url: base + 'sub', documentId: '0' }).entries).toHaveLength(2);
  });
  it('navigation never creates a record', () => {
    expect(address(null, base)).toBeNull();
    for (const type of ['main_frame', 'sub_frame'] as const) expect(change(null, { type, frameId: 1 }, time)).toBeNull();
  });
  it('first hash event starts an epoch; the next equal key does nothing; invalid and differing keys start epochs', () => {
    const r = address(add(null), base + '?q=1#a');
    expect(r).toMatchObject({ epoch: 1, pageKey: base + '?q=1' });
    expect(address(r, base + '?q=1#b', time + 1)).toEqual(r);
    const next = address(r, base + '?q=2');
    expect(next?.epoch).toBe(2);
    for (const invalid of [base.padEnd(4097, 'a'), 'about:blank', '']) {
      const empty = address(next, invalid);
      expect(empty).toMatchObject({ epoch: 3, pageKey: null });
      expect(address(empty, invalid)?.epoch).toBe(4);
    }
    expect(address(next, base.padEnd(4096, 'a'))?.pageKey).toHaveLength(4096);
  });
  it('without a main_frame signal only recent top entries move; a new sub-frame request can be offered (R2)', () => {
    let r = add(null, { url: base + 'old' }, time - 3000);
    r = add(r, { url: base + 'move' }, time - 2999);
    r = add(r, {}, time - 1);
    r = add(r, { url: base + 'sub', frameId: 2, documentId: 'sub' }, time - 1);
    const next = address(r, base);
    expect(next).toMatchObject({ epoch: 1, epochAt: time, deadDocs: [] });
    expect(next?.entries.map((e) => e.epoch)).toEqual([0, 1, 1, 0]);
    expect(urls(next)).toEqual([base + 'move', url]);
    expect(urls(add(next, { url: base + 'late', frameId: 2, documentId: 'sub' }))).toEqual([base + 'move', url, base + 'late']);
  });
  it('orders each group by first sight then insertion, filters documents, and truncates after grouping', () => {
    let r = add(null, { url: base + 'hidden', documentId: 'old' });
    for (let i = 0; i < 23; i++) r = add(r, { url: base + i, frameId: 5, documentId: 'child' }, time + 20 - i);
    r = add(add(r, { url: base + 'top1' }), { url: base + 'top2' });
    expect(urls(r)).toEqual([base + 'top1', base + 'top2', ...Array.from({ length: 18 }, (_, i) => base + (22 - i))]);
    expect(urls(r, { ...click, frameId: 5, documentId: 'child' })).toEqual(Array.from({ length: 20 }, (_, i) => base + (22 - i)));
    expect(urls(r, { ...click, frameId: 5, documentId: 'missing' })).toEqual([]);
    for (const documentId of [undefined, null, '', 3, 'x'.repeat(65)]) expect(select(r, { ...click, documentId }, time)).toEqual([]);
  });
  it('maps exactly five wire fields and distinguishes a withheld Referer from an unobserved request', () => {
    for (const [refererSeen, referer, tabUrl, want] of [
      [true, base, click.tabUrl, base],
      [true, null, click.tabUrl, null],
      [false, null, click.tabUrl, 'https://page.example/watch'],
      [false, null, base.padEnd(2048, 'x'), base.padEnd(2048, 'x')],
      [false, null, base.padEnd(2049, 'x'), null],
      [false, null, 'https://bad"host.example/', null],
      // Y16 is reduceReferer(tabUrl): a path quote is percent-encoded and a query is dropped, so neither is null
      // (T10's "holding `"` (null)" holds only for a quote the parser refuses, the host row above).
      [false, null, base + 'p"ath', base + 'p%22ath'],
      [false, null, base + '?q="', base],
    ] as const) {
      expect(select(add(null, { refererSeen, referer, size: 8 }), { ...click, tabUrl }, time)).toEqual([
        { url, kind: 'hls', referer: want, size: 8, contentType: null },
      ]);
    }
  });
  it('at 40 entries evicts the oldest old epoch first, then a departed top document, else refuses the incoming entry', () => {
    let r = add(null);
    for (let i = 1; i < 40; i++) r = add(r, { url: base + i }, time + i);
    const full = add(r, { url: base + 'extra' }, time + 41);
    expect(full).toEqual(r);
    const marked = {
      ...r,
      epoch: 1,
      navAt: time + 3,
      entries: r.entries.map((e, i) => ({ ...e, epoch: [4, 6].includes(i) ? 0 : 1, documentId: i === 1 || i === 2 ? 'old' : 'top' })),
    };
    let next = marked;
    for (const [i, drop] of [base + 4, base + 6, base + 1, base + 2].entries()) {
      next = add(next, { url: base + 'new' + i }, time + 100 + i);
      expect(next.entries.map((e) => e.url)).not.toContain(drop);
      expect(next.entries).toHaveLength(40);
    }
    expect(add(next, { url: base + 'last' })).toEqual(next);
  });
});

it('Y11 compares firstSeen to navAt strictly and only evicts departed top documents, oldest first', () => {
  const original = add(null);
  const entries = Array.from({ length: 40 }, (_, i) => ({
    ...original.entries[0]!,
    url: base + i,
    documentId: i < 5 ? 'departed' : 'top',
    frameId: i === 0 ? 2 : 0,
    firstSeen: [time - 100, time, time + 1, time - 2, time - 8][i] ?? time - 100,
  }));
  let current = { ...original, entries, navAt: time };
  for (const [i, victim] of [4, 3].entries()) {
    const before = current.entries;
    current = add(current, { url: base + 'new' + i }, time + 10);
    expect(before.filter((e) => !current.entries.some((kept) => kept.url === e.url)).map((e) => e.url)).toEqual([base + victim]);
  }
  expect(add(current, { url: base + 'no-victim' }, time + 11)).toEqual(current);
});

it('review-1 #3: an exact URL refreshed from file to DASH uses the incoming kind', () => {
  const original = add(null, file);
  const incoming = { ...file, kind: 'dash' as const, frameId: 2, documentId: 'child', contentType: 'application/dash+xml' };
  const refreshed = add(original, incoming, time + 1);
  expect(refreshed.entries).toStrictEqual([{ ...entry(incoming), epoch: 0, firstSeen: time + 1 }]);
  expect(select(refreshed, { ...click, frameId: 2, documentId: 'child' }, time + 1)).toMatchObject([{ kind: 'dash' }]);
});

it.each(['hls', 'dash'] as const)('review-1 #3: only a live %s in the destination document and epoch blocks a file refresh', (kind) => {
  const incoming = { ...file, documentId: 'child', frameId: 2 };
  const original = add(null, file);
  const withManifest = (documentId: string, age: number) => add(original, { kind, documentId, frameId: 2 }, time - age);
  const earlierEpoch = address(withManifest('child', 1), click.tabUrl, time)!;
  for (const allowed of [original, withManifest('other', 1), earlierEpoch, withManifest('child', 1_800_000), withManifest('child', -300_001)]) {
    expect(add(allowed, incoming).entries[0]).toMatchObject({ documentId: 'child', epoch: allowed.epoch, firstSeen: time });
  }
  for (const age of [1_799_999, -300_000]) {
    const blocked = withManifest('child', age);
    const before = structuredClone(blocked);
    const after = add(blocked, incoming);
    expect(after).toStrictEqual(before);
    expect(urls(after, { ...click, documentId: 'child', frameId: 2 })).toEqual([url]);
  }
});

it('review-1 #3: a current-epoch manifest blocks an old-epoch file refresh in the same document', () => {
  const first = add(null, file, time - 3000);
  const newPage = address(first, click.tabUrl, time);
  const withManifest = add(newPage, {}, time);
  expect(withManifest.entries.map(e => e.epoch)).toEqual([0, 1]);
  const after = add(withManifest, file, time + 1);
  expect(after).toStrictEqual(withManifest);
  expect(urls(after, click, time + 1)).toEqual([url]);
});

it('review-1 #9: only frame-0 observations in the preceding 3000 ms move into the new epoch', () => {
  for (const [age, moves] of [[0, true], [2999, true], [3000, false], [-2000, false]] as const) {
    const before = add(null, {}, time - age);
    expect(urls(before)).toEqual([url]);
    const after = address(before, click.tabUrl, time);
    expect(after).toMatchObject({ epoch: 1, epochAt: time, entries: [{ epoch: moves ? 1 : 0 }] });
    expect(urls(after)).toEqual(moves ? [url] : []);
  }
});

it.each(['main_frame', 'sub_frame'] as const)('review-1 #10: %s clears the page key when it removes the last entry', (type) => {
  const before = address(add(null, { frameId: 2, documentId: 'child' }), click.tabUrl)!;
  expect(before.pageKey).toBe('https://page.example/watch?q=1');
  const nav = { type, frameId: type === 'main_frame' ? 0 : 2 };
  const withSurvivor = add(before, { url: base + 'survives.mpd' });
  expect(change(withSurvivor, nav, time + 1)).toMatchObject({ pageKey: before.pageKey, entries: [{ documentId: 'top' }] });
  const empty = change(before, nav, time + 1);
  expect(empty).toMatchObject({ pageKey: null, entries: [], epoch: before.epoch, deadDocs: ['child'] });
});

it('review-1 #10: address events advance an empty record without retaining the address', () => {
  const empty = change(add(null, { frameId: 2, documentId: 'child' }), { type: 'sub_frame', frameId: 2 }, time);
  expect(empty).toMatchObject({ pageKey: null, entries: [], deadDocs: ['child'] });
  const next = address(empty, click.tabUrl, time + 1);
  expect(next).toMatchObject({ epoch: 1, epochAt: time + 1, pageKey: null, entries: [], deadDocs: ['child'] });
  expect(address(next, click.tabUrl, time + 2)).toMatchObject({ epoch: 2, epochAt: time + 2, pageKey: null, deadDocs: ['child'] });
});

describe('a redirected player keeps its first address', () => {
  const page = 'https://page.example/play/1';
  const child = { ...file, frameId: 2, documentId: 'child' };
  const player = (mediaUrl: string, over: object = {}) => ({ ...click, frameId: 2, documentId: 'child', mediaUrl, ...over });

  it('records a first address only when it differs from the answering one and can be stored', () => {
    const seen = (firstUrl?: string | null) => classify(details, { referer: null, firstUrl });
    expect(seen(page)).toMatchObject({ url, firstUrl: page });
    for (const none of [undefined, null, url, 'ftp://cdn.example/a', 'https://u:p@cdn.example/a', 'not an address', base + 'a b', base.padEnd(4097, 'a')])
      expect(seen(none), String(none)).not.toHaveProperty('firstUrl');
    expect(classify(details, null)).not.toHaveProperty('firstUrl');
  });

  it('selects the observed address by either address, in the same frame, document, epoch and age only', () => {
    const record = add(null, { ...child, firstUrl: page });
    expect(select(record, player(page), time)).toStrictEqual([{ url: file.url, kind: 'file', referer: null, contentType: null, size: null }]);
    expect(urls(record, player(file.url))).toEqual([file.url]);
    expect(urls(record, player(page + '?other'))).toEqual([]);
    expect(urls(record, player(page, { frameId: 1 }))).toEqual([]);
    expect(urls(record, player(page, { documentId: 'other' }))).toEqual([]);
    expect(urls(record, player(page), time + 1_800_000)).toEqual([]);
    expect(urls(address(record, 'https://page.example/next', time + 1), player(page), time + 1)).toEqual([]);
  });

  it('prefers the exact address, then the latest one the first address led to', () => {
    let record = add(null, { ...child, url: base + 'a.mp4', firstUrl: page });
    record = add(record, { ...child, url: base + 'b.mp4', firstUrl: page }, time + 1);
    expect(urls(record, player(page), time + 1)).toEqual([base + 'b.mp4']);
    expect(urls(record, player(base + 'a.mp4'), time + 1)).toEqual([base + 'a.mp4']);
    record = add(record, { ...child, url: page }, time + 2);
    record = add(record, { ...child, url: base + 'c.mp4', firstUrl: page }, time + 3);
    expect(urls(record, player(page), time + 3)).toEqual([page]);
  });

  it('finds an http player the browser upgraded to https, never the other way round', () => {
    const http = (u: string) => u.replace('https:', 'http:');
    const secure = { httpsFrame: true };
    let record = add(null, { ...child, firstUrl: page });
    expect(urls(record, player(http(file.url)))).toEqual([]);
    expect(urls(record, player(http(page), { httpsFrame: false }))).toEqual([]);
    expect(urls(record, player(http(file.url), secure))).toEqual([file.url]);
    expect(urls(record, player(http(page), secure))).toEqual([file.url]);
    expect(urls(record, player(http(file.url), { ...secure, frameId: 1 }))).toEqual([]);
    record = add(record, { ...child, url: http(file.url) }, time + 1);
    expect(urls(record, player(http(file.url), secure), time + 1)).toEqual([http(file.url)]);
    expect(urls(add(null, { ...child, url: http(file.url) }), player(file.url))).toEqual([]);
  });

  it('adds each new first address to a stored entry once, keeps the newest four and leaves the rest as it was', () => {
    const first = add(null, child);
    const at = (i: number) => page + '?t=' + i;
    let record = add(first, { ...child, firstUrl: at(0), size: 9 }, time + 1);
    expect(record.entries).toStrictEqual([{ ...entry(child), epoch: 0, firstSeen: time, firstUrls: [at(0)] }]);
    expect(add(record, { ...child, firstUrl: at(0) }, time + 2)).toBe(record);
    expect(add(record, child, time + 2)).toBe(record);
    for (let i = 1; i < 6; i++) record = add(record, { ...child, firstUrl: at(i) }, time + 2);
    expect(record.entries[0]?.firstUrls).toEqual([2, 3, 4, 5].map(at));
  });

  it('only a new redirect in the current epoch can renew a first address', () => {
    const record = add(null, { ...child, firstUrl: page });
    const moved = address(record, 'https://page.example/next', time + 1)!;
    const renewed = add(moved, child, time + 2);
    expect(urls(renewed, player(page), time + 2)).toEqual([]);
    expect(renewed.entries[0]).not.toHaveProperty('firstUrls');
    expect(urls(renewed, player(file.url), time + 2)).toEqual([file.url]);
    expect(urls(add(renewed, { ...child, firstUrl: page }, time + 3), player(page), time + 3)).toEqual([file.url]);
    expect(add(moved, { ...child, documentId: 'other' }, time + 2).entries[0]).not.toHaveProperty('firstUrls');
  });

  it('moves a recent top-level response across navigation without the prior redirect', () => {
    const record = add(null, { ...file, firstUrl: page });
    const moved = address(record, 'https://page.example/next', time + 1)!;
    expect(urls(moved, { ...click, mediaUrl: page }, time + 1)).toEqual([]);
    expect(urls(moved, { ...click, mediaUrl: file.url }, time + 1)).toEqual([file.url]);
    expect(moved.entries[0]).not.toHaveProperty('firstUrls');
  });

  it.each([1_800_000, -300_001])('refreshes outside the age window (%i ms) with current addresses only', age => {
    const record = add(null, { ...child, firstUrl: page });
    const now = time + age;
    const renewed = add(record, { ...child, firstUrl: page + '2' }, now);
    expect(urls(renewed, player(page), now)).toEqual([]);
    expect(urls(renewed, player(page + '2'), now)).toEqual([file.url]);
    expect(renewed.entries[0]?.firstUrls).toEqual([page + '2']);
  });

  it.each(['firstUrls', 'deadDocs'])('rejects a missing slot in a stored %s list', field => {
    const record = add(null, child);
    const sparse = [page];
    sparse.length = 2;
    const raw = field === 'deadDocs' ? { ...record, deadDocs: sparse }
      : { ...record, entries: [{ ...record.entries[0], firstUrls: sparse }] };
    expect(parseRecord(structuredClone(raw))).toBeNull();
  });

  it('drops them when a manifest is replaced in place: another query can be another player\'s video', () => {
    const list = base + 'list.m3u8';
    const top = (mediaUrl: string) => ({ ...click, mediaUrl });
    let record = add(null, { url: list + '?video=1', firstUrl: page });
    record = add(record, { url: list + '?video=2', firstUrl: page + '2' }, time + 1);
    expect(record.entries).toStrictEqual([{ ...entry({ url: list + '?video=2' }), epoch: 0, firstSeen: time, firstUrls: [page + '2'] }]);
    expect(urls(record, top(page), time + 1)).toEqual([]);
    expect(urls(record, top(page + '2'), time + 1)).toEqual([list + '?video=2']);
    record = add(record, { url: list + '?video=2&sig=b', firstUrl: page + '2' }, time + 2);
    expect(urls(record, top(page + '2'), time + 2)).toEqual([list + '?video=2&sig=b']);
    expect(add(record, { url: list + '?video=3' }, time + 3).entries[0]).not.toHaveProperty('firstUrls');
  });

  it('loads records with and without first addresses, and refuses a malformed list', () => {
    const plain = add(null, child);
    const redirected = add(null, { ...child, firstUrl: page });
    expect(parseRecord(structuredClone(plain))).toStrictEqual(plain);
    expect(parseRecord(structuredClone(redirected))).toStrictEqual(redirected);
    const five = [1, 2, 3, 4, 5].map((i) => page + i);
    expect(parseRecord({ ...plain, entries: [{ ...plain.entries[0], firstUrls: five.slice(1) }] })).not.toBeNull();
    for (const firstUrls of [undefined, null, page, [], five, [page, page], [file.url], [7], ['ftp://a.example/'], ['https://u@a.example/']])
      expect(parseRecord({ ...plain, entries: [{ ...plain.entries[0], firstUrls }] }), JSON.stringify(firstUrls)).toBeNull();
  });
});
