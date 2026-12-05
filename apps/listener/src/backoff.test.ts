import { describe, expect, it } from 'vitest';
import { Backoff } from './backoff.ts';

describe('Backoff', () => {
  it('grows exponentially up to the maximum (random fixed at ~1)', () => {
    const backoff = new Backoff({ initialMs: 1000, maxMs: 8000, random: () => 0.9999 });
    const delays = Array.from({ length: 6 }, () => backoff.nextDelay(0));
    expect(delays).toEqual([999, 1999, 3999, 7999, 7999, 7999].map((d) => Math.max(1000, d)));
  });

  it('never goes below the initial delay', () => {
    const backoff = new Backoff({ initialMs: 1000, random: () => 0 });
    expect(backoff.nextDelay(0)).toBe(1000);
  });

  it('resets after a stable connection', () => {
    const backoff = new Backoff({
      initialMs: 1000,
      maxMs: 60_000,
      stableAfterMs: 60_000,
      random: () => 0.9999,
    });
    backoff.nextDelay(0);
    backoff.nextDelay(0);
    expect(backoff.nextDelay(0)).toBe(3999);
    expect(backoff.nextDelay(120_000)).toBe(1000);
  });
});
