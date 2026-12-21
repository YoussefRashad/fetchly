import { describe, expect, it } from 'vitest';
import { makeJob } from '../helpers';
import { deleteTarget, stillDeletable } from '../../src/renderer/src/model/deleteFile';

const done = makeJob({ id: 'first', state: 'done', dir: 'D:\\أغاني', fileName: 'Track (2).mp3' });

describe('Delete from disk', () => {
  it('keeps the original name and folder as separate strings without injected bidi markers', () => {
    expect(deleteTarget(done)).toEqual({ id: 'first', fileName: 'Track (2).mp3', dir: 'D:\\أغاني' });
  });

  it('cannot request file deletion without a finished file', () => {
    expect(deleteTarget({ ...done, fileName: null })).toBeNull();
    expect(deleteTarget({ ...done, state: 'downloading' })).toBeNull();
  });

  it('ignores unrelated updates but rejects lost, moved or renamed files', () => {
    const target = deleteTarget(done)!;
    expect(stillDeletable(target, [{ ...done, speed: 1 }])).toBe(true);
    expect(stillDeletable(target, [])).toBe(false);
    for (const changed of [{ id: 'second' }, { dir: 'D:\\Elsewhere' }, { fileName: 'Track.mp3' }, { fileName: null }]) {
      expect(stillDeletable(target, [{ ...done, ...changed }])).toBe(false);
    }
    expect(stillDeletable(target, [{ ...done, state: 'paused' }])).toBe(false);
  });
});
