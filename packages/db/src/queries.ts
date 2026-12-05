/**
 * Read model for the web UI. Plain SQL (via Drizzle's `sql` template, always parameterised)
 * because these are reporting queries with lateral joins that read better as SQL than as builders.
 */

import {
  type AccountStatus,
  type ChatType,
  HIGHLIGHT_END,
  HIGHLIGHT_START,
  type MediaStatus,
  type MemberRole,
  type MessageType,
} from '@wa-archive/core';
import { type SQL, sql } from 'drizzle-orm';
import type { Db } from './client.ts';

/** Filter chips on the chat list. */
export type ChatFilter = 'all' | 'groups' | 'direct' | 'tracked';

/** One account as shown in the UI. */
export interface AccountView {
  id: string;
  label: string;
  meJid: string | null;
  status: AccountStatus;
  lastSeenAt: Date | null;
}

/** One row of the chat list. */
export interface ChatListItem {
  accountId: string;
  jid: string;
  type: ChatType;
  /** Group subject or contact name; null means "show the formatted JID". */
  name: string | null;
  tracked: boolean;
  lastMessageAt: Date | null;
  lastText: string | null;
  lastType: MessageType | null;
  lastFromMe: boolean | null;
  lastSenderName: string | null;
}

/** Header details of one chat. */
export interface ChatDetail extends ChatListItem {
  /** Active members for groups; null for direct chats. */
  memberCount: number | null;
  messageCount: number;
}

/** Aggregated reaction on a message. */
export interface ReactionView {
  emoji: string;
  count: number;
}

/** One message in a conversation timeline. */
export interface MessageView {
  messageId: string;
  senderJid: string | null;
  senderName: string | null;
  fromMe: boolean;
  sentAt: Date;
  type: MessageType;
  text: string | null;
  quotedMessageId: string | null;
  quotedText: string | null;
  quotedSenderName: string | null;
  mediaKey: string | null;
  mediaStatus: MediaStatus | null;
  mediaMime: string | null;
  mediaFileName: string | null;
  editedAt: Date | null;
  deletedAt: Date | null;
  reactions: ReactionView[];
}

/** Keyset position of a message in a conversation. */
export interface MessageCursor {
  sentAt: Date;
  messageId: string;
}

/** A conversation page plus whether more exists on either side. */
export interface MessagePage {
  messages: MessageView[];
  hasOlder: boolean;
  hasNewer: boolean;
}

/** One group in the groups table. */
export interface GroupListItem {
  accountId: string;
  jid: string;
  name: string | null;
  memberCount: number;
  messageCount: number;
  lastMessageAt: Date | null;
  tracked: boolean;
}

/** One group member. */
export interface GroupMemberView {
  memberJid: string;
  name: string | null;
  phoneJid: string | null;
  role: MemberRole;
  joinedAt: Date | null;
  leftAt: Date | null;
}

/** One contact in the contacts table. */
export interface ContactListItem {
  accountId: string;
  jid: string;
  name: string | null;
  pushName: string | null;
  phoneJid: string | null;
  lid: string | null;
  groupsInCommon: number;
  lastMessageAt: Date | null;
}

/** One full-text search hit. `snippet` marks matches with \u0001 … \u0002. */
export interface SearchHit {
  accountId: string;
  chatJid: string;
  chatName: string | null;
  messageId: string;
  sentAt: Date;
  senderName: string | null;
  fromMe: boolean;
  snippet: string;
}

/** Stored media metadata for the media route. */
export interface MediaView {
  key: string;
  mime: string | null;
  sizeBytes: number | null;
}

/** Timestamp columns of chat rows. */
const CHAT_DATES = ['lastMessageAt'] as const;

/**
 * Best display name for a person JID within an account. Matches the phone-number key or the LID,
 * so senders stored as LIDs still resolve to the contact row that knows that LID.
 */
function personName(account: SQL, jid: SQL): SQL {
  return sql`(
    select coalesce(c.name, c.push_name) from contacts c
    where c.account_id = ${account} and (c.jid = ${jid} or c.lid = ${jid})
      and coalesce(c.name, c.push_name) is not null
    order by (c.jid = ${jid}) desc
    limit 1
  )`;
}

/** Postgres text timestamp ("2026-12-05 10:00:04.123+00") → Date. */
function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  const match =
    /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)([+-]\d{2})(?::?(\d{2}))?$/.exec(
      String(value),
    );
  if (!match) return new Date(String(value));
  const [, day, time, tzHours, tzMinutes] = match;
  return new Date(`${day}T${time}${tzHours}:${tzMinutes ?? '00'}`);
}

