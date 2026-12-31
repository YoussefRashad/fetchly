import { linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WriterMayRemain, type Engine } from '../src/main/engines/engine';
import { Aria2TransportError, FileEngine } from '../src/main/engines/file';
import { MediaEngine, type MediaEngineOptions } from '../src/main/engines/media';
import { moveStagedFile, supportsStageMove } from '../src/main/engines/stagePublish';
import { Queue, type QueueDeps } from '../src/main/jobs/queue';
import { Store } from '../src/main/jobs/store';
import { markFromInternet } from '../src/main/fileSafety';
import { nameConflicts } from '../src/main/naming';
import { oldPartials } from '../src/main/oldPartials';
import {
  dropFinished, dropPrivate, insidePrivateFolder, isReady, markReady, openPrivate, privateFolder, publishReady, readReady, startOver, type ReadyFile,
} from '../src/main/privateFolder';
import type { Job } from '../src/shared/types';
import { active, complete, failed, FakeAria2 } from './fakes/fake-aria2';
import { makeJob, makeSettings } from './helpers';
import { cookie } from './logins/fixtures';
import { testCookieFiles } from './logins/fileFixture';
import { testScratch } from './testScratch';
import { waitFor } from './wait';

vi.mock('../src/main/engines/stagePublish', () => ({ supportsStageMove: vi.fn(() => false), moveStagedFile: vi.fn() }));
vi.mock('node:fs', async original => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, linkSync: vi.fn(fs.linkSync), readFileSync: vi.fn(fs.readFileSync), rmSync: vi.fn(fs.rmSync) };
});
vi.mock('node:fs/promises', async original => {
  const fs = await original<typeof import('node:fs/promises')>();
  return { ...fs, open: vi.fn(fs.open) };
});

let dir: string;
const never = () => false;
const fault = (code: string) => Object.assign(new Error(code), { code });
const list = () => readdirSync(dir).filter(name => !name.startsWith('.fetchly-')).sort();
const read = (name: string) => readFileSync(join(dir, name), 'utf8');

beforeEach(() => {
  dir = testScratch('private');
  vi.mocked(supportsStageMove).mockReset().mockReturnValue(false);
  vi.mocked(moveStagedFile).mockReset();
});

function prepared(files: Record<string, string>, over: Partial<Job> = {}): { job: Job; folder: string } {
  const job = makeJob({ dir, kind: 'file', quality: null, baseName: null, fileName: 'x.zip', url: 'https://example.com/x.zip', ...over });
  const folder = privateFolder(job);
  mkdirSync(folder);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return { job, folder };
}
const now = () => String(BigInt(Date.now()) * 1_000_000n);
const payload = (name = 'x.zip', bytes = 4): ReadyFile[] => [{ from: 'p', name, bytes, modified: now() }];

