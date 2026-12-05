/**
 * Applies pending SQL migrations from ./drizzle. Run with `pnpm db:migrate`.
 * Reads DATABASE_URL from the environment (root .env is loaded by the script).
 */

import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { connect } from './client.ts';

/** Folder holding generated migrations, resolved relative to this file so cwd doesn't matter. */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../drizzle', import.meta.url));

/** Runs all pending migrations against `databaseUrl`. */
export async function runMigrations(databaseUrl: string): Promise<void> {
  const { db, close } = connect(databaseUrl, 1);
  try {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await close();
  }
}

// CLI entry point: only runs when executed directly, not when imported by tests.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    // pnpm runs this from packages/db, so load the repo-root .env explicitly.
    process.loadEnvFile(fileURLToPath(new URL('../../../.env', import.meta.url)));
  } catch {
    // No .env: rely on the real environment.
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set (copy .env.example to .env).');
    process.exit(1);
  }
  runMigrations(url)
    .then(() => console.log('Migrations applied.'))
    .catch((error: unknown) => {
      console.error('Migration failed:', error);
      process.exit(1);
    });
}