const accountFilter = (column: SQL, accountId?: string): SQL =>
  accountId ? sql`${column} = ${accountId}` : sql`true`;

/** Read-only queries backing the web UI. */
export class PgArchiveQueries {
  constructor(private readonly db: Db) {}

  /**
   * Runs a raw query. Drizzle's node-postgres driver returns timestamps from raw SQL as strings,
   * so the columns listed in `dateKeys` are converted to Date here.
   */
  private async rows<T>(query: SQL, dateKeys: readonly string[] = []): Promise<T[]> {
    const result = await this.db.execute(query);
    return result.rows.map((row) => {
      const out: Record<string, unknown> = { ...row };
      for (const key of dateKeys) out[key] = toDate(out[key]);
      return out as T;
    });
  }

  /** Every account, including logged-out ones. */
  async listAccounts(): Promise<AccountView[]> {
    return this.rows(
      sql`
      select id, label, me_jid as "meJid", status, last_seen_at as "lastSeenAt"
      from accounts order by id`,
      ['lastSeenAt'],
    );
  }

  /** Chat list with last message preview, newest first. */
  async listChats(
    options: { accountId?: string; filter?: ChatFilter; limit?: number } = {},
  ): Promise<ChatListItem[]> {
    const filter = options.filter ?? 'all';
    const filterSql =
      filter === 'groups'
        ? sql`ch.type = 'group'`
        : filter === 'direct'
          ? sql`ch.type = 'direct'`
          : filter === 'tracked'
            ? sql`coalesce(t.tracked, false)`
            : sql`true`;
    return this.rows(
      sql`
      ${this.chatSelect()}
      where ${accountFilter(sql`ch.account_id`, options.accountId)} and ${filterSql}
      order by ch.last_message_at desc nulls last, ch.updated_at desc
      limit ${options.limit ?? 300}`,
      CHAT_DATES,
    );
  }

  /** One chat with counts, or null when unknown. */
  async getChat(accountId: string, jid: string): Promise<ChatDetail | null> {
    const [row] = await this.rows<ChatDetail>(
      sql`
      select base.*,
        case when base.type = 'group' then (
          select count(*)::int from chat_members cm
          where cm.account_id = base."accountId" and cm.chat_jid = base.jid and cm.left_at is null
        ) end as "memberCount",
        (select count(*)::int from messages m
          where m.account_id = base."accountId" and m.chat_jid = base.jid and m.type <> 'reaction'
        ) as "messageCount"
      from (${this.chatSelect()} where ch.account_id = ${accountId} and ch.jid = ${jid}) base`,
      CHAT_DATES,
    );
    return row ?? null;
  }

  /** Shared select for chat rows (list and detail). */
  private chatSelect(): SQL {
    return sql`
      select ch.account_id as "accountId", ch.jid, ch.type,
        coalesce(ch.name, ${personName(sql`ch.account_id`, sql`ch.jid`)}) as name,
        coalesce(t.tracked, false) as tracked,
        ch.last_message_at as "lastMessageAt",
        lm.text as "lastText", lm.type as "lastType", lm.from_me as "lastFromMe",
        lm.sender_name as "lastSenderName"
      from chats ch
      left join chat_tracking t on t.account_id = ch.account_id and t.chat_jid = ch.jid
      left join lateral (
        select m.text, m.type, m.from_me,
          ${personName(sql`m.account_id`, sql`m.sender_jid`)} as sender_name
        from messages m
        where m.account_id = ch.account_id and m.chat_jid = ch.jid and m.type <> 'reaction'
        order by m.sent_at desc limit 1
      ) lm on true`;
  }

