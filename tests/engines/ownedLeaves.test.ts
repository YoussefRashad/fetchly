import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, lstatSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FileEngine } from '../../src/main/engines/file';
import { MediaEngine } from '../../src/main/engines/media';
import { Queue } from '../../src/main/jobs/queue';
import { Store } from '../../src/main/jobs/store';
import type { Job } from '../../src/shared/types';
import { complete, FakeAria2 } from '../fakes/fake-aria2';
import { makeJob, makeSettings } from '../helpers';
import { cookie } from '../logins/fixtures';
import { waitFor } from '../wait';

vi.mock('node:fs', async original => ({
  ...await original<typeof import('node:fs')>(),
  readdirSync: vi.fn(), lstatSync: vi.fn(), statSync: vi.fn(), rmSync: vi.fn(), existsSync: vi.fn(),
}));
vi.mock('node:child_process', () => ({ spawn: vi.fn(), execFile: vi.fn() }));

const dir = 'D:\\Test';
const leaf = 'LONGNA~1.mp4';
const other = 'Long Name.mp4';
const variant = 'longna~1.MP4';
type Entry = bigint | 'link' | 'directory' | 'denied';
const contents = new Map<string, Entry>();
const aliases = new Map<string, string>();
const pathOf = (p: string) => aliases.get(basename(p)) ?? basename(p);
const fault = (code: string) => Object.assign(Error(code), { code });

beforeEach(() => {
  vi.resetAllMocks();
  contents.clear();
  aliases.clear();
  vi.mocked(readdirSync).mockImplementation((() => [...contents.keys()]) as unknown as typeof readdirSync);
  vi.mocked(lstatSync).mockImplementation(((p: string, options?: { bigint: boolean }) => {
    const value = contents.get(pathOf(p));
    if (value === undefined) throw fault('ENOENT');
    if (value === 'denied') throw fault('EACCES');
    return {
      size: options?.bigint ? 10n : 10,
      dev: options?.bigint ? 1n : 1, ino: options?.bigint ? value : Number(value),
      isFile: () => typeof value === 'bigint', isSymbolicLink: () => value === 'link',
      isDirectory: () => value === 'directory',
    };
  }) as typeof lstatSync);
  vi.mocked(statSync).mockImplementation(((p: string) => ({
    isFile: () => contents.has(pathOf(p)) && contents.get(pathOf(p)) !== 'directory',
  })) as typeof statSync);
  vi.mocked(existsSync).mockImplementation(p => contents.has(pathOf(String(p))));
  vi.mocked(rmSync).mockImplementation(p => { contents.delete(pathOf(String(p))); });
});

function fixture(kind: 'printed' | 'scan' | 'signed' | 'aria2', state: Job['state'], over: Partial<Job> = {}) {
  const rpc = new FakeAria2();
  rpc.script(complete(10));
  const file = new FileEngine(rpc);
  const media = new MediaEngine({ command: 'unused', prefixArgs: [] }, 'unused', {
    cookieFiles: { write: () => join(dir, 'unused.txt'), remove: vi.fn(), sweep: vi.fn() },
  });
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
  vi.mocked(spawn).mockReturnValue(child as unknown as ChildProcess);
  const plain = kind === 'signed' || kind === 'aria2';
  const job = makeJob({
    dir, state, sourceHeight: 720, baseName: plain ? null : 'LONGNA~1', oneShotLogin: kind === 'signed',
    kind: plain ? 'file' : 'media', quality: plain ? null : { kind: 'best' }, fileName: plain || state === 'done' ? leaf : null, ...over,
  });
  const mark = vi.fn();
  const store = new Store(dir, dir);
  vi.spyOn(store, 'saveSnapshot').mockImplementation(() => undefined);
  const queue = new Queue({
    initial: { jobs: [job], groups: [] }, store, media, file, straysCleared: true,
    settings: makeSettings({ autoResumeOnStart: false }), markDownloaded: mark,
    extrasFor: () => kind === 'signed' ? { referer: null, userAgent: null, cookies: { origin: 'oneShot', cookies: [cookie] } } : null,
  });
  return { queue, mark, job, rpc, child, engine: kind === 'aria2' ? file : media };
}

