/**
 * Markers wrapping search matches in snippets: control characters that never occur in message
 * text, so the UI can split on them and render highlights without injecting HTML.
 */
export const HIGHLIGHT_START = '\u0001';
export const HIGHLIGHT_END = '\u0002';