  /**
   * One page of a conversation, in chronological order, with reactions folded into their targets.
   *
   * Paging uses a keyset cursor on (sent_at, message_id): WhatsApp timestamps are whole seconds,
   * so a timestamp alone would skip messages that share a second.
   * - no options: the latest `limit` messages
   * - `before`: the `limit` messages older than the cursor
   * - `around`: a window centred on that message (for search results); falls back to latest
   */
  async listMessages(
    accountId: string,
    chatJid: string,
    options: { before?: MessageCursor; around?: string; limit?: number } = {},
  ): Promise<MessagePage> {
    const limit = options.limit ?? 200;
    const scope = sql`m.account_id = ${accountId} and m.chat_jid = ${chatJid} and m.type <> 'reaction'`;

    let rows: Omit<MessageView, 'reactions'>[];
    let hasOlder: boolean;
    let hasNewer: boolean;

    const anchor = options.around ? await this.cursorOf(accountId, chatJid, options.around) : null;
    if (anchor) {
      const half = Math.max(1, Math.floor(limit / 2));
      const older = await this.messageRows(
        sql`${scope} and (m.sent_at, m.message_id) <= (${anchor.sentAt}, ${anchor.messageId})`,
        'desc',
        half + 1,
      );
      const newer = await this.messageRows(
        sql`${scope} and (m.sent_at, m.message_id) > (${anchor.sentAt}, ${anchor.messageId})`,
        'asc',
        half + 1,
      );
      hasOlder = older.length > half;
      hasNewer = newer.length > half;
      rows = [...older.slice(0, half).reverse(), ...newer.slice(0, half)];
    } else {
      const cursor = options.before
        ? sql`and (m.sent_at, m.message_id) < (${options.before.sentAt}, ${options.before.messageId})`
        : sql``;
      const page = await this.messageRows(sql`${scope} ${cursor}`, 'desc', limit + 1);
      hasOlder = page.length > limit;
      hasNewer = options.before !== undefined;
      rows = page.slice(0, limit).reverse();
    }
    return { messages: await this.withReactions(accountId, chatJid, rows), hasOlder, hasNewer };
  }

  /** Cursor of one message, or null when it is not in this chat. */
  private async cursorOf(
    accountId: string,
    chatJid: string,
    messageId: string,
  ): Promise<MessageCursor | null> {
    const [row] = await this.rows<MessageCursor>(
      sql`select sent_at as "sentAt", message_id as "messageId" from messages
        where account_id = ${accountId} and chat_jid = ${chatJid} and message_id = ${messageId}`,
      ['sentAt'],
    );
    return row ?? null;
  }

  /** Message rows matching `where`, ordered by (sent_at, message_id) in `direction`. */
  private messageRows(where: SQL, direction: 'asc' | 'desc', limit: number) {
    const order =
      direction === 'desc'
        ? sql`m.sent_at desc, m.message_id desc`
        : sql`m.sent_at asc, m.message_id asc`;
    return this.rows<Omit<MessageView, 'reactions'>>(
      sql`
      select m.message_id as "messageId", m.sender_jid as "senderJid",
        ${personName(sql`m.account_id`, sql`m.sender_jid`)} as "senderName",
        m.from_me as "fromMe", m.sent_at as "sentAt", m.type, m.text,
        m.quoted_message_id as "quotedMessageId",
        q.text as "quotedText",
        case when q.from_me then null else ${personName(sql`q.account_id`, sql`q.sender_jid`)} end as "quotedSenderName",
        m.media_key as "mediaKey", m.media_status as "mediaStatus", m.media_mime as "mediaMime",
        m.media_file_name as "mediaFileName", m.edited_at as "editedAt", m.deleted_at as "deletedAt"
      from messages m
      left join messages q on q.account_id = m.account_id and q.chat_jid = m.chat_jid
        and q.message_id = m.quoted_message_id
      where ${where}
      order by ${order}
      limit ${limit}`,
      ['sentAt', 'editedAt', 'deletedAt'],
    );
  }

