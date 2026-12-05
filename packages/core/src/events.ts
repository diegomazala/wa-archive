/**
 * Names of the Baileys events the archive persists and normalises.
 * Kept in core so the listener (subscriber) and the normaliser (consumer) cannot drift apart.
 */
export const ARCHIVED_EVENTS = [
  'messages.upsert',
  'messages.update',
  'messages.delete',
  'chats.upsert',
  'chats.update',
  'contacts.upsert',
  'contacts.update',
  'groups.upsert',
  'groups.update',
  'group-participants.update',
  'lid-mapping.update',
] as const;

/** One of the persisted event names. */
export type ArchivedEventType = (typeof ARCHIVED_EVENTS)[number];

/** Type guard for event names read back from the database. */
export function isArchivedEventType(value: string): value is ArchivedEventType {
  return (ARCHIVED_EVENTS as readonly string[]).includes(value);
}
