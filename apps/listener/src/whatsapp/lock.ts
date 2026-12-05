/**
 * One socket per account: two processes on the same credentials make WhatsApp drop both
 * ("connection replaced") and look like suspicious behaviour. A PID lock file prevents that.
 */

import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Handle to release an acquired lock. */
export interface AccountLock {
  release(): void;
}

/** True if a process with this PID is alive (signal 0 only checks existence). */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means it exists but belongs to another user: still alive.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Acquires `<dir>/.lock`. A lock left by a dead process (crash, kill -9) is taken over.
 * @throws if another live process holds the lock.
 */
export function acquireAccountLock(dir: string, pid: number = process.pid): AccountLock {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, '.lock');
  try {
    const fd = openSync(path, 'wx');
    writeFileSync(fd, String(pid));
    closeSync(fd);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const holder = Number.parseInt(readFileSync(path, 'utf8'), 10);
    if (Number.isInteger(holder) && holder !== pid && isAlive(holder)) {
      throw new Error(`Account is already running in process ${holder} (lock: ${path}).`);
    }
    writeFileSync(path, String(pid));
  }
  return {
    release: () => {
      try {
        if (readFileSync(path, 'utf8') === String(pid)) rmSync(path);
      } catch {
        // Already gone: nothing to release.
      }
    },
  };
}
