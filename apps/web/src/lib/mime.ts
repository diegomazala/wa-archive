/** Formats WhatsApp actually sends that browsers render without executing anything. */
export const INLINE_MEDIA_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/3gpp',
  'video/webm',
  'audio/ogg',
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/amr',
  'audio/opus',
  'audio/webm',
]);

/** Lowercased MIME without parameters ("audio/ogg; codecs=opus" → "audio/ogg"). */
export function baseMime(mime: string | null): string {
  return (mime ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

/**
 * True when media may render inline. The sender-declared MIME is untrusted: SVG and HTML can carry
 * script, so anything outside the passive allowlist must be downloaded instead.
 */
export function isInlineMedia(mime: string | null): boolean {
  return INLINE_MEDIA_TYPES.has(baseMime(mime));
}
