import { describe, expect, it } from 'vitest';
import { longToNumber, secondsToMs } from './time.ts';

describe('longToNumber', () => {
  it('accepts numbers, numeric strings and Long-shaped objects', () => {
    expect(longToNumber(1_733_400_000)).toBe(1_733_400_000);
    expect(longToNumber('1733400000')).toBe(1_733_400_000);
    expect(longToNumber({ low: 1_733_400_000, high: 0 })).toBe(1_733_400_000);
    expect(longToNumber({ low: -1, high: 0, unsigned: true })).toBe(4_294_967_295);
    expect(longToNumber({ toNumber: () => 42 })).toBe(42);
  });

  it('returns null for missing or invalid values', () => {
    expect(longToNumber(undefined)).toBeNull();
    expect(longToNumber('abc')).toBeNull();
    expect(longToNumber(Number.NaN)).toBeNull();
  });
});

describe('secondsToMs', () => {
  it('converts seconds to milliseconds and rejects non-positive values', () => {
    expect(secondsToMs(1_733_400_000)).toBe(1_733_400_000_000);
    expect(secondsToMs(0)).toBeNull();
    expect(secondsToMs(null)).toBeNull();
  });
});
