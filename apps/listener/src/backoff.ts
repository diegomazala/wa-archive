/** Exponential backoff with full jitter for reconnects. Pure: randomness and time are injected. */

/** Backoff tuning. Defaults follow the plan: 1s → 5 min, reset after 60s of stable connection. */
export interface BackoffOptions {
  initialMs: number;
  maxMs: number;
  /** A connection that stayed up at least this long resets the backoff. */
  stableAfterMs: number;
  /** Source of randomness in [0, 1); injectable for tests. */
  random: () => number;
}

const DEFAULTS: BackoffOptions = {
  initialMs: 1_000,
  maxMs: 5 * 60_000,
  stableAfterMs: 60_000,
  random: Math.random,
};

/** Tracks consecutive failures and computes the next reconnect delay. */
export class Backoff {
  private attempt = 0;
  private readonly options: BackoffOptions;

  constructor(options: Partial<BackoffOptions> = {}) {
    this.options = { ...DEFAULTS, ...options };
  }

  /**
   * Delay before the next attempt.
   * @param connectedForMs how long the previous connection stayed open (0 if it never opened).
   */
  nextDelay(connectedForMs: number): number {
    if (connectedForMs >= this.options.stableAfterMs) this.attempt = 0;
    const ceiling = Math.min(this.options.maxMs, this.options.initialMs * 2 ** this.attempt);
    this.attempt++;
    // Full jitter avoids several accounts reconnecting in lockstep after a network blip.
    return Math.max(this.options.initialMs, Math.floor(this.options.random() * ceiling));
  }

  /** Forgets past failures (e.g. after a deliberate restart). */
  reset(): void {
    this.attempt = 0;
  }
}
