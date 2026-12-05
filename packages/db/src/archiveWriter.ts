/** Postgres implementation of ArchiveWriter: applies a ChangeSet in one transaction. */

import {
  type ArchiveWriter,
  type ChangeSet,
  type ChatRecord,
  type ContactRecord,
  isLidJid,
  type MemberLeave,
  type MemberUpsert,
  type MessageDeletion,
  type MessageEdit,
  type MessageRecord,
} from '@wa-archive/core';
import { and, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { Db } from './client.ts';
import { mergeByKey } from './merge.ts';
import { chatMembers, chats, chatTracking, contacts, messages } from './schema.ts';

/** A transaction handle has the same query API as the database handle. */
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const toDate = (ms: number | null): Date | null => (ms === null ? null : new Date(ms));

/** Writes normalised changes. Every statement is an idempotent upsert/update, so replay is safe. */
export class PgArchiveWriter implements ArchiveWriter {
  constructor(private readonly db: Db) {}

  async trackedFlags(accountId: string, chatJids: string[]): Promise<Map<string, boolean>> {
    if (chatJids.length === 0) return new Map();
    const rows = await this.db
      .select({ jid: chatTracking.chatJid, tracked: chatTracking.tracked })
      .from(chatTracking)
      .where(
        and(
          eq(chatTracking.accountId, accountId),
          inArray(chatTracking.chatJid, [...new Set(chatJids)]),
        ),
      );
    return new Map(rows.map((row) => [row.jid, row.tracked]));
  }

  async apply(accountId: string, changes: ChangeSet, defaultTracked: boolean): Promise<void> {
    await this.db.transaction(async (tx) => {
      // Order matters only for readability; there are no FKs between these tables.
      await upsertContacts(tx, accountId, changes.contacts);
      await upsertChats(tx, accountId, changes.chats, defaultTracked);
      await upsertMembers(tx, accountId, changes.members);
      await markMembersLeft(tx, accountId, changes.memberLeaves);
      await insertMessages(tx, accountId, changes.messages);
      await applyEdits(tx, accountId, changes.edits);
      await applyDeletions(tx, accountId, changes.deletions);
    });
  }
}

/**
 * Rewrites LID-keyed contact records to the existing phone-number row that already knows this LID,
 * so one person does not split into two rows when an event only carries their LID.
 */
async function resolveLidKeys(
  tx: Tx,
  accountId: string,
  list: ContactRecord[],
): Promise<ContactRecord[]> {
  const lids = [...new Set(list.filter((c) => isLidJid(c.jid)).map((c) => c.jid))];
  if (lids.length === 0) return list;
  const known = await tx
    .select({ jid: contacts.jid, lid: contacts.lid })
    .from(contacts)
    .where(and(eq(contacts.accountId, accountId), inArray(contacts.lid, lids)));
  const byLid = new Map(
    known.filter((k) => k.lid && k.jid !== k.lid).map((k) => [k.lid as string, k.jid]),
  );
  return list.map((c) => {
    const jid = byLid.get(c.jid);
    return jid ? { ...c, jid, lid: c.jid } : c;
  });
}

async function upsertContacts(tx: Tx, accountId: string, list: ContactRecord[]): Promise<void> {
  const rows = mergeByKey(await resolveLidKeys(tx, accountId, list), (c) => c.jid);
  if (rows.length === 0) return;
  await tx
    .insert(contacts)
    .values(rows.map((c) => ({ accountId, ...c, updatedAt: new Date() })))
    .onConflictDoUpdate({
      target: [contacts.accountId, contacts.jid],
      // Unknown (null) fields in the event keep the stored value.
      set: {
        lid: sql`coalesce(excluded.lid, ${contacts.lid})`,
        phoneJid: sql`coalesce(excluded.phone_jid, ${contacts.phoneJid})`,
        name: sql`coalesce(excluded.name, ${contacts.name})`,
        pushName: sql`coalesce(excluded.push_name, ${contacts.pushName})`,
        updatedAt: sql`now()`,
      },
    });
}

async function upsertChats(
  tx: Tx,
  accountId: string,
  list: ChatRecord[],
  defaultTracked: boolean,
): Promise<void> {
  const rows = mergeByKey(list, (c) => c.jid);
  if (rows.length === 0) return;
  // First sighting records the capture-mode default; an existing decision is never overwritten.
  await tx
    .insert(chatTracking)
    .values(rows.map((c) => ({ accountId, chatJid: c.jid, tracked: defaultTracked })))
    .onConflictDoNothing();
  await tx
    .insert(chats)
    .values(
      rows.map((c) => ({
        accountId,
        jid: c.jid,
        type: c.type,
        name: c.name,
        lastMessageAt: toDate(c.lastMessageAt),
      })),
    )
    .onConflictDoUpdate({
      target: [chats.accountId, chats.jid],
      set: {
        name: sql`coalesce(excluded.name, ${chats.name})`,
        // greatest() ignores NULLs, so an event without a timestamp never moves the chat back.
        lastMessageAt: sql`greatest(${chats.lastMessageAt}, excluded.last_message_at)`,
        updatedAt: sql`now()`,
      },
    });
}

async function upsertMembers(tx: Tx, accountId: string, list: MemberUpsert[]): Promise<void> {
  const merged = mergeByKey(list, (m) => `${m.chatJid}|${m.memberJid}`);
  // Two statements: rows with an explicit role overwrite it; rows without one must not reset it.
  for (const withRole of [true, false]) {
    const rows = merged.filter((m) => (m.role !== null) === withRole);
    if (rows.length === 0) continue;
    await tx
      .insert(chatMembers)
      .values(
        rows.map((m) => ({
          accountId,
          chatJid: m.chatJid,
          memberJid: m.memberJid,
          role: m.role ?? 'member',
          joinedAt: toDate(m.joinedAt),
          leftAt: null,
        })),
      )
      .onConflictDoUpdate({
        target: [chatMembers.accountId, chatMembers.chatJid, chatMembers.memberJid],
        set: {
          ...(withRole && { role: sql`excluded.role` }),
          joinedAt: sql`coalesce(excluded.joined_at, ${chatMembers.joinedAt})`,
          // Present in the group now, so any earlier departure no longer applies.
          leftAt: sql`null`,
        },
      });
  }
}

async function markMembersLeft(tx: Tx, accountId: string, list: MemberLeave[]): Promise<void> {
  const rows = mergeByKey(list, (m) => `${m.chatJid}|${m.memberJid}`);
  if (rows.length === 0) return;
  await tx
    .insert(chatMembers)
    .values(
      rows.map((m) => ({
        accountId,
        chatJid: m.chatJid,
        memberJid: m.memberJid,
        leftAt: new Date(m.leftAt),
      })),
    )
    .onConflictDoUpdate({
      target: [chatMembers.accountId, chatMembers.chatJid, chatMembers.memberJid],
      set: { leftAt: sql`excluded.left_at` },
    });
}

async function insertMessages(tx: Tx, accountId: string, list: MessageRecord[]): Promise<void> {
  const rows = mergeByKey(list, (m) => `${m.chatJid}|${m.messageId}`);
  if (rows.length === 0) return;
  await tx
    .insert(messages)
    .values(
      rows.map((m) => ({
        accountId,
        chatJid: m.chatJid,
        messageId: m.messageId,
        senderJid: m.senderJid,
        fromMe: m.fromMe,
        sentAt: new Date(m.sentAt),
        type: m.type,
        text: m.text,
        quotedMessageId: m.quotedMessageId,
        mediaMime: m.media?.mime ?? null,
        mediaFileName: m.media?.fileName ?? null,
        mediaSizeBytes: m.media?.sizeBytes ?? null,
        mediaStatus: m.media ? ('pending' as const) : null,
      })),
    )
    // Re-delivered messages must not undo later edits or deletions.
    .onConflictDoNothing();

  // Keep chat ordering right even when an event carried no chat timestamp.
  const latestByChat = new Map<string, number>();
  // Reactions don't count as activity, matching the last-message preview in the chat list.
  for (const m of rows) {
    if (m.type === 'reaction') continue;
    latestByChat.set(m.chatJid, Math.max(latestByChat.get(m.chatJid) ?? 0, m.sentAt));
  }
  for (const [chatJid, latest] of latestByChat) {
    await tx
      .update(chats)
      .set({ lastMessageAt: sql`greatest(${chats.lastMessageAt}, ${new Date(latest)})` })
      .where(and(eq(chats.accountId, accountId), eq(chats.jid, chatJid)));
  }
}

async function applyEdits(tx: Tx, accountId: string, list: MessageEdit[]): Promise<void> {
  for (const edit of list) {
    const editedAt = new Date(edit.editedAt);
    await tx
      .update(messages)
      .set({ text: edit.text, editedAt })
      .where(
        and(
          eq(messages.accountId, accountId),
          eq(messages.chatJid, edit.chatJid),
          eq(messages.messageId, edit.messageId),
          // Never let an older edit overwrite a newer one (e.g. during replay).
          or(isNull(messages.editedAt), lte(messages.editedAt, editedAt)),
        ),
      );
  }
}

async function applyDeletions(tx: Tx, accountId: string, list: MessageDeletion[]): Promise<void> {
  for (const deletion of list) {
    await tx
      .update(messages)
      .set({ deletedAt: sql`coalesce(${messages.deletedAt}, ${new Date(deletion.deletedAt)})` })
      .where(
        and(
          eq(messages.accountId, accountId),
          eq(messages.chatJid, deletion.chatJid),
          eq(messages.messageId, deletion.messageId),
        ),
      );
  }
}
