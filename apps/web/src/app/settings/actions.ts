'use server';

/**
 * Server actions for Settings. Only the local `chat_tracking` table changes:
 * nothing is ever sent to WhatsApp.
 */

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { archive } from '../../lib/server/archive';

const TrackedInput = z.object({
  accountId: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/),
  chatJid: z
    .string()
    .min(3)
    .max(128)
    .regex(/^[^@\s]+@[a-z.]+$/),
  tracked: z.boolean(),
});

/** Turns message capture on/off for one chat. Returns false if the chat is unknown. */
export async function setTrackedAction(input: z.input<typeof TrackedInput>): Promise<boolean> {
  const { accountId, chatJid, tracked } = TrackedInput.parse(input);
  const ok = await archive().chats.setTracked(accountId, chatJid, tracked);
  revalidatePath('/settings');
  revalidatePath('/chats');
  return ok;
}
