import { describe, expect, it } from 'vitest';
import { filterByTracking } from './tracking.ts';
import { type ChangeSet, emptyChangeSet } from './types.ts';

const tracked = 'tracked@s.whatsapp.net';
const untracked = 'untracked@s.whatsapp.net';

function message(chatJid: string, senderJid: string | null) {
  return {
    chatJid,
    messageId: `${chatJid}-1`,
    senderJid,
    fromMe: false,
    sentAt: 1,
    type: 'text' as const,
    text: 'x',
    quotedMessageId: null,
    media: null,
  };
}

describe('filterByTracking', () => {
  it('drops content of untracked chats but keeps chat metadata', () => {
    const changes: ChangeSet = {
      ...emptyChangeSet(),
      chats: [
        { jid: tracked, type: 'direct', name: null, lastMessageAt: 1 },
        { jid: untracked, type: 'direct', name: null, lastMessageAt: 1 },
      ],
      messages: [message(tracked, tracked), message(untracked, untracked)],
      edits: [{ chatJid: untracked, messageId: 'e', text: 'y', editedAt: 2 }],
      deletions: [{ chatJid: tracked, messageId: 'd', deletedAt: 3 }],
      contacts: [
        { jid: tracked, lid: null, phoneJid: tracked, name: null, pushName: 'T' },
        { jid: untracked, lid: null, phoneJid: untracked, name: null, pushName: 'U' },
      ],
    };

    const { changes: out, dropped } = filterByTracking(changes, (jid) => jid === tracked);

    expect(dropped).toBe(2);
    expect(out.chats).toHaveLength(2);
    expect(out.messages.map((m) => m.chatJid)).toEqual([tracked]);
    expect(out.edits).toEqual([]);
    expect(out.deletions).toHaveLength(1);
    expect(out.contacts.map((c) => c.jid)).toEqual([tracked]);
  });

  it('is a no-op when everything is tracked', () => {
    const changes = { ...emptyChangeSet(), messages: [message(untracked, untracked)] };
    expect(filterByTracking(changes, () => true)).toEqual({ changes, dropped: 0 });
  });
});
