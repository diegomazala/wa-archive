/**
 * Server-only access to the archive: one DB pool per process (kept across dev hot reloads) and the
 * read model, admin and media storage built on it. Never import this from a client component.
 */

import 'server-only';
import { join, resolve } from 'node:path';
import { connect, type DbConnection, PgArchiveQueries, PgChatAdmin } from '@wa-archive/db';
import { LocalMediaStorage } from '@wa-archive/storage';

/** Loads the repo-root .env once (Next only reads .env files from apps/web). */
function loadEnv(): void {
  for (const candidate of [
    resolve(/* turbopackIgnore: true */ process.cwd(), '../../.env'),
    resolve(/* turbopackIgnore: true */ process.cwd(), '.env'),
  ]) {
    try {
      process.loadEnvFile(candidate);
      return;
    } catch {
      // Try the next location.
    }
  }
}

interface Archive {
  connection: DbConnection;
  queries: PgArchiveQueries;
  chats: PgChatAdmin;
  media: LocalMediaStorage;
}

const globalForArchive = globalThis as typeof globalThis & { __waArchive?: Archive };

/** Returns the process-wide archive services, creating them on first use. */
export function archive(): Archive {
  if (globalForArchive.__waArchive) return globalForArchive.__waArchive;
  loadEnv();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl)
    throw new Error('DATABASE_URL is not set (copy .env.example to .env at the repo root).');
  // Relative DATA_DIR is resolved from the repo root, matching the listener.
  const dataDir = resolve(
    /* turbopackIgnore: true */ process.cwd(),
    '../..',
    process.env.DATA_DIR ?? './data',
  );
  const connection = connect(databaseUrl);
  globalForArchive.__waArchive = {
    connection,
    queries: new PgArchiveQueries(connection.db),
    chats: new PgChatAdmin(connection.db),
    media: new LocalMediaStorage(join(dataDir, 'media')),
  };
  return globalForArchive.__waArchive;
}