describe.each(['printed', 'scan', 'signed', 'aria2'] as const)('%s completion', kind => {
  it.each(['regular', 'alias', 'link', 'directory', 'denied', 'unlistable', 'missing', 'same case variant', 'different case variant'])(
    'checks a %s leaf before marking', async scenario => {
      // Files can change after launch. Completion must independently recheck the listing.
      const { child, queue, job, mark, rpc } = fixture(kind, 'queued');
      if (scenario === 'alias') {
        contents.set(other, 1n);
        aliases.set(leaf, other);
      } else if (scenario === 'same case variant' || scenario === 'different case variant') {
        contents.set(variant, 1n);
        if (scenario === 'same case variant') aliases.set(leaf, variant);
      } else if (scenario !== 'missing') {
        contents.set(leaf, scenario === 'link' || scenario === 'directory' || scenario === 'denied' ? scenario : 1n);
      }
      if (scenario === 'unlistable') vi.mocked(readdirSync).mockImplementation(() => { throw fault('EACCES'); });
      if (kind === 'printed') contents.set('LONGNA~1.webm', 5n);
      if (kind === 'printed') child.stdout.write('FETCHLY_FILE 720 ' + join(dir, leaf) + '\n');
      if (kind !== 'aria2') child.emit('close', 0);
      await waitFor(() => ['done', 'failed'].includes(queue.snapshot().jobs[0]!.state));
      const saved = queue.snapshot().jobs[0]!;
      if (scenario === 'regular' || scenario === 'same case variant') {
        const name = scenario === 'regular' || kind === 'scan' ? leaf : variant;
        expect(saved).toMatchObject({ state: 'done', fileName: name });
        expect(mark.mock.calls).toEqual([[join(dir, name), job.url]]);
      } else {
        expect(saved).toMatchObject({ state: 'failed', reason: 'finished without a file', attempts: 0 });
        expect(mark).not.toHaveBeenCalled();
      }
      expect(vi.mocked(readdirSync).mock.calls).toEqual([[dir]]);
      if (kind === 'aria2') expect(rpc.methods()).toContain('aria2.removeDownloadResult');
    },
  );
});

describe('aria2 resume', () => {
  it.each(['link', 'directory', 'denied', 'unlistable'] as const)('rejects %s before addUri', async scenario => {
    contents.set(leaf, scenario === 'unlistable' ? 1n : scenario);
    if (scenario === 'unlistable') vi.mocked(readdirSync).mockImplementation(() => { throw fault('EACCES'); });
    const { queue, job, rpc } = fixture('aria2', 'paused');
    await queue.job(job.id, 'resume');
    expect(queue.snapshot().jobs[0]).toMatchObject({ state: 'failed', attempts: 0, reason: 'cannot write to folder' });
    expect(rpc.calls).toEqual([]);
  });

  it.each(['', '.aria2'])('refuses an unlisted short alias for the payload or control %j before addUri', async suffix => {
    contents.set(leaf, 1n);
    contents.set(leaf + '.aria2', 2n);
    contents.delete(leaf + suffix);
    contents.set(other + suffix, 3n);
    aliases.set(leaf + suffix, other + suffix);
    const { queue, job, mark, rpc } = fixture('aria2', 'paused');
    await queue.job(job.id, 'resume');
    expect(rpc.calls).toEqual([]);
    expect(queue.snapshot().jobs[0]).toMatchObject({ state: 'failed', attempts: 0 });
    expect(mark).not.toHaveBeenCalled();
    expect(rmSync).not.toHaveBeenCalled();
  });

  it.each([leaf, variant])('allows a regular payload and its proven control under %s', async listed => {
    contents.set(listed, 1n);
    contents.set(listed + '.aria2', 2n);
    aliases.set(leaf, listed);
    aliases.set(leaf + '.aria2', listed + '.aria2');
    const { queue, job, rpc } = fixture('aria2', 'paused');
    await queue.job(job.id, 'resume');
    await waitFor(() => queue.snapshot().jobs[0]?.state === 'done');
    expect(rpc.methods()).toContain('aria2.addUri');
  });
});

