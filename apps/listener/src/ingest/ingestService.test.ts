import {
  type ArchiveWriter,
  type ChangeSet,
  PURGED_PAYLOAD,
  type RawEventFilter,
  type RawEventStore,
  type StoredRawEvent,
} from '@wa-archive/core';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import type { EventSpool, SpooledEvent } from './eventSpool.ts';
import { IngestService } from './ingestService.ts';

/** In-memory RawEventStore fake. */
class FakeRawStore implements RawEventStore {
  events: (StoredRawEvent & { processed: boolean; error: string | null })[] = [];
  failAppends = 0;
  async append(accountId: string, eventType: string, payload: unknown, receivedAt: Date) {
    if (this.failAppends > 0) {
      this.failAppends--;
      throw new Error('db unavailable');
    }
    const id = this.events.length + 1;
    this.events.push({
      id,
      accountId,
      eventType,
      payload,
      receivedAt,
      processed: false,
      error: null,
    });
    return id;
  }
  private find(id: number) {
    const event = this.events.find((e) => e.id === id);
    if (!event) throw new Error(`no event ${id}`);
    return event;
  }
  async markProcessed(id: number) {
    this.find(id).processed = true;
  }
  async markFailed(id: number, error: string) {
    this.find(id).error = error;
  }
  async purgePayload(id: number) {
    this.find(id).payload = PURGED_PAYLOAD;
  }
  async *iterate(_filter: RawEventFilter) {
    yield* this.events;
  }
}

/** ArchiveWriter fake recording applied change sets. */
class FakeWriter implements ArchiveWriter {
  applied: { changes: ChangeSet; defaultTracked: boolean }[] = [];
  flags = new Map<string, boolean>();
  failWith: Error | null = null;
  async trackedFlags() {
    return this.flags;
  }
  async apply(_accountId: string, changes: ChangeSet, defaultTracked: boolean) {
    if (this.failWith) throw this.failWith;
    this.applied.push({ changes, defaultTracked });
  }
}

const PN = '447700900123@s.whatsapp.net';
const upsert = {
  type: 'notify',
  message: {
    key: { remoteJid: PN, id: 'M1' },
    message: { conversation: 'hi' },
    messageTimestamp: 1_733_400_000,
    pushName: 'A',
  },
};

/** In-memory spool fake. */
class MemorySpool implements EventSpool {
  events: SpooledEvent[] = [];
  async write(event: SpooledEvent) {
    this.events.push(event);
  }
  async drain(handle: (event: SpooledEvent) => Promise<void>) {
    const pending = this.events.splice(0);
    for (const event of pending) await handle(event);
    return pending.length;
  }
}

function setup(captureMode: 'all' | 'allowlist') {
  const raw = new FakeRawStore();
  const writer = new FakeWriter();
  const spool = new MemorySpool();
  const service = new IngestService({
    raw,
    writer,
    captureMode,
    spool,
    logger: pino({ level: 'silent' }),
    now: () => new Date(1_733_400_100_000),
  });
  return { raw, writer, service, spool };
}

describe('IngestService', () => {
  it('stores raw first, then applies the normalised changes', async () => {
    const { raw, writer, service } = setup('all');
    expect((await service.ingest('acc', 'messages.upsert', upsert)).outcome).toBe('stored');
    expect(raw.events[0]).toMatchObject({ processed: true, payload: upsert });
    expect(writer.applied[0]?.defaultTracked).toBe(true);
    expect(writer.applied[0]?.changes.messages).toHaveLength(1);
  });

  it('drops and purges content of new chats in allowlist mode, keeping chat metadata', async () => {
    const { raw, writer, service } = setup('allowlist');
    expect((await service.ingest('acc', 'messages.upsert', upsert)).outcome).toBe('dropped');
    expect(raw.events[0]?.payload).toEqual(PURGED_PAYLOAD);
    expect(writer.applied[0]?.changes.messages).toEqual([]);
    expect(writer.applied[0]?.changes.contacts).toEqual([]);
    expect(writer.applied[0]?.changes.chats).toHaveLength(1);
    expect(writer.applied[0]?.defaultTracked).toBe(false);
  });

  it('respects stored flags over the capture-mode default', async () => {
    const { writer, service } = setup('allowlist');
    writer.flags.set(PN, true);
    expect((await service.ingest('acc', 'messages.upsert', upsert)).outcome).toBe('stored');

    const all = setup('all');
    all.writer.flags.set(PN, false);
    expect((await all.service.ingest('acc', 'messages.upsert', upsert)).outcome).toBe('dropped');
  });

  it('records failures on the raw event without throwing', async () => {
    const { raw, writer, service } = setup('all');
    writer.failWith = new Error('db down');
    expect((await service.ingest('acc', 'messages.upsert', upsert)).outcome).toBe('failed');
    expect(raw.events[0]).toMatchObject({ processed: false, error: 'db down' });
  });

  it('marks unknown event types as processed with nothing written', async () => {
    const { raw, writer, service } = setup('all');
    const outcome = await service.process(
      {
        id: await raw.append('acc', 'presence.update', {}, new Date()),
        accountId: 'acc',
        eventType: 'presence.update',
        payload: {},
        receivedAt: new Date(),
      },
      { purgeUntracked: true },
    );
    expect(outcome.outcome).toBe('empty');
    expect(writer.applied).toEqual([]);
    expect(raw.events[0]?.processed).toBe(true);
  });

  it('purges untracked edit protocol messages even though the normaliser ignores them', async () => {
    const { raw, service } = setup('allowlist');
    const editProtocol = {
      type: 'notify',
      message: {
        key: { remoteJid: PN, id: 'P1' },
        message: { protocolMessage: { type: 14, editedMessage: { conversation: 'secret' } } },
        messageTimestamp: 1_733_400_000,
      },
    };
    expect((await service.ingest('acc', 'messages.upsert', editProtocol)).outcome).toBe('dropped');
    expect(raw.events[0]?.payload).toEqual(PURGED_PAYLOAD);
  });

  it('never purges during replay', async () => {
    const { raw, service } = setup('allowlist');
    const id = await raw.append('acc', 'messages.upsert', upsert, new Date());
    const event = raw.events[0] as StoredRawEvent;
    expect((await service.process({ ...event, id }, { purgeUntracked: false })).outcome).toBe(
      'dropped',
    );
    expect(raw.events[0]?.payload).toEqual(upsert);
  });

  it('retries a failed raw insert once, then spools and later drains', async () => {
    const { raw, writer, service, spool } = setup('all');
    raw.failAppends = 1;
    expect((await service.ingest('acc', 'messages.upsert', upsert)).outcome).toBe('stored');

    raw.failAppends = 2;
    expect((await service.ingest('acc', 'messages.upsert', upsert)).outcome).toBe('spooled');
    expect(spool.events).toHaveLength(1);

    expect(await service.drainSpool()).toBe(1);
    expect(spool.events).toHaveLength(0);
    expect(raw.events).toHaveLength(2);
    expect(writer.applied).toHaveLength(2);
  });
});
