/**
 * Composition root: the only place that knows concrete implementations.
 * Everything else receives its dependencies through constructors (Dependency Inversion).
 */

import { join } from 'node:path';
import {
  connect,
  type DbConnection,
  PgAccountStore,
  PgArchiveWriter,
  PgChatAdmin,
  PgMediaIndex,
  PgRawEventStore,
} from '@wa-archive/db';
import { LocalMediaStorage } from '@wa-archive/storage';
import { type Config, loadConfig } from './config.ts';
import { FileEventSpool } from './ingest/eventSpool.ts';
import { IngestService } from './ingest/ingestService.ts';
import { createLogger, type Logger } from './logger.ts';
import { MediaService } from './media/mediaService.ts';
import { FileAuthStateStore } from './whatsapp/authState.ts';
import { BaileysSource } from './whatsapp/baileysSource.ts';
import { BaileysMediaDownloader } from './whatsapp/mediaDownloader.ts';

/** Fully wired application services. */
export interface AppContext {
  config: Config;
  logger: Logger;
  db: DbConnection;
  accounts: PgAccountStore;
  raw: PgRawEventStore;
  chats: PgChatAdmin;
  auth: FileAuthStateStore;
  ingest: IngestService;
  source: BaileysSource;
  media: MediaService;
  mediaStorage: LocalMediaStorage;
  /** Releases the DB pool. */
  close(): Promise<void>;
}

/** Builds the application from environment configuration. */
export function createContext(): AppContext {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  const db = connect(config.databaseUrl);
  const accounts = new PgAccountStore(db.db);
  const raw = new PgRawEventStore(db.db);
  const auth = new FileAuthStateStore(config.dataDir);
  const mediaStorage = new LocalMediaStorage(join(config.dataDir, 'media'));
  const ingest = new IngestService({
    raw,
    writer: new PgArchiveWriter(db.db),
    captureMode: config.captureMode,
    logger,
    spool: new FileEventSpool(join(config.dataDir, 'spool', 'events.jsonl')),
  });
  return {
    config,
    logger,
    db,
    accounts,
    raw,
    chats: new PgChatAdmin(db.db),
    auth,
    ingest,
    source: new BaileysSource(auth, logger),
    media: new MediaService({
      downloader: new BaileysMediaDownloader(),
      storage: mediaStorage,
      index: new PgMediaIndex(db.db),
      logger,
      maxBytes: config.mediaMaxBytes,
    }),
    mediaStorage,
    close: () => db.close(),
  };
}
