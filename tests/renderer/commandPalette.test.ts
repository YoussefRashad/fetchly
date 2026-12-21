import { describe, expect, it } from 'vitest';
import { matchingCommands, isCommandKey, moveOption } from '../../src/renderer/src/model/commandPalette';

const items = [
  { label: 'Settings', aliases: 'الإعدادات preferences' },
  { label: 'Speed limit', aliases: 'الإعدادات سرعة التنزيل' },
  { label: 'المظهر العام', aliases: 'Theme studio' },
];

describe('Command palette', () => {
  it('keeps all actions in order without a query', () => {
    expect(matchingCommands(items, '   ')).toEqual(items);
  });
  it.each(['إعْدَادَات سرعة', 'سُرعـة اعدادات', 'sPeED LIM', 'تنزيل speed'])('matches all words across scripts for %s', term => {
    expect(matchingCommands(items, term)).toEqual([items[1]]);
  });
  it('prefers label prefix and uses a literal search', () => {
    expect(matchingCommands([...items].reverse(), 'se')[0]).toBe(items[0]);
    expect(matchingCommands(items, '[.*')).toEqual([]);
  });
  it('wraps the active index safely', () => {
    expect(moveOption(0, -1, 3)).toBe(2);
    expect(moveOption(2, 1, 3)).toBe(0);
    expect(moveOption(0, -1, 0)).toBe(0);
  });
  const event = { code: 'KeyK', key: 'k', ctrlKey: true, altKey: false, metaKey: false, shiftKey: false,
    repeat: false, isComposing: false, defaultPrevented: false };
  it('preserves Ctrl+K in Library, supports Arabic layout, and accepts Ctrl+Shift+K anywhere', () => {
    expect(isCommandKey({ ...event, key: 'j' }, false)).toBe(false);
    expect(isCommandKey(event, true)).toBe(false);
    expect(isCommandKey({ ...event, key: 'ن' }, false)).toBe(true);
    expect(isCommandKey({ ...event, shiftKey: true }, true)).toBe(true);
  });
  it.each([{ ctrlKey: false }, { altKey: true }, { metaKey: true }, { isComposing: true },
    { repeat: true }, { defaultPrevented: true }, { code: 'KeyL', key: 'l' }])('ignores %j', flags => {
    expect(isCommandKey({ ...event, ...flags }, false)).toBe(false);
  });
});
