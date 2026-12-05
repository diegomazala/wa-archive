/**
 * Minimal health endpoint: `GET /health` on 127.0.0.1 only (never exposed on the network).
 * Returns 200 when every account is connected, 503 otherwise, so a supervisor or a simple
 * `curl -f` can alert.
 */

import { createServer, type Server } from 'node:http';
import type { AccountHealth, StatusRegistry } from './statusRegistry.ts';

/** JSON body of the health endpoint. */
export interface HealthReport {
  status: 'ok' | 'degraded';
  accounts: AccountHealth[];
  /** Media downloads waiting or running. */
  mediaPending: number;
  uptimeSeconds: number;
}

/** Builds the report (pure, so it can be unit-tested without HTTP). */
export function buildHealthReport(
  accounts: AccountHealth[],
  mediaPending: number,
  uptimeSeconds: number,
): HealthReport {
  const ok = accounts.length > 0 && accounts.every((a) => a.state === 'connected');
  return {
    status: ok ? 'ok' : 'degraded',
    accounts,
    mediaPending,
    uptimeSeconds: Math.round(uptimeSeconds),
  };
}

/** Starts the server; resolves with a handle once listening. */
export async function startHealthServer(
  port: number,
  registry: StatusRegistry,
  mediaPending: () => number,
): Promise<{ server: Server; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/health') {
      res.writeHead(404).end();
      return;
    }
    const report = buildHealthReport(registry.snapshot(), mediaPending(), process.uptime());
    res
      .writeHead(report.status === 'ok' ? 200 : 503, { 'content-type': 'application/json' })
      .end(JSON.stringify(report));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
  return {
    server,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