  /** Attaches the current reactions (latest per sender, removals dropped) to each message. */
  private async withReactions(
    accountId: string,
    chatJid: string,
    rows: Omit<MessageView, 'reactions'>[],
  ): Promise<MessageView[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.messageId);
    const reactions = await this.rows<{ target: string; emoji: string; count: number }>(sql`
      select target, emoji, count(*)::int as count from (
        -- Latest reaction per sender wins; an empty reaction means it was removed.
        select distinct on (r.quoted_message_id, coalesce(r.sender_jid, 'me'))
          r.quoted_message_id as target, r.text as emoji
        from messages r
        where r.account_id = ${accountId} and r.chat_jid = ${chatJid} and r.type = 'reaction'
          and r.quoted_message_id in (${sql.join(
            ids.map((id) => sql`${id}`),
            sql`, `,
          )})
        order by r.quoted_message_id, coalesce(r.sender_jid, 'me'), r.sent_at desc
      ) latest
      where emoji is not null
      group by target, emoji
      order by count desc`);
    const byTarget = new Map<string, ReactionView[]>();
    for (const r of reactions) {
      const list = byTarget.get(r.target) ?? [];
      list.push({ emoji: r.emoji, count: r.count });
      byTarget.set(r.target, list);
    }
    return rows.map((r) => ({ ...r, reactions: byTarget.get(r.messageId) ?? [] }));
  }

  /** Groups with active member counts. */
  async listGroups(accountId?: string): Promise<GroupListItem[]> {
    return this.rows(
      sql`
      select ch.account_id as "accountId", ch.jid, ch.name,
        (select count(*)::int from chat_members cm
          where cm.account_id = ch.account_id and cm.chat_jid = ch.jid and cm.left_at is null) as "memberCount",
        (select count(*)::int from messages m
          where m.account_id = ch.account_id and m.chat_jid = ch.jid and m.type <> 'reaction') as "messageCount",
        ch.last_message_at as "lastMessageAt",
        coalesce(t.tracked, false) as tracked
      from chats ch
      left join chat_tracking t on t.account_id = ch.account_id and t.chat_jid = ch.jid
      where ch.type = 'group' and ${accountFilter(sql`ch.account_id`, accountId)}
      order by ch.last_message_at desc nulls last, ch.name`,
      ['lastMessageAt'],
    );
  }

  /** Members of a group, current members first. */
  async listGroupMembers(accountId: string, chatJid: string): Promise<GroupMemberView[]> {
    return this.rows(
      sql`
      select cm.member_jid as "memberJid",
        ${personName(sql`cm.account_id`, sql`cm.member_jid`)} as name,
        (select c.phone_jid from contacts c where c.account_id = cm.account_id
          and (c.jid = cm.member_jid or c.lid = cm.member_jid) limit 1) as "phoneJid",
        cm.role, cm.joined_at as "joinedAt", cm.left_at as "leftAt"
      from chat_members cm
      where cm.account_id = ${accountId} and cm.chat_jid = ${chatJid}
      order by (cm.left_at is null) desc,
        case cm.role when 'superadmin' then 0 when 'admin' then 1 else 2 end, name nulls last`,
      ['joinedAt', 'leftAt'],
    );
  }

  /** Contacts with how many groups they share and when they last wrote. */
  async listContacts(accountId?: string): Promise<ContactListItem[]> {
    return this.rows(
      sql`
      select c.account_id as "accountId", c.jid, c.name, c.push_name as "pushName",
        c.phone_jid as "phoneJid", c.lid,
        (select count(*)::int from chat_members cm where cm.account_id = c.account_id
          and cm.left_at is null and (cm.member_jid = c.jid or cm.member_jid = c.lid)) as "groupsInCommon",
        (select max(m.sent_at) from messages m where m.account_id = c.account_id
          and (m.sender_jid = c.jid or m.sender_jid = c.lid)) as "lastMessageAt"
      from contacts c
      where ${accountFilter(sql`c.account_id`, accountId)}
      order by coalesce(c.name, c.push_name, c.jid)`,
      ['lastMessageAt'],
    );
  }

  /** Full-text search (Postgres 'simple' config) with highlighted snippets, newest first. */
  async search(
    query: string,
    options: { accountId?: string; limit?: number } = {},
  ): Promise<SearchHit[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    return this.rows(
      sql`
      with q as (select websearch_to_tsquery('simple', ${trimmed}) as tsq)
      select m.account_id as "accountId", m.chat_jid as "chatJid",
        coalesce(ch.name, ${personName(sql`m.account_id`, sql`m.chat_jid`)}) as "chatName",
        m.message_id as "messageId", m.sent_at as "sentAt",
        ${personName(sql`m.account_id`, sql`m.sender_jid`)} as "senderName",
        m.from_me as "fromMe",
        ts_headline('simple', coalesce(m.text, ''), q.tsq,
          ${`StartSel=${HIGHLIGHT_START}, StopSel=${HIGHLIGHT_END}, MaxWords=30, MinWords=10`}) as snippet
      from messages m
      cross join q
      left join chats ch on ch.account_id = m.account_id and ch.jid = m.chat_jid
      where m.search @@ q.tsq and ${accountFilter(sql`m.account_id`, options.accountId)}
      order by m.sent_at desc
      limit ${options.limit ?? 100}`,
      ['sentAt'],
    );
  }

  /** Media metadata for a stored blob. */
  async getMedia(key: string): Promise<MediaView | null> {
    const [row] = await this.rows<MediaView>(sql`
      select key, mime, size_bytes::bigint as "sizeBytes" from media where key = ${key}`);
    return row
      ? { ...row, sizeBytes: row.sizeBytes === null ? null : Number(row.sizeBytes) }
      : null;
  }
}
