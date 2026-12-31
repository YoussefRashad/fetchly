import { describe, expect, it, vi } from 'vitest';
import { loadLayout, saveLayout } from '../../src/renderer/src/model/layoutChoice';

const first = { view: 'pulse', motion: true };

describe('the remembered layout (plan 2026-12-30, phase 4)', () => {
  it('stores the layout and Motion under its own key, and never sound', () => {
    const write = vi.fn();
    const choice = { view: 'atlas', motion: false, sound: true } as const;
    saveLayout(choice, write);
    const [key, value] = write.mock.calls[0]!;
    expect(key).toBe('fetchly.layout.v1');
    expect(JSON.parse(value)).toEqual({ view: 'atlas', motion: false });
    expect(loadLayout(name => name === key ? value : null)).toEqual({ view: 'atlas', motion: false });
  });

  it.each([null, '', '{', 'null', '[]', '"atlas"', '7', JSON.stringify({ view: 'library', motion: 'no' }), JSON.stringify({ view: 'atlas', pad: 'x'.repeat(300) })])(
    'starts with List and Motion on for %j', raw => {
      expect(loadLayout(() => raw)).toEqual(first);
    });

  it('keeps the good half of a value', () => {
    expect(loadLayout(() => '{"view":"grid","motion":false}')).toEqual({ view: 'pulse', motion: false });
    expect(loadLayout(() => '{"view":"atlas"}')).toEqual({ view: 'atlas', motion: true });
  });

  it('works without storage', () => {
    const blocked = () => { throw new Error(); };
    expect(loadLayout(blocked)).toEqual(first);
    expect(() => saveLayout({ view: 'atlas', motion: true }, blocked)).not.toThrow();
  });
});
