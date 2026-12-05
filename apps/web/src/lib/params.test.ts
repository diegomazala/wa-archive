import { describe, expect, it } from 'vitest';
import { chatFilter, cursorParam, encodeCursor } from './params';

describe('URL params', () => {
  it('round-trips keyset cursors, including ids with separators', () => {
    const cursor = { sentAt: new Date('2026-12-05T10:00:00.000Z'), messageId: '3EB0~ABC' };
    expect(cursorParam({ before: encodeCursor(cursor) }, 'before')).toEqual(cursor);
  });

  it('ignores malformed values', () => {
    expect(cursorParam({ before: 'nonsense' }, 'before')).toBeUndefined();
    expect(cursorParam({ before: 'bad-date~id' }, 'before')).toBeUndefined();
    expect(chatFilter({ filter: 'drop table' })).toBe('all');
  });
});
