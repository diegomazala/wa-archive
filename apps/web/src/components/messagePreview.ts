/** One-line descriptions of messages for lists and quotes. Pure, shared by client components. */

import type { MessageType } from '@wa-archive/core';

/** Short label for non-text content. */
const TYPE_LABELS: Partial<Record<MessageType, string>> = {
  image: '📷 Photo',
  video: '🎥 Video',
  audio: '🎤 Voice message',
  document: '📄 Document',
  sticker: 'Sticker',
  location: '📍 Location',
  contact: '👤 Contact',
  poll: '📊 Poll',
  unknown: 'Unsupported message',
};

/** Text shown for a message of `type` with optional `text`. */
export function describeMessage(type: MessageType | null, text: string | null): string {
  if (!type) return '';
  if (type === 'text' || type === 'system') return text ?? '';
  const label = TYPE_LABELS[type] ?? '';
  return text ? `${label}: ${text}` : label;
}

/** Preview line for a chat list row: "You: …" or "Alice: …" in groups. */
export function previewText(chat: {
  type: 'direct' | 'group';
  lastText: string | null;
  lastType: MessageType | null;
  lastFromMe: boolean | null;
  lastSenderName: string | null;
}): string {
  const body = describeMessage(chat.lastType, chat.lastText);
  if (!body) return 'No messages archived';
  if (chat.lastFromMe) return `You: ${body}`;
  if (chat.type === 'group' && chat.lastSenderName) return `${chat.lastSenderName}: ${body}`;
  return body;
}
