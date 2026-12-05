/**
 * Pure translation of persisted Baileys events into a storage-agnostic ChangeSet.
 * No I/O, no clock: everything time-dependent comes from the event or from `ctx.receivedAt`.
 */

import { extractContent } from './content.ts';
import type { ArchivedEventType } from './events.ts';
import {
  canonicalUserJid,
  chatTypeOf,
  isGroupJid,
  isIgnoredJid,
  normaliseJid,
  pickLid,
  pickPhoneJid,
} from './jid.ts';
import type {
  RawChat,
  RawContact,
  RawGroup,
  RawGroupParticipant,
  RawLidMapping,
  RawMessage,
  RawMessageKey,
  RawMessagesDelete,
  RawMessageUpdate,
  RawParticipantsUpdate,
} from './raw.ts';
import { secondsToMs } from './time.ts';
import {
  type ChangeSet,
  type ContactRecord,
  emptyChangeSet,
  type MemberRole,
  type MessageRecord,
} from './types.ts';

/** Context for events that carry no timestamp of their own. */
export interface NormaliseContext {
  /** When the listener received the event (epoch ms). */
  receivedAt: number;
}

/** `WebMessageInfo.StubType` values with special handling, as [number, enum name]. */
const STUB_REVOKE = [1, 'REVOKE'] as const;
/** Placeholder for a message that could not be decrypted yet; the real one arrives later. */
const STUB_CIPHERTEXT = [2, 'CIPHERTEXT'] as const;

/** Compares a stub type that may be numeric or an enum name (after protobuf JSON serialisation). */
function isStub(
  value: number | string | null | undefined,
  stub: readonly [number, string],
): boolean {
  return value === stub[0] || value === stub[1];
}

/** Payload shape of a persisted `messages.upsert` item (the listener splits batches per message). */
export interface UpsertPayload {
  type?: string;
  message: RawMessage;
}

/**
 * Entry point: normalises one persisted event. Unknown or malformed payloads yield an empty
 * ChangeSet rather than throwing, so one odd event can never stop ingestion.
 */
export function normaliseEvent(
  eventType: ArchivedEventType,
  payload: unknown,
  ctx: NormaliseContext,
): ChangeSet {
  if (payload === null || typeof payload !== 'object') return emptyChangeSet();
  switch (eventType) {
    case 'messages.upsert':
      return normaliseUpsert(payload as UpsertPayload, ctx);
    case 'messages.update':
      return normaliseMessageUpdate(payload as RawMessageUpdate, ctx);
    case 'messages.delete':
      return normaliseMessagesDelete(payload as RawMessagesDelete, ctx);
    case 'chats.upsert':
    case 'chats.update':
      return normaliseChats(asArray<RawChat>(payload));
    case 'contacts.upsert':
    case 'contacts.update':
      return normaliseContacts(asArray<RawContact>(payload));
    case 'groups.upsert':
    case 'groups.update':
      return normaliseGroups(asArray<RawGroup>(payload));
    case 'group-participants.update':
      return normaliseParticipantsUpdate(payload as RawParticipantsUpdate, ctx);
    case 'lid-mapping.update':
      return normaliseLidMapping(payload as RawLidMapping);
  }
}

function asArray<T>(payload: object): T[] {
  return Array.isArray(payload) ? (payload as T[]) : [];
}

/**
 * Chats whose message content an event carries, read straight from the raw keys.
 * Returns `null` for non-message events. Used by the privacy policy so that content the
 * normaliser ignores (e.g. edit protocol messages, which embed the new text) is still purged.
 */
export function messageEventChatJids(
  eventType: ArchivedEventType,
  payload: unknown,
): string[] | null {
  if (payload === null || typeof payload !== 'object') return null;
  let keys: (RawMessageKey | null | undefined)[];
  switch (eventType) {
    case 'messages.upsert':
      keys = [(payload as Partial<UpsertPayload>).message?.key];
      break;
    case 'messages.update':
      keys = [(payload as Partial<RawMessageUpdate>).key];
      break;
    case 'messages.delete':
      keys = (payload as RawMessagesDelete).keys ?? [];
      break;
    default:
      return null;
  }
  const jids = keys
    .map((key) => (key ? chatJidOf(key) : null))
    .filter((j): j is string => j !== null);
  return [...new Set(jids)];
}

/** Resolves the chat JID of a message key, preferring the phone-number form for 1:1 chats. */
export function chatJidOf(key: RawMessageKey): string | null {
  const remote = normaliseJid(key.remoteJid);
  if (!remote || isIgnoredJid(remote)) return null;
  return isGroupJid(remote) ? remote : canonicalUserJid(remote, key.remoteJidAlt);
}

