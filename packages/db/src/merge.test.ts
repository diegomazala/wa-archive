import { describe, expect, it } from 'vitest';
import { mergeByKey } from './merge.ts';

describe('mergeByKey', () => {
  it('merges duplicates without letting nulls erase known values', () => {
    const out = mergeByKey(
      [
        { jid: 'a', name: 'Alice', pushName: null },
        { jid: 'b', name: null, pushName: 'Bob' },
        { jid: 'a', name: null, pushName: 'Ali' },
      ],
      (c) => c.jid,
    );
    expect(out).toEqual([
      { jid: 'a', name: 'Alice', pushName: 'Ali' },
      { jid: 'b', name: null, pushName: 'Bob' },
    ]);
  });
});
