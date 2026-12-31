import { describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageRecovery } from '../src/main/stageRecovery';
import { testScratch } from './testScratch';

vi.mock('node:fs', { spy: true });

function setup(reserved: (path: string) => boolean = () => false) {
  const base = testScratch('recovery');
  const data = join(base, 'data');
  const dir = join(base, '.fetchly-0123456789abcdef');
  mkdirSync(dir);
  const file = join(dir, 'payload.part');
  writeFileSync(file, 'first');
  const identity = () => ({ dir, directory: lstatSync(dir, { bigint: true }), payload: lstatSync(file, { bigint: true }) });
  const stage = identity();
  const open = () => stageRecovery(data, () => undefined, reserved);
  const book = open();
  book.ready(true);
  book.change('id', stage, 'started', 'movie.mp4');
  return { base, dir, data, file, stage, book, open, identity };
}

describe('staged transfer recovery', () => {
  it('persists before transfer and waits for the previous process check after restart', async () => {
    const { file, open, book } = setup();
    expect(book.status()).toBeUndefined();
    const next = open();
    next.ready(false);
    const prompt = vi.fn(async () => 'discard' as const);
    await next.review(prompt);
    expect(prompt).not.toHaveBeenCalled();
    expect(existsSync(file)).toBe(true);
    next.ready(true);
    expect(next.status()).toBe('available');
    await next.review(prompt);
    expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ file, complete: false }));
    expect(existsSync(file)).toBe(false);
    expect(open().status()).toBeUndefined();
  });

  it('will not accumulate ambiguous copies for the same job', async () => {
    const { book, stage, base, file } = setup();
    book.change('id', stage, 'recover');
    expect(() => book.change('id', { ...stage, dir: join(base, '.fetchly-abcdefghijklmnop') }, 'started', 'movie.mp4')).toThrow('review saved files');
    await book.review(async () => 'later');
    expect(readFileSync(file, 'utf8')).toBe('first');
    expect(book.status()).toBe('available');
  });

  it('keeps a completed transfer across restart and saves under a different name without replacing the original', async () => {
    const { base, book, stage, open, dir } = setup();
    writeFileSync(join(base, 'movie.mp4'), 'second');
    book.change('id', stage, 'complete');
    const next = open();
    next.ready(true);
    let saved = '';
    await next.review(async entry => { expect(entry.complete).toBe(true); saved = entry.target; return 'save'; });
    expect(readFileSync(saved, 'utf8')).toBe('first');
    expect(readFileSync(join(base, 'movie.mp4'), 'utf8')).toBe('second');
    expect(existsSync(dir)).toBe(false);
    expect(next.status()).toBeUndefined();
  });

  it('preserves a target created during the dialog', async () => {
    const { file, book, stage } = setup();
    book.change('id', stage, 'complete');
    let target = '';
    await expect(book.review(async entry => { target = entry.target; writeFileSync(target, 'other'); return 'save'; })).rejects.toThrow();
    expect(readFileSync(target, 'utf8')).toBe('other');
    expect(readFileSync(file, 'utf8')).toBe('first');
  });

  it.each(['discard', 'save'] as const)('rechecks identity after consent to %s', async action => {
    const { file, stage, book } = setup();
    book.change('id', stage, 'recover');
    await expect(book.review(async () => {
      renameSync(file, file + '.old');
      writeFileSync(file, 'replacement');
      return action;
    })).rejects.toThrow();
    expect(readFileSync(file, 'utf8')).toBe('replacement');
  });

  it('does not release data for a different identity and never sweeps lookalike directories', async () => {
    const { file, stage, book, base } = setup();
    const unrelated = join(base, '.fetchly-zyxwvutsrqponmlk');
    mkdirSync(unrelated);
    writeFileSync(join(unrelated, 'payload.part'), 'user');
    book.change('id', stage, 'recover');
    book.change('someone-else', stage, 'released');
    expect(book.status()).toBe('available');
    await book.review(async () => 'discard');
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(join(unrelated, 'payload.part'), 'utf8')).toBe('user');
  });

  it('leaves a control file of unproven origin intact on discard', async () => {
    const { file, open } = setup();
    writeFileSync(file + '.aria2', 'other');
    const next = open();
    next.ready(true);
    await next.review(async () => 'discard');
    expect(readFileSync(file + '.aria2', 'utf8')).toBe('other');
    expect(existsSync(file)).toBe(false);
  });

  it('honours reservations for paused media before saving and rechecks after consent', async () => {
    const { book, stage, file } = setup(path => path.endsWith('movie (recovered).mp4') || blocked);
    let blocked = false;
    book.change('id', stage, 'complete');
    let proposed = '';
    await expect(book.review(async entry => {
      proposed = entry.target;
      blocked = true;
      return 'save';
    })).rejects.toThrow();
    expect(proposed).toMatch(/movie \(recovered\) \(2\)\.mp4$/u);
    expect(existsSync(proposed)).toBe(false);
    expect(existsSync(file)).toBe(true);
  });

  it('can defer one item and keep a later partial under its own name', async () => {
    const { book, stage, base, file } = setup();
    book.change('id', stage, 'recover');
    const dir = join(base, '.fetchly-aaaaaaaaaaaaaaaa');
    mkdirSync(dir);
    const part = join(dir, 'payload.part');
    writeFileSync(part, 'partial');
    book.change('b', { dir, directory: lstatSync(dir, { bigint: true }), payload: lstatSync(part, { bigint: true }) }, 'started', 'b.zip');
    const next = stageRecovery(join(base, 'data'), () => undefined);
    next.ready(true);
    let saved = '';
    await next.review(async entry => {
      if (entry.file === file) return 'later';
      saved = entry.target;
      return 'save';
    });
    expect(saved.endsWith('.part')).toBe(true);
    expect(readFileSync(saved, 'utf8')).toBe('partial');
    expect(existsSync(file)).toBe(true);
    await next.review(async () => 'discard', 'b');
    expect(existsSync(file)).toBe(true);
  });

  it('marks a saved file even if cleanup fails and never offers to save it twice', async () => {
    const { book, file, stage, open } = setup();
    book.change('id', stage, 'complete');
    let saved = '';
    const locked = vi.spyOn(fs, 'unlinkSync').mockImplementationOnce(() => { throw Error('busy'); });
    try {
      await expect(book.review(async entry => { saved = entry.target; return 'save'; })).rejects.toThrow();
    } finally { locked.mockRestore(); }
    expect(readFileSync(saved, 'utf8')).toBe('first');
    if (process.platform === 'win32') expect(readFileSync(saved + ':Zone.Identifier', 'utf8')).toContain('ZoneId=3');
    const next = open();
    next.ready(true);
    const prompt = vi.fn(async () => 'save' as const);
    await next.review(prompt);
    expect(prompt).not.toHaveBeenCalled();
    expect(existsSync(file)).toBe(false);
    expect(next.status()).toBeUndefined();
  });

  it('reviews an interrupted cleanup as partial if the saved name was moved', async () => {
    const { book, file, stage, open } = setup();
    book.change('id', stage, 'recover');
    let saved = '';
    const locked = vi.spyOn(fs, 'unlinkSync').mockImplementationOnce(() => { throw Error('busy'); });
    try {
      await expect(book.review(async entry => { saved = entry.target; return 'save'; })).rejects.toThrow();
    } finally { locked.mockRestore(); }
    renameSync(saved, saved + '.moved');
    const next = open();
    next.ready(true);
    const prompt = vi.fn(async () => 'discard' as const);
    await next.review(prompt);
    expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ complete: false, file, target: expect.stringMatching(/\.part$/u) }));
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(saved + '.moved', 'utf8')).toBe('first');
    expect(next.status()).toBeUndefined();
  });

  it('releases only the private alias when normal publication finished before a crash', async () => {
    const { base, file, open } = setup();
    const target = join(base, 'movie.mp4');
    fs.linkSync(file, target);
    const next = open();
    next.ready(true);
    const prompt = vi.fn(async () => 'discard' as const);
    await next.review(prompt);
    expect(prompt).not.toHaveBeenCalled();
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(target, 'utf8')).toBe('first');
  });

  it('reviews a kept file whose last record could not be written, without a restart', async () => {
    const { book, stage, file, data } = setup();
    const locked = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw Error('busy'); });
    try {
      expect(() => book.change('id', stage, 'complete')).toThrow();
    } finally { locked.mockRestore(); }
    expect(book.status()).toBe('available');
    const prompt = vi.fn(async () => 'discard' as const);
    await book.review(prompt);
    expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ complete: true, file }));
    expect(existsSync(file)).toBe(false);
    expect(book.status()).toBeUndefined();
    expect(JSON.parse(readFileSync(join(data, 'stages.json'), 'utf8'))).toEqual({ version: 1, items: [] });
  });

  it('refuses a new stage while the journal cannot be written, then recovers without a restart', () => {
    const { base, book, stage, open } = setup();
    const dir = join(base, '.fetchly-abcdefghijklmnop');
    mkdirSync(dir);
    writeFileSync(join(dir, 'payload.part'), 'next');
    const next = { dir, directory: lstatSync(dir, { bigint: true }), payload: lstatSync(join(dir, 'payload.part'), { bigint: true }) };
    const locked = vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw Error('busy'); });
    try {
      expect(() => book.change('next', next, 'started', 'other.mp4')).toThrow();
      expect(book.status()).toBeUndefined();
      expect(() => book.change('id', stage, 'complete')).toThrow();
    } finally { locked.mockRestore(); }
    book.change('next', next, 'started', 'other.mp4');
    expect(book.status()).toBe('available');
    const items = (JSON.parse(readFileSync(join(base, 'data', 'stages.json'), 'utf8')) as { items: { id: string; bytes: string | null }[] }).items;
    // The completion recorded during the failure is written with the next change.
    expect(items.map(({ id, bytes }) => [id, bytes])).toEqual([['id', '5'], ['next', null]]);
    const after = open();
    after.ready(true);
    expect(after.status()).toBe('available');
  });

  it('offers a kept file as a partial when the app restarts before its completion is saved', async () => {
    const { book, stage, open } = setup();
    const locked = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw Error('busy'); });
    try {
      expect(() => book.change('id', stage, 'complete')).toThrow();
    } finally { locked.mockRestore(); }
    const next = open();
    next.ready(true);
    const prompt = vi.fn(async () => 'later' as const);
    await next.review(prompt);
    expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ complete: false }));
  });

  it('tells the window when the first attempt makes recovery unavailable', () => {
    const { data, stage } = setup();
    writeFileSync(join(data, 'stages.json'), JSON.stringify({ version: 1, items: [] }));
    const seen: unknown[] = [];
    const book = stageRecovery(data, () => seen.push(book.status()));
    book.ready(false);
    expect(book.status()).toBeUndefined();
    book.change('id', stage, 'started', 'movie.mp4');
    expect(seen).toEqual(['unavailable']);
  });

  it('keeps a saved attempt when the window cannot be told', async () => {
    const { data, file, stage } = setup();
    writeFileSync(join(data, 'stages.json'), JSON.stringify({ version: 1, items: [] }));
    const book = stageRecovery(data, () => { throw new Error('window gone'); });
    book.ready(false);
    book.change('id', stage, 'started', 'movie.mp4');
    book.change('id', stage, 'recover');
    book.ready(true);
    expect(book.status()).toBe('available');
    await book.review(async () => 'discard');
    expect(existsSync(file)).toBe(false);
    book.ready(true);
    expect(book.status()).toBeUndefined();
  });

  it('leaves malformed journals and payloads untouched', async () => {
    const { data, file, open, stage } = setup();
    const path = join(data, 'stages.json');
    writeFileSync(path, '{"version":2}');
    const next = open();
    next.ready(true);
    expect(next.status()).toBe('unavailable');
    expect(() => next.change('new', stage, 'started', 'movie.mp4')).toThrow();
    expect(readFileSync(path, 'utf8')).toBe('{"version":2}');
    expect(existsSync(file)).toBe(true);
  });
});
