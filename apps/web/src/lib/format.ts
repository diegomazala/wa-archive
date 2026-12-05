/**
 * Pure display helpers shared by server and client components.
 * Locale is en-GB on purpose (UK business); change LOCALE to localise.
 */

const LOCALE = 'en-GB';

/** Human label for a JID when no name is known. Never shows a LID as if it were a phone number. */
export function jidLabel(jid: string | null | undefined): string {
  if (!jid) return 'Unknown';
  const [user = '', server = ''] = jid.split('@');
  if (server === 's.whatsapp.net') return formatPhone(user);
  if (server === 'lid') return 'Unknown contact';
  if (server === 'g.us') return 'Unnamed group';
  return jid;
}

/** "+44 7700 900123" style grouping for UK numbers; plain "+<digits>" otherwise. */
export function formatPhone(digits: string): string {
  if (digits.startsWith('44') && digits.length === 12) {
    return `+44 ${digits.slice(2, 6)} ${digits.slice(6)}`;
  }
  return `+${digits}`;
}

/** Name if known, else a JID label. */
export function displayName(
  name: string | null | undefined,
  jid: string | null | undefined,
): string {
  return name?.trim() || jidLabel(jid);
}

/** Up to two initials for an avatar. */
export function initials(label: string): string {
  const words = label
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '#';
  return words
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

/** Google-style avatar palette; the same seed always gets the same colour. */
const AVATAR_COLORS = [
  '#1a73e8',
  '#188038',
  '#e37400',
  '#d93025',
  '#a142f4',
  '#12b5cb',
  '#e52592',
  '#5f6368',
];

/** Deterministic colour for a seed (JID). */
export function colorFor(seed: string): string {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length] ?? '#5f6368';
}

/** Compact list timestamp: time today, day+month this year, full date otherwise. */
export function formatListTime(date: Date | null, now: Date = new Date()): string {
  if (!date) return '';
  if (sameDay(date, now)) {
    return date.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  }
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' });
  }
  return date.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Time of a message inside a conversation. */
export function formatMessageTime(date: Date): string {
  return date.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
}

/** Date separator label in a conversation. */
export function formatDayLabel(date: Date, now: Date = new Date()): string {
  if (sameDay(date, now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return 'Yesterday';
  return date.toLocaleDateString(LOCALE, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/** Full date and time, for tables and tooltips. */
export function formatDateTime(date: Date | null): string {
  if (!date) return '';
  return date.toLocaleString(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });
}

/** True when both dates fall on the same local calendar day. */
export function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** Builds a query string from defined values, e.g. withQuery('/chats', { account: 'a' }). */
export function withQuery(path: string, params: Record<string, string | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}
