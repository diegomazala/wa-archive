/**
 * Port for a read-only WhatsApp connection. The rest of the listener depends on this interface,
 * never on Baileys directly, so the unofficial client can be replaced or faked in tests.
 *
 * By design there is no method to send anything: listen-only is enforced by the type itself.
 */

import type { ArchivedEventType } from '@wa-archive/core';

/** Why a connection closed, reduced to what the reconnect logic needs to decide. */
export type CloseReason =
  /** Device was unlinked from the phone (or session invalidated): never auto-reconnect. */
  | 'logged_out'
  /** Normal after pairing: WhatsApp asks the client to reconnect immediately. */
  | 'restart_required'
  /** Another client took over this session (e.g. a second listener): stop to avoid a fight. */
  | 'replaced'
  /** Network loss, timeouts, server errors: reconnect with backoff. */
  | 'transient';

/** Connection lifecycle notifications. */
export type ConnectionEvent =
  | { kind: 'qr'; qr: string }
  | { kind: 'pairing-code'; code: string }
  | { kind: 'open'; meJid: string | null; meLid: string | null }
  | { kind: 'close'; reason: CloseReason; statusCode: number | null; message: string | null };

/** Callbacks invoked by a session. Events are delivered sequentially, in arrival order. */
export interface SessionHandlers {
  onEvent(eventType: ArchivedEventType, payload: unknown): Promise<void>;
  onConnection(event: ConnectionEvent): void;
}

/** Options for opening a session. */
export interface ConnectOptions {
  /** When set and the account is not paired yet, request a pairing code for this number instead of a QR. */
  pairingPhone?: string;
}

/** A live connection; emits exactly one `close` event over its lifetime. */
export interface WhatsAppSession {
  /** Closes the socket without logging out (the phone keeps the linked device). */
  close(): Promise<void>;
}

/** Opens read-only sessions for paired (or pairing) accounts. */
export interface WhatsAppSource {
  connect(
    accountId: string,
    handlers: SessionHandlers,
    options?: ConnectOptions,
  ): Promise<WhatsAppSession>;
}
