import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { testScratch } from './testScratch';

let sibling: string;
const owned: string[] = [];

beforeAll(() => {
  sibling = mkdtempSync(join(tmpdir(), 'fetchly-media-'));
  writeFileSync(join(sibling, 'preserve.txt'), 'another run');
});

afterAll(() => {
  try {
    expect(readFileSync(join(sibling, 'preserve.txt'), 'utf8')).toBe('another run');
    for (const dir of owned) expect(existsSync(dir)).toBe(false);
  } finally {
    rmSync(sibling, { recursive: true, force: true });
  }
});

it('cleans multiple roots without following junctions or sweeping matching siblings', () => {
  const first = testScratch('media');
  const second = testScratch('media');
  owned.push(first, second);
  expect(first).not.toBe(second);
  symlinkSync(sibling, join(first, 'alias'), 'junction');
  mkdirSync(join(second, 'nested'));
  writeFileSync(join(second, 'nested', 'probe-output.bin'), 'fixture');
});

it('tolerates an earlier explicit teardown', () => {
  const dir = testScratch('ipc');
  owned.push(dir);
  rmSync(dir, { recursive: true });
});

it('rejects path components in the label', () => {
  expect(() => testScratch('../other')).toThrow('Invalid scratch label');
  expect(() => testScratch('')).toThrow('Invalid scratch label');
});

for (const value of ['a', 'b']) {
  it.concurrent('owns a private root in concurrent test ' + value, async ({ onTestFinished }) => {
    const dir = testScratch('concurrent', onTestFinished);
    owned.push(dir);
    writeFileSync(join(dir, 'value'), value);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(readFileSync(join(dir, 'value'), 'utf8')).toBe(value);
  });
}

it.fails('removes scratch even when a test fails', () => {
  const dir = testScratch('queue');
  owned.push(dir);
  writeFileSync(join(dir, 'partial'), 'fixture');
  throw new Error('intentional failure');
});

it('leaves a different directory that has taken the same path alone', ({ onTestFinished }) => {
  onTestFinished(() => {
    try {
      expect(readFileSync(join(dir, 'other.txt'), 'utf8')).toBe('different owner');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  const dir = testScratch('ipc');
  renameSync(dir, join(sibling, 'original'));
  mkdirSync(dir);
  writeFileSync(join(dir, 'other.txt'), 'different owner');
});
