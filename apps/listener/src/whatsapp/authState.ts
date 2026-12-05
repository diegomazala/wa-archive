/**
 * Persistence of WhatsApp session credentials per account.
 * v1 uses Baileys' multi-file store on local disk; the interface lets a Postgres/GCS-backed
 * store replace it later (the plan's path to production).
 */

import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { type AuthenticationState, useMultiFileAuthState } from 'baileys';

/** Loaded auth state plus a callback to persist credential updates. */
export interface LoadedAuthState {
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
}

/** Storage for per-account session credentials. */
export interface AuthStateStore {
  load(accountId: string): Promise<LoadedAuthState>;
  /** True once pairing completed (credentials marked as registered). */
  isPaired(accountId: string): Promise<boolean>;
  /** Deletes credentials. The phone still lists the device until it is removed there. */
  remove(accountId: string): Promise<void>;
  /** Directory owned by the account (also used for the process lock). */
  dirOf(accountId: string): string;
}

/** Account ids become directory names, so restrict them to a safe slug. */
export const ACCOUNT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** Throws unless `accountId` is a safe slug (prevents path traversal via CLI input). */
export function assertAccountId(accountId: string): void {
  if (!ACCOUNT_ID_PATTERN.test(accountId)) {
    throw new Error(
      `Invalid account id "${accountId}": use lowercase letters, digits, - or _ (max 32).`,
    );
  }
}

/** Multi-file auth state under `<dataDir>/auth/<accountId>/`. */
export class FileAuthStateStore implements AuthStateStore {
  constructor(private readonly dataDir: string) {}

  dirOf(accountId: string): string {
    assertAccountId(accountId);
    return join(this.dataDir, 'auth', accountId);
  }

  async load(accountId: string): Promise<LoadedAuthState> {
    return useMultiFileAuthState(this.dirOf(accountId));
  }

  async isPaired(accountId: string): Promise<boolean> {
    const credsPath = join(this.dirOf(accountId), 'creds.json');
    if (!existsSync(credsPath)) return false;
    try {
      const creds = JSON.parse(await readFile(credsPath, 'utf8')) as { account?: unknown };
      // `account` (signed device identity) is only written after the phone confirms the link.
      // `me`/`registered` are set as soon as a pairing code is requested, even if never entered.
      return Boolean(creds.account);
    } catch {
      return false;
    }
  }

  async remove(accountId: string): Promise<void> {
    await rm(this.dirOf(accountId), { recursive: true, force: true });
  }
}
