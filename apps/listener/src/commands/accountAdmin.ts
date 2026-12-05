/** Small account/chat admin commands: `unpair`, `chats`, `track`, `accounts`. */

import { normaliseJid } from '@wa-archive/core';
import type { AppContext } from '../context.ts';
import { assertAccountId } from '../whatsapp/authState.ts';
import { acquireAccountLock } from '../whatsapp/lock.ts';

/**
 * Deletes local credentials and marks the account logged out. Archived data is kept.
 * The phone still lists the linked device until it is removed there.
 */
export async function unpairCommand(ctx: AppContext, accountId: string): Promise<number> {
  assertAccountId(accountId);
  // Fails if a listener is currently running this account.
  const lock = acquireAccountLock(ctx.auth.dirOf(accountId));
  lock.release();
  await ctx.auth.remove(accountId);
  if (await ctx.accounts.get(accountId)) await ctx.accounts.setStatus(accountId, 'logged_out');
  console.log(
    `Removed credentials for "${accountId}". Archived messages are kept.\n` +
      'Also remove the device on the phone: WhatsApp → Settings → Linked devices.',
  );
  return 0;
}

/** Prints chats with their tracked flag, newest first. */
export async function chatsCommand(ctx: AppContext, accountId: string): Promise<number> {
  const rows = await ctx.chats.list(accountId);
  if (rows.length === 0) {
    console.log(`No chats yet for "${accountId}".`);
    return 0;
  }
  console.table(
    rows.map((r) => ({
      tracked: r.tracked ? '✓' : '',
      type: r.type,
      name: r.displayName ?? '',
      messages: r.messageCount,
      last: r.lastMessageAt?.toISOString().slice(0, 16).replace('T', ' ') ?? '',
      jid: r.jid,
    })),
  );
  return 0;
}

/** Turns tracking on/off for one chat (applies to messages received from now on). */
export async function trackCommand(
  ctx: AppContext,
  accountId: string,
  chatJid: string,
  tracked: boolean,
): Promise<number> {
  // Accept a bare phone number ("447700900123") as well as a full JID.
  const jid = /^\+?\d+$/.test(chatJid)
    ? `${chatJid.replace('+', '')}@s.whatsapp.net`
    : (normaliseJid(chatJid) ?? chatJid);
  const ok = await ctx.chats.setTracked(accountId, jid, tracked);
  if (!ok) {
    console.error(
      `Chat ${jid} not found for "${accountId}". List chats with: pnpm listener chats ${accountId}`,
    );
    return 1;
  }
  console.log(`${tracked ? 'Tracking' : 'Stopped tracking'} ${jid}.`);
  return 0;
}

/** Lists paired accounts and their status. */
export async function accountsCommand(ctx: AppContext): Promise<number> {
  const rows = await ctx.accounts.listActive();
  if (rows.length === 0) {
    console.log('No accounts yet. Pair one with: pnpm listener pair <accountId> --label "Name"');
    return 0;
  }
  console.table(
    rows.map((a) => ({
      id: a.id,
      label: a.label,
      status: a.status,
      number: a.meJid ?? '',
      lastSeen: a.lastSeenAt?.toISOString() ?? '',
    })),
  );
  return 0;
}
