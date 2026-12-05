/**
 * WhatsApp timestamps arrive as seconds in several shapes: number, numeric string,
 * protobuf `Long` objects ({ low, high }) or `Long` instances after JSON round-trips.
 */
export type LongLike =
  | number
  | string
  | { low: number; high: number; unsigned?: boolean }
  | { toNumber(): number }
  | null
  | undefined;

const TWO_POW_32 = 2 ** 32;

/** Converts a LongLike to a plain number, or `null` when absent/invalid. */
export function longToNumber(value: LongLike): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  if ('toNumber' in value && typeof value.toNumber === 'function') return value.toNumber();
  if ('low' in value && 'high' in value) {
    // Reassemble a 64-bit value from its two 32-bit halves; `low` is treated as unsigned.
    return value.high * TWO_POW_32 + (value.low >>> 0);
  }
  return null;
}

/** Converts a seconds-based LongLike to epoch milliseconds, or `null`. */
export function secondsToMs(value: LongLike): number | null {
  const seconds = longToNumber(value);
  return seconds === null || seconds <= 0 ? null : seconds * 1000;
}
