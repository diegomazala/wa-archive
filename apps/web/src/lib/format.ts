/**
 * Pure display helpers shared by server and client components.
 * Locale is en-GB on purpose (UK business); change LOCALE to localise.
 */

const LOCALE = 'en-GB';

/**
 * Every date is formatted in one explicit time zone, identical on server and client. Without it,
 * the server (often UTC in Docker/systemd) and the browser (e.g. BST) render different text and
 * React reports a hydration mismatch. Set NEXT_PUBLIC_TIME_ZONE to change it (build-time).
 */
export const TIME_ZONE = process.env.NEXT_PUBLIC_TIME_ZONE || 'Europe/London';

const dayKeyFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Calendar day (YYYY-MM-DD) of a date in TIME_ZONE. */
function dayKey(date: Date): string {
  return dayKeyFormat.format(date);
}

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
    return date.toLocaleTimeString(LOCALE, {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: TIME_ZONE,
    });
  }
  if (dayKey(date).slice(0, 4) === dayKey(now).slice(0, 4)) {
    return date.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', timeZone: TIME_ZONE });
  }
  return date.toLocaleDateString(LOCALE, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: TIME_ZONE,
  });
}

/** Time of a message inside a conversation. */
export function formatMessageTime(date: Date): string {
  return date.toLocaleTimeString(LOCALE, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: TIME_ZONE,
  });
}

/** Date separator label in a conversation. */
export function formatDayLabel(date: Date, now: Date = new Date()): string {
  if (sameDay(date, now)) return 'Today';
  if (sameDay(date, new Date(now.getTime() - 24 * 60 * 60_000))) return 'Yesterday';
  return date.toLocaleDateString(LOCALE, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: TIME_ZONE,
  });
}

/** Full date and time, for tables and tooltips. */
export function formatDateTime(date: Date | null): string {
  if (!date) return '';
  return date.toLocaleString(LOCALE, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: TIME_ZONE,
  });
}

/** True when both dates fall on the same calendar day in TIME_ZONE. */
export function sameDay(a: Date, b: Date): boolean {
  return dayKey(a) === dayKey(b);
}

/** Builds a query string from defined values, e.g. withQuery('/chats', { account: 'a' }). */
export function withQuery(path: string, params: Record<string, string | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}
