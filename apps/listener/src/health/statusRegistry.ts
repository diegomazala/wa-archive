/** In-memory, per-account liveness state, read by the health endpoint and heartbeat logs. */

import type { IngestOutcome } from '../ingest/ingestService.ts';

/** Live connection state of one account in this process. */
export type LiveState =
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'logged_out'
  | 'replaced'
  | 'stopped';

/** Health snapshot of one account. */
export interface AccountHealth {
  accountId: string;
  state: LiveState;
  /** ISO time the current connection opened, if connected. */
  connectedSince: string | null;
  /** ISO time of the last event received from WhatsApp. */
  lastEventAt: string | null;
  eventsTotal: number;
  /** Events whose processing failed (see raw_events.error). */
  eventsFailed: number;
}

/** Tracks per-account state; cheap enough to update on every event. */
export class StatusRegistry {
  private readonly accounts = new Map<string, AccountHealth>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  private entry(accountId: string): AccountHealth {
    let health = this.accounts.get(accountId);
    if (!health) {
      health = {
        accountId,
        state: 'connecting',
        connectedSince: null,
        lastEventAt: null,
        eventsTotal: 0,
        eventsFailed: 0,
      };
      this.accounts.set(accountId, health);
    }
    return health;
  }

  /** Records a state change; `connectedSince` is maintained automatically. */
  setState(accountId: string, state: LiveState): void {
    const health = this.entry(accountId);
    if (state === 'connected' && health.state !== 'connected')
      health.connectedSince = this.now().toISOString();
    if (state !== 'connected') health.connectedSince = null;
    health.state = state;
  }

  /** Records one processed event. */
  recordEvent(accountId: string, outcome: IngestOutcome): void {
    const health = this.entry(accountId);
    health.eventsTotal++;
    if (outcome === 'failed') health.eventsFailed++;
    health.lastEventAt = this.now().toISOString();
  }

  /** Copies of all account states, sorted by id. */
  snapshot(): AccountHealth[] {
    return [...this.accounts.values()]
      .map((h) => ({ ...h }))
      .sort((a, b) => a.accountId.localeCompare(b.accountId));
  }
}
