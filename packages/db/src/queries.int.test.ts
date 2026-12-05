import {
  emptyChangeSet,
  HIGHLIGHT_END,
  HIGHLIGHT_START,
  type MessageRecord,
} from '@wa-archive/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PgAccountStore } from './accountStore.ts';
import { PgArchiveWriter } from './archiveWriter.ts';
import { PgChatAdmin } from './chatAdmin.ts';
import type { DbConnection } from './client.ts';
import { PgMediaIndex } from './mediaIndex.ts';
import { PgArchiveQueries } from './queries.ts';
import { openTestDb, resetTestDb, TEST_DATABASE_URL } from './testing.ts';

const A = 'acc';
const ALICE = '447700900001@s.whatsapp.net';
const ALICE_LID = '111@lid';
const BOB = '447700900002@s.whatsapp.net';
const GROUP = '120363000000000001@g.us';
const T0 = Date.UTC(2026, 11, 5, 10);

function msg(overrides: Partial<MessageRecord>): MessageRecord {
  return {
    chatJid: ALICE,
    messageId: 'x',
    senderJid: ALICE,
    fromMe: false,
    sentAt: T0,
    type: 'text',
    text: null,
    quotedMessageId: null,
    media: null,
    ...overrides,
  };
}

describe.skipIf(!TEST_DATABASE_URL)('PgArchiveQueries', () => {
  let conn: DbConnection;
  let queries: PgArchiveQueries;

  beforeAll(async () => {
    conn = await openTestDb();
    queries = new PgArchiveQueries(conn.db);
  });
  afterAll(async () => conn?.close());

  beforeEach(async () => {
    await resetTestDb(conn);
    await new PgAccountStore(conn.db).upsert({ id: A, label: 'Acc' });
    const writer = new PgArchiveWriter(conn.db);
    await writer.apply(
      A,
      {
        ...emptyChangeSet(),
        contacts: [
          { jid: ALICE, lid: ALICE_LID, phoneJid: ALICE, name: 'Alice', pushName: 'Ali' },
          { jid: BOB, lid: null, phoneJid: BOB, name: null, pushName: 'Bob' },
        ],
        chats: [
          { jid: ALICE, type: 'direct', name: null, lastMessageAt: T0 + 2000 },
          { jid: GROUP, type: 'group', name: 'Team South', lastMessageAt: T0 + 5000 },
        ],
        members: [
          { chatJid: GROUP, memberJid: ALICE_LID, role: 'admin', joinedAt: null },
          { chatJid: GROUP, memberJid: BOB, role: null, joinedAt: null },
        ],
        messages: [
          msg({ messageId: 'd1', text: 'Can you clean the windows on Tuesday?' }),
          msg({
            messageId: 'd2',
            fromMe: true,
            senderJid: null,
            sentAt: T0 + 2000,
            text: 'Yes, Tuesday works',
            quotedMessageId: 'd1',
          }),
          msg({
            messageId: 'r1',
            type: 'reaction',
            text: '👍',
            quotedMessageId: 'd2',
            sentAt: T0 + 3000,
          }),
          msg({
            chatJid: GROUP,
            messageId: 'g1',
            senderJid: ALICE_LID,
            sentAt: T0 + 4000,
            type: 'image',
            text: 'Done',
            media: { mime: 'image/jpeg', fileName: null, sizeBytes: 3 },
          }),
          msg({
            chatJid: GROUP,
            messageId: 'g2',
            senderJid: BOB,
            sentAt: T0 + 5000,
            text: 'Great job',
          }),
        ],
      },
      true,
    );
    await new PgMediaIndex(conn.db).recordStored(
      { accountId: A, chatJid: GROUP, messageId: 'g1' },
      { key: 'b'.repeat(64), sizeBytes: 3, storagePath: 'bb/x' },
      'image/jpeg',
    );
  });

  it('lists chats with resolved names and last message preview', async () => {
    const chats = await queries.listChats({ accountId: A });
    expect(chats.map((c) => [c.jid, c.name, c.lastText, c.lastSenderName])).toEqual([
      [GROUP, 'Team South', 'Great job', 'Bob'],
      [ALICE, 'Alice', 'Yes, Tuesday works', null],
    ]);
    expect((await queries.listChats({ filter: 'groups' })).map((c) => c.jid)).toEqual([GROUP]);
    await new PgChatAdmin(conn.db).setTracked(A, GROUP, false);
    expect((await queries.listChats({ filter: 'tracked' })).map((c) => c.jid)).toEqual([ALICE]);
  });

  it('returns chat details with counts', async () => {
    expect(await queries.getChat(A, GROUP)).toMatchObject({
      name: 'Team South',
      memberCount: 2,
      messageCount: 2,
    });
    expect(await queries.getChat(A, ALICE)).toMatchObject({ memberCount: null, messageCount: 2 });
    expect(await queries.getChat(A, 'nope')).toBeNull();
  });

  it('lists messages chronologically with quotes, reactions and LID-resolved senders', async () => {
    const { messages: direct, hasOlder, hasNewer } = await queries.listMessages(A, ALICE);
    expect(direct.map((m) => m.messageId)).toEqual(['d1', 'd2']);
    expect([hasOlder, hasNewer]).toEqual([false, false]);
    expect(direct[1]).toMatchObject({
      quotedText: 'Can you clean the windows on Tuesday?',
      quotedSenderName: 'Alice',
      reactions: [{ emoji: '👍', count: 1 }],
    });

    const { messages: group } = await queries.listMessages(A, GROUP);
    expect(group[0]).toMatchObject({
      senderName: 'Alice',
      mediaStatus: 'stored',
      mediaKey: 'b'.repeat(64),
    });

    const page = await queries.listMessages(A, ALICE, {
      before: { sentAt: new Date(T0 + 2000), messageId: 'd2' },
      limit: 10,
    });
    expect(page.messages.map((m) => m.messageId)).toEqual(['d1']);
    expect(page.hasNewer).toBe(true);
  });

  it('lists groups, members and contacts', async () => {
    expect(await queries.listGroups(A)).toMatchObject([
      { jid: GROUP, memberCount: 2, messageCount: 2 },
    ]);
    const members = await queries.listGroupMembers(A, GROUP);
    expect(members.map((m) => [m.name, m.role, m.phoneJid])).toEqual([
      ['Alice', 'admin', ALICE],
      ['Bob', 'member', BOB],
    ]);
    const contacts = await queries.listContacts(A);
    expect(contacts.find((c) => c.jid === ALICE)).toMatchObject({
      groupsInCommon: 1,
      lastMessageAt: new Date(T0 + 4000),
    });
  });

  it('searches with highlighted snippets', async () => {
    const hits = await queries.search('tuesday');
    expect(hits.map((h) => h.messageId)).toEqual(['d2', 'd1']);
    expect(hits[0]?.snippet).toContain(`${HIGHLIGHT_START}Tuesday${HIGHLIGHT_END}`);
    expect(await queries.search('   ')).toEqual([]);
  });

  it('returns media metadata and accounts', async () => {
    expect(await queries.getMedia('b'.repeat(64))).toEqual({
      key: 'b'.repeat(64),
      mime: 'image/jpeg',
      sizeBytes: 3,
    });
    expect(await queries.listAccounts()).toMatchObject([
      { id: A, label: 'Acc', status: 'pairing' },
    ]);
    const [chat] = await queries.listChats({ filter: 'direct' });
    expect(chat?.lastMessageAt).toEqual(new Date(T0 + 2000));
    const [first] = (await queries.listMessages(A, ALICE)).messages;
    expect(first?.sentAt).toEqual(new Date(T0));
  });

  it('pages without losing messages that share a timestamp, and centres on a focus', async () => {
    const writer = new PgArchiveWriter(conn.db);
    const burst = Array.from({ length: 7 }, (_, i) =>
      msg({
        chatJid: BOB,
        messageId: `b${i}`,
        senderJid: BOB,
        sentAt: T0 + Math.floor(i / 5) * 1000,
        text: `#${i}`,
      }),
    );
    await writer.apply(
      A,
      {
        ...emptyChangeSet(),
        chats: [{ jid: BOB, type: 'direct', name: null, lastMessageAt: null }],
        messages: burst,
      },
      true,
    );

    const seen: string[] = [];
    let page = await queries.listMessages(A, BOB, { limit: 2 });
    seen.unshift(...page.messages.map((m) => m.messageId));
    while (page.hasOlder) {
      const first = page.messages[0];
      if (!first) break;
      page = await queries.listMessages(A, BOB, { limit: 2, before: first });
      seen.unshift(...page.messages.map((m) => m.messageId));
    }
    expect(new Set(seen).size).toBe(7);

    const around = await queries.listMessages(A, BOB, { around: 'b3', limit: 4 });
    expect(around.messages.map((m) => m.messageId)).toContain('b3');
    expect(around.hasOlder && around.hasNewer).toBe(true);
    // Unknown focus falls back to the latest page.
    expect((await queries.listMessages(A, BOB, { around: 'nope', limit: 2 })).hasNewer).toBe(false);
  });
});