describe('the private folder', () => {
  it('is the same for a job in every run, and different for every job', () => {
    const job = makeJob({ dir });
    expect(privateFolder(job)).toBe(privateFolder({ ...job }));
    expect(privateFolder(job)).toMatch(/[\\/]\.fetchly-[A-Za-z0-9_-]{16}$/u);
    expect(privateFolder(makeJob({ dir }))).not.toBe(privateFolder(job));
  });

  it('is found behind a link', () => {
    const { folder } = prepared({});
    symlinkSync(folder, join(dir, 'link'), 'junction');
    expect(insidePrivateFolder(join(dir, 'link', 'new'))).toBe(true);
    expect(insidePrivateFolder(join(dir, 'new'))).toBe(false);
  });

  it('is refused when another kind of entry has its name', () => {
    const job = makeJob({ dir });
    writeFileSync(privateFolder(job), 'a file');
    expect(() => openPrivate(privateFolder(job))).toThrow();
  });

  it.each([
    ['C:\\Files\\.fetchly-AAAAAAAAAAAAAAAA', true], ['C:\\Files\\.FETCHLY-aaaaaaaaaaaaaaaa\\Album', true],
    ['C:/Files/.fetchly-AAAAAAAAAAAAAAA_/x', true], ['C:\\Files\\.fetchly', false], ['C:\\Files\\.fetchly-short', false],
    ['C:\\Files\\my.fetchly-AAAAAAAAAAAAAAAA', false],
  ])('is no destination for another download: %s', (path, inside) => {
    expect(insidePrivateFolder(path)).toBe(inside);
  });

  it('knows every name that yt-dlp and ffmpeg use, and no other', async () => {
    const own = ['p', 'p.aria2', 'p.aria2__temp', 'payload.bin', 'payload.bin.part', 'payload.bin.part-Frag3.part', 'payload.bin.ytdl',
      'media.f18.mp4', 'media.f18.mp4.part', 'media.f137+140.f137.mp4', 'media.f137+140.f137.mp4.part', 'media.fhls-1080p-0.mp4.part-Frag12', 'media.fhls-1080p-0.mp4.ytdl',
      'media.f18.temp.mp4', 'media.f18.orig.m4a', 'media.f137.temp.mp4', 'media.f18.unknown_video', 'media.f18.en.vtt', 'media.f18.zh-Hans.srt', 'media.f18.en.vtt.part'];
    const other = ['media', 'media.my holiday.mp4', 'media.notes.docx', 'media.mp4', 'media.en.vtt', 'p.bak', 'payload.zip', 'desktop.ini'];
    const { folder } = prepared(Object.fromEntries([...own, ...other].map(name => [name, 'x'])));
    await dropPrivate(folder);
    expect(readdirSync(folder).sort()).toEqual([...other].sort());
  });

  it('is deleted at start for finished downloads only', async () => {
    const done = prepared({ 'ready.json': '{}' }, { state: 'done' });
    const paused = prepared({ 'p': 'x' }, { state: 'paused' });
    await dropFinished([done.job, paused.job, makeJob({ dir, state: 'done' })]);
    expect(readdirSync(dir)).toEqual([paused.folder.slice(dir.length + 1)]);
  });

  it('is deleted by known names only', async () => {
    const { folder } = prepared({ 'p': 'x', 'p.aria2': 'x', 'ready.json': '{}', 'media.f18.en.vtt': 'x', 'notes.txt': 'mine' });
    await dropPrivate(folder);
    expect(readdirSync(folder)).toEqual(['notes.txt']);
    rmSync(join(folder, 'notes.txt'));
    await dropPrivate(folder);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('retries a file that a tool still holds, and gives up quietly', async () => {
    const { folder } = prepared({ 'p': 'x' });
    vi.mocked(rmSync).mockImplementationOnce(() => { throw fault('EBUSY'); });
    await dropPrivate(folder);
    expect(readdirSync(dir)).toEqual([]);
  });

  it.each(['{', '{"version":2,"files":[]}', '{"version":1,"files":[]}',
    '{"version":1,"files":[{"from":"..\\\\x","name":"x","bytes":1,"modified":"1"}]}',
    '{"version":1,"files":[{"from":"p","name":"..\\\\x","bytes":1,"modified":"1"}]}',
    '{"version":1,"files":[{"from":"ready.json","name":"x","bytes":1,"modified":"1"}]}',
    '{"version":1,"files":[{"from":"p","name":"x","bytes":-1,"modified":"1"}]}',
    '{"version":1,"files":[{"from":"p","name":"x","bytes":1}]}',
  ])('never takes %s for a record of a finished file', text => {
    const { folder } = prepared({ 'ready.json': text, 'p': 'x' });
    expect(readReady(folder)).toBeNull();
  });
});

describe('publishing', () => {
  it('gives a finished file its name and never replaces another file', async () => {
    const { folder } = prepared({ 'p': 'ours' });
    writeFileSync(join(dir, 'x.zip'), 'someone else');
    const ready = await markReady(folder, 'x', [{ from: 'p', rest: '.zip' }], never);
    expect(await publishReady(folder, ready, never)).toMatchObject({ name: 'x (2).zip', bytes: 4 });
    expect([read('x.zip'), read('x (2).zip')]).toEqual(['someone else', 'ours']);
  });

  it('records a complete file even while no free name can be found', async () => {
    const { folder } = prepared({ 'p': 'ours' });
    expect(await markReady(folder, 'x', [{ from: 'p', rest: '.zip' }], () => { throw fault('EIO'); })).toMatchObject([{ name: 'x.zip' }]);
    expect(readReady(folder)).toMatchObject([{ from: 'p', name: 'x.zip', bytes: 4 }]);
  });

  it('writes no record, and still publishes, when the data may not have reached the disk', async () => {
    const { folder } = prepared({ 'p': 'ours' });
    const sync = vi.fn(async () => { throw fault('EIO'); });
    const close = vi.fn(async () => undefined);
    vi.mocked(open).mockResolvedValueOnce({ sync, close } as unknown as Awaited<ReturnType<typeof open>>);
    const ready = await markReady(folder, 'x', [{ from: 'p', rest: '.zip' }], never);
    expect([sync, close].map(call => call.mock.calls.length)).toEqual([1, 1]);
    // Another program takes the name first: the new name is not recorded either.
    writeFileSync(join(dir, 'x.zip'), 'someone else');
    expect(await publishReady(folder, ready, never)).toMatchObject({ name: 'x (2).zip' });
    expect(readdirSync(folder)).toEqual(['p']);
  });

  it('takes the next name when another program wins the race', async () => {
    const { folder } = prepared({ 'p': 'ours' });
    vi.mocked(linkSync).mockImplementationOnce(() => {
      writeFileSync(join(dir, 'x.zip'), 'someone else');
      throw fault('EEXIST');
    });
    const ready = await markReady(folder, 'x', [{ from: 'p', rest: '.zip' }], never);
    expect(await publishReady(folder, ready, never)).toMatchObject({ name: 'x (2).zip' });
    expect([read('x.zip'), read('x (2).zip')]).toEqual(['someone else', 'ours']);
    // Recorded before the file got the name.
    expect(readReady(folder)).toEqual([{ ...ready[0], name: 'x (2).zip' }]);
  });

  it('leaves names that other jobs hold', async () => {
    const { folder } = prepared({ 'p': 'ours' });
    expect(await publishReady(folder, payload(), path => path === join(dir, 'x.zip'))).toMatchObject({ name: 'x (2).zip' });
  });

  it('leaves a numbered stem that would hold up the name of another job', async () => {
    const { folder } = prepared({ 'media.f18.mp4': 'film' });
    writeFileSync(join(dir, 'Clip.mp4'), 'someone else');
    // As Queue.reservesPath answers for a row with the name `Clip (2).zip`.
    const reserved = (path: string) => nameConflicts(path.slice(dir.length + 1), ['Clip (2).zip'], []);
    expect(await markReady(folder, 'Clip', [{ from: 'media.f18.mp4', rest: '.mp4' }], reserved)).toMatchObject([{ name: 'Clip (3).mp4' }]);
  });

  it('uses one stem for a video and its subtitles', async () => {
    const { folder } = prepared({ 'media.f18.mp4': 'film', 'media.f18.en.vtt': 'text' });
    writeFileSync(join(dir, 'Clip.en.vtt'), 'someone else');
    const ready = await markReady(folder, 'Clip',
      [{ from: 'media.f18.mp4', rest: '.mp4' }, { from: 'media.f18.en.vtt', rest: '.en.vtt' }], never);
    expect(await publishReady(folder, ready, never)).toMatchObject({ name: 'Clip (2).mp4' });
    expect(list()).toEqual(['Clip (2).en.vtt', 'Clip (2).mp4', 'Clip.en.vtt']);
  });

  it('gives the subtitles the stem of a video that lost the race for its name', async () => {
    const { folder } = prepared({ 'media.f18.mp4': 'film', 'media.f18.en.vtt': 'text' });
    const ready = await markReady(folder, 'Clip',
      [{ from: 'media.f18.mp4', rest: '.mp4' }, { from: 'media.f18.en.vtt', rest: '.en.vtt' }], never);
    vi.mocked(linkSync).mockImplementationOnce(() => {
      writeFileSync(join(dir, 'Clip.mp4'), 'someone else');
      throw fault('EEXIST');
    });
    expect(await publishReady(folder, ready, never)).toMatchObject({ name: 'Clip (2).mp4' });
    expect(list()).toEqual(['Clip (2).en.vtt', 'Clip (2).mp4', 'Clip.mp4']);
  });

  it('uses the move where the drive has no hard links', async () => {
    const { folder } = prepared({ 'p': 'ours' });
    vi.mocked(linkSync).mockImplementationOnce(() => { throw fault('EPERM'); });
    vi.mocked(supportsStageMove).mockReturnValue(true);
    vi.mocked(moveStagedFile).mockImplementation(async (from, to) => renameSync(from, to));
    expect(await publishReady(folder, payload(), never)).toMatchObject({ name: 'x.zip' });
    expect(read('x.zip')).toBe('ours');
  });

  describe('after a crash', () => {
    it('finds a file that already has its name', async () => {
      const { folder } = prepared({ 'p': 'ours' });
      linkSync(join(folder, 'p'), join(dir, 'x.zip'));
      expect(await publishReady(folder, payload(), never)).toMatchObject({ name: 'x.zip' });
      expect(list()).toEqual(['x.zip']);
    });

    it('does not take a published file that another program cut short', async () => {
      const { folder } = prepared({ 'p': 'ours' });
      const ready = payload();
      linkSync(join(folder, 'p'), join(dir, 'x.zip'));
      writeFileSync(join(dir, 'x.zip'), 'o');
      expect(await publishReady(folder, ready, never)).toBeNull();
      expect(read('x.zip')).toBe('o');
    });

    it('starts over again when a crash interrupts starting over', () => {
      const { folder } = prepared({ 'p': 'x', 'ready.json': JSON.stringify({ version: 1, files: payload() }) });
      vi.mocked(rmSync).mockImplementationOnce(() => { throw fault('EBUSY'); });
      expect(() => startOver(folder)).toThrow();
      expect(readReady(folder)).toBeNull();
      expect(openPrivate(folder)).toEqual([]);
    });

    it('finds a file that was moved to its name', async () => {
      const { folder } = prepared({});
      writeFileSync(join(dir, 'x.zip'), 'ours');
      expect(await publishReady(folder, payload(), never)).toMatchObject({ name: 'x.zip' });
      expect(list()).toEqual(['x.zip']);
    });

    it.each([
      ['the data is gone', {}, null],
      ['the data is gone and another file has the name', {}, 'someone else'],
      ['the private file changed', { 'p': 'longer than recorded' }, null],
    ])('starts from zero when %s', async (_, files, other) => {
      const { folder } = prepared(files as Record<string, string>);
      if (other) writeFileSync(join(dir, 'x.zip'), other);
      expect(await publishReady(folder, payload(), never)).toBeNull();
      expect(list()).toEqual(other ? ['x.zip'] : []);
      if (other) expect(read('x.zip')).toBe(other);
    });

    it('does not take a file of the same size but another time for its own', async () => {
      const { folder } = prepared({});
      writeFileSync(join(dir, 'x.zip'), 'else');
      utimesSync(join(dir, 'x.zip'), 1_000_000, 1_000_000);
      expect(await publishReady(folder, payload(), never)).toBeNull();
      expect(read('x.zip')).toBe('else');
    });

    it('does not publish a file that the user already moved elsewhere', async () => {
      const { folder } = prepared({ 'p': 'ours' });
      linkSync(join(folder, 'p'), join(dir, 'renamed.zip'));
      expect(await publishReady(folder, payload(), never)).toBeNull();
      expect(list()).toEqual(['renamed.zip']);
    });

    it('publishes only the subtitles that are still missing', async () => {
      const { folder } = prepared({ 'media.f18.mp4': 'film', 'media.f18.en.vtt': 'text', 'media.f18.ar.vtt': 'text' });
      const ready = await markReady(folder, 'Clip',
        [{ from: 'media.f18.mp4', rest: '.mp4' }, { from: 'media.f18.en.vtt', rest: '.en.vtt' }, { from: 'media.f18.ar.vtt', rest: '.ar.vtt' }], never);
      const link = vi.mocked(linkSync).getMockImplementation()!;
      vi.mocked(linkSync).mockImplementationOnce(link).mockImplementationOnce(() => { throw fault('EACCES'); });
      await expect(publishReady(folder, ready, never)).rejects.toMatchObject({ main: { name: 'Clip.mp4' } });
      expect(list()).toEqual(['Clip.ar.vtt', 'Clip.mp4']);
      // Another program takes the subtitle name before the next attempt. The video keeps its name.
      writeFileSync(join(dir, 'Clip.en.vtt'), 'someone else');
      expect(await publishReady(folder, readReady(folder)!, never)).toMatchObject({ name: 'Clip.mp4' });
      expect(list()).toEqual(['Clip.ar.vtt', 'Clip.en (2).vtt', 'Clip.en.vtt', 'Clip.mp4']);
      expect(read('Clip.en.vtt')).toBe('someone else');
    });

    it('starts from zero without a readable record, and deletes the record last', () => {
      const { folder } = prepared({ 'p': 'x', 'p.aria2': 'x', 'ready.json': '{' });
      vi.mocked(rmSync).mockClear();
      expect(openPrivate(folder)).toEqual([]);
      expect(vi.mocked(rmSync).mock.calls.map(([name]) => String(name).slice(folder.length + 1)).at(-1)).toBe('ready.json');
      writeFileSync(join(folder, 'p'), 'x');
      writeFileSync(join(folder, 'ready.json'), '{');
      vi.mocked(rmSync).mockImplementationOnce(() => { throw fault('EBUSY'); });
      expect(() => openPrivate(folder)).toThrow();
      expect(readdirSync(folder).sort()).toEqual(['p', 'ready.json']);
    });

    it('keeps the modified time of a file that gets the web mark', () => {
      const file = join(dir, 'x.zip');
      writeFileSync(file, 'ours');
      const { mtimeMs } = statSync(file);
      expect(markFromInternet(file, 'https://example.com/', {
        platform: 'win32', write: () => utimesSync(file, 1_000_000, 1_000_000),
      })).toBe(true);
      expect(Math.abs(statSync(file).mtimeMs - mtimeMs)).toBeLessThan(10);
    });

    it('never lets a tool write into a file that was published', () => {
      const { folder } = prepared({ 'p': 'ours', 'p.aria2': 'control' });
      linkSync(join(folder, 'p'), join(dir, 'x.zip'));
      expect(openPrivate(folder)).toEqual(['p.aria2']);
      expect(read('x.zip')).toBe('ours');
    });
  });
});

/** The queue, the store and the engine under test, as the app wires them. A second call is a restart. */
function run(engine: () => { file?: FileEngine; media?: MediaEngine }, jobs?: Job[],
  extrasFor: QueueDeps['extrasFor'] = job =>
    job.oneShotLogin ? { referer: null, userAgent: null, cookies: { origin: 'oneShot', cookies: [cookie] } } : null,
  markDownloaded: QueueDeps['markDownloaded'] = () => undefined) {
  const store = new Store(dir, dir);
  const unused = { on: vi.fn(), start: vi.fn(), stop: vi.fn(), discard: vi.fn(), setRateLimit: vi.fn() };
  const queue = new Queue({
    store, media: unused as Engine, file: unused as unknown as FileEngine, ...engine(), straysCleared: true,
    initial: jobs ? { jobs, groups: [] } : store.load().snapshot, settings: makeSettings({ autoResumeOnStart: false }),
    extrasFor, markDownloaded,
  });
  const job = () => queue.snapshot().jobs[0]!;
  return { queue, store, job };
}

describe('direct downloads', () => {
  let rpc: FakeAria2;
  let alive: boolean;
  const build = (jobs?: Job[]) => run(() => ({ file: new FileEngine(rpc, { pollMs: 5, daemonAlive: () => alive }) }), jobs);
  const fileJob = (over: Partial<Job> = {}) => makeJob({
    dir, kind: 'file', quality: null, baseName: null, fileName: 'x.zip', url: 'https://example.com/x.zip', state: 'paused', ...over,
  });
  /** What aria2 has on the disk once it accepted a download. */
  const writes = (files: Record<string, string>) => {
    rpc.added = () => {
      const { dir: folder } = rpc.calls.at(-1)!.params[1] as { dir: string };
      for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
    };
  };
  beforeEach(() => { rpc = new FakeAria2(); alive = true; });

  // Findings F1 to F5: whatever is at the final name, and whatever the job says about its progress.
  it.each([
    ['a file', ['x.zip'], {}],
    ['a file of the exact size after progress', ['x.zip'], { bytesDone: 4, bytesTotal: 12 }],
    ['a pair', ['x.zip', 'x.zip.aria2'], {}],
    ['a pair after progress', ['x.zip', 'x.zip.aria2'], { bytesDone: 4, bytesTotal: 100 }],
    ['a control file alone', ['x.zip.aria2'], { bytesDone: 4, bytesTotal: 100 }],
  ])('never writes to or deletes %s at the final name', async (_, names, over) => {
    for (const name of names) writeFileSync(join(dir, name), 'someone else');
    writes({ 'p': 'ours', 'p.aria2': 'control' });
    rpc.script(active(1, 100, 1));
    const { queue, job } = build([fileJob(over)]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'downloading');
    expect(rpc.calls[0]!.params[1]).toMatchObject({ dir: privateFolder(job()), out: 'p' });
    await queue.job(job().id, 'pause');
    expect((await queue.job(job().id, 'cancel')).ok).toBe(true);
    expect(readdirSync(dir).filter(name => !name.endsWith('.json')).sort()).toEqual([...names].sort());
    for (const name of names) expect(read(name)).toBe('someone else');
  });

  it('finishes beside a file that was saved at its name meanwhile', async () => {
    writes({ 'p': 'ours' });
    rpc.script(complete(4));
    const { queue, job } = build([fileJob()]);
    writeFileSync(join(dir, 'x.zip'), 'someone else');
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'done');
    expect(job()).toMatchObject({ fileName: 'x (2).zip', bytesDone: 4, bytesTotal: 4 });
    expect([read('x.zip'), read('x (2).zip')]).toEqual(['someone else', 'ours']);
    expect(readdirSync(dir).filter(name => name.startsWith('.fetchly-'))).toEqual([]);
  });

  // Finding F8: a crash before the first progress was saved.
  it('resumes after a crash that saved no progress', async () => {
    writes({ 'p': 'part', 'p.aria2': 'control' });
    rpc.script(active(0, 4, 0));
    const first = build([fileJob({ bytesTotal: 4 })]);
    await first.queue.job(first.job().id, 'resume');
    const folder = privateFolder(first.job());
    rpc = new FakeAria2();
    rpc.script(active(2, 4, 1));
    const second = build();
    expect(second.job()).toMatchObject({ state: 'paused', bytesDone: 0 });
    await second.queue.job(second.job().id, 'resume');
    await waitFor(() => second.job().state === 'downloading');
    expect(readFileSync(join(folder, 'p.aria2'), 'utf8')).toBe('control');
    await second.queue.job(second.job().id, 'pause');
  });

  it.each([
    ['an empty payload with its control file', { 'p': '', 'p.aria2': 'control' }, 4, []],
    ['a control file alone', { 'p.aria2': 'control' }, 4, []],
    ['a cut payload', { 'p': 'par', 'p.aria2': 'control' }, 4, []],
    ['a payload of an unknown total', { 'p': 'part', 'p.aria2': 'control' }, null, []],
    ['a payload of the whole size', { 'p': 'part', 'p.aria2': 'control' }, 4, ['p.aria2']],
  ])('gives aria2 a control file only beside data of the whole size: %s', async (_, files, bytesTotal, kept) => {
    const { job: stored, folder } = prepared(files as Record<string, string>, { state: 'paused', bytesTotal });
    const { queue, job } = build([stored]);
    await queue.job(job().id, 'resume');
    expect(readdirSync(folder).filter(name => name.endsWith('.aria2'))).toEqual(kept);
    await queue.job(job().id, 'pause');
  });

  it('starts from zero after aria2 could not read the control file twice in a row', async () => {
    const { job: stored, folder } = prepared({ 'p': 'part', 'p.aria2': 'damaged' }, { state: 'paused', bytesTotal: 4 });
    rpc.script({ ...failed(1, 'Download aborted.'), completedLength: '0' });
    const { queue, job } = build([stored]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'queued');
    // The first time it may only have been locked.
    expect(readdirSync(folder)).toEqual(['p', 'p.aria2']);
    await queue.job(job().id, 'pause');
    rpc.script({ ...failed(1, 'Download aborted.'), completedLength: '0' });
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'queued');
    expect(readdirSync(folder)).toEqual(['p']);
  });

  it('keeps the control file when the two failures are not in a row', async () => {
    const { job: stored, folder } = prepared({ 'p': 'part', 'p.aria2': 'control' }, { state: 'paused', bytesTotal: 4 });
    const { queue, job } = build([stored]);
    for (const code of [1, 6, 1]) {
      rpc.script({ ...failed(code, 'Failed.'), completedLength: '0' });
      await queue.job(job().id, 'resume');
      await waitFor(() => job().state === 'queued');
      await queue.job(job().id, 'pause');
    }
    expect(readdirSync(folder)).toEqual(['p', 'p.aria2']);
  });

  it('keeps the control file after any other failure', async () => {
    const { job: stored, folder } = prepared({ 'p': 'part', 'p.aria2': 'control' }, { state: 'paused', bytesTotal: 4 });
    rpc.script(failed(1, 'Unknown.'));
    const { queue, job } = build([stored]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'queued');
    expect(readdirSync(folder)).toContain('p.aria2');
  });

  it('keeps the record of a finished file until the result is saved, then publishes nothing twice', async () => {
    writes({ 'p': 'ours' });
    rpc.script(complete(4));
    const first = build([fileJob()]);
    const folder = privateFolder(first.job());
    await first.queue.job(first.job().id, 'resume');
    const save = vi.spyOn(first.store, 'saveSnapshot').mockImplementation(() => { throw fault('ENOSPC'); });
    await waitFor(() => first.job().state === 'done');
    // The private name stays as well: it proves which file is ours, whatever happens to the other one.
    expect(readdirSync(folder)).toEqual(['p', 'ready.json']);
    save.mockRestore();
    // The app is killed here. The saved list still has the download as running.
    rpc = new FakeAria2();
    const second = build();
    await second.queue.job(second.job().id, 'resume');
    await waitFor(() => second.job().state === 'done');
    expect(rpc.calls).toEqual([]);
    expect(list().filter(name => name.endsWith('.zip'))).toEqual(['x.zip']);
    expect(second.job()).toMatchObject({ fileName: 'x.zip', bytesTotal: 4 });
    expect(readdirSync(dir).filter(name => name.startsWith('.fetchly-'))).toEqual([]);
  });

  it('publishes a finished file again without a download after the folder refused it', async () => {
    writes({ 'p': 'ours' });
    rpc.script(complete(4));
    vi.mocked(linkSync).mockImplementationOnce(() => { throw fault('EACCES'); });
    const { queue, job } = build([fileJob()]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'queued');
    expect(job()).toMatchObject({ attempts: 1 });
    rpc.calls.length = 0;
    await queue.job(job().id, 'pause');
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'done');
    expect(rpc.calls).toEqual([]);
    expect(read('x.zip')).toBe('ours');
  });

  it.each([
    ['another size than aria2 reports', complete(100)],
    ['a counter that is not a number', { ...complete(4), totalLength: 'x' }],
  ])('is not done with %s', async (_, status) => {
    writes({ 'p': 'ours' });
    rpc.script(status);
    const { queue, job } = build([fileJob()]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'failed');
    expect(list().filter(name => name.endsWith('.zip'))).toEqual([]);
  });

  it.each(['pause', 'cancel'] as const)('a transfer that finished just before %s is done', async verb => {
    writes({ 'p': 'ours' });
    rpc.script(complete(4));
    rpc.refuse.add('aria2.remove');
    const release = rpc.hold('aria2.addUri');
    const { queue, job } = build([fileJob()]);
    await queue.job(job().id, 'resume');
    const stopped = queue.job(job().id, verb);
    release();
    expect((await stopped).ok).toBe(true);
    expect(job()).toMatchObject({ state: 'done', fileName: 'x.zip' });
  });

  it.each(['pause', 'cancel'] as const)('%s is not confirmed while aria2 still reports the transfer', async verb => {
    writes({ 'p': 'part', 'p.aria2': 'control' });
    rpc.script(active(4, 100, 1));
    const { queue, job } = build([fileJob()]);
    const folder = privateFolder(job());
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'downloading');
    rpc.refuse.add('aria2.remove');
    expect((await queue.job(job().id, verb)).ok).toBe(false);
    expect(readdirSync(folder)).toHaveLength(2);
    rpc.refuse.clear();
    expect((await queue.job(job().id, verb)).ok).toBe(true);
  });

  // Finding F9: aria2 ends between the refusal and the last question.
  it('confirms a stop when aria2 exits while it is asked for the final status', async () => {
    writes({ 'p': 'part', 'p.aria2': 'control' });
    rpc.script(active(4, 100, 1));
    const { queue, job } = build([fileJob()]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'downloading');
    rpc.refuse.add('aria2.remove');
    const call = rpc.call.bind(rpc);
    let removed = false;
    rpc.call = async (method, params) => {
      if (method === 'aria2.remove') removed = true;
      if (removed && method === 'aria2.tellStatus') {
        alive = false;
        throw new Aria2TransportError('connection reset');
      }
      return call(method, params);
    };
    expect((await queue.job(job().id, 'pause')).ok).toBe(true);
    expect(job().state).toBe('paused');
  });

  it('saves a completion proven during Quit', async () => {
    writes({ 'p': 'ours' });
    rpc.script(active(1, 100, 1), complete(4));
    const first = build([fileJob()]);
    await first.queue.job(first.job().id, 'resume');
    await waitFor(() => first.job().state === 'downloading');
    rpc.refuse.add('aria2.remove');
    await first.queue.shutdown();
    expect(build().job()).toMatchObject({ state: 'done', interrupted: false, fileName: 'x.zip', bytesTotal: 4 });
  });

  it('Remove of a failed download deletes its private folder and nothing else', async () => {
    writeFileSync(join(dir, 'x.zip'), 'someone else');
    const { job: stored } = prepared({ 'p': 'part' }, { state: 'failed', reason: 'disk full' });
    const { queue, job } = build([stored]);
    expect((await queue.job(job().id, 'remove')).ok).toBe(true);
    expect(readdirSync(dir).filter(name => !name.endsWith('.json'))).toEqual(['x.zip']);
  });

  it('a row takes the free name of its non-resumable download at once, so the next download gets another', async () => {
    writeFileSync(join(dir, 'x.zip'), 'someone else');
    const { queue, store, job } = build([fileJob({ resumable: false })]);
    await queue.job(job().id, 'resume');
    expect(job()).toMatchObject({ state: 'downloading', fileName: 'x (2).zip' });
    expect(store.load().snapshot.jobs[0]).toMatchObject({ fileName: 'x (2).zip' });
    queue.add({
      url: job().url, dir, probe: { kind: 'file', fileName: 'x.zip', size: null, resumable: false },
      quality: null, subtitleLangs: [], selectedIndexes: null, referer: null, userAgent: null,
      oneShotLogin: false, listings: new Map([[dir, readdirSync(dir)]]),
    });
    expect(queue.snapshot().jobs.map(other => other.fileName)).toEqual(['x (2).zip', 'x (3).zip']);
  });

  it('the first download after the start of the app leaves the name of a waiting row', () => {
    writeFileSync(join(dir, 'x.zip'), 'someone else');
    const rows = ['x.zip', 'x (2).zip'].map(fileName => fileJob({ resumable: false, fileName, state: 'queued' }));
    const { queue } = build(rows);
    expect(queue.snapshot().jobs.map(other => other.fileName)).toEqual(['x (3).zip', 'x (2).zip']);
  });

  it('Remove keeps a complete file that only lacks its final name', async () => {
    const { job: stored, folder } = prepared({ 'p': 'ours' }, { state: 'failed', reason: 'cannot write to folder' });
    await markReady(folder, 'x', [{ from: 'p', rest: '.zip' }], never);
    const { queue, job } = build([stored]);
    expect((await queue.job(job().id, 'remove')).ok).toBe(true);
    expect(readdirSync(folder)).toEqual(['p', 'ready.json']);
  });

  it('Remove keeps a folder whose record cannot be read now', async () => {
    const { job: stored, folder } = prepared({ 'p': 'ours' }, { state: 'failed', reason: 'cannot write to folder' });
    await markReady(folder, 'x', [{ from: 'p', rest: '.zip' }], never);
    const { queue, job } = build([stored]);
    vi.mocked(readFileSync).mockImplementationOnce(() => { throw fault('EBUSY'); });
    expect((await queue.job(job().id, 'remove')).ok).toBe(true);
    expect(readdirSync(folder)).toEqual(['p', 'ready.json']);
  });

  it('leaves no empty folder after a failure that saved nothing', async () => {
    rpc.script(failed(3, 'not found'));
    const { queue, job } = build([fileJob()]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'failed');
    expect(readdirSync(dir).filter(name => name.startsWith('.fetchly-'))).toEqual([]);
  });
});

