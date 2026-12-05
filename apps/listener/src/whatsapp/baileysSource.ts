/**
 * Baileys adapter for the WhatsAppSource port.
 *
 * LISTEN-ONLY: the socket stays private to this module and only event subscription is used.
 * No sending, read receipts, presence or media re-upload calls exist anywhere in the codebase;
 * `readOnly.test.ts` fails the build if one is introduced.
 */

import type { Boom } from '@hapi/boom';
import { type ArchivedEventType, normaliseJid } from '@wa-archive/core';
import makeWASocket, {
  type BaileysEventMap,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  type WAVersion,
} from 'baileys';
import type { Logger } from '../logger.ts';
import type { AuthStateStore } from './authState.ts';
import type {
  CloseReason,
  ConnectOptions,
  SessionHandlers,
  WhatsAppSession,
  WhatsAppSource,
} from './source.ts';

/**
 * Processing order within one Baileys event batch: identity and chat metadata first, so a
 * message arriving in the same batch as its chat/contact finds names already stored.
 */
const PROCESS_ORDER: readonly ArchivedEventType[] = [
  'lid-mapping.update',
  'contacts.upsert',
  'contacts.update',
  'chats.upsert',
  'chats.update',
  'groups.upsert',
  'groups.update',
  'group-participants.update',
  'messages.upsert',
  'messages.update',
  'messages.delete',
];

/** Maps a Baileys disconnect status code to the reconnect decision. */
export function closeReasonOf(statusCode: number | null): CloseReason {
  switch (statusCode) {
    case DisconnectReason.loggedOut:
    // 403 can mean the account was restricted; 411 means the session is unusable. Never hammer.
    case DisconnectReason.forbidden:
    case DisconnectReason.multideviceMismatch:
      return 'logged_out';
    case DisconnectReason.restartRequired:
      return 'restart_required';
    case DisconnectReason.connectionReplaced:
      return 'replaced';
    default:
      return 'transient';
  }
}

/**
 * Splits batched payloads so each stored raw event holds a single message or update.
 * This keeps replay granular and lets the privacy purge remove exactly one untracked message.
 */
export function splitEvent<K extends ArchivedEventType>(
  eventType: K,
  payload: BaileysEventMap[K],
): unknown[] {
  if (eventType === 'messages.upsert') {
    const { messages, type } = payload as BaileysEventMap['messages.upsert'];
    return messages.map((message) => ({ type, message }));
  }
  if (eventType === 'messages.update') return payload as BaileysEventMap['messages.update'];
  return [payload];
}

/** Opens Baileys sockets configured to be as passive as possible. */
export class BaileysSource implements WhatsAppSource {
  /** WhatsApp Web version, fetched once per process (falls back to Baileys' bundled default). */
  private version: Promise<WAVersion> | null = null;

  constructor(
    private readonly auth: AuthStateStore,
    private readonly logger: Logger,
    /** Baileys' own logs are noisy; keep them at warn unless debugging the protocol. */
    private readonly baileysLogLevel = 'warn',
  ) {}

  private resolveVersion(): Promise<WAVersion> {
    this.version ??= fetchLatestBaileysVersion().then(({ version, isLatest }) => {
      if (!isLatest)
        this.logger.warn(
          { version },
          'could not fetch latest WA Web version; using bundled default',
        );
      return version;
    });
    return this.version;
  }

  async connect(
    accountId: string,
    handlers: SessionHandlers,
    options: ConnectOptions = {},
  ): Promise<WhatsAppSession> {
    const log = this.logger.child({ accountId });
    const { state, saveCreds } = await this.auth.load(accountId);
    const baileysLogger = log.child({ module: 'baileys' }, { level: this.baileysLogLevel });

    const sock = makeWASocket({
      version: await this.resolveVersion(),
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, baileysLogger) },
      logger: baileysLogger,
      // We connect explicitly and never let Baileys reconnect: reconnect policy lives in
      // AccountRunner. This mode also flushes buffered events on close, whereas the legacy
      // auto-connect mode destroys the socket and drops events still buffered (already acked).
      autoConnect: false,
      reconnect: false,
      // Passive by design: appear offline, no full-history request, no link-preview uploads.
      markOnlineOnConnect: false,
      syncFullHistory: false,
      // shouldSyncHistoryMessage keeps Baileys' default (initial/recent sync on, FULL off): the
      // initial sync carries the LID↔phone mappings Baileys needs, and disabling it makes sessions
      // unstable. The history itself is NOT archived: 'messaging-history.set' is not subscribed.
      generateHighQualityLinkPreview: false,
      // We never send, so there is nothing to retry from a message store.
      getMessage: async () => undefined,
    });

    let closed = false;
    let pairingRequested = false;
    // Serialises batches: Baileys does not await one handler before invoking the next.
    let queue: Promise<void> = Promise.resolve();

    /** Emits the single close event of this session. */
    const emitClose = (statusCode: number | null, message: string | null) => {
      if (closed) return;
      closed = true;
      handlers.onConnection({
        kind: 'close',
        reason: closeReasonOf(statusCode),
        statusCode,
        message,
      });
    };

    /** Requests a pairing code once; on failure ends the session so `pair` fails visibly. */
    const requestPairingCode = async (phone: string) => {
      pairingRequested = true;
      try {
        const code = await sock.requestPairingCode(phone.replace(/\D/g, ''));
        handlers.onConnection({ kind: 'pairing-code', code });
      } catch (error) {
        log.error({ err: error }, 'pairing code request failed');
        await sock.destroy();
      }
    };

    sock.ev.process((events) => {
      queue = queue
        .then(async () => {
          if (events['creds.update']) await saveCreds();

          const update = events['connection.update'];
          if (update?.qr && !closed) {
            if (options.pairingPhone) {
              if (!pairingRequested) await requestPairingCode(options.pairingPhone);
            } else {
              handlers.onConnection({ kind: 'qr', qr: update.qr });
            }
          }
          if (update?.connection === 'open') {
            handlers.onConnection({
              kind: 'open',
              meJid: normaliseJid(sock.user?.id),
              meLid: normaliseJid(sock.user?.lid),
            });
          }

          for (const eventType of PROCESS_ORDER) {
            const payload = events[eventType];
            if (!payload) continue;
            for (const item of splitEvent(eventType, payload)) {
              // Isolated per item: one bad event must never cost the rest of the batch.
              try {
                await handlers.onEvent(eventType, item);
              } catch (error) {
                log.error({ err: error, eventType }, 'event handler failed');
              }
            }
          }

          if (update?.connection === 'close') {
            const error = update.lastDisconnect?.error as Boom | undefined;
            emitClose(error?.output?.statusCode ?? null, error?.message ?? null);
          }
        })
        .catch((error: unknown) => {
          log.error({ err: error }, 'event batch handler failed');
        });
    });

    // A failed initial connect may not surface as a connection.update, so report it here too.
    sock.connect().catch((error: unknown) => {
      const boom = error as Partial<Boom>;
      queue = queue.then(() =>
        emitClose(boom.output?.statusCode ?? null, boom.message ?? 'connect failed'),
      );
    });

    return {
      close: async () => {
        // destroy() closes the WebSocket (flushing buffered events) without logging out; logout
        // would unlink the device, which we never do.
        await sock.destroy();
        await queue;
      },
    };
  }
}
