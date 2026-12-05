/**
 * Postgres schema (Drizzle). Every archive table is scoped by `account_id` because the same
 * chat or group can be visible from several paired phones.
 */

import type {
  AccountStatus,
  ChatType,
  MediaStatus,
  MemberRole,
  MessageType,
} from '@wa-archive/core';
import { type SQL, sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  customType,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

/** Postgres `tsvector` for full-text search (no native Drizzle type). */
const tsvector = customType<{ data: string }>({
  dataType: () => 'tsvector',
});

/** Timestamp with time zone, mapped to JS Date. */
const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** One paired phone (linked device). */
export const accounts = pgTable('accounts', {
  /** Short slug chosen at pairing time, e.g. `diego`. */
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  /** Own JID after pairing (phone-number form). */
  meJid: text('me_jid'),
  meLid: text('me_lid'),
  status: text('status').$type<AccountStatus>().notNull().default('pairing'),
  lastSeenAt: tstz('last_seen_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** Every inbound event, stored before processing so the archive can be rebuilt by replay. */
export const rawEvents = pgTable(
  'raw_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').notNull(),
    receivedAt: tstz('received_at').notNull().defaultNow(),
    processedAt: tstz('processed_at'),
    error: text('error'),
  },
  (t) => [
    index('raw_events_account_received_idx').on(t.accountId, t.receivedAt),
    // Finds the raw upsert of a message (used to resume pending media downloads).
    index('raw_events_message_id_idx')
      .on(sql`(${t.payload}->'message'->'key'->>'id')`)
      .where(sql`${t.eventType} = 'messages.upsert'`),
    // Speeds up "what failed?" and "what is still pending?" queries.
    index('raw_events_unprocessed_idx').on(t.id).where(sql`${t.processedAt} is null`),
  ],
);

/** People as seen by one account. */
export const contacts = pgTable(
  'contacts',
  {
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    jid: text('jid').notNull(),
    lid: text('lid'),
    phoneJid: text('phone_jid'),
    /** Name from the phone's address book. */
    name: text('name'),
    /** Name set by the person on their own profile. */
    pushName: text('push_name'),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.jid] }),
    index('contacts_lid_idx').on(t.accountId, t.lid),
  ],
);

/**
 * The user's privacy decision per chat: whether message content is stored.
 * Deliberately separate from `chats`: archive tables are rebuildable by replay, but this table is
 * user input and must survive a rebuild (otherwise replay would re-default and purge everything).
 */
export const chatTracking = pgTable(
  'chat_tracking',
  {
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    chatJid: text('chat_jid').notNull(),
    tracked: boolean('tracked').notNull(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.chatJid] })],
);

/** Conversations (1:1 and groups). Tracking lives in `chat_tracking`. */
export const chats = pgTable(
  'chats',
  {
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    jid: text('jid').notNull(),
    type: text('type').$type<ChatType>().notNull(),
    name: text('name'),
    lastMessageAt: tstz('last_message_at'),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.jid] }),
    index('chats_account_last_message_idx').on(t.accountId, t.lastMessageAt.desc()),
  ],
);

/** Group membership history: `left_at` set means the person is no longer in the group. */
export const chatMembers = pgTable(
  'chat_members',
  {
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    chatJid: text('chat_jid').notNull(),
    memberJid: text('member_jid').notNull(),
    role: text('role').$type<MemberRole>().notNull().default('member'),
    joinedAt: tstz('joined_at'),
    leftAt: tstz('left_at'),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.chatJid, t.memberJid] }),
    // "Groups in common" per contact.
    index('chat_members_member_idx').on(t.accountId, t.memberJid),
  ],
);

/**
 * Stored media blobs, content-addressed by sha256 so a file forwarded to several chats or seen by
 * several accounts is kept once. Only successful downloads live here; per-message download state
 * is `messages.media_status`. `account_id` records the account that first stored the blob.
 */
export const media = pgTable('media', {
  key: text('key').primaryKey(),
  // Shared blobs outlive the account that stored them first (other accounts may reference them).
  accountId: text('account_id').references(() => accounts.id, { onDelete: 'set null' }),
  mime: text('mime'),
  sizeBytes: bigint('size_bytes', { mode: 'number' }),
  storagePath: text('storage_path'),
  status: text('status').$type<'stored'>().notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/** Archived messages. Original text is kept on delete; edits overwrite text and set `edited_at`. */
export const messages = pgTable(
  'messages',
  {
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    chatJid: text('chat_jid').notNull(),
    messageId: text('message_id').notNull(),
    senderJid: text('sender_jid'),
    fromMe: boolean('from_me').notNull(),
    sentAt: tstz('sent_at').notNull(),
    type: text('type').$type<MessageType>().notNull(),
    text: text('text'),
    quotedMessageId: text('quoted_message_id'),
    /** Declared media metadata from the message itself (download status lives in `media`). */
    mediaMime: text('media_mime'),
    mediaFileName: text('media_file_name'),
    mediaSizeBytes: bigint('media_size_bytes', { mode: 'number' }),
    mediaKey: text('media_key').references(() => media.key),
    /** Download state; null when the message has no media. */
    mediaStatus: text('media_status').$type<MediaStatus>(),
    editedAt: tstz('edited_at'),
    deletedAt: tstz('deleted_at'),
    /**
     * Full-text index over the text. The 'simple' config (no stemming, no stop words) is used on
     * purpose: chats mix Portuguese and English, and language-specific stemming would mangle one.
     */
    search: tsvector('search').generatedAlwaysAs(
      (): SQL => sql`to_tsvector('simple', coalesce(${messages.text}, ''))`,
    ),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.chatJid, t.messageId] }),
    // Keyset paging of a conversation on (sent_at, message_id).
    index('messages_chat_sent_idx').on(t.accountId, t.chatJid, t.sentAt.desc(), t.messageId.desc()),
    // "Last message from this person" (contacts page).
    index('messages_sender_idx').on(t.accountId, t.senderJid, t.sentAt.desc()),
    // Reaction lookup for the messages on screen.
    index('messages_reactions_idx')
      .on(t.accountId, t.chatJid, t.quotedMessageId, t.sentAt.desc())
      .where(sql`${t.type} = 'reaction'`),
    index('messages_search_idx').using('gin', t.search),
  ],
);

/** Schema object passed to drizzle() for typed relational access. */
export const schema = {
  accounts,
  rawEvents,
  contacts,
  chatTracking,
  chats,
  chatMembers,
  media,
  messages,
};
