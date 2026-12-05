/** `start [--account id]`: runs listen-only sessions for every paired, active account. */

import { AccountRunner } from '../accountRunner.ts';
import type { AppContext } from '../context.ts';
import { type AccountLock, acquireAccountLock } from '../whatsapp/lock.ts';

/** Starts listeners and blocks until Ctrl+C / SIGTERM or every account has stopped. */
export async function startCommand(ctx: AppContext, onlyAccount?: string): Promise<number> {
  const active = await ctx.accounts.listActive();
  const selected = onlyAccount ? active.filter((a) => a.id === onlyAccount) : active;

  const runnable: string[] = [];
  for (const account of selected) {
    if (await ctx.auth.isPaired(account.id)) runnable.push(account.id);
    else ctx.logger.warn({ accountId: account.id }, 'not paired yet; run `pair` first. Skipping.');
  }
  if (runnable.length === 0) {
    console.error(
      'No paired accounts to start. Pair one with: pnpm listener pair <accountId> --label "Name"',
    );
    return 1;
  }

  const locks: AccountLock[] = [];
  try {
    for (const id of runnable) locks.push(acquireAccountLock(ctx.auth.dirOf(id)));
  } catch (error) {
    for (const lock of locks) lock.release();
    console.error((error as Error).message);
    return 1;
  }

  const controller = new AbortController();
  const shutdown = (signal: string) => {
    ctx.logger.info({ signal }, 'shutting down');
    controller.abort();
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  ctx.logger.info(
    { accounts: runnable, captureMode: ctx.config.captureMode },
    'starting listeners (listen-only)',
  );
  const runner = new AccountRunner({
    source: ctx.source,
    accounts: ctx.accounts,
    ingest: ctx.ingest,
    logger: ctx.logger,
  });

  try {
    const results = await Promise.all(runnable.map((id) => runner.run(id, controller.signal)));
    ctx.logger.info(
      { results: Object.fromEntries(runnable.map((id, i) => [id, results[i]])) },
      'listeners stopped',
    );
    return results.every((r) => r === 'stopped') ? 0 : 1;
  } finally {
    for (const lock of locks) lock.release();
  }
}
