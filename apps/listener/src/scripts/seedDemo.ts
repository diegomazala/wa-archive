/**
 * Seeds a clearly fictional "demo" account so the web UI can be tried without pairing a phone.
 * Run: `pnpm demo:seed` (repo root). Safe to re-run: writes are idempotent. Remove with
 * `psql … -c "delete from accounts where id = 'demo'"`.
 */

import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { emptyChangeSet, type MessageRecord } from '@wa-archive/core';
import {
  connect,
  PgAccountStore,
  PgArchiveWriter,
  PgChatAdmin,
  PgMediaIndex,
} from '@wa-archive/db';
import { LocalMediaStorage } from '@wa-archive/storage';
import { loadConfig } from '../config.ts';

const ACCOUNT = 'demo';
const ME = '447700900000@s.whatsapp.net';
const CUSTOMER_A = '447700900101@s.whatsapp.net';
const CUSTOMER_B = '447700900102@s.whatsapp.net';
const STAFF_1 = '447700900201@s.whatsapp.net';
const STAFF_2_LID = '200000000000002@lid';
const TEAM = '120363000000000901@g.us';

/** Minimal valid PNG (solid colour) so the image bubble has something to show. */
function solidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buf) c = (crcTable[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(width).fill(rgb).flat())]);
  const pixels = deflateSync(Buffer.concat(Array(height).fill(row)));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', pixels),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function main(): Promise<void> {
  const config = loadConfig();
  const { db, close } = connect(config.databaseUrl);
  try {
    const now = Date.now();
    const at = (minutesAgo: number) => now - minutesAgo * 60_000;
    const msg = (
      m: Partial<MessageRecord> & Pick<MessageRecord, 'chatJid' | 'messageId'>,
    ): MessageRecord => ({
      senderJid: null,
      fromMe: false,
      sentAt: now,
      type: 'text',
      text: null,
      quotedMessageId: null,
      media: null,
      ...m,
    });

    await new PgAccountStore(db).upsert({ id: ACCOUNT, label: 'Demo (fictional)' });
    await new PgAccountStore(db).setStatus(ACCOUNT, 'connected', { meJid: ME });
    await new PgArchiveWriter(db).apply(
      ACCOUNT,
      {
        ...emptyChangeSet(),
        contacts: [
          {
            jid: CUSTOMER_A,
            lid: null,
            phoneJid: CUSTOMER_A,
            name: 'Mrs Example (Elm Road)',
            pushName: 'Jane',
          },
          {
            jid: CUSTOMER_B,
            lid: null,
            phoneJid: CUSTOMER_B,
            name: null,
            pushName: 'Sam (Oak Close)',
          },
          { jid: STAFF_1, lid: null, phoneJid: STAFF_1, name: 'Tom (crew)', pushName: 'Tom' },
          { jid: STAFF_2_LID, lid: STAFF_2_LID, phoneJid: null, name: null, pushName: 'Priya' },
        ],
        chats: [
          { jid: CUSTOMER_A, type: 'direct', name: null, lastMessageAt: null },
          { jid: CUSTOMER_B, type: 'direct', name: null, lastMessageAt: null },
          { jid: TEAM, type: 'group', name: 'Crew – South Round', lastMessageAt: null },
        ],
        members: [
          { chatJid: TEAM, memberJid: ME, role: 'superadmin', joinedAt: at(60 * 24 * 30) },
          { chatJid: TEAM, memberJid: STAFF_1, role: 'admin', joinedAt: at(60 * 24 * 20) },
          { chatJid: TEAM, memberJid: STAFF_2_LID, role: null, joinedAt: at(60 * 24 * 3) },
        ],
        messages: [
          msg({
            chatJid: CUSTOMER_A,
            messageId: 'demo-a1',
            senderJid: CUSTOMER_A,
            sentAt: at(60 * 26),
            text: 'Hi, could you do front and back windows this Thursday?',
          }),
          msg({
            chatJid: CUSTOMER_A,
            messageId: 'demo-a2',
            fromMe: true,
            sentAt: at(60 * 25),
            text: 'Of course! Thursday morning, between 9 and 11.',
            quotedMessageId: 'demo-a1',
          }),
          msg({
            chatJid: CUSTOMER_A,
            messageId: 'demo-a3',
            senderJid: CUSTOMER_A,
            sentAt: at(60 * 25 - 5),
            type: 'reaction',
            text: '👍',
            quotedMessageId: 'demo-a2',
          }),
          msg({
            chatJid: CUSTOMER_A,
            messageId: 'demo-a4',
            senderJid: CUSTOMER_A,
            sentAt: at(35),
            text: 'Gate code is 1234, the side gate sticks a bit.',
          }),
          msg({
            chatJid: CUSTOMER_B,
            messageId: 'demo-b1',
            senderJid: CUSTOMER_B,
            sentAt: at(60 * 5),
            text: 'Can I move my clean to next week?',
          }),
          msg({
            chatJid: CUSTOMER_B,
            messageId: 'demo-b2',
            fromMe: true,
            sentAt: at(60 * 4),
            text: 'No problem, moved to Tuesday 14th.',
          }),
          msg({
            chatJid: TEAM,
            messageId: 'demo-t1',
            fromMe: true,
            sentAt: at(90),
            text: 'Morning all, today: Elm Road, Oak Close, then the shops on the high street.',
          }),
          msg({
            chatJid: TEAM,
            messageId: 'demo-t2',
            senderJid: STAFF_1,
            sentAt: at(40),
            type: 'image',
            text: 'Elm Road done ✅',
            media: { mime: 'image/png', fileName: null, sizeBytes: null },
          }),
          msg({
            chatJid: TEAM,
            messageId: 'demo-t3',
            senderJid: STAFF_2_LID,
            sentAt: at(20),
            text: 'Running 10 min late for Oak Close, traffic on the A20',
          }),
          msg({
            chatJid: TEAM,
            messageId: 'demo-t4',
            senderJid: STAFF_1,
            sentAt: at(10),
            type: 'location',
            text: 'Oak Close · 51.45,0.05',
          }),
        ],
        edits: [
          {
            chatJid: CUSTOMER_B,
            messageId: 'demo-b2',
            text: 'No problem, moved to Tuesday 14th.',
            editedAt: at(60 * 4 - 2),
          },
        ],
      },
      true,
    );

    // Store a demo image so the media path is exercised end to end.
    const storage = new LocalMediaStorage(join(config.dataDir, 'media'));
    const blob = await storage.put(
      (async function* () {
        yield solidPng(320, 200, [26, 115, 232]);
      })(),
    );
    await new PgMediaIndex(db).recordStored(
      { accountId: ACCOUNT, chatJid: TEAM, messageId: 'demo-t2' },
      blob,
      'image/png',
    );
    for (const jid of [CUSTOMER_A, CUSTOMER_B, TEAM])
      await new PgChatAdmin(db).setTracked(ACCOUNT, jid, true);

    console.log('Seeded fictional account "demo". Start the UI with: pnpm web');
  } finally {
    await close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
