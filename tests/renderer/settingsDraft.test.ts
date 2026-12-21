import { describe, expect, it } from 'vitest';
import { makeSettings } from '../helpers';
import {
  canonicalRuleValue, clockText, matchesSettings, minuteOfDay, pendingEdits, rebaseSettings, windowIssue, windowSegments,
} from '../../src/renderer/src/model/settingsDraft';

const settings = makeSettings({
  folderRules: [
    { enabled: true, kind: 'host', value: 'xn--bcher-kva.example', dir: 'D:\\Books' },
    { enabled: false, kind: 'extension', value: 'zip', dir: 'D:\\Archives' },
  ],
  speedWindow: { startMinute: 540, endMinute: 1020, capKbps: 2048 },
  startWindow: { startMinute: 1320, endMinute: 360 },
});

describe('Settings recovery', () => {
  it('matches YouTube channel links to the saved ID without folding case or changing priority', () => {
    const id = 'UCaBCdEFgh1ijklmNOP-5_67';
    const rule = { ...settings.folderRules[0]!, kind: 'channel' as const, value: id };
    const input = { ...rule, value: 'https://www.youtube.com/channel/' + id };
    expect(canonicalRuleValue(input)).toBe(id);
    expect(canonicalRuleValue(rule)).toBe(id);
    const saved = { ...settings, folderRules: [rule, ...settings.folderRules] };
    expect(matchesSettings({ ...settings, folderRules: [input, ...settings.folderRules] }, saved)).toBe(true);
    expect(matchesSettings({ ...settings, folderRules: [...settings.folderRules, input] }, saved)).toBe(false);
    expect(matchesSettings({ ...saved, folderRules: [{ ...rule, value: id.toUpperCase() }, ...settings.folderRules] }, saved)).toBe(false);
  });

  it.each(['', '@creator', 'UCshort', 'https://example.com/channel/UCaBCdEFgh1ijklmNOP-5_67',
    'https://www.youtube.com/watch?v=abc', 'UCaBCdEFgh1ijklmNOP-5_67/'])('flags invalid YouTube channel %s', value => {
    expect(canonicalRuleValue({ kind: 'channel', value })).toBeNull();
  });

  it('keeps literal default and rule folders through an uncertain save and canonicalized readback', () => {
    const host = { ...settings.folderRules[0]!, dir: 'D:\\$Photos' };
    const zip = { ...settings.folderRules[1]!, dir: 'D:\\100%' };
    const request = { ...settings, downloadDir: 'D:\\%TEMP%', folderRules: [{ ...host, value: 'BÜCHER.example.' }, zip] };
    const edits = pendingEdits(settings, request);
    expect(rebaseSettings(settings, edits)).toEqual(request);
    const saved = { ...request, folderRules: [host, zip] };
    expect(matchesSettings(request, saved)).toBe(true);
    expect(matchesSettings(request, { ...saved, downloadDir: 'D:\\TEMP' })).toBe(false);
    expect(matchesSettings(request, { ...saved, folderRules: [host, { ...zip, dir: 'D:\\100' }] })).toBe(false);
  });

  it('compares IPC clones with canonical values but retains order, switches, paths and windows', () => {
    const request = structuredClone(settings);
    request.folderRules[0]!.value = 'BÜCHER.example.';
    request.folderRules[1]!.value = '.ZIP';
    expect(matchesSettings(request, settings)).toBe(true);
    const changed = structuredClone(settings);
    changed.folderRules.reverse();
    expect(matchesSettings(request, changed)).toBe(false);
    changed.folderRules.reverse();
    changed.folderRules[1]!.enabled = true;
    expect(matchesSettings(request, changed)).toBe(false);
    changed.folderRules[1]!.enabled = false;
    changed.folderRules[0]!.dir = 'D:\\Other';
    expect(matchesSettings(request, changed)).toBe(false);
    expect(matchesSettings(request, { ...settings, folderRules: [] })).toBe(false);
    expect(matchesSettings(request, { ...settings, speedWindow: null })).toBe(false);
    expect(matchesSettings(request, { ...settings, startWindow: null })).toBe(false);
    expect(matchesSettings(request, { ...settings, speedWindow: { ...settings.speedWindow!, capKbps: 512 } })).toBe(false);
    expect(matchesSettings(request, { ...settings, startWindow: { ...settings.startWindow!, endMinute: 0 } })).toBe(false);
  });

  it('keeps explicit clears while adopting incoming Dock speed and untouched fields', () => {
    const latest = { ...settings, speedLimitKbps: 512 };
    expect(rebaseSettings(latest, { startWindow: null, folderRules: [] })).toEqual({
      ...latest, startWindow: null, folderRules: [],
    });
    expect(rebaseSettings(latest, { speedLimitKbps: 0 })).toEqual(settings);
  });

  it('reopens a pending save without taking ownership of unchanged settings', () => {
    const pending = { ...structuredClone(settings), startWindow: null, maxConcurrent: 5 };
    const edits = pendingEdits(settings, pending);
    expect(edits).toEqual({ startWindow: null, maxConcurrent: 5 });
    const latest = { ...settings, speedLimitKbps: 512, folderRules: [] };
    expect(rebaseSettings(latest, edits)).toEqual({ ...latest, startWindow: null, maxConcurrent: 5 });
  });

  it('compares all quality variants by their stored properties', () => {
    const audio = makeSettings({ defaultQuality: { kind: 'audio', format: 'mp3' } });
    const video = makeSettings({ defaultQuality: { kind: 'max', height: 720 } });
    expect(matchesSettings(audio, structuredClone(audio))).toBe(true);
    expect(matchesSettings(audio, { ...audio, defaultQuality: { kind: 'audio', format: 'm4a' } })).toBe(false);
    expect(matchesSettings(audio, video)).toBe(false);
    expect(matchesSettings(video, structuredClone(video))).toBe(true);
    expect(matchesSettings(video, { ...video, defaultQuality: { kind: 'max', height: 1080 } })).toBe(false);
  });

  it.each(['localhost', '127.0.0.1', '*.example.com', 'bad..example', 'site.local', 'file.example:80',
    'file.example/', 'a@file.example', 'file.example..', 'file.example?key', 'a b.example'])('flags %s', value => {
    expect(canonicalRuleValue({ kind: 'host', value })).toBeNull();
  });
  it.each(['', '.', '..zip', 'tar.gz', 'foo-bar', 'x'.repeat(17)])('flags extension %s', value => {
    expect(canonicalRuleValue({ kind: 'extension', value })).toBeNull();
  });
});

