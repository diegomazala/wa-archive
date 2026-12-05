/**
 * `replay [--account id] [--since ISO]`: re-normalises raw events into the archive tables.
 * Safe to run any time: every write is idempotent. Useful after fixing a normaliser bug.
 */

import type { AppContext } from '../context.ts';
import type { IngestOutcome } from '../ingest/ingestService.ts';

/** Filters for replay. */
export interface ReplayOptions {
  accountId?: string;
  since?: Date;
}

/** Replays raw events in order and prints a summary. */
export async function replayCommand(ctx: AppContext, options: ReplayOptions): Promise<number> {
  const counts: Record<IngestOutcome, number> = {
    stored: 0,
    dropped: 0,
    empty: 0,
    failed: 0,
    spooled: 0,
  };
  let total = 0;

  for await (const event of ctx.raw.iterate(options)) {
    // Replay never purges: it must be able to run on emptied tables without losing anything.
    counts[(await ctx.ingest.process(event, { purgeUntracked: false })).outcome]++;
    total++;
    if (total % 1000 === 0) ctx.logger.info({ total, ...counts }, 'replay progress');
  }

  console.log(`Replayed ${total} events:`, counts);
  return counts.failed > 0 ? 1 : 0;
}
