import { describe, expect, it } from 'vitest';
import { choiceReady, editFolder, initialFolder, receiveFolder, resetFolder } from '../../src/renderer/src/model/folderChoice';

const preview = { dir: 'D:\\Suggested', ruleIndex: null, matched: null, child: 'Series' };

describe('a folder choice belongs to a single Add sheet', () => {
  it.each(['D:\\100%', 'C:\\cost$3\\ملفات', 'D:\\%TEMP%', 'D:\\$HOME\\$$%'])('keeps %s literal for suggestions, typed paths and Browse', dir => {
    const suggested = receiveFolder(initialFolder(), { ...preview, dir });
    expect(choiceReady(suggested, false)).toBe(true);
    expect(choiceReady(suggested, true)).toBe(false);
    expect(choiceReady(editFolder(suggested, dir), false)).toBe(true);
    const picked = editFolder(suggested, dir, true);
    expect(picked.dir).toBe(dir);
    expect(choiceReady(picked, true)).toBe(true);
    expect(resetFolder(picked).dir).toBe(dir);
  });

  it.each(['D:\\${', 'D:\\${TEMP}\\ملفات', 'D:\\100%\\$$${var}'])('blocks confirmation until the destination %s is corrected', dir => {
    const suggested = receiveFolder(initialFolder(), { ...preview, dir });
    expect(choiceReady(suggested, false)).toBe(false);
    expect(choiceReady(editFolder(suggested, dir, true), true)).toBe(false);
    expect(choiceReady(editFolder(suggested, 'D:\\أعمال', true), true)).toBe(true);
  });

  it('a late preview never undoes typing or counts as confirmation', () => {
    const pending = editFolder(initialFolder(), 'D:\\Typed');
    expect(choiceReady(pending, false)).toBe(false);
    const loaded = receiveFolder(pending, preview);
    expect(loaded).toMatchObject({ dir: 'D:\\Typed', mode: 'manual', confirmed: false, preview });
    expect(choiceReady(loaded, true)).toBe(false);
    expect(choiceReady(loaded, false)).toBe(true);
    expect(resetFolder(loaded)).toMatchObject({ dir: preview.dir, mode: 'suggested', confirmed: false });
  });

  it('Browse counts even if identical, cancel has no effect, editing revokes confirmation', () => {
    const suggested = receiveFolder(initialFolder(), preview);
    const picked = editFolder(suggested, preview.dir, true);
    expect(picked.mode).toBe('manual');
    expect(choiceReady(picked, true)).toBe(true);
    expect(editFolder(picked, null, true)).toBe(picked);
    expect(choiceReady(editFolder(picked, preview.dir), true)).toBe(false);
    expect(choiceReady(editFolder(picked, '  ', true), false)).toBe(false);
    expect(choiceReady(resetFolder(picked), true)).toBe(false);
  });

  it('a retried suggestion is never converted into permission to create a missing rule target', () => {
    const retry = initialFolder({ dir: 'D:\\Prior', mode: 'suggested' });
    const changed = receiveFolder(retry, preview);
    expect(changed.dir).toBe('D:\\Prior');
    expect(choiceReady(changed, false)).toBe(false);
    expect(resetFolder(changed)).toMatchObject({ dir: preview.dir, mode: 'suggested' });
    expect(receiveFolder(retry, { ...preview, dir: retry.dir }).mode).toBe('suggested');
    expect(choiceReady(editFolder(changed, retry.dir, true), true)).toBe(true);
  });

  it('an explicit retry preserves the displayed path but a fresh row never inherits it', () => {
    expect(receiveFolder(initialFolder({ dir: 'D:\\Prior', mode: 'manual' }), preview)).toMatchObject({ mode: 'manual', dir: 'D:\\Prior', confirmed: false });
    expect(receiveFolder(initialFolder(), preview)).toMatchObject({ mode: 'suggested', dir: preview.dir, confirmed: false });
  });
});
