/** Parsing of URL search params shared by pages (all values optional and untrusted). */

import type { ChatFilter, MessageCursor } from '@wa-archive/db';

/** Raw Next.js search params. */
export type SearchParams = Record<string, string | string[] | undefined>;

/** First value of a param, or null. */
export function param(params: SearchParams, key: string): string | null {
  const value = params[key];
  const first = Array.isArray(value) ? value[0] : value;
  return first?.trim() ? first : null;
}

const FILTERS: readonly ChatFilter[] = ['all', 'groups', 'direct', 'tracked'];

/** Chat filter, defaulting to "all" for anything unexpected. */
export function chatFilter(params: SearchParams): ChatFilter {
  const value = param(params, 'filter');
  return FILTERS.includes(value as ChatFilter) ? (value as ChatFilter) : 'all';
}

/** Valid date from an ISO param, or undefined. */
export function dateParam(params: SearchParams, key: string): Date | undefined {
  const value = param(params, key);
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Separator between timestamp and message id in a cursor param ("2026-12-05T10:00:00.000Z~ABC"). */
const CURSOR_SEPARATOR = '~';

/** Serialises a keyset cursor for a URL. */
export function encodeCursor(cursor: MessageCursor): string {
  return `${cursor.sentAt.toISOString()}${CURSOR_SEPARATOR}${cursor.messageId}`;
}

/** Parses a cursor param; invalid values are ignored (first page). */
export function cursorParam(params: SearchParams, key: string): MessageCursor | undefined {
  const value = param(params, key);
  const at = value?.indexOf(CURSOR_SEPARATOR) ?? -1;
  if (!value || at < 0) return undefined;
  const sentAt = new Date(value.slice(0, at));
  const messageId = value.slice(at + 1);
  return Number.isNaN(sentAt.getTime()) || !messageId ? undefined : { sentAt, messageId };
}
