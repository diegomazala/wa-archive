/** Parsing of URL search params shared by pages (all values optional and untrusted). */

import type { ChatFilter } from '@wa-archive/db';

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
