import { describe, expect, it } from 'vitest';
import { hostNameOf, isAllowedHost } from './proxy';

describe('host allowlist', () => {
  it('accepts local hosts on any port', () => {
    expect(isAllowedHost('127.0.0.1:3000', '')).toBe(true);
    expect(isAllowedHost('localhost:3000', '')).toBe(true);
    expect(isAllowedHost('[::1]:3000', '')).toBe(true);
  });

  it('rejects rebinding hosts and missing headers', () => {
    expect(isAllowedHost('evil.example:3000', '')).toBe(false);
    expect(isAllowedHost('127.0.0.1.evil.example', '')).toBe(false);
    expect(isAllowedHost(null, '')).toBe(false);
  });

  it('accepts explicitly configured hosts', () => {
    expect(isAllowedHost('archive.lan:443', 'archive.lan, other')).toBe(true);
    expect(hostNameOf('[::1]:3000')).toBe('[::1]');
  });
});
