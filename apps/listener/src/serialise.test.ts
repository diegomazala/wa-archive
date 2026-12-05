import { describe, expect, it } from 'vitest';
import { toJsonSafe } from './serialise.ts';

describe('toJsonSafe', () => {
  it('encodes bytes compactly and strips NUL characters', () => {
    const out = toJsonSafe({
      text: 'a\u0000b',
      thumb: new Uint8Array([1, 2, 3]),
      buf: Buffer.from('hi'),
      nested: [{ n: 1 }],
    }) as Record<string, unknown>;
    expect(out.text).toBe('ab');
    expect(out.thumb).toEqual({ type: 'Buffer', data: 'AQID' });
    expect(out.buf).toEqual({ type: 'Buffer', data: 'aGk=' });
    expect(out.nested).toEqual([{ n: 1 }]);
  });

  it('replaces lone surrogates but keeps valid emoji', () => {
    const out = toJsonSafe({ broken: 'a\ud83d', ok: 'hi 👍' }) as Record<string, string>;
    expect(out.broken).toBe('a\uFFFD');
    expect(out.ok).toBe('hi 👍');
  });

  it('returns null for undefined', () => {
    expect(toJsonSafe(undefined)).toBeNull();
  });
});
