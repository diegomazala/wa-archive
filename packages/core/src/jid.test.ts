import { describe, expect, it } from 'vitest';
import {
  canonicalUserJid,
  chatTypeOf,
  isIgnoredJid,
  normaliseJid,
  pickLid,
  pickPhoneJid,
} from './jid.ts';

describe('normaliseJid', () => {
  it('strips the device suffix', () => {
    expect(normaliseJid('447700900123:12@s.whatsapp.net')).toBe('447700900123@s.whatsapp.net');
    expect(normaliseJid('123456789012345:3@lid')).toBe('123456789012345@lid');
  });

  it('converts legacy @c.us and handles empty input', () => {
    expect(normaliseJid('447700900123@c.us')).toBe('447700900123@s.whatsapp.net');
    expect(normaliseJid(undefined)).toBeNull();
    expect(normaliseJid('')).toBeNull();
  });
});

describe('canonicalUserJid', () => {
  const pn = '447700900123@s.whatsapp.net';
  const lid = '123456789012345@lid';

  it('prefers the phone-number form from either side', () => {
    expect(canonicalUserJid(lid, pn)).toBe(pn);
    expect(canonicalUserJid(pn, lid)).toBe(pn);
  });

  it('falls back to the LID when no phone number is known', () => {
    expect(canonicalUserJid(lid, null)).toBe(lid);
    expect(canonicalUserJid(null, lid)).toBe(lid);
    expect(canonicalUserJid(null, null)).toBeNull();
  });
});

describe('classification helpers', () => {
  it('classifies chats and ignored JIDs', () => {
    expect(chatTypeOf('120363000000000000@g.us')).toBe('group');
    expect(chatTypeOf('447700900123@s.whatsapp.net')).toBe('direct');
    expect(isIgnoredJid('status@broadcast')).toBe(true);
    expect(isIgnoredJid('120363000000000000@newsletter')).toBe(true);
    expect(isIgnoredJid('447700900123@s.whatsapp.net')).toBe(false);
  });

  it('picks LID and phone forms', () => {
    expect(pickLid('447700900123@s.whatsapp.net', '1@lid')).toBe('1@lid');
    expect(pickPhoneJid('1@lid', '447700900123:2@s.whatsapp.net')).toBe(
      '447700900123@s.whatsapp.net',
    );
    expect(pickLid('447700900123@s.whatsapp.net')).toBeNull();
  });
});
