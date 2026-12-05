/**
 * Rejects requests whose Host is not this machine. The app has no login and binds to 127.0.0.1,
 * but a DNS-rebinding page (attacker domain resolving to 127.0.0.1) could otherwise read the
 * archive and call server actions. Extra hosts can be allowed via WEB_ALLOWED_HOSTS
 * (comma-separated host names, e.g. when adding a reverse proxy with authentication later).
 */

import { type NextRequest, NextResponse } from 'next/server';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Host name without the port; handles bracketed IPv6. */
export function hostNameOf(hostHeader: string | null): string | null {
  if (!hostHeader) return null;
  const host = hostHeader.trim().toLowerCase();
  if (host.startsWith('[')) return host.slice(0, host.indexOf(']') + 1);
  return host.split(':')[0] ?? null;
}

/** True when the Host header names this machine or an explicitly allowed host. */
export function isAllowedHost(
  hostHeader: string | null,
  extra: string | undefined = process.env.WEB_ALLOWED_HOSTS,
): boolean {
  const name = hostNameOf(hostHeader);
  if (!name) return false;
  if (LOCAL_HOSTS.has(name)) return true;
  const allowed = (extra ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(name);
}

export function proxy(request: NextRequest) {
  if (!isAllowedHost(request.headers.get('host'))) {
    return new NextResponse('Forbidden host', { status: 403 });
  }
  return NextResponse.next();
}

export const config = {
  // Everything, including /api and static chunks.
  matcher: '/:path*',
};
