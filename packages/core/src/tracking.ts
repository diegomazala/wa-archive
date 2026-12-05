/**
 * Privacy filter: message content is stored only for tracked chats.
 * Chat metadata (name, type, ordering) and group membership are always kept so a chat can be
 * listed and toggled to tracked in the UI.
 */

import type { ChangeSet } from './types.ts';

/** Result of applying the tracking policy. */
export interface TrackingResult {
  changes: ChangeSet;
  /** Number of messages, edits and deletions removed because their chat is not tracked. */
  dropped: number;
}

/**
 * Removes message content belonging to untracked chats.
 *
 * @param isTracked resolves the effective tracked flag of a chat (stored flag, or the capture-mode
 *   default for chats seen for the first time).
 */
export function filterByTracking(
  changes: ChangeSet,
  isTracked: (chatJid: string) => boolean,
): TrackingResult {
  const messages = changes.messages.filter((m) => isTracked(m.chatJid));
  const edits = changes.edits.filter((e) => isTracked(e.chatJid));
  const deletions = changes.deletions.filter((d) => isTracked(d.chatJid));

  // Contact stubs that exist only because of a dropped message would leak who wrote in an
  // untracked chat, so they go too. Contacts from contact/group events are unaffected.
  const keptSenders = new Set(messages.map((m) => m.senderJid));
  const droppedOnlySenders = new Set(
    changes.messages
      .filter((m) => !isTracked(m.chatJid) && m.senderJid && !keptSenders.has(m.senderJid))
      .map((m) => m.senderJid),
  );
  const contacts = changes.contacts.filter((c) => !droppedOnlySenders.has(c.jid));

  const dropped =
    changes.messages.length -
    messages.length +
    (changes.edits.length - edits.length) +
    (changes.deletions.length - deletions.length);

  return { changes: { ...changes, messages, edits, deletions, contacts }, dropped };
}
