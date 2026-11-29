import { describe, expect, it } from 'vitest';
import { FOCUSABLE, isCloseKey, pickReturnTarget, trapStep } from '../../src/renderer/src/model/dialogFocus';

describe('isCloseKey', () => {
  const escape = { key: 'Escape', isComposing: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false };

  it('accepts an unmodified Escape', () => {
    expect(isCloseKey(escape)).toBe(true);
  });

  it.each(['isComposing', 'ctrlKey', 'altKey', 'metaKey', 'shiftKey'] as const)('ignores Escape with %s', (flag) => {
    expect(isCloseKey({ ...escape, [flag]: true })).toBe(false);
  });

  it.each(['Esc', 'escape', 'Enter', ''])('ignores the key "%s"', (key) => {
    expect(isCloseKey({ ...escape, key })).toBe(false);
  });
});

describe('trapStep', () => {
  type Position = { before: number; listed: boolean } | null;
  // The last two columns are the forward and backward manual focus destinations.
  const cases: [string, Position, number, number | null, number | null][] = [
    ['empty list, focus outside', null, 0, null, null],
    ['empty list, position supplied', { before: 0, listed: true }, 0, null, null],
    ['negative count', null, -1, null, null],
    ['negative count with a position', { before: 0, listed: false }, -1, null, null],
    ['non-integer count', null, 1.5, null, null],
    ['non-integer count with a position', { before: 0, listed: true }, 1.5, null, null],
    ['NaN count', null, NaN, null, null],
    ['infinite count', null, Infinity, null, null],
    ['focus outside', null, 3, 0, 2],
    ['first control', { before: 0, listed: true }, 3, null, 2],
    ['last control', { before: 2, listed: true }, 3, 0, null],
    ['middle control', { before: 1, listed: true }, 3, null, null],
    ['only control', { before: 0, listed: true }, 1, 0, 0],
    ['root or title before the first control', { before: 0, listed: false }, 3, null, 2],
    ['section heading between controls', { before: 2, listed: false }, 5, null, null],
    ['unlisted text just before the last control', { before: 2, listed: false }, 3, null, null],
    ['unlisted text after the last control', { before: 5, listed: false }, 5, 0, null],
    ['negative position', { before: -1, listed: true }, 3, 0, 2],
    ['negative unlisted position', { before: -1, listed: false }, 3, 0, 2],
    ['position beyond count', { before: 4, listed: false }, 3, 0, 2],
    ['listed position beyond count', { before: 4, listed: true }, 3, 0, 2],
    ['fractional position', { before: 1.5, listed: true }, 3, 0, 2],
    ['fractional unlisted position', { before: 1.5, listed: false }, 3, 0, 2],
    ['NaN position', { before: NaN, listed: false }, 3, 0, 2],
    ['listed at count', { before: 3, listed: true }, 3, 0, 2],
  ];

  it.each(cases)('Tab, %s', (_label, position, count, forward) => {
    expect(trapStep(position, count, false)).toBe(forward);
  });

  it.each(cases)('Shift+Tab, %s', (_label, position, count, _forward, backward) => {
    expect(trapStep(position, count, true)).toBe(backward);
  });
});

describe('pickReturnTarget', () => {
  const ok = { connected: true, inert: false, disabled: false };
  const detached = { ...ok, connected: false };
  const inert = { ...ok, inert: true };
  const disabled = { ...ok, disabled: true };
  const cases: [string, (typeof ok | null)[], number][] = [
    ['empty list', [], -1],
    ['missing opener', [null, ok], 1],
    ['detached opener', [detached, ok], 1],
    ['inert opener', [inert, ok], 1],
    ['inert and detached candidates before fallback', [inert, detached, ok], 2],
    ['disabled opener', [disabled, ok], 1],
    ['first eligible candidate', [ok, ok], 0],
    ['inert opener and missing fallback', [inert, null], -1],
    ['only missing candidates', [null], -1],
    ['only detached candidate', [detached], -1],
    ['only disabled candidate', [disabled], -1],
    ['detached and inert opener', [{ ...detached, inert: true }, ok], 1],
    ['detached and disabled opener', [{ ...detached, disabled: true }, ok], 1],
    ['inert and disabled opener', [{ ...inert, disabled: true }, ok], 1],
    ['all disqualifiers on one candidate', [{ connected: false, inert: true, disabled: true }, ok], 1],
    ['all candidates disqualified', [null, detached, inert, disabled], -1],
  ];

  it.each(cases)('%s', (_label, candidates, expected) => {
    expect(pickReturnTarget(candidates)).toBe(expected);
  });
});

describe('FOCUSABLE', () => {
  const controls = ['button:not([disabled])', 'input:not([disabled])', 'select:not([disabled])', 'textarea:not([disabled])', 'a[href]', '[tabindex]'];
  const exclusion = ':not([tabindex="-1"])';

  it('selects the six specified control types in document order', () => {
    expect(FOCUSABLE).toBe(controls.map((control) => control + exclusion).join(', '));
  });

  it.each(controls.map((control, index) => [control, index] as const))('excludes tabindex="-1" from %s', (_control, index) => {
    expect(FOCUSABLE.split(',')[index]?.trim().endsWith(exclusion)).toBe(true);
  });
});
