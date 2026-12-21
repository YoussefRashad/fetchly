import { describe, it, expect, vi } from 'vitest';
import { mediaRequest, createMediaTasks, type MediaTaskDeps } from '../src/main/mediaTasks';
import { MediaSelectionError } from '../src/main/pageMedia';
import { ipcHandler } from '../src/main/ipc';

const id = 'test-1';
const url = 'https://example.org/one.mp4';
const remote = { action: 'remote', url, id, startMs: 600000, endMs: 1080000 };

describe('media command boundary', () => {
  it.each([undefined, null, {}, [], { id, action: 'other' }, { id, action: ['reveal'] }, { ...remote, id: ' ' }, { ...remote, startMs: 1.5 },
    { ...remote, startMs: -1 }, { ...remote, endMs: 600990 }, { ...remote, endMs: Infinity },
    { ...remote, dir: 'C:/other' }, { ...remote, url: 'file:///test' },
    { ...remote, url: 'https://example.org/\r\ntest' }, { ...remote, url: 'https://user@example.org' },
    { action: 'convert', id, jobId: 'a', height: 1080 }, { action: 'convert', id, path: 'fake', height: 480 },
    { action: 'clip', jobId: 'a', id, startMs: 0, endMs: 300001 },
    { action: 'review', id, indexes: [1, 1] }, { action: 'review', id, indexes: [-1] },
    { action: 'review', id, indexes: new Array(2) }, { action: 'review', id, indexes: [] },
  ])('rejects invalid commands %#', value => expect(mediaRequest(value)).toBeNull());

  it('accepts the eight minute link clip and bounded local exports', () => {
    expect(mediaRequest(remote)).toEqual(remote);
    expect(mediaRequest({ action: 'clip', id, jobId: 'z', startMs: 0, endMs: 300000 })).toBeTruthy();
    expect(mediaRequest({ action: 'convert', id, jobId: 'z', height: 480 })).toBeTruthy();
  });

  it('requires the current frame', () => {
    const run = vi.fn();
    ipcHandler('mediaTask', run, () => null)({ sender: null, senderFrame: null }, remote);
    expect(run).not.toHaveBeenCalled();
  });
});

function setup() {
  const find = vi.fn(async () => ({ items: [{ url, kind: 'video' as const }], truncated: false }));
  const validate = vi.fn(async () => undefined);
  const deps = { ready: () => true, find, validate, jobs: () => [], canStart: () => true, shared: (f: () => unknown) => f() };
  return { ...createMediaTasks(deps as unknown as MediaTaskDeps), find, validate };
}

describe('media task lifecycle', () => {
  it('rechecks only selected scan results and forgets them on reset', async () => {
    const { run, reset, validate } = setup();
    const review = { action: 'review', id, indexes: [0] };
    expect((await run(review)).ok).toBe(false);
    expect((await run({ action: 'find', id, url })).ok).toBe(true);
    expect((await run({ ...review, indexes: [1] })).ok).toBe(false);
    expect(validate).not.toHaveBeenCalled();
    expect(await run(review)).toMatchObject({ ok: true, links: [url] });
    expect(validate).toHaveBeenCalledOnce();
    await reset();
    expect((await run(review)).ok).toBe(false);
  });

  it('maps unavailable selections to original scan indexes without handing off a partial list', async () => {
    const { run, find, validate } = setup();
    find.mockResolvedValueOnce({
      items: [0, 1, 2, 3].map(n => ({ url: url + '?' + n, kind: 'video' })), truncated: false,
    });
    await run({ action: 'find', id, url });
    validate.mockRejectedValueOnce(new MediaSelectionError([0, 2]));
    expect(await run({ action: 'review', id, indexes: [3, 0, 1] })).toEqual({
      ok: false, code: 'network', unavailable: [3, 1],
    });
    expect(await run({ action: 'review', id, indexes: [0] })).toEqual({ ok: true, links: [url + '?0'] });
  });

  it('rejects concurrent work and suppresses a late result after cancellation', async () => {
    const { run, find } = setup();
    let finish!: () => void;
    find.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ items: [{ url, kind: 'video' }], truncated: false });
    }));
    const started = run({ action: 'find', id, url });
    expect(await run(remote)).toMatchObject({ ok: false, code: 'busy' });
    await run({ action: 'cancel', id });
    finish();
    expect(await started).toMatchObject({ ok: false, code: 'cancelled' });
    expect((await run({ action: 'review', id, indexes: [0] })).ok).toBe(false);
  });

  it('never leaks error content and refuses missing completed jobs', async () => {
    const { run, find } = setup();
    find.mockRejectedValueOnce(new Error('do not forward'));
    expect(await run({ action: 'find', id, url })).toEqual({ ok: false, code: 'network' });
    expect(await run({ action: 'convert', id, jobId: 'missing', height: 480 })).toMatchObject({ ok: false, code: 'sourceChanged' });
  });
});
