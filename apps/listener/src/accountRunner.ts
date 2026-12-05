/**
 * Keeps one account connected: opens sessions, feeds events to ingest, records status and
 * reconnects with backoff. Stops for good on logout or when another client replaces the session.
 */

import type { AccountStatus, AccountStore, ArchivedEventType } from '@wa-archive/core';
import { Backoff } from './backoff.ts';
import type { StatusRegistry } from './health/statusRegistry.ts';
import type { IngestService } from './ingest/ingestService.ts';
import type { Logger } from './logger.ts';
import type { MediaService } from './media/mediaService.ts';
import { toJsonSafe } from './serialise.ts';
import type {
  CloseReason,
  ConnectionEvent,
  WhatsAppSession,
  WhatsAppSource,
} from './whatsapp/source.ts';

/** Records an account status change; never rejects. */
type StatusWriter = (
  status: AccountStatus,
  identity?: { meJid?: string | null; meLid?: string | null },
) => Promise<void>;

/** How a run ended. */
export type RunResult = 'stopped' | 'logged_out' | 'replaced';

/** Collaborators of the runner. */
export interface AccountRunnerDeps {
  source: WhatsAppSource;
  accounts: AccountStore;
  ingest: IngestService;
  logger: Logger;
  /** Optional background media capture for stored messages. */
  media?: MediaService;
  /** Optional live status for the health endpoint. */
  status?: StatusRegistry;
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
    const status = this.statusWriter(accountId, log);

    while (!signal.aborted) {
      const { reason, connectedForMs } = await this.runSession(accountId, signal, status);
      if (signal.aborted) break;

      if (reason === 'logged_out') {
        this.deps.status?.setState(accountId, 'logged_out');
        await status('logged_out');
        log.error(
          'device was unlinked or the session is no longer valid; run `pair` again to re-link',
        );
        return 'logged_out';
      }
      if (reason === 'replaced') {
        this.deps.status?.setState(accountId, 'replaced');
        await status('disconnected');
        log.error('session replaced by another client (is a second listener running?); stopping');
        return 'replaced';
      }
      this.deps.status?.setState(accountId, 'disconnected');
      await status('disconnected');
      if (reason === 'restart_required') {
        log.info('restart requested by WhatsApp; reconnecting now');
        continue;
      }
      const delay = backoff.nextDelay(connectedForMs);
      log.warn({ delayMs: delay }, 'connection lost; reconnecting after backoff');
      await this.sleep(delay, signal);
    }

    this.deps.status?.setState(accountId, 'stopped');
    await status('disconnected');
    return 'stopped';
  }

  /**
   * Returns a status writer that applies updates in call order and never throws: a database
   * blip while recording status must not take the account (or its siblings) down.
   */
  private statusWriter(accountId: string, log: Logger): StatusWriter {
    let chain: Promise<void> = Promise.resolve();
    return (status, identity) => {
      chain = chain
        .then(() => this.deps.accounts.setStatus(accountId, status, identity))
        .catch((error: unknown) =>
          log.error({ err: error, status }, 'failed to record account status'),
        );
      return chain;
    };
  }

  /** Opens one session and resolves when it has closed (or the signal aborted and it closed). */
  private async runSession(
    accountId: string,
    signal: AbortSignal,
    status: StatusWriter,
  ): Promise<{ reason: CloseReason; connectedForMs: number }> {
    const log = this.deps.logger.child({ accountId });
    this.deps.status?.setState(accountId, 'connecting');
    let openedAt: number | null = null;
    let heartbeat: NodeJS.Timeout | undefined;
    let eventCount = 0;
    let session: WhatsAppSession | null = null;
    let resolveClosed: (reason: CloseReason) => void = () => undefined;
    const closed = new Promise<CloseReason>((resolve) => {
      resolveClosed = resolve;
    });

    const onConnection = (event: ConnectionEvent) => {
      if (event.kind === 'open') {
        openedAt = Date.now();
        this.deps.status?.setState(accountId, 'connected');
        log.info({ meJid: event.meJid }, 'connected (listen-only)');
        void status('connected', { meJid: event.meJid, meLid: event.meLid });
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
        resolveClosed(event.reason);
      } else {
        // QR / pairing code during `start` means the account is not paired.
        log.error('account is not paired (WhatsApp asked for a QR); run `pair` first');
        resolveClosed('logged_out');
      }
    };

    const stop = () => void session?.close();
    signal.addEventListener('abort', stop, { once: true });
    try {
      session = await this.deps.source.connect(accountId, {
        onConnection,
        onEvent: async (eventType: ArchivedEventType, payload: unknown) => {
          eventCount++;
          const result = await this.deps.ingest.ingest(accountId, eventType, toJsonSafe(payload));
          this.deps.status?.recordEvent(accountId, result.outcome);
          if (eventType === 'messages.upsert' && this.deps.media) {
            // The original payload still holds media keys as real Buffers, needed to decrypt.
            const original = (payload as { message?: unknown }).message;
            for (const record of result.stored)
              this.deps.media.enqueue(accountId, record, original);
          }
        },
      });
      if (signal.aborted) stop();
    } catch (error) {
      log.error({ err: error }, 'failed to open session');
      resolveClosed('transient');
    }

    const reason = await closed;
    clearInterval(heartbeat);
    signal.removeEventListener('abort', stop);
    // Always release the socket: after a QR during `start` it would otherwise keep running.
    await session?.close().catch(() => undefined);
    return { reason, connectedForMs: openedAt ? Date.now() - openedAt : 0 };
  }
}
