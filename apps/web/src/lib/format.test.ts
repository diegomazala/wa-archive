import { describe, expect, it } from 'vitest';
import {
  colorFor,
  displayName,
  formatListTime,
  formatMessageTime,
  initials,
  jidLabel,
  sameDay,
  withQuery,
} from './format.ts';

describe('format helpers', () => {
  it('labels JIDs without exposing LIDs as numbers', () => {
    expect(jidLabel('447700900123@s.whatsapp.net')).toBe('+44 7700 900123');
    expect(jidLabel('5511999998888@s.whatsapp.net')).toBe('+5511999998888');
    expect(jidLabel('123456789@lid')).toBe('Unknown contact');
    expect(jidLabel('1203@g.us')).toBe('Unnamed group');
    expect(displayName('  ', '447700900123@s.whatsapp.net')).toBe('+44 7700 900123');
    expect(displayName('Alice', null)).toBe('Alice');
  });

  it('builds initials and stable colours', () => {
    expect(initials('Team South')).toBe('TS');
    expect(initials('+44 7700')).toBe('47');
    expect(initials('🙂')).toBe('#');
    expect(colorFor('a')).toBe(colorFor('a'));
  });

  it('formats list times relative to now', () => {
    const now = new Date(2026, 11, 5, 15, 0);
    expect(formatListTime(new Date(2026, 11, 5, 9, 5), now)).toBe('09:05');
    expect(formatListTime(new Date(2026, 2, 1), now)).toBe('1 Mar');
    expect(formatListTime(new Date(2025, 2, 1), now)).toBe('1 Mar 2025');
    expect(formatListTime(null, now)).toBe('');
  });

  it('builds query strings from defined values only', () => {
    expect(withQuery('/chats', { account: 'a', chat: null })).toBe('/chats?account=a');
    expect(withQuery('/chats', {})).toBe('/chats');
  });
});

describe('time zone', () => {
  it('formats in Europe/London regardless of the machine time zone', () => {
    // 23:30 UTC in July is 00:30 BST the next day.
    expect(formatMessageTime(new Date('2026-07-01T23:30:00Z'))).toBe('00:30');
    expect(sameDay(new Date('2026-07-01T23:30:00Z'), new Date('2026-07-02T10:00:00Z'))).toBe(true);
  });
});