/** Resolves the author of a message: the participant in groups, the other side in 1:1 chats. */
function senderJidOf(key: RawMessageKey, chatJid: string): string | null {
  if (key.fromMe) return null;
  if (isGroupJid(chatJid)) return canonicalUserJid(key.participant, key.participantAlt);
  return chatJid;
}

/** Contact stub derived from a message author, so names show up before any contacts event. */
function senderContact(
  key: RawMessageKey,
  senderJid: string,
  pushName: string | null,
): ContactRecord {
  const forms = isGroupJid(normaliseJid(key.remoteJid) ?? '')
    ? [key.participant, key.participantAlt]
    : [key.remoteJid, key.remoteJidAlt];
  return {
    jid: senderJid,
    lid: pickLid(...forms),
    phoneJid: pickPhoneJid(...forms),
    name: null,
    pushName,
  };
}

function normaliseUpsert(payload: UpsertPayload, ctx: NormaliseContext): ChangeSet {
  const changes = emptyChangeSet();
  const msg = payload.message;
  const key = msg?.key;
  const messageId = key?.id;
  const chatJid = key ? chatJidOf(key) : null;
  const sentAt = secondsToMs(msg?.messageTimestamp);
  if (!key || !messageId || !chatJid || sentAt === null) return changes;

  // Reactions are not chat activity (the chat list previews the last real message).
  const isReaction = Boolean(msg.message?.reactionMessage);
  const chatStub = {
    jid: chatJid,
    type: chatTypeOf(chatJid),
    name: null,
    lastMessageAt: isReaction ? null : sentAt,
  };

  // During offline catch-up Baileys merges later updates into the buffered upsert itself.
  if (!msg.message && isStub(msg.messageStubType, STUB_REVOKE)) {
    // Revoke merged in: the content is gone, keep a tombstone so the deletion is visible.
    changes.messages.push({
      chatJid,
      messageId,
      senderJid: senderJidOf(key, chatJid),
      fromMe: Boolean(key.fromMe),
      sentAt,
      type: 'unknown',
      text: null,
      quotedMessageId: null,
      media: null,
    });
    changes.deletions.push({ chatJid, messageId, deletedAt: ctx.receivedAt });
    changes.chats.push(chatStub);
    return changes;
  }

  const record = toMessageRecord(msg, chatJid, messageId, sentAt);
  if (!record) return changes;

  changes.messages.push(record);
  if (msg.message?.editedMessage?.message) {
    // Edit merged in: the stored text is already the edited one (original unknown), and the
    // timestamp Baileys kept is the edit time.
    changes.edits.push({ chatJid, messageId, text: record.text, editedAt: sentAt });
  }
  changes.chats.push(chatStub);
  if (record.senderJid) {
    changes.contacts.push(senderContact(key, record.senderJid, msg.pushName?.trim() || null));
  }
  return changes;
}

/** Builds the stored message, or `null` when the payload is not worth archiving. */
function toMessageRecord(
  msg: RawMessage,
  chatJid: string,
  messageId: string,
  sentAt: number,
): MessageRecord | null {
  const base = {
    chatJid,
    messageId,
    senderJid: senderJidOf(msg.key, chatJid),
    fromMe: Boolean(msg.key.fromMe),
    sentAt,
  };

  const stub = msg.messageStubType;
  if (!msg.message && stub) {
    // Revokes are handled via messages.update; ciphertext placeholders are replaced later by the
    // decrypted message with the same id, and storing them would block that insert.
    if (isStub(stub, STUB_REVOKE) || isStub(stub, STUB_CIPHERTEXT)) return null;
    const params = (msg.messageStubParameters ?? []).join(', ');
    return {
      ...base,
      type: 'system',
      text: params ? `stub:${stub} ${params}` : `stub:${stub}`,
      quotedMessageId: null,
      media: null,
    };
  }

  const content = extractContent(msg.message);
  if (content.kind === 'ignore') return null;
  return {
    ...base,
    type: content.type,
    text: content.text,
    quotedMessageId: content.quotedMessageId,
    media: content.media,
  };
}

function normaliseMessageUpdate(item: RawMessageUpdate, ctx: NormaliseContext): ChangeSet {
  const changes = emptyChangeSet();
  const messageId = item?.key?.id;
  const chatJid = item?.key ? chatJidOf(item.key) : null;
  const update = item?.update;
  if (!messageId || !chatJid || !update) return changes;

  if (update.message === null && isStub(update.messageStubType, STUB_REVOKE)) {
    changes.deletions.push({ chatJid, messageId, deletedAt: ctx.receivedAt });
    return changes;
  }

  const edited = update.message?.editedMessage?.message;
  if (edited) {
    const content = extractContent(edited);
    changes.edits.push({
      chatJid,
      messageId,
      text: content.kind === 'content' ? content.text : null,
      editedAt: secondsToMs(update.messageTimestamp) ?? ctx.receivedAt,
    });
  }
  // Every other update (receipts, status, poll votes…) is intentionally not archived.
  return changes;
}

