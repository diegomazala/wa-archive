/**
 * Chat listing and tracking toggles. Used by the listener CLI now and by the web Settings page later.
 * Toggling `tracked` only changes the local database, never anything on WhatsApp.
 */

import type { ChatType } from '@wa-archive/core';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Db } from './client.ts';
import { chats, chatTracking, contacts, messages } from './schema.ts';

/** One row of the chat overview. */
export interface ChatSummary {
  jid: string;
  type: ChatType;
  /** Group subject, else saved contact name, else profile name. */
  displayName: string | null;
  tracked: boolean;
  messageCount: number;
  lastMessageAt: Date | null;
}

/** Read/administer chats of an account. */
export class PgChatAdmin {
  constructor(private readonly db: Db) {}

  /** Lists chats, most recently active first. */
  async list(accountId: string): Promise<ChatSummary[]> {
    const messageCount = sql<number>`(
      select count(*)::int from ${messages}
      where ${messages.accountId} = ${chats.accountId} and ${messages.chatJid} = ${chats.jid}
    )`;
    return this.db
      .select({
        jid: chats.jid,
        type: chats.type,
        displayName: sql<
          string | null
        >`coalesce(${chats.name}, ${contacts.name}, ${contacts.pushName})`,
        tracked: sql<boolean>`coalesce(${chatTracking.tracked}, false)`,
        messageCount,
        lastMessageAt: chats.lastMessageAt,
      })
      .from(chats)
      .leftJoin(contacts, and(eq(contacts.accountId, chats.accountId), eq(contacts.jid, chats.jid)))
      .leftJoin(
        chatTracking,
        and(eq(chatTracking.accountId, chats.accountId), eq(chatTracking.chatJid, chats.jid)),
      )
      .where(eq(chats.accountId, accountId))
      .orderBy(sql`${chats.lastMessageAt} desc nulls last`, desc(chats.updatedAt));
  }

  /**
   * Sets the tracked flag. Returns false when the chat is unknown.
   * Applies to messages received from now on; already dropped content cannot be recovered.
   */
  async setTracked(accountId: string, chatJid: string, tracked: boolean): Promise<boolean> {
    const known = await this.db
      .select({ jid: chats.jid })
      .from(chats)
      .where(and(eq(chats.accountId, accountId), eq(chats.jid, chatJid)))
      .limit(1);
    if (known.length === 0) return false;
    await this.db
      .insert(chatTracking)
      .values({ accountId, chatJid, tracked })
      .onConflictDoUpdate({
        target: [chatTracking.accountId, chatTracking.chatJid],
        set: { tracked, updatedAt: new Date() },
      });
    return true;
  }
}
