import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acquireAccountLock } from './lock.ts';

describe('acquireAccountLock', () => {
  it('blocks a second live holder and releases cleanly', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wa-lock-'));
    const lock = acquireAccountLock(dir);
    // Our parent process is alive, so pretend it holds the lock.
    writeFileSync(join(dir, '.lock'), String(process.ppid));
    expect(() => acquireAccountLock(dir)).toThrow(/already running/);
    writeFileSync(join(dir, '.lock'), String(process.pid));
    lock.release();
    expect(existsSync(join(dir, '.lock'))).toBe(false);
  });

  it('takes over a stale lock from a dead process', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wa-lock-'));
    writeFileSync(join(dir, '.lock'), '999999999');
    const lock = acquireAccountLock(dir);
    lock.release();
    expect(existsSync(join(dir, '.lock'))).toBe(false);
  });
});
