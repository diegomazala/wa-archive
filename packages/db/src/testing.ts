/**
 * Helpers for integration tests that need a real Postgres.
 * Point TEST_DATABASE_URL at a disposable database: tables are truncated between tests.
 */

import { sql } from 'drizzle-orm';
import { connect, type DbConnection } from './client.ts';
import { runMigrations } from './migrate.ts';

/** Test database URL, or undefined when integration tests should be skipped. */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/** Migrates the test database and returns a connection. */
export async function openTestDb(): Promise<DbConnection> {
  if (!TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set');
  await runMigrations(TEST_DATABASE_URL);
  return connect(TEST_DATABASE_URL);
}

/** Empties every archive table (accounts cascade to everything else). */
export async function resetTestDb(conn: DbConnection): Promise<void> {
  await conn.db.execute(sql`truncate table accounts, media restart identity cascade`);
}
