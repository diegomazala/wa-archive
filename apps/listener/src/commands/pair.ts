/** `pair <accountId>`: links this listener to a phone as a WhatsApp linked device. */

import qrcode from 'qrcode-terminal';
import type { AppContext } from '../context.ts';
import { assertAccountId } from '../whatsapp/authState.ts';
import { acquireAccountLock } from '../whatsapp/lock.ts';
import type { CloseReason, ConnectionEvent } from '../whatsapp/source.ts';

/** Options for pairing. */
export interface PairOptions {
  label: string;
  /** Use a pairing code for this phone number (international format) instead of a QR. */
  phone?: string;
}

/** WhatsApp closes the socket once after a successful scan and asks for a restart; allow a few. */
const MAX_CONNECT_ATTEMPTS = 4;
/** Lets initial credential/app-state updates flush to disk before closing. */
const SETTLE_MS = 3_000;

/** Pairs an account. Returns a process exit code. */
export async function pairCommand(
  ctx: AppContext,
  accountId: string,
  options: PairOptions,
): Promise<number> {
  assertAccountId(accountId);
  if (await ctx.auth.isPaired(accountId)) {
    console.log(
      `Account "${accountId}" is already paired. Use \`unpair ${accountId}\` first to re-link.`,
    );
    return 0;
  }

  // Leftovers of an unfinished pairing (e.g. a code never entered) must not be reused.
  await ctx.auth.remove(accountId);
  const lock = acquireAccountLock(ctx.auth.dirOf(accountId));
  try {
    await ctx.accounts.upsert({ id: accountId, label: options.label });
    await ctx.accounts.setStatus(accountId, 'pairing');

    for (let attempt = 1; attempt <= MAX_CONNECT_ATTEMPTS; attempt++) {
      const outcome = await connectOnce(ctx, accountId, options);
      if (outcome.kind === 'open') {
        await ctx.accounts.setStatus(accountId, 'disconnected', {
          meJid: outcome.meJid,
          meLid: outcome.meLid,
        });
        console.log(
          `\n✅ Paired "${accountId}" (${outcome.meJid ?? 'unknown number'}). Now run: pnpm listener start`,
        );
        return 0;
      }
      if (outcome.reason !== 'restart_required') {
        console.error(
          `\n❌ Pairing failed (${outcome.reason}). QR codes expire after a short time; try again.`,
        );
        return 1;
      }
    }
    console.error('\n❌ Pairing did not complete after several restarts.');
    return 1;
  } finally {
    lock.release();
  }
}

type ConnectOutcome =
  | { kind: 'open'; meJid: string | null; meLid: string | null }
  | { kind: 'closed'; reason: CloseReason };

/** Opens one session and resolves on open (after a settle delay) or close. */
function connectOnce(
  ctx: AppContext,
  accountId: string,
  options: PairOptions,
): Promise<ConnectOutcome> {
  return new Promise((resolve, reject) => {
    const onConnection = (event: ConnectionEvent) => {
      switch (event.kind) {
        case 'qr':
          console.log('\nScan with WhatsApp → Settings → Linked devices → Link a device:\n');
          qrcode.generate(event.qr, { small: true });
          break;
        case 'pairing-code':
          console.log(
            `\nOn the phone: Linked devices → Link with phone number → enter code: ${event.code}\n`,
          );
          break;
        case 'open':
          setTimeout(() => {
            void sessionPromise.then((s) => s.close()).then(() => resolve(event));
          }, SETTLE_MS);
          break;
        case 'close':
          resolve({ kind: 'closed', reason: event.reason });
          break;
      }
    };
    // Events during pairing are not archived: history sync is disabled and pair exits right away.
    const sessionPromise = ctx.source.connect(
      accountId,
      { onConnection, onEvent: async () => undefined },
      options.phone ? { pairingPhone: options.phone } : {},
    );
    sessionPromise.catch(reject);
  });
}