describe('a resumable download whose name was taken while it waited', () => {
  // The listed payload is 10 bytes long in these tests.
  it.each([
    ['shorter than the download', { bytesDone: 0, bytesTotal: 100 }],
    ['longer than the download', { bytesDone: 0, bytesTotal: 5 }],
    ['in place of a removed partial', { bytesDone: 40, bytesTotal: 100 }],
    ['of the same size before any progress', { bytesDone: 0, bytesTotal: 10 }],
    ['when the size was never known', { bytesDone: 4, bytesTotal: null }],
  ])('never hands aria2 a file %s, and Cancel keeps it', async (_, bytes) => {
    contents.set(leaf, 1n);
    const { queue, job, mark, rpc } = fixture('aria2', 'paused', bytes);
    await queue.job(job.id, 'resume');
    expect(queue.snapshot().jobs[0]).toMatchObject({ state: 'failed', attempts: 0, reason: 'file already exists' });
    expect(rpc.calls).toEqual([]);
    expect(mark).not.toHaveBeenCalled();
    expect((await queue.job(job.id, 'cancel')).ok).toBe(true);
    expect([...contents]).toEqual([[leaf, 1n]]);
    expect(rmSync).not.toHaveBeenCalled();
  });

  it.each([
    ['its control file is present', { bytesDone: 0, bytesTotal: 100 }, true, 'false'],
    ['it finished just before the pause', { bytesDone: 4, bytesTotal: 10 }, false, undefined],
  ])('still resumes when %s', async (_, bytes, controlled, adopt) => {
    contents.set(leaf, 1n);
    if (controlled) contents.set(leaf + '.aria2', 2n);
    const { queue, job, rpc } = fixture('aria2', 'paused', bytes);
    await queue.job(job.id, 'resume');
    await waitFor(() => queue.snapshot().jobs[0]?.state === 'done');
    // Only our own complete file may be adopted without a control file.
    expect((rpc.calls[0]?.params[1] as Record<string, unknown>)['continue']).toBe(adopt);
  });

  it('forbids aria2 to adopt a file that appears after the check', async () => {
    const { queue, job, rpc } = fixture('aria2', 'paused', { bytesTotal: 100 });
    await queue.job(job.id, 'resume');
    expect(rpc.calls[0]).toMatchObject({ method: 'aria2.addUri', params: [[job.url], { continue: 'false' }] });
  });

  it('keeps a larger file saved over a partial whose control file is still there', async () => {
    contents.set(leaf, 1n);
    contents.set(leaf + '.aria2', 2n);
    const { queue, job, rpc } = fixture('aria2', 'paused', { bytesDone: 4, bytesTotal: 5 });
    await queue.job(job.id, 'resume');
    expect(queue.snapshot().jobs[0]).toMatchObject({ state: 'failed', reason: 'file already exists' });
    expect(rpc.calls).toEqual([]);
    expect((await queue.job(job.id, 'cancel')).ok).toBe(true);
    expect([...contents]).toEqual([[leaf, 1n], [leaf + '.aria2', 2n]]);
  });

  it('Cancel without a resume removes only the stale control file beside a larger file', async () => {
    contents.set(leaf, 1n);
    contents.set(leaf + '.aria2', 2n);
    const { queue, job } = fixture('aria2', 'paused', { bytesDone: 4, bytesTotal: 5 });
    expect((await queue.job(job.id, 'cancel')).ok).toBe(true);
    expect([...contents]).toEqual([[leaf, 1n]]);
  });

  it('Cancel after the refusal leaves a transfer that another program started there', async () => {
    contents.set(leaf, 1n);
    const { queue, job } = fixture('aria2', 'paused', { bytesTotal: 100 });
    await queue.job(job.id, 'resume');
    contents.set(leaf + '.aria2', 2n);
    expect((await queue.job(job.id, 'cancel')).ok).toBe(true);
    expect([...contents]).toEqual([[leaf, 1n], [leaf + '.aria2', 2n]]);
  });

  it.each(['pause', 'cancel'] as const)('a transfer that finished just before %s is done, not refused later', async verb => {
    const { queue, job, rpc, mark } = fixture('aria2', 'paused', { bytesTotal: 10 });
    rpc.refuse.add('aria2.remove');
    const release = rpc.hold('aria2.addUri');
    await queue.job(job.id, 'resume');
    const stopped = queue.job(job.id, verb);
    contents.set(leaf, 1n);
    release();
    expect((await stopped).ok).toBe(true);
    expect(queue.snapshot().jobs[0]).toMatchObject({ state: 'done', fileName: leaf });
    expect(mark).toHaveBeenCalledOnce();
    expect(contents.has(leaf)).toBe(true);
  });
});

