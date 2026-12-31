import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { moveStagedFile, supportsStageMove } from '../../src/main/engines/stagePublish';
import { CONTROL, MEDIA, PAYLOAD, PLAIN } from '../../src/main/privateFolder';
import { STAGED_FILE } from '../../src/main/engines/file';
import { systemTool } from '../../src/main/systemTool';
import { testScratch } from '../testScratch';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));
afterEach(() => { vi.mocked(spawn).mockReset(); vi.unstubAllEnvs(); });

function fixture(leaf = 'payload.part') {
  const dir = testScratch('stage-move');
  const stage = join(dir, '.fetchly-' + 'A_c-932d'.repeat(2));
  mkdirSync(stage);
  const source = join(stage, leaf);
  const target = join(dir, "تجربة ' & $x% [a].mp4");
  writeFileSync(source, 'whole');
  return { source, target };
}

function helper(run: (command: string) => number, ready = true) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
  let command = '';
  child.stdin.on('data', (chunk) => { command += chunk; });
  child.stdin.on('end', () => child.emit('close', run(command)));
  vi.mocked(spawn).mockReturnValueOnce(child as unknown as ChildProcessWithoutNullStreams);
  queueMicrotask(() => {
    if (ready) child.stdout.write('R');
    else child.emit('close', null, 'SIGTERM');
  });
}