function normaliseMessagesDelete(payload: RawMessagesDelete, ctx: NormaliseContext): ChangeSet {
  const changes = emptyChangeSet();
  for (const key of payload.keys ?? []) {
    const chatJid = chatJidOf(key);
    if (chatJid && key.id) {
      changes.deletions.push({ chatJid, messageId: key.id, deletedAt: ctx.receivedAt });
    }
  }
  return changes;
}

function normaliseChats(chats: RawChat[]): ChangeSet {
  const changes = emptyChangeSet();
  for (const chat of chats) {
    const id = normaliseJid(chat.id);
    if (!id || isIgnoredJid(id)) continue;
    const jid = isGroupJid(id) ? id : canonicalUserJid(id, chat.pnJid ?? chat.lidJid);
    if (!jid) continue;
    const lastSeconds = secondsToMs(chat.conversationTimestamp);
    changes.chats.push({
      jid,
      type: chatTypeOf(jid),
      name: chat.name?.trim() || chat.displayName?.trim() || null,
      lastMessageAt: lastSeconds,
    });
  }
  return changes;
}

/** Converts any contact-shaped payload (contact or group participant) to a ContactRecord. */
function toContactRecord(contact: RawContact): ContactRecord | null {
  const jid = canonicalUserJid(contact.phoneNumber, contact.id);
  if (!jid || isIgnoredJid(jid) || isGroupJid(jid)) return null;
  return {
    jid,
    lid: pickLid(contact.id, contact.lid),
    phoneJid: pickPhoneJid(contact.phoneNumber, contact.id),
    name: contact.name?.trim() || null,
    pushName: contact.notify?.trim() || contact.verifiedName?.trim() || null,
  };
}

function normaliseContacts(contacts: RawContact[]): ChangeSet {
  const changes = emptyChangeSet();
  for (const contact of contacts) {
    const record = toContactRecord(contact);
    if (record) changes.contacts.push(record);
  }
  return changes;
}

function roleOf(participant: RawGroupParticipant): MemberRole {
  return participant.admin === 'superadmin' || participant.admin === 'admin'
    ? participant.admin
    : 'member';
}

function normaliseGroups(groups: RawGroup[]): ChangeSet {
  const changes = emptyChangeSet();
  for (const group of groups) {
    const jid = normaliseJid(group.id);
    if (!jid || !isGroupJid(jid)) continue;
    changes.chats.push({
      jid,
      type: 'group',
      name: group.subject?.trim() || null,
      lastMessageAt: null,
    });
    // Participants are only present in full metadata (groups.upsert); partial updates omit them.
    for (const participant of group.participants ?? []) {
      const contact = toContactRecord(participant);
      if (!contact) continue;
      changes.contacts.push(contact);
      changes.members.push({
        chatJid: jid,
        memberJid: contact.jid,
        role: roleOf(participant),
        joinedAt: null,
      });
    }
  }
  return changes;
}

function normaliseParticipantsUpdate(
  payload: RawParticipantsUpdate,
  ctx: NormaliseContext,
): ChangeSet {
  const changes = emptyChangeSet();
  const chatJid = normaliseJid(payload.id);
  if (!chatJid || !isGroupJid(chatJid) || !payload.action || payload.action === 'modify') {
    return changes;
  }
  changes.chats.push({ jid: chatJid, type: 'group', name: null, lastMessageAt: null });

  for (const entry of payload.participants ?? []) {
    const participant: RawGroupParticipant = typeof entry === 'string' ? { id: entry } : entry;
    const contact = toContactRecord(participant);
    if (!contact) continue;
    changes.contacts.push(contact);
    const memberJid = contact.jid;
    switch (payload.action) {
      case 'add':
        changes.members.push({ chatJid, memberJid, role: null, joinedAt: ctx.receivedAt });
        break;
      case 'remove':
        changes.memberLeaves.push({ chatJid, memberJid, leftAt: ctx.receivedAt });
        break;
      case 'promote':
        changes.members.push({ chatJid, memberJid, role: 'admin', joinedAt: null });
        break;
      case 'demote':
        changes.members.push({ chatJid, memberJid, role: 'member', joinedAt: null });
        break;
    }
  }
  return changes;
}

function normaliseLidMapping(payload: RawLidMapping): ChangeSet {
  const changes = emptyChangeSet();
  const phoneJid = pickPhoneJid(payload.pn);
  const lid = pickLid(payload.lid);
  if (phoneJid && lid) {
    changes.contacts.push({ jid: phoneJid, lid, phoneJid, name: null, pushName: null });
  }
  return changes;
}