describe('Remove with file', () => {
  it('retains the row if checking a case variant fails, then retries with the listed name', async () => {
    contents.set(variant, 7n);
    aliases.set(leaf, variant);
    const { job, queue } = fixture('aria2', 'done');
    vi.mocked(lstatSync).mockImplementationOnce(() => { throw fault('EACCES'); });
    expect(await queue.job(job.id, 'removeWithFile')).toMatchObject({ ok: false, code: 'deleteFailed', detail: 'EACCES' });
    expect(queue.snapshot().jobs).toHaveLength(1);
    expect(rmSync).not.toHaveBeenCalled();
    expect(await queue.job(job.id, 'removeWithFile')).toMatchObject({ ok: true });
    expect(vi.mocked(rmSync).mock.calls).toEqual([[join(dir, variant)]]);
  });

  it.each(['alias', 'other', 'same', 'exact first', 'exact last'])('removes only the requested entry, %s', kind => {
    if (kind === 'alias') {
      contents.set(other, 7n);
      aliases.set(leaf, other);
    } else {
      if (kind === 'exact first') contents.set(leaf, 7n);
      contents.set(variant, 7n);
      if (kind === 'same') aliases.set(leaf, variant);
      if (kind === 'exact last') contents.set(leaf, 7n);
    }
    const { job, queue } = fixture('aria2', 'done');
    return queue.job(job.id, 'removeWithFile').then(result => {
      expect(result.ok).toBe(true);
      expect(queue.snapshot().jobs).toEqual([]);
      const removed = kind.startsWith('exact') ? leaf : kind === 'same' ? variant : null;
      expect(vi.mocked(rmSync).mock.calls).toEqual(removed ? [[join(dir, removed)]] : []);
      if (kind !== 'same') expect(contents.get(kind === 'alias' ? other : variant)).toBe(7n);
    });
  });
});

describe('Cancel after stop', () => {
  const control = leaf + '.aria2';
  it('deletes the regular control but never the unrelated aliased payload', async () => {
    contents.set(control, 1n);
    contents.set(other, 2n);
    aliases.set(leaf, other);
    const { job, queue } = fixture('aria2', 'paused');
    expect((await queue.job(job.id, 'cancel')).ok).toBe(true);
    expect([...contents]).toEqual([[other, 2n]]);
    expect(vi.mocked(rmSync).mock.calls.map(([path]) => path)).toEqual([join(dir, control)]);
  });

  it.each(['link', 'denied', 'directory'] as const)('protects both leaves for a %s control', async value => {
    contents.set(control, value);
    contents.set(leaf, 1n);
    const { job, queue } = fixture('aria2', 'paused');
    expect((await queue.job(job.id, 'cancel')).ok).toBe(true);
    expect(rmSync).not.toHaveBeenCalled();
    expect(contents.size).toBe(2);
  });

  describe.each(['scan', 'signed', 'aria2'] as const)('%s discard', kind => {
    const first = kind === 'aria2' ? control : leaf + '.part';
    const second = kind === 'aria2' ? leaf : leaf + '.ytdl';
    it.each(['ok', 'list error', 'stop error', 'lookup error', 'remove error', 'link', 'directory', 'case rename', 'exact first', 'exact last'])(
      'lists once, protects unrelated entries and preserves stop outcome on %s', async scenario => {
        const renamed = first.toUpperCase();
        const exact = scenario.startsWith('exact');
        if (scenario === 'exact last') contents.set(renamed, 1n);
        if (scenario === 'case rename') {
          contents.set(renamed, 1n);
          aliases.set(first, renamed);
        } else contents.set(first, 1n);
        if (scenario === 'exact first') contents.set(renamed, 1n);
        contents.set(second, scenario === 'lookup error' ? 'denied' : scenario === 'link' || scenario === 'directory' ? scenario : 2n);
        if (scenario === 'list error') vi.mocked(readdirSync).mockImplementation(() => { throw fault('EACCES'); });
        if (scenario === 'remove error') vi.mocked(rmSync).mockImplementationOnce(() => { throw fault('EACCES'); });
        const { job, queue, engine } = fixture(kind, 'paused');
        const stopped = scenario !== 'stop error';
        if (!stopped) vi.spyOn(engine, 'stop').mockRejectedValueOnce(Error('still running'));
        const result = await queue.job(job.id, 'cancel');
        expect(result).toMatchObject(stopped ? { ok: true } : { ok: false, code: 'cancelNotConfirmed' });
        expect(queue.snapshot().jobs).toHaveLength(stopped ? 0 : 1);
        expect(readdirSync).toHaveBeenCalledTimes(stopped ? 1 : 0);
        if (!stopped || scenario === 'list error') {
          expect(rmSync).not.toHaveBeenCalled();
          return;
        }
        const target = scenario === 'case rename' && kind !== 'scan' ? renamed : first;
        const keepSecond = ['link', 'directory', 'lookup error'].includes(scenario);
        expect(vi.mocked(rmSync).mock.calls.map(([path]) => path)).toEqual(
          [join(dir, target), ...keepSecond ? [] : [join(dir, second)]],
        );
        expect(contents.has(second)).toBe(keepSecond);
        if (exact) expect(contents.get(renamed)).toBe(1n);
      },
    );
  });
});
