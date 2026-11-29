import { describe, expect, it } from 'vitest';
import { installFill, installPercent } from '../../src/renderer/src/model/install';

describe('installFill', () => {
  it.each([
    [undefined, 0],
    [NaN, 0],
    [Infinity, 0],
    [-Infinity, 0],
    [-5, 0],
    [0, 0],
    [37, 37 / 100],
    [57, 57 / 100],
    [57.9, 57.9 / 100],
    [100, 1],
    [140, 1],
  ] as const)('maps %s percent to a fill of %s', (input, expected) => {
    expect(installFill(input)).toBe(expected);
  });
});

describe('installPercent', () => {
  it.each([
    [undefined, 0],
    [NaN, 0],
    [Infinity, 0],
    [-Infinity, 0],
    [-5, 0],
    [0, 0],
    [57, 57],
    [58, 58],
    [57.9, 57],
    [100, 100],
    [140, 100],
  ] as const)('maps %s percent to an accessible value of %s', (input, expected) => {
    expect(installPercent(input)).toBe(expected);
  });
});