describe('media downloads', () => {
  const engines: MediaEngine[] = [];
  afterEach(() => { engines.length = 0; });
  /** yt-dlp that first requires `before` in the private folder, then leaves `files`, prints `report` and exits. */
  function build(script: { before?: string[]; files?: Record<string, string>; report?: string | null; code?: number; hold?: boolean }, jobs?: Job[],
    extrasFor?: QueueDeps['extrasFor'], kill: MediaEngineOptions['kill'] = child => void child.kill(), folderInUse = async () => true,
    markDownloaded?: QueueDeps['markDownloaded']) {
    const source = `
      const fs = require('fs'), path = require('path');
      const args = process.argv.slice(1), s = ${JSON.stringify(script)};
      const out = args[args.indexOf('-o') + 1].replace(/%\\(\\w+\\|[^)]*\\)s/g, '').replaceAll('%%', '%');
      const folder = path.win32.dirname(out);
      const have = fs.readdirSync(folder).sort();
      if (s.before && JSON.stringify(have) !== JSON.stringify(s.before)) { console.error('ERROR: found ' + have); process.exit(1); }
      for (const [name, text] of Object.entries(s.files ?? {})) fs.writeFileSync(folder + '\\\\' + name, text);
      console.log('FETCHLY_PROGRESS 1 2 NA 1 1');
      if (s.report) console.log('FETCHLY_FILE 720 ' + folder + '\\\\' + s.report);
      if (s.hold) setInterval(() => {}, 1000); else process.exitCode = s.code ?? 0;`;
    return run(() => {
      const media = new MediaEngine({ command: process.execPath, prefixArgs: ['-e', source, '--'] }, 'ffmpeg', {
        cookieFiles: testCookieFiles(dir), kill, folderInUse,
      });
      engines.push(media);
      return { media };
    }, jobs, extrasFor, markDownloaded);
  }
  const video = (over: Partial<Job> = {}) => makeJob({ dir, state: 'paused', baseName: 'Clip', sourceHeight: 720, ...over });
  const audio: Partial<Job> = { quality: { kind: 'audio', format: 'mp3' } };

  function left(files: Record<string, string>, over: Partial<Job> = {}): Job {
    const job = video(over);
    mkdirSync(privateFolder(job));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(privateFolder(job), name), text);
    return job;
  }

  it('publishes the reported file with its subtitles, and leaves parts behind', async () => {
    const { queue, job } = build({ files: { 'media.f18.mp4': 'film', 'media.f18.en.vtt': 'text', 'media.f137+140.f137.mp4': 'part' }, report: 'media.f18.mp4' }, [video()]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'done');
    expect(job()).toMatchObject({ fileName: 'Clip.mp4', actualHeight: 720, finalBytes: 4 });
    expect(list().filter(name => name.startsWith('Clip'))).toEqual(['Clip.en.vtt', 'Clip.mp4']);
    expect(readdirSync(dir).filter(name => name.startsWith('.fetchly-'))).toEqual([]);
  });

  it('publishes no subtitle or data of a format that was chosen before', async () => {
    const stored = left({ 'media.f22.mp4.part': 'other format', 'media.f22.ar.vtt': 'old', 'media.f22.webm': 'other format' });
    const { queue, job } = build({ files: { 'media.f18.mp4': 'film', 'media.f18.en.vtt': 'text' }, report: 'media.f18.mp4' }, [stored]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'done');
    expect(list().filter(name => name.startsWith('Clip'))).toEqual(['Clip.en.vtt', 'Clip.mp4']);
    expect(readdirSync(dir).filter(name => name.startsWith('.fetchly-'))).toEqual([]);
  });

  // The cut MP3: ffmpeg writes to the final extension, and yt-dlp takes what an interruption left for the result.
  it.each([
    ['mp3', audio, { 'media.f18.webm': 'source', 'media.f18.mp3': 'cut' }, ['media.f18.webm']],
    ['m4a', { quality: { kind: 'audio', format: 'm4a' } } as Partial<Job>, { 'media.f18.webm': 'source', 'media.f18.m4a': 'cut' }, ['media.f18.webm']],
    ['mp4 remux', {}, { 'media.f18.mkv': 'source', 'media.f18.mp4': 'cut' }, ['media.f18.mkv']],
    ['conversion of a format with a dotted ID', audio, { 'media.fa.f1.webm': 'source', 'media.fa.f1.mp3': 'cut' }, ['media.fa.f1.webm']],
    ['remux after a merge, with a dotted ID', {}, { 'media.fvideo+audio.fr.webm': 'source', 'media.fvideo+audio.fr.mp4': 'cut' }, ['media.fvideo+audio.fr.webm']],
    ['merge of three formats', {}, { 'media.f1+2+3.f1+2.mp4': 'v', 'media.f1+2+3.f3.m4a': 'a' }, ['media.f1+2+3.f1+2.mp4', 'media.f1+2+3.f3.m4a']],
    ['merge', {}, { 'media.f137+140.f137.mp4': 'v', 'media.f137+140.f140.m4a': 'a', 'media.f18.temp.mp4': 'cut' }, ['media.f137+140.f137.mp4', 'media.f137+140.f140.m4a']],
    ['replaced source', audio, { 'media.f18.orig.m4a': 'x', 'media.f18.temp.m4a': 'cut' }, []],
    ['conversion whose source is gone', audio, { 'media.f18.mp3': 'cut' }, []],
    ['conversion to webm', {}, { 'media.f18.temp.webm': 'cut', 'media.f18.orig.webm': 'x' }, []],
    ['unfinished source', audio, { 'media.f18.webm.part': 'part', 'media.f18.webm.ytdl': 'state' }, ['media.f18.webm.part', 'media.f18.webm.ytdl']],
  ])('never offers yt-dlp the output of an interrupted %s', async (_, over, files, before) => {
    const { queue, job } = build({ before, files: { 'media.f18.mp3': 'whole' }, report: 'media.f18.mp3' }, [left(files as Record<string, string>, over)]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'done' || job().reason !== null);
    expect(job()).toMatchObject({ state: 'done', fileName: 'Clip.mp3', reason: null });
    expect(read('Clip.mp3')).toBe('whole');
  });

  it('starts no yt-dlp while a converter still holds the cut file', async () => {
    const { queue, job } = build({ files: { 'media.f18.mp3': 'whole' }, report: 'media.f18.mp3' }, [left({ 'media.f18.webm': 's', 'media.f18.mp3': 'cut' }, audio)]);
    vi.mocked(rmSync).mockImplementationOnce(() => { throw fault('EBUSY'); });
    await queue.job(job().id, 'resume');
    expect(job()).toMatchObject({ state: 'queued', attempts: 1 });
    expect(list().filter(name => name.startsWith('Clip'))).toEqual([]);
    expect(readdirSync(privateFolder(job())).sort()).toEqual(['media.f18.mp3', 'media.f18.webm']);
  });

  it.each([
    ['nothing', {}, null],
    ['an empty file', { 'media.f18.mp4': '' }, 'media.f18.mp4'],
    ['only a part', { 'media.f137+140.f137.mp4': 'part' }, null],
    ['a missing file', { 'media.f18.mkv': 'film' }, 'media.f18.mp4'],
    ['two files and no report', { 'media.f18.mkv': 'film', 'media.f18.webm': 'film' }, null],
    ['an unknown type', { 'media.f18.exe': 'film' }, 'media.f18.exe'],
  ])('is not done after a clean exit with %s', async (_, files, report) => {
    const { queue, job } = build({ files: files as Record<string, string>, report }, [video()]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'failed');
    expect(job()).toMatchObject({ reason: 'finished without a file' });
    expect(list().filter(name => name.startsWith('Clip'))).toEqual([]);
  });

  it.each(['avi', 'aac', 'm4v', 'ts', 'MP4'])('keeps the reported original type %s', async ext => {
    const { queue, job } = build({ files: { ['media.f18.' + ext]: 'film' }, report: 'media.f18.' + ext }, [video({ baseName: 'فيديو 100%' })]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'done');
    expect(job().fileName).toBe('فيديو 100%.' + ext);
  });

  it.each(['media.fvideo+audio.fr.mp4', 'media.fhls.temp.mkv', 'media.fa+b+c.f1.webm', 'media.f43_x：y.f1.mp4'])(
    'trusts the reported file whatever its format ID looks like: %s', async name => {
      const { queue, job } = build({ files: { [name]: 'film' }, report: name }, [video()]);
      await queue.job(job().id, 'resume');
      await waitFor(() => job().state === 'done' || job().state === 'failed');
      expect(job()).toMatchObject({ state: 'done', fileName: 'Clip' + name.slice(name.lastIndexOf('.')) });
    });

  it('publishes a finished file after a crash without starting yt-dlp', async () => {
    const stored = left({ 'media.f18.mp4': 'film' });
    await markReady(privateFolder(stored), 'Clip', [{ from: 'media.f18.mp4', rest: '.mp4' }], never);
    const { queue, job } = build({ code: 1 }, [stored]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'done');
    expect(read('Clip.mp4')).toBe('film');
  });

  it('publishes a finished signed-in file after a restart that lost the sign-in', async () => {
    const stored = makeJob({ dir, state: 'paused', kind: 'file', quality: null, baseName: null, fileName: 'report.pdf', oneShotLogin: true });
    const folder = privateFolder(stored);
    mkdirSync(folder);
    writeFileSync(join(folder, 'payload.bin'), 'data');
    await markReady(folder, 'report', [{ from: 'payload.bin', rest: '.pdf' }], never);
    expect(isReady(stored)).toBe(true);
    const extrasFor = vi.fn(() => { throw new Error('no sign-in'); });
    const { queue, job } = build({ code: 1 }, [stored], extrasFor);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'done');
    expect(extrasFor).not.toHaveBeenCalled();
    expect(read('report.pdf')).toBe('data');
  });

  it('is done with a note when a subtitle cannot be saved after every retry', async () => {
    const { queue, store, job } = build({ files: { 'media.f18.mp4': 'film', 'media.f18.en.vtt': 'text' }, report: 'media.f18.mp4' }, [video({ attempts: 3 })]);
    const real = vi.mocked(linkSync).getMockImplementation()!;
    vi.mocked(linkSync).mockImplementation((from, to) => {
      if (String(to).endsWith('.vtt')) throw fault('EACCES');
      real(from, to);
    });
    try {
      const { id } = job();
      await queue.job(id, 'resume');
      // Resume starts the retries over, so each one is started by hand here.
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        await waitFor(() => job().attempts === attempt && job().state === 'queued');
        (queue as unknown as { waiting: Map<string, number>; commit(): void }).waiting.delete(id);
        (queue as unknown as { commit(): void }).commit();
      }
      await waitFor(() => job().state === 'done');
    } finally {
      vi.mocked(linkSync).mockImplementation(real);
    }
    expect(job()).toMatchObject({ fileName: 'Clip.mp4', reason: 'subtitles could not be saved' });
    expect(store.load().snapshot.jobs[0]).toMatchObject({ state: 'done', reason: 'subtitles could not be saved' });
    expect(list().filter(name => name.startsWith('Clip'))).toEqual(['Clip.mp4']);
  });

  it('marks a video that is published before its subtitles, also when the download is then cancelled', async () => {
    const mark = vi.fn();
    const { queue, job } = build({ files: { 'media.f18.mp4': 'film', 'media.f18.en.vtt': 'text' }, report: 'media.f18.mp4' }, [video()],
      undefined, undefined, undefined, mark);
    const real = vi.mocked(linkSync).getMockImplementation()!;
    vi.mocked(linkSync).mockImplementationOnce(real).mockImplementationOnce(() => { throw fault('EACCES'); });
    await queue.job(job().id, 'resume');
    await waitFor(() => job().attempts === 1);
    const { url } = job();
    expect((await queue.job(job().id, 'cancel')).ok).toBe(true);
    expect(mark.mock.calls).toEqual([[join(dir, 'Clip.mp4'), url]]);
    expect(read('Clip.mp4')).toBe('film');
  });

  it('keeps a list that loads when a long name gets a number', async () => {
    const baseName = 'n'.repeat(198);
    writeFileSync(join(dir, baseName + '.mp4'), 'someone else');
    const { queue, store, job } = build({ files: { 'media.f18.mp4': 'film' }, report: 'media.f18.mp4' }, [video({ baseName })]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'done');
    expect(store.load().snapshot.jobs[0]).toMatchObject({ state: 'done', baseName, fileName: baseName + ' (2).mp4' });
  });

  it('counts a reported file only inside the private folder', async () => {
    mkdirSync(join(dir, 'other'));
    const { queue, job } = build({ files: { 'media.f18.mp4': 'film' }, report: '..\\other\\media.f18.mp4' }, [video()]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'failed');
    expect(job()).toMatchObject({ reason: 'finished without a file' });
  });

  it.each(['pause', 'cancel'] as const)('keeps the download cut off when %s cannot end every process of yt-dlp', async verb => {
    const { queue, job } = build({ files: { 'media.f18.mp4.part': 'part' }, hold: true }, [video()], undefined,
      child => { child.kill(); return Promise.resolve(false); });
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'downloading');
    expect(await queue.job(job().id, verb)).toMatchObject({ ok: false, code: 'cutOff' });
    expect(job()).toMatchObject({ state: 'paused', interrupted: true });
    expect(readdirSync(privateFolder(job()))).toEqual(['media.f18.mp4.part']);
    expect(await queue.job(job().id, 'resume')).toMatchObject({ ok: false, code: 'cutOff' });
    queue.confirmStraysGone();
    expect((await queue.job(job().id, 'cancel')).ok).toBe(true);
    expect(list().filter(name => name.startsWith('Clip'))).toEqual([]);
  });

  it('pauses as usual when taskkill failed but no process is left', async () => {
    const asked: string[] = [];
    const { queue, job } = build({ files: { 'media.f18.mp4.part': 'part' }, hold: true }, [video()], undefined,
      child => { child.kill(); return Promise.resolve(false); }, async (folder?: string) => { asked.push(folder!); return false; });
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'downloading');
    expect((await queue.job(job().id, 'pause')).ok).toBe(true);
    expect(job()).toMatchObject({ state: 'paused', interrupted: false });
    expect(asked).toEqual([privateFolder(job())]);
  });

  it('a second stop waits for the answer about processes that are left', async () => {
    let answer!: (used: boolean) => void;
    build({ files: {}, hold: true }, [video()], undefined, child => { child.kill(); return Promise.resolve(false); },
      () => new Promise<boolean>(resolve => { answer = resolve; }));
    const job = video();
    engines[0]!.start(job, { settings: makeSettings(), rateLimitBytes: null, extras: null });
    const first = engines[0]!.stop(job.id);
    await waitFor(() => answer !== undefined);
    const second = engines[0]!.stop(job.id);
    answer(true);
    await expect(first).rejects.toBeInstanceOf(WriterMayRemain);
    await expect(second).rejects.toBeInstanceOf(WriterMayRemain);
    await expect(engines[0]!.stop(job.id)).resolves.toBeUndefined();
  });

  it('tells a stop that left a process apart from one that failed', async () => {
    build({ files: {}, hold: true }, [video()], undefined, () => Promise.reject(new Error('no taskkill')));
    const job = video();
    engines[0]!.start(job, { settings: makeSettings(), rateLimitBytes: null, extras: null });
    const stopped = engines[0]!.stop(job.id);
    const child = (engines[0]! as unknown as { running: Map<string, { child: { kill(): void } }> }).running.get(job.id)!.child;
    child.kill();
    await expect(stopped).rejects.toBeInstanceOf(WriterMayRemain);
  });

  it('keeps a video that finishes while Quit waits', async () => {
    const first = build({ files: { 'media.f18.mp4': 'film' }, report: 'media.f18.mp4' }, [video()]);
    // The kill comes too late: the process ends by itself with a complete file.
    vi.spyOn(engines[0]! as unknown as { killChild(): void }, 'killChild').mockImplementation(() => undefined);
    await first.queue.job(first.job().id, 'resume');
    await first.queue.shutdown();
    expect(build({}).job()).toMatchObject({ state: 'done', interrupted: false, fileName: 'Clip.mp4' });
  });

  it('keeps unfinished data after a pause and deletes it on Cancel', async () => {
    const { queue, job } = build({ files: { 'media.f18.mp4.part': 'part' }, hold: true }, [video()]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'downloading');
    const folder = privateFolder(job());
    expect((await queue.job(job().id, 'pause')).ok).toBe(true);
    expect(readdirSync(folder)).toEqual(['media.f18.mp4.part']);
    expect((await queue.job(job().id, 'cancel')).ok).toBe(true);
    expect(readdirSync(dir).filter(name => name.startsWith('.fetchly-'))).toEqual([]);
  });

  it('downloads a signed-in file under a private name and publishes it under its own', async () => {
    const job = makeJob({ dir, state: 'paused', kind: 'file', quality: null, baseName: null, fileName: 'report 50%.pdf', oneShotLogin: true });
    const made = build({ files: { 'payload.bin': 'data' } }, [job]);
    await made.queue.job(job.id, 'resume');
    await waitFor(() => made.job().state === 'done');
    expect(made.job()).toMatchObject({ fileName: 'report 50%.pdf', bytesTotal: 4 });
    expect(read('report 50%.pdf')).toBe('data');
  });
});

