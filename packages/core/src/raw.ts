/**
 * Structural subset of the Baileys payloads the normalisers read.
 *
 * Why not import Baileys types: the core must stay pure and dependency-free, and raw payloads are
 * also re-read from the database (JSON) during replay, where class instances no longer exist.
 * Every field is optional/nullable because WhatsApp omits fields freely.
 */

import type { LongLike } from './time.ts';

/** Identifies a message: chat (`remoteJid`), author in groups (`participant`) and message id. */
export interface RawMessageKey {
  remoteJid?: string | null;
  /** Alternate form of `remoteJid` (PN ↔ LID), added by Baileys v7. */
  remoteJidAlt?: string | null;
  fromMe?: boolean | null;
  id?: string | null;
  participant?: string | null;
  /** Alternate form of `participant` (PN ↔ LID), added by Baileys v7. */
  participantAlt?: string | null;
}

/** Reply / quote context carried by text and media messages. */
export interface RawContextInfo {
  stanzaId?: string | null;
}

/** Common fields of image/video/audio/document/sticker messages. */
export interface RawMediaContent {
  caption?: string | null;
  mimetype?: string | null;
  fileLength?: LongLike;
  fileName?: string | null;
  contextInfo?: RawContextInfo | null;
}

/** The `message` field of a WhatsApp message: exactly one content key is normally set. */
export interface RawContent {
  conversation?: string | null;
  extendedTextMessage?: { text?: string | null; contextInfo?: RawContextInfo | null } | null;
  imageMessage?: RawMediaContent | null;
  videoMessage?: RawMediaContent | null;
  audioMessage?: RawMediaContent | null;
  documentMessage?: RawMediaContent | null;
  stickerMessage?: RawMediaContent | null;
  locationMessage?: RawLocation | null;
  liveLocationMessage?: RawLocation | null;
  contactMessage?: { displayName?: string | null } | null;
  contactsArrayMessage?: {
    displayName?: string | null;
    contacts?: { displayName?: string | null }[] | null;
  } | null;
  reactionMessage?: { text?: string | null; key?: RawMessageKey | null } | null;
  pollCreationMessage?: { name?: string | null } | null;
  pollCreationMessageV2?: { name?: string | null } | null;
  pollCreationMessageV3?: { name?: string | null } | null;
  protocolMessage?: { type?: number | null } | null;
  // Wrappers that contain another RawContent.
  ephemeralMessage?: RawWrapper | null;
  viewOnceMessage?: RawWrapper | null;
  viewOnceMessageV2?: RawWrapper | null;
  viewOnceMessageV2Extension?: RawWrapper | null;
  documentWithCaptionMessage?: RawWrapper | null;
  editedMessage?: RawWrapper | null;
}

/** A wrapper message (ephemeral, view-once, …) around the real content. */
export interface RawWrapper {
  message?: RawContent | null;
}

/** Location payload. */
export interface RawLocation {
  degreesLatitude?: number | null;
  degreesLongitude?: number | null;
  name?: string | null;
  address?: string | null;
}

/** A full message as delivered by `messages.upsert`. */
export interface RawMessage {
  key: RawMessageKey;
  message?: RawContent | null;
  messageTimestamp?: LongLike;
  pushName?: string | null;
  /**
   * System events (group changes, decryption placeholders…): `WebMessageInfo.StubType`.
   * Numeric from Baileys objects; the enum NAME after a protobuf `toJSON()` round-trip.
   */
  messageStubType?: number | string | null;
  messageStubParameters?: string[] | null;
}

/** One item of a `messages.update` event. */
export interface RawMessageUpdate {
  key: RawMessageKey;
  update: {
    /** `null` together with stubType REVOKE means "deleted for everyone". */
    message?: RawContent | null;
    messageStubType?: number | string | null;
    messageTimestamp?: LongLike;
  };
}

/** A contact as delivered by `contacts.upsert` / `contacts.update`. */
export interface RawContact {
  id?: string | null;
  lid?: string | null;
  phoneNumber?: string | null;
  name?: string | null;
  notify?: string | null;
  verifiedName?: string | null;
}

/** A chat as delivered by `chats.upsert` / `chats.update`. */
export interface RawChat {
  id?: string | null;
  name?: string | null;
  displayName?: string | null;
  pnJid?: string | null;
  lidJid?: string | null;
  conversationTimestamp?: LongLike;
  lastMessageRecvTimestamp?: number | null;
}

/** A group participant: contact fields plus admin flag. */
export interface RawGroupParticipant extends RawContact {
  admin?: 'admin' | 'superadmin' | null;
}

/** Group metadata from `groups.upsert` (full) or `groups.update` (partial). */
export interface RawGroup {
  id?: string | null;
  subject?: string | null;
  participants?: RawGroupParticipant[] | null;
}

/** Payload of `group-participants.update`. */
export interface RawParticipantsUpdate {
  id?: string | null;
  action?: 'add' | 'remove' | 'promote' | 'demote' | 'modify' | null;
  /** Baileys v7 sends participant objects; older versions sent plain JID strings. */
  participants?: (RawGroupParticipant | string)[] | null;
}

/** Payload of `messages.delete`. The `{ jid, all }` form (chat cleared) is deliberately ignored. */
export interface RawMessagesDelete {
  keys?: RawMessageKey[] | null;
}

/** Payload of `lid-mapping.update`. */
export interface RawLidMapping {
  pn?: string | null;
  lid?: string | null;
}
