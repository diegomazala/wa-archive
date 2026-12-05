/**
 * Domain types shared by the listener (writer) and the web app (reader).
 * They are deliberately independent of Baileys so the core stays pure and testable.
 */

/** Kind of conversation: a 1:1 chat or a group. */
export type ChatType = 'direct' | 'group';

/** Normalised message content category. */
export type MessageType =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'sticker'
  | 'location'
  | 'contact'
  | 'reaction'
  | 'poll'
  | 'system'
  | 'unknown';

/** Role of a participant inside a group. */
export type MemberRole = 'member' | 'admin' | 'superadmin';

/** A person as seen by one account. `jid` is the stable key; it may be a LID or a phone-number JID. */
export interface ContactRecord {
  jid: string;
  /** LID form (`…@lid`) when known. */
  lid: string | null;
  /** Phone-number JID (`…@s.whatsapp.net`) when known. Never derive this from a LID. */
  phoneJid: string | null;
  /** Name saved in the phone's address book. */
  name: string | null;
  /** Name the person set on their own profile. */
  pushName: string | null;
}

/** A conversation as seen by one account. Only fields present in the event are set. */
export interface ChatRecord {
  jid: string;
  type: ChatType;
  /** Group subject or contact display name, when the event carries one. */
  name: string | null;
  /** Latest message time seen for this chat (epoch ms), used to order the chat list. */
  lastMessageAt: number | null;
}

/**
 * Download state of a message's media:
 * pending → stored | failed (network/decrypt error) | expired (gone from WhatsApp servers) |
 * skipped (larger than the configured limit).
 */
export type MediaStatus = 'pending' | 'stored' | 'failed' | 'expired' | 'skipped';

/** Describes downloadable media attached to a message (download itself happens later). */
export interface MediaDescriptor {
  mime: string | null;
  fileName: string | null;
  sizeBytes: number | null;
}

/** A stored message. Primary key: (accountId, chatJid, messageId). */
export interface MessageRecord {
  chatJid: string;
  messageId: string;
  /** Author JID. For messages sent by the account owner this is the owner's own JID when known. */
  senderJid: string | null;
  fromMe: boolean;
  /** Epoch milliseconds. */
  sentAt: number;
  type: MessageType;
  /** Text body, caption, emoji (reactions) or a short description (location/contact/system). */
  text: string | null;
  /** ID of the message being replied to or reacted to. */
  quotedMessageId: string | null;
  media: MediaDescriptor | null;
}

/** A later edit of an existing message. */
export interface MessageEdit {
  chatJid: string;
  messageId: string;
  text: string | null;
  /** Epoch milliseconds. */
  editedAt: number;
}

/** A "delete for everyone" (or local delete) of an existing message. Original text is kept. */
export interface MessageDeletion {
  chatJid: string;
  messageId: string;
  /** Epoch milliseconds. */
  deletedAt: number;
}

/** Membership upsert for a group participant. */
export interface MemberUpsert {
  chatJid: string;
  memberJid: string;
  /** `null` means "leave the existing role untouched" (e.g. a plain re-add). */
  role: MemberRole | null;
  /** Epoch milliseconds; `null` when unknown (e.g. initial metadata snapshot). */
  joinedAt: number | null;
}

/** Marks a participant as having left (or been removed from) a group. */
export interface MemberLeave {
  chatJid: string;
  memberJid: string;
  /** Epoch milliseconds. */
  leftAt: number;
}

/**
 * Everything one inbound event wants to write, in a storage-agnostic shape.
 * Produced by pure normalisers, filtered by the tracking policy, applied by a writer in one transaction.
 */
export interface ChangeSet {
  contacts: ContactRecord[];
  chats: ChatRecord[];
  members: MemberUpsert[];
  memberLeaves: MemberLeave[];
  messages: MessageRecord[];
  edits: MessageEdit[];
  deletions: MessageDeletion[];
}

/** Returns a ChangeSet with every list empty. */
export function emptyChangeSet(): ChangeSet {
  return {
    contacts: [],
    chats: [],
    members: [],
    memberLeaves: [],
    messages: [],
    edits: [],
    deletions: [],
  };
}

/** True when the ChangeSet would write nothing. */
export function isEmptyChangeSet(changes: ChangeSet): boolean {
  return Object.values(changes).every((list: unknown[]) => list.length === 0);
}

/** Connection status of a paired account, as persisted in `accounts.status`. */
export type AccountStatus = 'pairing' | 'connected' | 'disconnected' | 'logged_out';

/** How new chats are treated: store everything, or only chats explicitly marked as tracked. */
export type CaptureMode = 'all' | 'allowlist';
