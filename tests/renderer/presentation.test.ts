import { describe, expect, it } from 'vitest';
import { makeJob } from '../helpers';
import { groupSummary, allowedVerbs, rowStatus } from '../../src/renderer/src/format';
import { defaults, effectiveReduced, splitName } from '../../src/renderer/src/model/presentation';
import { flashStep, FLASH_IDLE } from '../../src/renderer/src/model/flash';
import { laneView } from '../../src/renderer/src/model/laneView';
import { laneModel } from '../../src/renderer/src/model/lanes';
import { EN } from '../../src/renderer/src/strings';
import { AR } from '../../src/renderer/src/strings.ar';

describe('Pulse session', () => {
  it('starts in Pulse and never overrides OS reduction', () => {
    expect(defaults).toEqual({ view: 'pulse', motion: true, sound: false });
    expect(effectiveReduced(true, true)).toBe(true);
    expect(effectiveReduced(false, false)).toBe(true);
    expect(effectiveReduced(true, false)).toBe(false);
  });
  it('does not round up to a completed playlist', () => {
    const jobs = Array.from({ length: 199 }, () => makeJob({ state: 'done' }));
    expect(groupSummary([...jobs, makeJob({ state: 'paused' })]).percent).toBe(99);
    expect(groupSummary([...jobs, makeJob({ state: 'done' })]).percent).toBe(100);
    expect(groupSummary([makeJob({ state: 'skipped' })]).percent).toBe(0);
  });
  it('exposes the extension separately without breaking a filename', () => {
    expect(splitName('دليل.2026 (2).zip')).toEqual(['دليل.2026 (2)', '.zip']);
    expect(splitName('Book.appref-ms')).toEqual(['Book', '.appref-ms']);
    expect(splitName('Book.abcdefghijklmnop')).toEqual(['Book', '.abcdefghijklmnop']);
    expect(splitName('.notes')).toEqual(['.notes', '']);
    expect(splitName('Week 1')).toEqual(['Week 1', '']);
  });
  it('does not offer file deletion for a missing name', () => {
    expect(allowedVerbs(makeJob({ state: 'done', fileName: null }))).toEqual(['remove']);
  });
  it.each([EN, AR])('disambiguates folders and allocated names', dict => {
    const text = dict.confirmCancel('Report (2).pdf', 'D:\\Examples');
    expect(text).toContain('\u2068D:\\Examples\u2069');
    expect(text).toContain('\u2068Report (2).pdf\u2069');
    expect(text).not.toEqual(dict.confirmCancel('Report (2).pdf', 'D:\\Other'));
    expect(dict.deleteFile.title).not.toMatch(/[\u2066-\u2069]/u);
  });
  it('keeps warnings and shows a duplicate percentage only in a labelled bar', () => {
    const j = makeJob({ state: 'downloading', bytesDone: 56, bytesTotal: 100, resumable: false });
    expect(rowStatus(j, laneView(laneModel(j, undefined), j))).toEqual([EN.status.downloading, EN.status.cannotResume]);
    expect(rowStatus(j, { form: 'none', rows: [], motion: 'none' })).toEqual(['56%', EN.status.cannotResume]);
  });
  it('clears a held or playing flash on app motion off independently of the OS', () => {
    for (const hidden of [true, false]) {
      const state = flashStep(FLASH_IDLE, { type: 'state', prev: 'downloading', next: 'done', hidden, reduced: hidden, skipped: false }, 1);
      expect(state.phase).toBe(hidden ? 'held' : 'playing');
      const idle = flashStep(state, { type: 'motionOff' }, 2);
      expect(idle).toBe(FLASH_IDLE);
      expect(flashStep(idle, { type: 'visibility', hidden: false, reduced: false, skipped: false }, 3)).toBe(FLASH_IDLE);
    }
  });
});
