import { describe, expect, it } from 'vitest';
import { makeJob } from '../helpers';
import { groupSummary, allowedVerbs, rowStatus } from '../../src/renderer/src/format';
import { defaults, effectiveReduced, nameParts, splitName } from '../../src/renderer/src/model/presentation';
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
  it.each([
    ['الحلقة 12.mp4', 'الحلقة ', '12.mp4'],
    ['دليل PDF.pdf', 'دليل ', 'PDF.pdf'],
    ['ملخص 2026 (final) v2.mp4', 'ملخص ', '2026 (final) v2.mp4'],
    ['الحلقة (12).mp4', 'الحلقة ', '(12).mp4'],
    ['الجزء - 2.mp4', 'الجزء - ', '2.mp4'],
    // Nothing left-to-right before the extension: the dot stays with the name, where the browser puts it.
    ['\u{1EE00}.mp4', '\u{1EE00}.', 'mp4'],
    ['ملف \u{1EE00} 12.mp4', 'ملف \u{1EE00} ', '12.mp4'],
    ['\u{1EE00} \u{1EE01}.نص', '\u{1EE00} \u{1EE01}.نص', ''],
    ['دليل.pdf', 'دليل.', 'pdf'],
    ['الحلقة (عربي).mp4', 'الحلقة (عربي).', 'mp4'],
    ['שיר 3.mp3', 'שיר ', '3.mp3'],
    // The longest ending, one too long to keep whole, no extension, and an extension that is itself right-to-left.
    ['شرح ' + 'a'.repeat(20) + '.mp4', 'شرح ', 'a'.repeat(20) + '.mp4'],
    ['شرح ' + 'a'.repeat(21) + '.mp4', 'شرح ' + 'a'.repeat(21) + '.mp4', ''],
    ['الحلقة 12', 'الحلقة 12', ''],
    ['ملف.نص', 'ملف.نص', ''],
    // A left-to-right name is cut at its extension, as before.
    ['Lesson 12.mp4', 'Lesson 12', '.mp4'],
    ['Show الحلقة 12.mp4', 'Show الحلقة 12', '.mp4'],
    ['12.mp4', '12', '.mp4'],
  ])('cuts %s for a row', (name, start, ending) => {
    expect(nameParts(name)).toEqual([start, ending]);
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
