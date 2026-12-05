/** Database connection factory. One pool per process. */

import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { schema } from './schema.ts';

/** Typed Drizzle database handle. */
export type Db = NodePgDatabase<typeof schema>;

/** A Drizzle handle plus a way to close its pool on shutdown. */
export interface DbConnection {
  db: Db;
  close(): Promise<void>;
}

/** Opens a pooled connection. Small pool: a few listener sockets and a local UI need little. */
export function connect(databaseUrl: string, maxConnections = 5): DbConnection {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: maxConnections });
  return { db: drizzle(pool, { schema }), close: () => pool.end() };
}
