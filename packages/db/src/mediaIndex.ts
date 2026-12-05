/** Postgres implementation of MediaIndex. */

import type {
  MediaIndex,
  MediaStatus,
  MessageRef,
  PendingMedia,
  StoredBlob,
} from '@wa-archive/core';
import { and, eq, isNull, ne, or, sql } from 'drizzle-orm';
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
    await this.db
      .update(messages)
      .set({ mediaStatus: status })
      // A late failure (e.g. a re-delivered message whose link expired) must not hide a stored file.
      .where(
        and(matches(ref), or(isNull(messages.mediaStatus), ne(messages.mediaStatus, 'stored'))),
      );
  }

  async needsDownload(ref: MessageRef): Promise<boolean> {
    const result = await this.db.execute(sql`
      select 1 from messages m
      join chat_tracking t on t.account_id = m.account_id and t.chat_jid = m.chat_jid and t.tracked
      where m.account_id = ${ref.accountId} and m.chat_jid = ${ref.chatJid}
        and m.message_id = ${ref.messageId} and m.media_status = 'pending'
      limit 1`);
    return result.rows.length > 0;
  }

  async pendingMedia(limit: number): Promise<PendingMedia[]> {
    const result = await this.db.execute(sql`
      select m.account_id as "accountId", m.chat_jid as "chatJid", m.message_id as "messageId",
        m.media_mime as mime, m.media_size_bytes as "sizeBytes", r.payload->'message' as "rawMessage"
      from messages m
      join chat_tracking t on t.account_id = m.account_id and t.chat_jid = m.chat_jid and t.tracked
      left join lateral (
        select payload from raw_events
        where event_type = 'messages.upsert' and account_id = m.account_id
          and (payload->'message'->'key'->>'id') = m.message_id
        order by id limit 1
      ) r on true
      where m.media_status = 'pending'
      order by m.sent_at
      limit ${limit}`);
    return (result.rows as Record<string, unknown>[]).map((row) => ({
      ref: {
        accountId: String(row.accountId),
        chatJid: String(row.chatJid),
        messageId: String(row.messageId),
      },
      mime: (row.mime as string | null) ?? null,
      sizeBytes:
        row.sizeBytes === null || row.sizeBytes === undefined ? null : Number(row.sizeBytes),
      rawMessage: row.rawMessage ?? null,
    }));
  }
}

function matches(ref: MessageRef) {
  return and(
    eq(messages.accountId, ref.accountId),
    eq(messages.chatJid, ref.chatJid),
    eq(messages.messageId, ref.messageId),
  );
}
