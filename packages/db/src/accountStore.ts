/** Postgres implementation of AccountStore. */

import type { Account, AccountStatus, AccountStore } from '@wa-archive/core';
import { eq, ne } from 'drizzle-orm';
import type { Db } from './client.ts';
import { accounts } from './schema.ts';

/** Stores paired phones in the `accounts` table. */
export class PgAccountStore implements AccountStore {
  constructor(private readonly db: Db) {}

  async upsert(account: { id: string; label: string }): Promise<void> {
    await this.db
      .insert(accounts)
      .values({ id: account.id, label: account.label })
      .onConflictDoUpdate({ target: accounts.id, set: { label: account.label } });
  }

  async get(id: string): Promise<Account | null> {
    const rows = await this.db.select().from(accounts).where(eq(accounts.id, id)).limit(1);
    return rows[0] ? toAccount(rows[0]) : null;
  }

  async listActive(): Promise<Account[]> {
    const rows = await this.db
      .select()
      .from(accounts)
      .where(ne(accounts.status, 'logged_out'))
      .orderBy(accounts.id);
    return rows.map(toAccount);
  }

  async setStatus(
    id: string,
    status: AccountStatus,
    identity: { meJid?: string | null; meLid?: string | null } = {},
  ): Promise<void> {
    await this.db
      .update(accounts)
      .set({
        status,
        // Only overwrite identity fields that were provided.
        ...(identity.meJid !== undefined && { meJid: identity.meJid }),
        ...(identity.meLid !== undefined && { meLid: identity.meLid }),
      })
      .where(eq(accounts.id, id));
  }

  async touch(id: string, at: Date): Promise<void> {
    await this.db.update(accounts).set({ lastSeenAt: at }).where(eq(accounts.id, id));
  }
}

function toAccount(row: typeof accounts.$inferSelect): Account {
  return {
    id: row.id,
    label: row.label,
    meJid: row.meJid,
    meLid: row.meLid,
    status: row.status,
    lastSeenAt: row.lastSeenAt,
  };
}
