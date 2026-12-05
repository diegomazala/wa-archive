/**
 * Orchestrates one inbound event: persist raw → normalise → apply tracking policy → write.
 * Depends only on core ports, so it is unit-testable with in-memory fakes.
 */

import {
  type ArchivedEventType,
  type ArchiveWriter,
  type CaptureMode,
  type ChangeSet,
  filterByTracking,
  isArchivedEventType,
  normaliseEvent,
  type RawEventStore,
  type StoredRawEvent,
} from '@wa-archive/core';
import type { Logger } from '../logger.ts';

/** Collaborators of the ingest service. */
export interface IngestDeps {
  raw: RawEventStore;
  writer: ArchiveWriter;
  captureMode: CaptureMode;
  logger: Logger;
  /** Injectable clock for deterministic tests. */
  now?: () => Date;
}

/** Outcome of processing one event, mostly useful for logs, tests and replay stats. */
export type IngestOutcome = 'stored' | 'dropped' | 'empty' | 'failed';

/** Ingests events for any account. Never throws for a bad event; the raw row keeps the error. */
export class IngestService {
  private readonly now: () => Date;

  constructor(private readonly deps: IngestDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** New chats are tracked by default only in `all` mode. */
  private get defaultTracked(): boolean {
    return this.deps.captureMode === 'all';
  }

  /**
   * Live path: persists the raw event first (its own statement), then processes it.
   * If the raw insert itself fails, the error propagates: losing the raw copy must be loud.
   */
  async ingest(
    accountId: string,
    eventType: ArchivedEventType,
    payload: unknown,
  ): Promise<IngestOutcome> {
    const receivedAt = this.now();
    const id = await this.deps.raw.append(accountId, eventType, payload, receivedAt);
    return this.process({ id, accountId, eventType, payload, receivedAt });
  }

  /** Processes an already-persisted event. Used by the live path and by replay. */
  async process(event: StoredRawEvent): Promise<IngestOutcome> {
    const log = this.deps.logger.child({
      accountId: event.accountId,
      eventType: event.eventType,
      rawId: event.id,
    });
    try {
      if (!isArchivedEventType(event.eventType)) {
        await this.deps.raw.markProcessed(event.id);
        return 'empty';
      }
      const normalised = normaliseEvent(event.eventType, event.payload, {
        receivedAt: event.receivedAt.getTime(),
      });
      const { changes, dropped } = await this.applyTracking(event.accountId, normalised);

      await this.deps.writer.apply(event.accountId, changes, this.defaultTracked);

      const keptContent = changes.messages.length + changes.edits.length + changes.deletions.length;
      if (dropped > 0 && keptContent === 0) {
        // Message events are stored one per message, so purging removes only untracked content.
        await this.deps.raw.purgePayload(event.id);
      }
      await this.deps.raw.markProcessed(event.id);

      if (dropped > 0 && keptContent === 0) return 'dropped';
      return keptContent > 0 || hasMetadata(changes) ? 'stored' : 'empty';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error({ err: error }, 'failed to process event');
      await this.deps.raw.markFailed(event.id, message).catch((markError: unknown) => {
        log.error({ err: markError }, 'failed to record processing error');
      });
      return 'failed';
    }
  }

  /** Looks up stored tracked flags and filters out content of untracked chats. */
  private async applyTracking(accountId: string, changes: ChangeSet) {
    const chatJids = [
      ...changes.messages.map((m) => m.chatJid),
      ...changes.edits.map((e) => e.chatJid),
      ...changes.deletions.map((d) => d.chatJid),
    ];
    const flags = await this.deps.writer.trackedFlags(accountId, chatJids);
    return filterByTracking(changes, (jid) => flags.get(jid) ?? this.defaultTracked);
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
