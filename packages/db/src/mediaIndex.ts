/** Postgres implementation of MediaIndex. */

import type { MediaIndex, MediaStatus, MessageRef, StoredBlob } from '@wa-archive/core';
import { and, eq } from 'drizzle-orm';
import type { Db } from './client.ts';
import { media, messages } from './schema.ts';

/** Links downloaded blobs to messages and records download outcomes. */
export class PgMediaIndex implements MediaIndex {
  constructor(private readonly db: Db) {}

  async recordStored(ref: MessageRef, blob: StoredBlob, mime: string | null): Promise<void> {
    await this.db.transaction(async (tx) => {
      // Same bytes already stored (forwarded file, another account): keep the first row.
      await tx
        .insert(media)
        .values({
          key: blob.key,
          accountId: ref.accountId,
          mime,
          sizeBytes: blob.sizeBytes,
          storagePath: blob.storagePath,
          status: 'stored',
        })
        .onConflictDoNothing();
      await tx
        .update(messages)
        .set({ mediaKey: blob.key, mediaStatus: 'stored' })
        .where(matches(ref));
    });
  }

  async setStatus(ref: MessageRef, status: Exclude<MediaStatus, 'stored'>): Promise<void> {
    await this.db.update(messages).set({ mediaStatus: status }).where(matches(ref));
  }
}

function matches(ref: MessageRef) {
  return and(
    eq(messages.accountId, ref.accountId),
    eq(messages.chatJid, ref.chatJid),
    eq(messages.messageId, ref.messageId),
  );
}
