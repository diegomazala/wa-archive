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
import { IngestService } from './ingestService.ts';

/** In-memory RawEventStore fake. */
class FakeRawStore implements RawEventStore {
  events: (StoredRawEvent & { processed: boolean; error: string | null })[] = [];
  async append(accountId: string, eventType: string, payload: unknown, receivedAt: Date) {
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

function setup(captureMode: 'all' | 'allowlist') {
  const raw = new FakeRawStore();
  const writer = new FakeWriter();
  const service = new IngestService({
    raw,
    writer,
    captureMode,
    logger: pino({ level: 'silent' }),
    now: () => new Date(1_733_400_100_000),
  });
  return { raw, writer, service };
}

describe('IngestService', () => {
  it('stores raw first, then applies the normalised changes', async () => {
    const { raw, writer, service } = setup('all');
    expect(await service.ingest('acc', 'messages.upsert', upsert)).toBe('stored');
    expect(raw.events[0]).toMatchObject({ processed: true, payload: upsert });
    expect(writer.applied[0]?.defaultTracked).toBe(true);
    expect(writer.applied[0]?.changes.messages).toHaveLength(1);
  });

  it('drops and purges content of new chats in allowlist mode, keeping chat metadata', async () => {
    const { raw, writer, service } = setup('allowlist');
    expect(await service.ingest('acc', 'messages.upsert', upsert)).toBe('dropped');
    expect(raw.events[0]?.payload).toEqual(PURGED_PAYLOAD);
    expect(writer.applied[0]?.changes.messages).toEqual([]);
    expect(writer.applied[0]?.changes.contacts).toEqual([]);
    expect(writer.applied[0]?.changes.chats).toHaveLength(1);
    expect(writer.applied[0]?.defaultTracked).toBe(false);
  });

  it('respects stored flags over the capture-mode default', async () => {
    const { writer, service } = setup('allowlist');
    writer.flags.set(PN, true);
    expect(await service.ingest('acc', 'messages.upsert', upsert)).toBe('stored');

    const all = setup('all');
    all.writer.flags.set(PN, false);
    expect(await all.service.ingest('acc', 'messages.upsert', upsert)).toBe('dropped');
  });

  it('records failures on the raw event without throwing', async () => {
    const { raw, writer, service } = setup('all');
    writer.failWith = new Error('db down');
    expect(await service.ingest('acc', 'messages.upsert', upsert)).toBe('failed');
    expect(raw.events[0]).toMatchObject({ processed: false, error: 'db down' });
  });

  it('marks unknown event types as processed with nothing written', async () => {
    const { raw, writer, service } = setup('all');
    const outcome = await service.process({
      id: await raw.append('acc', 'presence.update', {}, new Date()),
      accountId: 'acc',
      eventType: 'presence.update',
      payload: {},
      receivedAt: new Date(),
    });
    expect(outcome).toBe('empty');
    expect(writer.applied).toEqual([]);
    expect(raw.events[0]?.processed).toBe(true);
  });
});
