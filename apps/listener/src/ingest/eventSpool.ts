/**
 * Last-resort local buffer for events that could not be written to Postgres.
 *
 * Why: Baileys acknowledges messages to WhatsApp before our handlers run, so an event that fails
 * to reach the database is otherwise gone for good. Spooled events are re-ingested later.
 */

import { appendFile, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';

/** An event waiting to be written to the database. */
export interface SpooledEvent {
  accountId: string;
  eventType: string;
  payload: unknown;
  /** ISO timestamp of the original receipt. */
  receivedAt: string;
}

/** Durable FIFO of events that failed to persist. */
export interface EventSpool {
  write(event: SpooledEvent): Promise<void>;
  /**
   * Hands every spooled event to `handle` in order. Events whose handler throws are kept for the
   * next drain. Returns how many were handled successfully.
   */
  drain(handle: (event: SpooledEvent) => Promise<void>): Promise<number>;
}

/** JSON-lines spool file (append-only, one event per line). */
export class FileEventSpool implements EventSpool {
  constructor(private readonly path: string) {}

  async write(event: SpooledEvent): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    await appendFile(this.path, `${JSON.stringify(event)}\n`, 'utf8');
  }

  async drain(handle: (event: SpooledEvent) => Promise<void>): Promise<number> {
    const draining = `${this.path}.draining`;
    try {
      // Move aside first so events spooled during the drain go to a fresh file.
      await rename(this.path, draining);
    } catch {
      return 0; // nothing spooled
    }
    const lines = (await readFile(draining, 'utf8')).split('\n').filter(Boolean);
    let handled = 0;
    for (const line of lines) {
      const event = JSON.parse(line) as SpooledEvent;
      try {
        await handle(event);
        handled++;
      } catch {
        await this.write(event);
      }
    }
    await rm(draining, { force: true });
    return handled;
  }
}