describe('downloads that Beta 1 left unfinished', () => {
  const old = (over: Partial<Job>) => makeJob({ dir, state: 'paused', bytesDone: 5, ...over });
  const direct: Partial<Job> = { kind: 'file', quality: null, baseName: null, fileName: 'x.zip' };

  it('are found by their old partial files, which stay untouched', async () => {
    const files = ['x.zip', 'x.zip.aria2', 'Clip.f137.mp4.part', 'Song.webm.part', 'Done.mp4'];
    for (const name of files) writeFileSync(join(dir, name), 'old');
    const jobs = [
      old(direct), old({ baseName: 'Clip', bytesDone: 0, interrupted: true }), old({ baseName: 'Song' }), old({ baseName: 'Done' }),
      old({ ...direct, state: 'done' }), old({ ...direct, bytesDone: 0 }), old({ ...direct, dir: join(dir, 'gone') }),
    ];
    expect(await oldPartials(jobs)).toEqual([join(dir, 'x.zip'), join(dir, 'Clip.f137.mp4.part'), join(dir, 'Song.webm.part')]);
    expect(list()).toEqual([...files].sort());
  });

  it('are not reported once this version has started them', async () => {
    writeFileSync(join(dir, 'x.zip.aria2'), 'old');
    const job = old(direct);
    mkdirSync(privateFolder(job));
    expect(await oldPartials([job])).toEqual([]);
  });

  it('start from zero in a private folder and keep the old files', async () => {
    for (const name of ['x.zip', 'x.zip.aria2']) writeFileSync(join(dir, name), 'old');
    const rpc = new FakeAria2();
    rpc.added = () => writeFileSync(join((rpc.calls.at(-1)!.params[1] as { dir: string }).dir, 'p'), 'new');
    rpc.script(complete(3));
    const { queue, job } = run(() => ({ file: new FileEngine(rpc, { pollMs: 5 }) }), [old(direct)]);
    await queue.job(job().id, 'resume');
    await waitFor(() => job().state === 'done');
    expect([read('x.zip'), read('x.zip.aria2'), read('x (2).zip')]).toEqual(['old', 'old', 'new']);
  });
});
