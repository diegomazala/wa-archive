/**
 * Orchestrates one inbound event: persist raw → normalise → apply tracking policy → write.
 * Depends only on ports, so it is unit-testable with in-memory fakes.
 */

import {
  type ArchivedEventType,
  type ArchiveWriter,
  type CaptureMode,
  type ChangeSet,
  filterByTracking,
  isArchivedEventType,
  type MessageRecord,
  messageEventChatJids,
  normaliseEvent,
  type RawEventStore,
  type StoredRawEvent,
} from '@wa-archive/core';
import type { Logger } from '../logger.ts';
import type { EventSpool, SpooledEvent } from './eventSpool.ts';

/** Collaborators of the ingest service. */
export interface IngestDeps {
  raw: RawEventStore;
  writer: ArchiveWriter;
  captureMode: CaptureMode;
  logger: Logger;
  /** Local fallback when the raw insert fails; without it such events are lost (and logged). */
  spool?: EventSpool;
  /** Injectable clock for deterministic tests. */
  now?: () => Date;
}

/** Outcome of processing one event, mostly useful for logs, tests and replay stats. */
export type IngestOutcome = 'stored' | 'dropped' | 'empty' | 'failed' | 'spooled';

/** Result of processing one event. */
export interface IngestResult {
  outcome: IngestOutcome;
  /** Messages written by this event (after the tracking policy), e.g. to schedule media downloads. */
  stored: MessageRecord[];
}

const result = (outcome: IngestOutcome, stored: MessageRecord[] = []): IngestResult => ({
  outcome,
  stored,
});

/** Options for processing a stored event. */
export interface ProcessOptions {
  /**
   * Purge raw payloads of untracked chats. On for live ingest; off for replay, where purging
   * would destroy data the user may still want (replay must never lose anything).
   */
  purgeUntracked: boolean;
}

/** Delay before the single retry of a failed raw insert (covers brief DB blips). */
const RAW_RETRY_DELAY_MS = 500;

/** Ingests events for any account. Never throws for a bad event; the raw row keeps the error. */
export class IngestService {
  private readonly now: () => Date;
  private spoolHasEvents = false;
  private draining = false;

  constructor(private readonly deps: IngestDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** New chats are tracked by default only in `all` mode. */
  private get defaultTracked(): boolean {
    return this.deps.captureMode === 'all';
  }

  /**
   * Live path: persists the raw event first, then processes it. A failed raw insert is retried
   * once, then spooled to disk; it only throws if there is no spool or the spool also fails.
   */
  async ingest(
    accountId: string,
    eventType: ArchivedEventType,
    payload: unknown,
    receivedAt: Date = this.now(),
  ): Promise<IngestResult> {
    let id: number;
    try {
      id = await this.appendWithRetry(accountId, eventType, payload, receivedAt);
    } catch (error) {
      if (!this.deps.spool) throw error;
      this.deps.logger.error(
        { err: error, accountId, eventType },
        'raw insert failed; spooling event to disk',
      );
      await this.deps.spool.write({
        accountId,
        eventType,
        payload,
        receivedAt: receivedAt.toISOString(),
      });
      this.spoolHasEvents = true;
      return result('spooled');
    }
    if (this.spoolHasEvents) void this.drainSpool();
    return this.process(
      { id, accountId, eventType, payload, receivedAt },
      { purgeUntracked: true },
    );
  }

  /** Re-ingests spooled events (on start, and automatically once the database is reachable again). */
  async drainSpool(): Promise<number> {
    if (!this.deps.spool || this.draining) return 0;
    this.draining = true;
    this.spoolHasEvents = false;
    try {
      const handled = await this.deps.spool.drain(async (event: SpooledEvent) => {
        if (!isArchivedEventType(event.eventType)) return;
        const receivedAt = new Date(event.receivedAt);
        const { accountId, eventType, payload } = event;
        const id = await this.deps.raw.append(accountId, eventType, payload, receivedAt);
        await this.process(
          { id, accountId, eventType, payload, receivedAt },
          { purgeUntracked: true },
        );
      });
      if (handled > 0) this.deps.logger.info({ handled }, 'spooled events ingested');
      return handled;
    } finally {
      this.draining = false;
    }
  }

  private async appendWithRetry(
    accountId: string,
    eventType: string,
    payload: unknown,
    receivedAt: Date,
  ): Promise<number> {
    try {
      return await this.deps.raw.append(accountId, eventType, payload, receivedAt);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, RAW_RETRY_DELAY_MS));
      return this.deps.raw.append(accountId, eventType, payload, receivedAt);
    }
  }

  /** Processes an already-persisted event. Used by the live path, by retries and by replay. */
  async process(event: StoredRawEvent, options: ProcessOptions): Promise<IngestResult> {
    const log = this.deps.logger.child({
      accountId: event.accountId,
      eventType: event.eventType,
      rawId: event.id,
    });
    try {
      if (!isArchivedEventType(event.eventType)) {
        await this.deps.raw.markProcessed(event.id);
        return result('empty');
      }
      const normalised = normaliseEvent(event.eventType, event.payload, {
        receivedAt: event.receivedAt.getTime(),
      });
      // Raw keys, not normalised output, decide privacy: content the normaliser ignores (edit
      // protocol messages carry the new text) must still be purged for untracked chats.
      const rawChats = messageEventChatJids(event.eventType, event.payload) ?? [];
      const isTracked = await this.trackingLookup(event.accountId, rawChats, normalised);
      const { changes } = filterByTracking(normalised, isTracked);

      await this.deps.writer.apply(event.accountId, changes, this.defaultTracked);

      const untracked = rawChats.length > 0 && rawChats.every((jid) => !isTracked(jid));
      if (untracked && options.purgeUntracked) await this.deps.raw.purgePayload(event.id);
      await this.deps.raw.markProcessed(event.id);

      if (untracked) return result('dropped');
      const keptContent = changes.messages.length + changes.edits.length + changes.deletions.length;
      return keptContent > 0 || hasMetadata(changes)
        ? result('stored', changes.messages)
        : result('empty');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error({ err: error }, 'failed to process event');
      await this.deps.raw.markFailed(event.id, message).catch((markError: unknown) => {
        log.error({ err: markError }, 'failed to record processing error');
      });
      return result('failed');
    }
  }

  /** Resolves the effective tracked flag for every chat this event touches. */
  private async trackingLookup(
    accountId: string,
    rawChats: string[],
    changes: ChangeSet,
  ): Promise<(chatJid: string) => boolean> {
    const chatJids = [
      ...rawChats,
      ...changes.messages.map((m) => m.chatJid),
      ...changes.edits.map((e) => e.chatJid),
      ...changes.deletions.map((d) => d.chatJid),
    ];
    const flags = await this.deps.writer.trackedFlags(accountId, chatJids);
    return (jid) => flags.get(jid) ?? this.defaultTracked;
  }
}

function hasMetadata(changes: ChangeSet): boolean {
  return (
    changes.contacts.length +
      changes.chats.length +
      changes.members.length +
      changes.memberLeaves.length >
    0
  );
}
