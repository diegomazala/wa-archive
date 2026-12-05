/**
 * End-to-end ingest against real Postgres: Baileys protobuf objects → JSON-safe raw payloads →
 * normalise → write, then replay must rebuild identical tables.
 */

import {
  chats,
  contacts,
  type DbConnection,
  messages,
  PgAccountStore,
  PgArchiveWriter,
  PgChatAdmin,
  PgRawEventStore,
} from '@wa-archive/db';
import { openTestDb, resetTestDb, TEST_DATABASE_URL } from '@wa-archive/db/testing';
import { proto } from 'baileys';
import { asc, sql } from 'drizzle-orm';
import pino from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { toJsonSafe } from '../serialise.ts';
import { IngestService } from './ingestService.ts';

const ACCOUNT = 'e2e';
const PN = '447700900123@s.whatsapp.net';
const LID = '123456789012345@lid';
const GROUP = '120363000000000001@g.us';
const TS = 1_733_400_000;

/** Builds a real protobuf WebMessageInfo, as Baileys emits, with Long timestamps and enums. */
function protoMessage(fields: Record<string, unknown>) {
  return proto.WebMessageInfo.fromObject(fields);
}

describe.skipIf(!TEST_DATABASE_URL)('ingest end-to-end', () => {
  let conn: DbConnection;
  let service: IngestService;
  let raw: PgRawEventStore;

  beforeAll(async () => {
    conn = await openTestDb();
    raw = new PgRawEventStore(conn.db);
    service = new IngestService({
      raw,
      writer: new PgArchiveWriter(conn.db),
      captureMode: 'all',
      logger: pino({ level: 'silent' }),
    });
  });
  afterAll(async () => conn?.close());
  beforeEach(async () => {
    await resetTestDb(conn);
    await new PgAccountStore(conn.db).upsert({ id: ACCOUNT, label: 'E2E' });
  });

  async function feed() {
    const events: [Parameters<IngestService['ingest']>[1], unknown][] = [
      [
        'groups.upsert',
        [
          {
            id: GROUP,
            subject: 'Team South',
            participants: [{ id: LID, phoneNumber: PN, admin: 'admin' }],
          },
        ],
      ],
      [
        'messages.upsert',
        {
          type: 'notify',
          message: protoMessage({
            key: { remoteJid: GROUP, id: 'G1', participant: LID },
            message: {
              imageMessage: {
                caption: 'Before',
                mimetype: 'image/jpeg',
                fileLength: 1234,
                jpegThumbnail: Buffer.from([1, 2, 3]),
              },
            },
            messageTimestamp: TS,
            pushName: 'Bob',
          }),
        },
      ],
      [
        'messages.upsert',
        {
          type: 'notify',
          message: protoMessage({
            key: { remoteJid: PN, id: 'D1', fromMe: true },
            message: { conversation: 'See you Tuesday' },
            messageTimestamp: TS + 10,
          }),
        },
      ],
      // Decryption placeholder (enum becomes the name "CIPHERTEXT" after toJSON): must be skipped.
      [
        'messages.upsert',
        {
          type: 'notify',
          message: protoMessage({
            key: { remoteJid: PN, id: 'D2' },
            messageStubType: 2,
            messageTimestamp: TS + 11,
          }),
        },
      ],
      [
        'messages.update',
        {
          key: { remoteJid: PN, id: 'D1', fromMe: true },
          update: {
            message: { editedMessage: { message: { conversation: 'See you Wednesday' } } },
            messageTimestamp: TS + 20,
          },
        },
      ],
      [
        'messages.update',
        {
          key: { remoteJid: GROUP, id: 'G1', participant: LID },
          update: { message: null, messageStubType: 1 },
        },
      ],
    ];
    for (const [type, payload] of events) {
      expect((await service.ingest(ACCOUNT, type, toJsonSafe(payload))).outcome).not.toBe('failed');
    }
  }

  async function snapshot() {
    return {
      messages: await conn.db.select().from(messages).orderBy(asc(messages.messageId)),
      chats: await conn.db
        .select({
          jid: chats.jid,
          name: chats.name,
          type: chats.type,
          lastMessageAt: chats.lastMessageAt,
        })
        .from(chats)
        .orderBy(asc(chats.jid)),
      contacts: await conn.db
        .select({ jid: contacts.jid, lid: contacts.lid, pushName: contacts.pushName })
        .from(contacts),
    };
  }

  it('archives protobuf payloads correctly', async () => {
    await feed();
    const snap = await snapshot();

    expect(snap.messages.map((m) => m.messageId)).toEqual(['D1', 'G1']);
    expect(snap.messages[0]).toMatchObject({
      chatJid: PN,
      fromMe: true,
      text: 'See you Wednesday',
      editedAt: new Date((TS + 20) * 1000),
    });
    expect(snap.messages[1]).toMatchObject({
      chatJid: GROUP,
      // The key carried only a LID; it is stored as-is (read side resolves names via contacts.lid).
      senderJid: LID,
      type: 'image',
      text: 'Before',
      mediaSizeBytes: 1234,
    });
    expect(snap.messages[1]?.deletedAt).toBeInstanceOf(Date);
    expect(snap.chats).toEqual([
      {
        jid: GROUP,
        name: 'Team South',
        type: 'group',
        lastMessageAt: new Date(TS * 1000),
      },
      {
        jid: PN,
        name: null,
        type: 'direct',
        lastMessageAt: new Date((TS + 10) * 1000),
      },
    ]);

    const failed = await conn.db.execute(
      sql`select count(*)::int as n from raw_events where error is not null`,
    );
    expect(failed.rows[0]).toEqual({ n: 0 });
  });

  it('replay rebuilds identical tables', async () => {
    await feed();
    const before = await snapshot();
    await conn.db.execute(sql`truncate messages, chats, contacts, chat_members`);
    for await (const event of raw.iterate({ accountId: ACCOUNT })) {
      await service.process(event, { purgeUntracked: false });
    }
    expect(await snapshot()).toEqual(before);
  });

  it('stores full-text search vectors', async () => {
    await feed();
    const hits = await conn.db.execute(
      sql`select message_id from messages where search @@ plainto_tsquery('simple', 'wednesday')`,
    );
    expect(hits.rows).toEqual([{ message_id: 'D1' }]);
  });

  it('allowlist: tracking survives a rebuild and replay never purges', async () => {
    const allowlist = new IngestService({
      raw,
      writer: new PgArchiveWriter(conn.db),
      captureMode: 'allowlist',
      logger: pino({ level: 'silent' }),
    });
    const text = (id: string, ts: number) => ({
      type: 'notify',
      message: { key: { remoteJid: PN, id }, message: { conversation: id }, messageTimestamp: ts },
    });

    // First message arrives while the chat is untracked: dropped and purged.
    expect((await allowlist.ingest(ACCOUNT, 'messages.upsert', text('early', TS))).outcome).toBe(
      'dropped',
    );
    // The user turns tracking on; later messages are stored.
    expect(await new PgChatAdmin(conn.db).setTracked(ACCOUNT, PN, true)).toBe(true);
    expect((await allowlist.ingest(ACCOUNT, 'messages.upsert', text('late', TS + 1))).outcome).toBe(
      'stored',
    );

    // Rebuild: archive tables are emptied, chat_tracking is not.
    await conn.db.execute(sql`truncate messages, chats, contacts, chat_members`);
    for await (const event of raw.iterate({ accountId: ACCOUNT })) {
      await allowlist.process(event, { purgeUntracked: false });
    }
    const rows = await conn.db.select({ id: messages.messageId }).from(messages);
    expect(rows).toEqual([{ id: 'late' }]);
    const payloads = await conn.db.execute(sql`select payload from raw_events order by id`);
    expect(payloads.rows.map((r) => JSON.stringify(r.payload).includes('late'))).toEqual([
      false,
      true,
    ]);
  });
});