describe('daily time controls', () => {
  it('keeps local times in Western digits and handles incomplete edits', () => {
    for (let minute = 0; minute < 1440; minute++) expect(minuteOfDay(clockText(minute))).toBe(minute);
    for (const text of ['', '00:', '24:00', '05:60']) expect(minuteOfDay(text)).toBeNaN();
    expect(clockText(NaN)).toBe('');
  });
  it('splits the timeline at midnight without a spurious segment at midnight', () => {
    expect(windowSegments(settings.speedWindow!)).toEqual([[540, 1020]]);
    expect(windowSegments(settings.startWindow!)).toEqual([[0, 360], [1320, 1440]]);
    expect(windowSegments({ startMinute: 1320, endMinute: 0 })).toEqual([[1320, 1440]]);
  });
  it('locates the first invalid field', () => {
    expect(windowIssue(settings.startWindow!)).toBeNull();
    expect(windowIssue({ startMinute: NaN, endMinute: 0 })).toBe('startMinute');
    expect(windowIssue({ startMinute: 0, endMinute: 0 })).toBe('endMinute');
    for (const capKbps of [0, NaN, -1, 1.5, 2 ** 53]) {
      expect(windowIssue({ ...settings.speedWindow!, capKbps })).toBe('capKbps');
    }
  });
});
