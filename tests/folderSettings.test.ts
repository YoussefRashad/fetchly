import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, Store } from '../src/main/jobs/store';
import { parseSettings } from '../src/main/jobs/validate';
import folders from './fixtures/settings-folder-rules.json';
import windows from './fixtures/settings-scheduler.json';

const parse = (raw: unknown) => parseSettings(raw, DEFAULT_SETTINGS(null));

describe('settings before and after organization rules', () => {
  it('keeps existing choices with no new behavior on an older profile', () => {
    expect(parse(windows.legacy)).toMatchObject({ ...windows.legacy, speedWindow: null, startWindow: null, folderRules: [] });
    expect(parse(windows.disabled)).toMatchObject(windows.disabled);
    expect(parse(windows.malformed)).toMatchObject({ speedWindow: null, startWindow: null, theme: 'dark' });
  });

  it('keeps the two windows independent, clones keys and prevents auto-resume on a saved conflict', () => {
    const input = structuredClone(windows.valid);
    const saved = parse({ ...input, autoResumeOnStart: true });
    expect(saved).toMatchObject({ ...windows.valid, autoResumeOnStart: false });
    input.speedWindow.capKbps = 45;
    input.startWindow.endMinute = 5;
    expect(saved).toMatchObject(windows.valid);
    expect(parse({ ...windows.valid, startWindow: {} })).toMatchObject({ startWindow: null, speedWindow: windows.valid.speedWindow });
    expect(parse({ ...windows.valid, speedWindow: {} })).toMatchObject({ speedWindow: null, startWindow: windows.valid.startWindow });
  });

  it('rejects malformed minutes, unknown keys and unsafe speed caps', () => {
    const ok = { startMinute: 0, endMinute: 1439 };
    expect(parse({ startWindow: ok, speedWindow: { ...ok, capKbps: 1 } }).startWindow).toEqual(ok);
    for (const v of [1440, NaN, -1, '1', 12.5, Infinity, 0, null, undefined]) {
      expect(parse({ startWindow: { ...ok, endMinute: v } }).startWindow).toBeNull();
      if (v !== 1440) expect(parse({ speedWindow: { ...ok, capKbps: v } }).speedWindow).toBeNull();
    }
    for (const capKbps of [Number.MAX_SAFE_INTEGER + 1, -Infinity]) {
      expect(parse({ speedWindow: { ...ok, capKbps } }).speedWindow).toBeNull();
    }
    expect(parse({ startWindow: { ...ok, capKbps: 1 } }).startWindow).toBeNull();
    expect(parse({ speedWindow: { ...ok, capKbps: 1, extra: 1 } }).speedWindow).toBeNull();
  });

  it('rebuilds ordered, bounded dense rule lists without needing an online volume', () => {
    const input = structuredClone(folders.valid);
    const result = parse({ folderRules: input });
    expect(result.folderRules).toEqual(folders.valid);
    input.reverse()[0]!.enabled = true;
    expect(result.folderRules).toEqual(folders.valid);
    const max = Array.from({ length: 32 }, (_, i) => ({ ...folders.valid[0], value: 'zip' + i }));
    expect(parse({ folderRules: max }).folderRules).toEqual(max);
    for (const folderRules of [[], null, {}, Array(1), [null], [...max, max[0]], [...folders.valid, folders.malformed]]) {
      expect(parse({ folderRules, ...windows.valid })).toMatchObject({ folderRules: [], ...windows.valid });
    }
  });

  it('round trips both features together, then explicitly disables them without touching jobs', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'fetchly-rules-'));
    try {
      const store = new Store(scratch, 'C:\\Downloads');
      const next = parse({ ...windows.valid, folderRules: folders.valid, downloadDir: 'C:\\Downloads' });
      store.saveSettings(next);
      expect(store.load().settings).toEqual(next);
      store.saveSettings({ ...next, ...windows.disabled, folderRules: [] });
      expect(store.load()).toMatchObject({ settings: { ...windows.disabled, folderRules: [] }, snapshot: { jobs: [] } });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
