import {
  type ChangeSet,
  emptyChangeSet,
  type MessageRecord,
  PURGED_PAYLOAD,
} from '@wa-archive/core';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PgAccountStore } from './accountStore.ts';
import { PgArchiveWriter } from './archiveWriter.ts';
import { PgChatAdmin } from './chatAdmin.ts';
import type { DbConnection } from './client.ts';
import { PgMediaIndex } from './mediaIndex.ts';
import { PgRawEventStore } from './rawEventStore.ts';
import { chatMembers, chats, contacts, media, messages } from './schema.ts';
import { openTestDb, resetTestDb, TEST_DATABASE_URL } from './testing.ts';

const ACCOUNT = 'test';
const PN = '447700900123@s.whatsapp.net';
const GROUP = '120363000000000001@g.us';

function message(overrides: Partial<MessageRecord> = {}): MessageRecord {
  return {
    chatJid: PN,
    messageId: 'M1',
    senderJid: PN,
    fromMe: false,
    sentAt: 1_733_400_000_000,
    type: 'text',
    text: 'original',
    quotedMessageId: null,
    media: null,
    ...overrides,
  };
}

describe.skipIf(!TEST_DATABASE_URL)('Postgres stores', () => {
  let conn: DbConnection;
  let writer: PgArchiveWriter;
  let raw: PgRawEventStore;
  let accounts: PgAccountStore;

  beforeAll(async () => {
    conn = await openTestDb();
    writer = new PgArchiveWriter(conn.db);
    raw = new PgRawEventStore(conn.db);
    accounts = new PgAccountStore(conn.db);
  });
  afterAll(async () => conn?.close());
  beforeEach(async () => {
    await resetTestDb(conn);
    await accounts.upsert({ id: ACCOUNT, label: 'Test' });
  });

  it('applies a change set idempotently', async () => {
    const changes: ChangeSet = {
      ...emptyChangeSet(),
      contacts: [{ jid: PN, lid: null, phoneJid: PN, name: null, pushName: 'Alice' }],
      chats: [{ jid: PN, type: 'direct', name: null, lastMessageAt: 1_733_400_000_000 }],
      messages: [
        message({ media: { mime: 'image/jpeg', fileName: null, sizeBytes: 10 }, type: 'image' }),
      ],
    };
    await writer.apply(ACCOUNT, changes, true);
    await writer.apply(ACCOUNT, changes, true);

    const rows = await conn.db.select().from(messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'image', mediaMime: 'image/jpeg', mediaSizeBytes: 10 });
    expect(await conn.db.select().from(chats)).toHaveLength(1);
  });

  it('keeps known contact fields when later events omit them', async () => {
    const base = { jid: PN, lid: null, phoneJid: PN };
    await writer.apply(
      ACCOUNT,
      { ...emptyChangeSet(), contacts: [{ ...base, name: 'Alice (customer)', pushName: null }] },
      true,
    );
    await writer.apply(
      ACCOUNT,
      { ...emptyChangeSet(), contacts: [{ ...base, name: null, pushName: 'Ali' }] },
      true,
    );
    const [row] = await conn.db.select().from(contacts);
    expect(row).toMatchObject({ name: 'Alice (customer)', pushName: 'Ali' });
  });

  it('sets tracked only on insert and never moves last_message_at backwards', async () => {
    await writer.apply(
      ACCOUNT,
      { ...emptyChangeSet(), chats: [{ jid: PN, type: 'direct', name: 'A', lastMessageAt: 2000 }] },
      false,
    );
    await writer.apply(
      ACCOUNT,
      {
        ...emptyChangeSet(),
        chats: [{ jid: PN, type: 'direct', name: null, lastMessageAt: 1000 }],
      },
      true,
    );
    const [row] = await conn.db.select().from(chats);
    expect(row).toMatchObject({ name: 'A', lastMessageAt: new Date(2000) });
    expect(await writer.trackedFlags(ACCOUNT, [PN, 'other@s.whatsapp.net'])).toEqual(
      new Map([[PN, false]]),
    );
  });

  it('applies edits in order and keeps original text on delete', async () => {
    await writer.apply(ACCOUNT, { ...emptyChangeSet(), messages: [message()] }, true);
    const edit = (text: string, editedAt: number) => ({
      chatJid: PN,
      messageId: 'M1',
      text,
      editedAt,
    });
    await writer.apply(ACCOUNT, { ...emptyChangeSet(), edits: [edit('newer', 3000)] }, true);
    await writer.apply(ACCOUNT, { ...emptyChangeSet(), edits: [edit('older', 2000)] }, true);
    await writer.apply(
      ACCOUNT,
      { ...emptyChangeSet(), deletions: [{ chatJid: PN, messageId: 'M1', deletedAt: 4000 }] },
      true,
    );
    await writer.apply(
      ACCOUNT,
      { ...emptyChangeSet(), deletions: [{ chatJid: PN, messageId: 'M1', deletedAt: 5000 }] },
      true,
    );
    // Re-delivery of the original must not undo the edit.
    await writer.apply(ACCOUNT, { ...emptyChangeSet(), messages: [message()] }, true);

    const [row] = await conn.db.select().from(messages);
    expect(row).toMatchObject({
      text: 'newer',
      editedAt: new Date(3000),
      deletedAt: new Date(4000),
    });
  });

  it('tracks group membership, roles and departures', async () => {
    const member = (role: 'admin' | 'member' | null, joinedAt: number | null) => ({
      chatJid: GROUP,
      memberJid: PN,
      role,
      joinedAt,
    });
    await writer.apply(ACCOUNT, { ...emptyChangeSet(), members: [member('admin', null)] }, true);
    await writer.apply(
      ACCOUNT,
      { ...emptyChangeSet(), memberLeaves: [{ chatJid: GROUP, memberJid: PN, leftAt: 5000 }] },
      true,
    );
    let [row] = await conn.db.select().from(chatMembers);
    expect(row).toMatchObject({ role: 'admin', leftAt: new Date(5000) });

    // Re-add without a role: back in the group, role untouched, join time recorded.
    await writer.apply(ACCOUNT, { ...emptyChangeSet(), members: [member(null, 6000)] }, true);
    [row] = await conn.db.select().from(chatMembers);
    expect(row).toMatchObject({ role: 'admin', leftAt: null, joinedAt: new Date(6000) });
  });

  it('merges duplicate keys within one change set', async () => {
    await writer.apply(
      ACCOUNT,
      {
        ...emptyChangeSet(),
        contacts: [
          { jid: PN, lid: null, phoneJid: PN, name: 'A', pushName: null },
          { jid: PN, lid: '1@lid', phoneJid: PN, name: null, pushName: 'B' },
        ],
        messages: [message(), message()],
      },
      true,
    );
    const [row] = await conn.db
      .select()
      .from(contacts)
      .where(and(eq(contacts.accountId, ACCOUNT), eq(contacts.jid, PN)));
    expect(row).toMatchObject({ name: 'A', lid: '1@lid', pushName: 'B' });
  });

  it('appends, iterates in order, marks and purges raw events', async () => {
    const at = new Date(1_733_400_000_000);
    const ids = [];
    for (let i = 0; i < 5; i++)
      ids.push(await raw.append(ACCOUNT, 'messages.upsert', { n: i, bytes: 'x' }, at));
    await raw.markProcessed(ids[0] as number);
    await raw.markFailed(ids[1] as number, 'boom');
    await raw.purgePayload(ids[2] as number);

    const seen = [];
    for await (const event of raw.iterate({ accountId: ACCOUNT }, 2)) seen.push(event);
    expect(seen.map((e) => e.id)).toEqual(ids);
    expect(seen[2]?.payload).toEqual(PURGED_PAYLOAD);
    expect(seen[4]?.payload).toEqual({ n: 4, bytes: 'x' });
  });

  it('manages account status and identity', async () => {
    await accounts.setStatus(ACCOUNT, 'connected', { meJid: PN });
    await accounts.setStatus(ACCOUNT, 'disconnected');
    expect(await accounts.get(ACCOUNT)).toMatchObject({ status: 'disconnected', meJid: PN });
    await accounts.setStatus(ACCOUNT, 'logged_out');
    expect(await accounts.listActive()).toEqual([]);
  });

  it('resolves LID-only contact records to the existing phone-number row', async () => {
    const lid = '123456789012345@lid';
    await writer.apply(
      ACCOUNT,
      {
        ...emptyChangeSet(),
        contacts: [{ jid: PN, lid, phoneJid: PN, name: 'Alice', pushName: null }],
      },
      true,
    );
    await writer.apply(
      ACCOUNT,
      {
        ...emptyChangeSet(),
        contacts: [{ jid: lid, lid, phoneJid: null, name: null, pushName: 'Ali' }],
      },
      true,
    );
    const rows = await conn.db.select().from(contacts);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ jid: PN, lid, name: 'Alice', pushName: 'Ali' });
  });

  it('tracks media download state and dedupes blobs across messages', async () => {
    const image = (messageId: string) =>
      message({
        messageId,
        type: 'image',
        media: { mime: 'image/jpeg', fileName: null, sizeBytes: 4 },
      });
    await writer.apply(
      ACCOUNT,
      {
        ...emptyChangeSet(),
        messages: [image('A'), image('B'), image('C'), message({ messageId: 'T' })],
      },
      true,
    );

    const index = new PgMediaIndex(conn.db);
    const blob = { key: 'a'.repeat(64), sizeBytes: 4, storagePath: `aa/${'a'.repeat(64)}` };
    await index.recordStored(
      { accountId: ACCOUNT, chatJid: PN, messageId: 'A' },
      blob,
      'image/jpeg',
    );
    await index.recordStored(
      { accountId: ACCOUNT, chatJid: PN, messageId: 'B' },
      blob,
      'image/jpeg',
    );
    await index.setStatus({ accountId: ACCOUNT, chatJid: PN, messageId: 'C' }, 'expired');

    const rows = await conn.db
      .select({ id: messages.messageId, status: messages.mediaStatus, key: messages.mediaKey })
      .from(messages)
      .orderBy(messages.messageId);
    expect(rows).toEqual([
      { id: 'A', status: 'stored', key: blob.key },
      { id: 'B', status: 'stored', key: blob.key },
      { id: 'C', status: 'expired', key: null },
      { id: 'T', status: null, key: null },
    ]);
    expect(await conn.db.select().from(media)).toHaveLength(1);
  });

  it('never downgrades stored media and resumes pending media from raw events', async () => {
    const image = (messageId: string) =>
      message({
        messageId,
        type: 'image',
        media: { mime: 'image/jpeg', fileName: null, sizeBytes: 4 },
      });
    await writer.apply(
      ACCOUNT,
      {
        ...emptyChangeSet(),
        chats: [{ jid: PN, type: 'direct', name: null, lastMessageAt: 1 }],
        messages: [image('S'), image('P')],
      },
      true,
    );
    const index = new PgMediaIndex(conn.db);
    const refS = { accountId: ACCOUNT, chatJid: PN, messageId: 'S' };
    const refP = { accountId: ACCOUNT, chatJid: PN, messageId: 'P' };
    await index.recordStored(
      refS,
      { key: 'c'.repeat(64), sizeBytes: 4, storagePath: 'cc/c' },
      'image/jpeg',
    );
    await index.setStatus(refS, 'failed');
    expect(await index.needsDownload(refS)).toBe(false);
    expect(await index.needsDownload(refP)).toBe(true);

    const rawMessage = {
      key: { remoteJid: PN, id: 'P' },
      message: { imageMessage: { mediaKey: 'a2V5' } },
    };
    await raw.append(
      ACCOUNT,
      'messages.upsert',
      { type: 'notify', message: rawMessage },
      new Date(),
    );
    expect(await index.pendingMedia(10)).toEqual([
      { ref: refP, mime: 'image/jpeg', sizeBytes: 4, rawMessage },
    ]);

    // Untracked chats are never downloaded.
    await new PgChatAdmin(conn.db).setTracked(ACCOUNT, PN, false);
    expect(await index.needsDownload(refP)).toBe(false);
    expect(await index.pendingMedia(10)).toEqual([]);
    const [row] = await conn.db
      .select({ status: messages.mediaStatus })
      .from(messages)
      .where(eq(messages.messageId, 'S'));
    expect(row?.status).toBe('stored');
  });
});