describe('non-link publication', () => {
  it('only allows known link capability failures with a usable system helper', () => {
    for (const code of ['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EINVAL', 'ENOSYS']) expect(supportsStageMove({ code })).toBe(true);
    for (const code of ['EEXIST', 'EXDEV', 'EIO', 'EBUSY', 'ENOENT', 'EACCES', undefined]) expect(supportsStageMove({ code })).toBe(false);
    expect(supportsStageMove(null)).toBe(false);
    vi.stubEnv('SystemRoot', undefined);
    expect(supportsStageMove({ code: 'ENOTSUP' })).toBe(false);
  });

  it('keeps both paths out of the command; only allows the move after a second ownership check', async () => {
    const { source, target } = fixture();
    const verify = vi.fn(() => true);
    helper(command => {
      expect(command.trim()).toBe('GO');
      expect(verify).toHaveBeenCalled();
      renameSync(source, target); // Simulated, successful no-clobber move in an empty scratch directory.
      return 0;
    });
    await moveStagedFile(source, target, verify);
    const [exe, args, options] = vi.mocked(spawn).mock.calls[0]!;
    expect(exe).toBe(systemTool('powershell.exe'));
    expect(args).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', expect.any(String)]);
    expect(args?.at(-1)).toContain('[IO.File]::Move(');
    for (const path of [source, target]) expect(args?.join(' ')).not.toContain(path);
    expect(options).toMatchObject({ shell: false, windowsHide: true, timeout: 5000,
      env: { FETCHLY_SOURCE: source, FETCHLY_TARGET: target } });
    expect(readFileSync(target, 'utf8')).toBe('whole');
  });

  // The real check of names: the specs of the private folder replace this module.
  it.each([PAYLOAD, PLAIN, MEDIA + '.f137+140.mp4', MEDIA + '.f18.en.vtt', STAGED_FILE])('moves every private file that can be published: %s', async leaf => {
    const { source, target } = fixture(leaf);
    helper(() => { renameSync(source, target); return 0; });
    await moveStagedFile(source, target, () => true);
    expect(readFileSync(target, 'utf8')).toBe('whole');
  });

  it.each([CONTROL, 'ready.json', 'notes.txt'])('moves nothing else: %s', async leaf => {
    const { source, target } = fixture(leaf);
    await expect(moveStagedFile(source, target, () => true)).rejects.toThrow('Could not confirm file move');
    expect(spawn).not.toHaveBeenCalled();
  });

  it.each(['payload', 'sidecar', 'identity', 'throws'])('refuses authorization after a late %s change', async reason => {
    const { source, target } = fixture();
    const file = reason === 'sidecar' ? target + '.aria2' : target;
    let sent = '';
    helper(command => { sent = command; return 1; });
    const move = moveStagedFile(source, target, () => {
      if (reason === 'throws') throw Error('changed');
      return reason !== 'identity';
    });
    if (reason === 'payload' || reason === 'sidecar') writeFileSync(file, 'unrelated');
    await expect(move).rejects.toThrow();
    expect(sent.trim()).not.toBe('GO');
    expect(readFileSync(source, 'utf8')).toBe('whole');
    if (existsSync(file)) expect(readFileSync(file, 'utf8')).toBe('unrelated');
  });

  it.each([0, 1, 17, null])('never assumes publication from exit status alone (%s)', async code => {
    const { source, target } = fixture();
    helper(() => code ?? 1, code !== null);
    const pending = moveStagedFile(source, target, () => true);
    if (code === 17) await expect(pending).rejects.toMatchObject({ code: 'EEXIST' });
    else await expect(pending).rejects.toThrow();
    expect(readFileSync(source, 'utf8')).toBe('whole');
    expect(existsSync(target)).toBe(false);
  });

  it('does not move a replacement with the same length after the helper starts', async () => {
    const { source, target } = fixture();
    const verify = vi.fn(() => true);
    let sent = '';
    helper(command => { sent = command; return 1; });
    const pending = moveStagedFile(source, target, verify);
    renameSync(source, source + '.old');
    writeFileSync(source, 'other');
    await expect(pending).rejects.toThrow();
    expect(sent.trim()).not.toBe('GO');
    expect(verify).not.toHaveBeenCalled();
    expect(readFileSync(source, 'utf8')).toBe('other');
    expect(readFileSync(source + '.old', 'utf8')).toBe('whole');
  });

  it('rejects a same-length edit before authorizing a move', async () => {
    const { source, target } = fixture();
    let sent = '';
    helper(command => { sent = command; return 1; });
    const pending = moveStagedFile(source, target, () => true);
    writeFileSync(source, 'other');
    utimesSync(source, 1_700_000_000, 1_700_000_000);
    await expect(pending).rejects.toThrow();
    expect(sent.trim()).not.toBe('GO');
    expect(readFileSync(source, 'utf8')).toBe('other');
    expect(existsSync(target)).toBe(false);
  });

  it('rejects a same-length edit after a move without deleting the destination', async () => {
    const { source, target } = fixture();
    helper(() => {
      renameSync(source, target);
      writeFileSync(target, 'other');
      utimesSync(target, 1_700_000_000, 1_700_000_000);
      return 0;
    });
    await expect(moveStagedFile(source, target, () => true)).rejects.toThrow();
    expect(readFileSync(target, 'utf8')).toBe('other');
  });

  it('preserves both files when a destination wins after the last check', async () => {
    const { source, target } = fixture();
    let sent = '';
    helper(command => {
      sent = command;
      writeFileSync(target, 'won');
      return 17;
    });
    await expect(moveStagedFile(source, target, () => true)).rejects.toMatchObject({ code: 'EEXIST' });
    expect(sent.trim()).toBe('GO');
    expect(readFileSync(target, 'utf8')).toBe('won');
    expect(readFileSync(source, 'utf8')).toBe('whole');
  });

  it('refuses to report completion when the destination changes before the helper closes', async () => {
    const { source, target } = fixture();
    helper(() => {
      renameSync(source, target);
      writeFileSync(target, 'changed');
      return 0;
    });
    await expect(moveStagedFile(source, target, () => true)).rejects.toThrow();
    expect(readFileSync(target, 'utf8')).toBe('changed');
  });

  it('refuses paths outside this attempt and missing tools', async () => {
    const { source, target } = fixture();
    for (const dest of ['relative', target + ':data', join(target, 'child'), join(target, '..', '..', 'other')]) {
      await expect(moveStagedFile(source, dest, () => true)).rejects.toThrow();
    }
    vi.stubEnv('SystemRoot', undefined);
    await expect(moveStagedFile(source, target, () => true)).rejects.toThrow();
    expect(spawn).not.toHaveBeenCalled();
  });
});
