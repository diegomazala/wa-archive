/**
 * Helpers for WhatsApp JIDs (addresses).
 *
 * Formats seen in the wild:
 * - `447700900123@s.whatsapp.net` phone-number user (PN)
 * - `447700900123:12@s.whatsapp.net` same user, specific device
 * - `123456789012345@lid` privacy-preserving linked identity (LID): NOT a phone number
 * - `1203630xxxxxxxx@g.us` group
 * - `status@broadcast`, `…@broadcast`, `…@newsletter` statuses, broadcast lists, channels
 */

import type { ChatType } from './types.ts';

const PN_SUFFIX = '@s.whatsapp.net';
const LEGACY_PN_SUFFIX = '@c.us';
const LID_SUFFIX = '@lid';
const GROUP_SUFFIX = '@g.us';

/**
 * Strips the device part and converts legacy `@c.us` to `@s.whatsapp.net`.
 * Returns `null` for empty input so callers can chain without extra checks.
 */
export function normaliseJid(jid: string | null | undefined): string | null {
  if (!jid) return null;
  const at = jid.indexOf('@');
  if (at < 0) return jid;
  let user = jid.slice(0, at);
  let server = jid.slice(at);
  // Device suffix ("user:device") identifies a linked device, not a different person.
  const colon = user.indexOf(':');
  if (colon >= 0) user = user.slice(0, colon);
  if (server === LEGACY_PN_SUFFIX) server = PN_SUFFIX;
  return `${user}${server}`;
}

/** True for group JIDs. */
export function isGroupJid(jid: string): boolean {
  return jid.endsWith(GROUP_SUFFIX);
}

/** True for LID user JIDs. */
export function isLidJid(jid: string): boolean {
  return jid.endsWith(LID_SUFFIX);
}

/** True for phone-number user JIDs. */
export function isPhoneJid(jid: string): boolean {
  return jid.endsWith(PN_SUFFIX) || jid.endsWith(LEGACY_PN_SUFFIX);
}

/**
 * Chats we never archive: statuses (stories), broadcast lists and channels.
 * They are not conversations with the business's customers or staff.
 */
export function isIgnoredJid(jid: string): boolean {
  return jid.endsWith('@broadcast') || jid.endsWith('@newsletter');
}

/** Classifies a chat JID. */
export function chatTypeOf(jid: string): ChatType {
  return isGroupJid(jid) ? 'group' : 'direct';
}

/**
 * Picks one stable key for a person given the two forms WhatsApp may send (`primary` and its `alt`).
 *
 * Why: the same user can arrive as a LID in one event and as a phone-number JID in another.
 * Preferring the phone-number form whenever either side has it keeps chats and contacts from
 * splitting into duplicates. When only a LID is known, the LID is used as-is.
 */
export function canonicalUserJid(
  primary: string | null | undefined,
  alt?: string | null,
): string | null {
  const a = normaliseJid(primary);
  const b = normaliseJid(alt);
  if (a && isPhoneJid(a)) return a;
  if (b && isPhoneJid(b)) return b;
  return a ?? b;
}

/** Returns whichever of the two forms is a LID, if any. */
export function pickLid(...jids: (string | null | undefined)[]): string | null {
  for (const jid of jids) {
    const n = normaliseJid(jid);
    if (n && isLidJid(n)) return n;
  }
  return null;
}

/** Returns whichever of the two forms is a phone-number JID, if any. */
export function pickPhoneJid(...jids: (string | null | undefined)[]): string | null {
  for (const jid of jids) {
    const n = normaliseJid(jid);
    if (n && isPhoneJid(n)) return n;
  }
  return null;
}
