/** Postgres implementation of RawEventStore. */

import {
  PURGED_PAYLOAD,
  type RawEventFilter,
  type RawEventStore,
  type StoredRawEvent,
} from '@wa-archive/core';
import { and, asc, eq, gt, gte, isNull, type SQL } from 'drizzle-orm';
import type { Db } from './client.ts';
import { rawEvents } from './schema.ts';

/** Default number of rows fetched per replay batch (bounds memory use). */
const DEFAULT_BATCH_SIZE = 500;

/** Append-only event log in `raw_events`. */
export class PgRawEventStore implements RawEventStore {
  constructor(private readonly db: Db) {}

  async append(
    accountId: string,
    eventType: string,
    payload: unknown,
    receivedAt: Date,
  ): Promise<number> {
    const [row] = await this.db
      .insert(rawEvents)
      .values({ accountId, eventType, payload, receivedAt })
      .returning({ id: rawEvents.id });
    if (!row) throw new Error('raw_events insert returned no id');
    return row.id;
  }

  async markProcessed(id: number): Promise<void> {
    await this.db
      .update(rawEvents)
      .set({ processedAt: new Date(), error: null })
      .where(eq(rawEvents.id, id));
  }

  async markFailed(id: number, error: string): Promise<void> {
    await this.db.update(rawEvents).set({ error }).where(eq(rawEvents.id, id));
  }

  async purgePayload(id: number): Promise<void> {
    await this.db.update(rawEvents).set({ payload: PURGED_PAYLOAD }).where(eq(rawEvents.id, id));
  }

  /** Keyset pagination on id: stable ordering and constant memory regardless of table size. */
  async *iterate(
    filter: RawEventFilter,
    batchSize = DEFAULT_BATCH_SIZE,
  ): AsyncIterable<StoredRawEvent> {
    let afterId = 0;
    while (true) {
      const conditions: SQL[] = [gt(rawEvents.id, afterId)];
      if (filter.accountId) conditions.push(eq(rawEvents.accountId, filter.accountId));
      if (filter.since) conditions.push(gte(rawEvents.receivedAt, filter.since));
      if (filter.onlyUnprocessed) conditions.push(isNull(rawEvents.processedAt));

      const rows = await this.db
        .select({
          id: rawEvents.id,
          accountId: rawEvents.accountId,
          eventType: rawEvents.eventType,
          payload: rawEvents.payload,
          receivedAt: rawEvents.receivedAt,
        })
        .from(rawEvents)
        .where(and(...conditions))
        .orderBy(asc(rawEvents.id))
        .limit(batchSize);

      for (const row of rows) yield row;
      const last = rows.at(-1);
      if (!last || rows.length < batchSize) return;
      afterId = last.id;
    }
  }
}
