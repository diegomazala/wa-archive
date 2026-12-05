/**
 * Keeps one account connected: opens sessions, feeds events to ingest, records status and
 * reconnects with backoff. Stops for good on logout or when another client replaces the session.
 */

import type { AccountStore, ArchivedEventType } from '@wa-archive/core';
import { Backoff } from './backoff.ts';
import type { IngestService } from './ingest/ingestService.ts';
import type { Logger } from './logger.ts';
import { toJsonSafe } from './serialise.ts';
import type { CloseReason, ConnectionEvent, WhatsAppSource } from './whatsapp/source.ts';

/** How a run ended. */
export type RunResult = 'stopped' | 'logged_out' | 'replaced';

/** Collaborators of the runner. */
export interface AccountRunnerDeps {
  source: WhatsAppSource;
  accounts: AccountStore;
  ingest: IngestService;
  logger: Logger;
  /** Factory so each account gets its own backoff state. */
  createBackoff?: () => Backoff;
  /** Interval for `last_seen_at` heartbeats and liveness logs. */
  heartbeatMs?: number;
  /** Injectable sleep (abortable) for tests. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Resolves after `ms`, or early when `signal` aborts. */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}

/** Runs the connect → listen → reconnect loop for one account. */
export class AccountRunner {
  private readonly heartbeatMs: number;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;

  constructor(private readonly deps: AccountRunnerDeps) {
    this.heartbeatMs = deps.heartbeatMs ?? 60_000;
    this.sleep = deps.sleep ?? abortableSleep;
  }

  /** Runs until the signal aborts, the device is logged out, or the session is replaced. */
  async run(accountId: string, signal: AbortSignal): Promise<RunResult> {
    const log = this.deps.logger.child({ accountId });
    const backoff = this.deps.createBackoff?.() ?? new Backoff();

    while (!signal.aborted) {
      const { reason, connectedForMs } = await this.runSession(accountId, signal);
      if (signal.aborted) break;

      if (reason === 'logged_out') {
        await this.deps.accounts.setStatus(accountId, 'logged_out');
        log.error(
          'device was unlinked or the session is no longer valid; run `pair` again to re-link',
        );
        return 'logged_out';
      }
      if (reason === 'replaced') {
        await this.deps.accounts.setStatus(accountId, 'disconnected');
        log.error('session replaced by another client (is a second listener running?); stopping');
        return 'replaced';
      }
      await this.deps.accounts.setStatus(accountId, 'disconnected');
      if (reason === 'restart_required') {
        log.info('restart requested by WhatsApp; reconnecting now');
        continue;
      }
      const delay = backoff.nextDelay(connectedForMs);
      log.warn({ delayMs: delay }, 'connection lost; reconnecting after backoff');
      await this.sleep(delay, signal);
    }

    await this.deps.accounts.setStatus(accountId, 'disconnected');
    return 'stopped';
  }

  /** Opens one session and resolves when it closes (or the signal aborts). */
  private async runSession(
    accountId: string,
    signal: AbortSignal,
  ): Promise<{ reason: CloseReason; connectedForMs: number }> {
    const log = this.deps.logger.child({ accountId });
    let openedAt: number | null = null;
    let heartbeat: NodeJS.Timeout | undefined;
    let eventCount = 0;

    const closed = new Promise<CloseReason>((resolve) => {
      const onConnection = (event: ConnectionEvent) => {
        if (event.kind === 'open') {
          openedAt = Date.now();
          log.info({ meJid: event.meJid }, 'connected (listen-only)');
          void this.deps.accounts
            .setStatus(accountId, 'connected', { meJid: event.meJid, meLid: event.meLid })
            .catch((error: unknown) =>
              log.error({ err: error }, 'failed to record connected status'),
            );
          heartbeat = setInterval(() => {
            log.info({ eventsSinceLastBeat: eventCount }, 'heartbeat');
            eventCount = 0;
            void this.deps.accounts.touch(accountId, new Date()).catch(() => undefined);
          }, this.heartbeatMs);
        } else if (event.kind === 'close') {
          log.info(
            { reason: event.reason, statusCode: event.statusCode, message: event.message },
            'connection closed',
          );
          resolve(event.reason);
        } else {
          // QR / pairing code during `start` means the account is not paired.
          log.error('account is not paired (WhatsApp asked for a QR); run `pair` first');
          resolve('logged_out');
        }
      };

      void this.deps.source
        .connect(accountId, {
          onConnection,
          onEvent: async (eventType: ArchivedEventType, payload: unknown) => {
            eventCount++;
            await this.deps.ingest.ingest(accountId, eventType, toJsonSafe(payload));
          },
        })
        .then((session) => {
          const stop = () => void session.close();
          if (signal.aborted) stop();
          else signal.addEventListener('abort', stop, { once: true });
        })
        .catch((error: unknown) => {
          log.error({ err: error }, 'failed to open session');
          resolve('transient');
        });
    });

    const reason = await closed;
    clearInterval(heartbeat);
    return { reason, connectedForMs: openedAt ? Date.now() - openedAt : 0 };
  }
}
