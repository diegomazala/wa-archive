/**
 * Turns a WhatsApp `message` payload into a normalised (type, text, quote, media) tuple.
 */

import type { RawContent, RawContextInfo, RawMediaContent } from './raw.ts';
import { longToNumber } from './time.ts';
import type { MediaDescriptor, MessageType } from './types.ts';

/** Result of content extraction. `kind: 'ignore'` means the payload carries nothing to archive. */
export type ExtractedContent =
  | {
      kind: 'content';
      type: MessageType;
      text: string | null;
      quotedMessageId: string | null;
      media: MediaDescriptor | null;
    }
  | { kind: 'ignore'; reason: string };

/** Wrapper keys whose `.message` holds the real content (possibly nested). */
const WRAPPER_KEYS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'editedMessage',
] as const;

/** Guards against malformed payloads that nest wrappers indefinitely. */
const MAX_UNWRAP_DEPTH = 5;

/** Removes ephemeral/view-once/edit wrappers and returns the innermost content. */
export function unwrapContent(content: RawContent | null | undefined): RawContent | null {
  let current = content ?? null;
  for (let depth = 0; current && depth < MAX_UNWRAP_DEPTH; depth++) {
    const wrapperKey = WRAPPER_KEYS.find((key) => current?.[key]?.message);
    if (!wrapperKey) return current;
    current = current[wrapperKey]?.message ?? null;
  }
  return current;
}

/** Trims and converts empty strings to null so the DB never stores "" as text. */
function cleanText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function quoteOf(context: RawContextInfo | null | undefined): string | null {
  return context?.stanzaId ?? null;
}

function mediaOf(media: RawMediaContent): MediaDescriptor {
  return {
    mime: media.mimetype ?? null,
    fileName: media.fileName ?? null,
    sizeBytes: longToNumber(media.fileLength),
  };
}

/** Builds a media result from one of the five media message kinds. */
function mediaContent(type: MessageType, media: RawMediaContent): ExtractedContent {
  return {
    kind: 'content',
    type,
    // Documents without a caption still benefit from showing the file name.
    text: cleanText(media.caption) ?? (type === 'document' ? cleanText(media.fileName) : null),
    quotedMessageId: quoteOf(media.contextInfo),
    media: mediaOf(media),
  };
}

function simpleContent(
  type: MessageType,
  text: string | null,
  quotedMessageId: string | null = null,
): ExtractedContent {
  return { kind: 'content', type, text, quotedMessageId, media: null };
}

/**
 * Extracts archivable content. Order matters: the first matching key wins, and protocol messages
 * (edits, revokes, key shares…) are ignored here because Baileys re-emits edits and revokes as
 * `messages.update`, which is where they are handled.
 */
export function extractContent(raw: RawContent | null | undefined): ExtractedContent {
  const c = unwrapContent(raw);
  if (!c) return { kind: 'ignore', reason: 'no-content' };

  if (c.protocolMessage) return { kind: 'ignore', reason: 'protocol-message' };
  if (typeof c.conversation === 'string') return simpleContent('text', cleanText(c.conversation));
  if (c.extendedTextMessage) {
    const m = c.extendedTextMessage;
    return simpleContent('text', cleanText(m.text), quoteOf(m.contextInfo));
  }
  if (c.imageMessage) return mediaContent('image', c.imageMessage);
  if (c.videoMessage) return mediaContent('video', c.videoMessage);
  if (c.audioMessage) return mediaContent('audio', c.audioMessage);
  if (c.documentMessage) return mediaContent('document', c.documentMessage);
  if (c.stickerMessage) return mediaContent('sticker', c.stickerMessage);

  const location = c.locationMessage ?? c.liveLocationMessage;
  if (location) {
    const label = cleanText(location.name) ?? cleanText(location.address);
    const coords =
      location.degreesLatitude != null && location.degreesLongitude != null
        ? `${location.degreesLatitude},${location.degreesLongitude}`
        : null;
    return simpleContent('location', [label, coords].filter(Boolean).join(' · ') || null);
  }
  if (c.contactMessage) return simpleContent('contact', cleanText(c.contactMessage.displayName));
  if (c.contactsArrayMessage) {
    const names = (c.contactsArrayMessage.contacts ?? [])
      .map((contact) => cleanText(contact.displayName))
      .filter((name): name is string => name !== null);
    return simpleContent(
      'contact',
      names.length ? names.join(', ') : cleanText(c.contactsArrayMessage.displayName),
    );
  }
  if (c.reactionMessage) {
    // Empty text = reaction removed; kept so the UI can show the latest state per sender.
    return simpleContent(
      'reaction',
      cleanText(c.reactionMessage.text),
      c.reactionMessage.key?.id ?? null,
    );
  }
  const poll = c.pollCreationMessage ?? c.pollCreationMessageV2 ?? c.pollCreationMessageV3;
  if (poll) return simpleContent('poll', cleanText(poll.name));

  // Anything else with real content (buttons, events, new types…) is kept as 'unknown' rather than
  // dropped; the raw payload in raw_events still holds the details.
  const hasRealContent = Object.entries(c).some(
    ([key, value]) => value != null && !NON_CONTENT_KEYS.has(key),
  );
  return hasRealContent ? simpleContent('unknown', null) : { kind: 'ignore', reason: 'no-content' };
}

/** Keys that travel alongside content but are not content themselves (encryption/session metadata). */
const NON_CONTENT_KEYS = new Set(['senderKeyDistributionMessage', 'messageContextInfo']);
