import { describe, expect, it } from 'vitest';
import { messageEventChatJids, normaliseEvent } from './normalise.ts';

/** Hand-written fixtures modelled on Baileys v7 payloads. No real data. */
const PN = '447700900123@s.whatsapp.net';
const LID = '123456789012345@lid';
const GROUP = '120363000000000001@g.us';
const ctx = { receivedAt: 1_733_400_100_000 };
const TS = 1_733_400_000;

describe('messages.upsert', () => {
  it('normalises a 1:1 text message and derives chat + contact stubs', () => {
    const changes = normaliseEvent(
      'messages.upsert',
      {
        type: 'notify',
        message: {
          key: { remoteJid: LID, remoteJidAlt: PN, fromMe: false, id: 'M1' },
          message: { conversation: 'Can you come Tuesday?' },
          messageTimestamp: TS,
          pushName: 'Alice',
        },
      },
      ctx,
    );
    expect(changes.messages).toEqual([
      {
        chatJid: PN,
        messageId: 'M1',
        senderJid: PN,
        fromMe: false,
        sentAt: TS * 1000,
        type: 'text',
        text: 'Can you come Tuesday?',
        quotedMessageId: null,
        media: null,
      },
    ]);
    expect(changes.chats).toEqual([
      { jid: PN, type: 'direct', name: null, lastMessageAt: TS * 1000 },
    ]);
    expect(changes.contacts).toEqual([
      { jid: PN, lid: LID, phoneJid: PN, name: null, pushName: 'Alice' },
    ]);
  });

  it('uses the participant as sender in groups', () => {
    const changes = normaliseEvent(
      'messages.upsert',
      {
        message: {
          key: { remoteJid: GROUP, id: 'G1', participant: `${LID.replace('@', ':4@')}` },
          message: { conversation: 'Done with no. 12' },
          messageTimestamp: TS,
        },
      },
      ctx,
    );
    expect(changes.messages[0]).toMatchObject({ chatJid: GROUP, senderJid: LID, type: 'text' });
    expect(changes.chats[0]).toMatchObject({ jid: GROUP, type: 'group' });
  });

  it('has no sender and no contact stub for own messages', () => {
    const changes = normaliseEvent(
      'messages.upsert',
      {
        message: {
          key: { remoteJid: PN, fromMe: true, id: 'M2' },
          message: { conversation: 'ok' },
          messageTimestamp: TS,
        },
      },
      ctx,
    );
    expect(changes.messages[0]).toMatchObject({ fromMe: true, senderJid: null });
    expect(changes.contacts).toEqual([]);
  });

  it('skips statuses, ciphertext placeholders and protocol messages', () => {
    const cases = [
      {
        key: { remoteJid: 'status@broadcast', id: 'S' },
        message: { conversation: 'story' },
        messageTimestamp: TS,
      },
      { key: { remoteJid: PN, id: 'C' }, messageStubType: 2, messageTimestamp: TS },
      // Same placeholder after protobuf toJSON(): enum name and string timestamp.
      {
        key: { remoteJid: PN, id: 'C2' },
        messageStubType: 'CIPHERTEXT',
        messageTimestamp: String(TS),
      },
      {
        key: { remoteJid: PN, id: 'P' },
        message: { protocolMessage: { type: 0 } },
        messageTimestamp: TS,
      },
      { key: { remoteJid: PN, id: 'NOTS' }, message: { conversation: 'no timestamp' } },
    ];
    for (const message of cases) {
      expect(normaliseEvent('messages.upsert', { message }, ctx).messages).toEqual([]);
    }
  });

  it('stores other stubs as system messages', () => {
    const changes = normaliseEvent(
      'messages.upsert',
      {
        message: {
          key: { remoteJid: GROUP, id: 'SYS' },
          messageStubType: 27,
          messageStubParameters: [PN],
          messageTimestamp: TS,
        },
      },
      ctx,
    );
    expect(changes.messages[0]).toMatchObject({ type: 'system', text: `stub:27 ${PN}` });
  });
});

describe('messages.update', () => {
  it('maps a revoke to a deletion at receive time', () => {
    const changes = normaliseEvent(
      'messages.update',
      { key: { remoteJid: PN, id: 'M1' }, update: { message: null, messageStubType: 1 } },
      ctx,
    );
    expect(changes.deletions).toEqual([
      { chatJid: PN, messageId: 'M1', deletedAt: ctx.receivedAt },
    ]);
  });

  it('maps an edit to new text with the edit timestamp', () => {
    const changes = normaliseEvent(
      'messages.update',
      {
        key: { remoteJid: PN, id: 'M1' },
        update: {
          message: { editedMessage: { message: { conversation: 'Wednesday instead' } } },
          messageTimestamp: TS + 60,
        },
      },
      ctx,
    );
    expect(changes.edits).toEqual([
      { chatJid: PN, messageId: 'M1', text: 'Wednesday instead', editedAt: (TS + 60) * 1000 },
    ]);
  });

  it('ignores receipt/status updates', () => {
    const changes = normaliseEvent(
      'messages.update',
      { key: { remoteJid: PN, id: 'M1' }, update: { status: 3 } },
      ctx,
    );
    expect(changes.edits).toEqual([]);
    expect(changes.deletions).toEqual([]);
  });
});

describe('contacts, chats and lid mapping', () => {
  it('keys contacts by phone number when known', () => {
    const changes = normaliseEvent(
      'contacts.upsert',
      [{ id: LID, phoneNumber: PN, name: 'Alice (customer)', notify: 'Alice' }, { id: GROUP }],
      ctx,
    );
    expect(changes.contacts).toEqual([
      { jid: PN, lid: LID, phoneJid: PN, name: 'Alice (customer)', pushName: 'Alice' },
    ]);
  });

  it('normalises chats and skips ignored ones', () => {
    const changes = normaliseEvent(
      'chats.upsert',
      [
        { id: LID, pnJid: PN, name: 'Alice', conversationTimestamp: TS },
        { id: 'status@broadcast' },
      ],
      ctx,
    );
    expect(changes.chats).toEqual([
      { jid: PN, type: 'direct', name: 'Alice', lastMessageAt: TS * 1000 },
    ]);
  });

  it('records LID↔PN mappings as contact identity', () => {
    const changes = normaliseEvent('lid-mapping.update', { pn: PN, lid: LID }, ctx);
    expect(changes.contacts).toEqual([
      { jid: PN, lid: LID, phoneJid: PN, name: null, pushName: null },
    ]);
  });
});

describe('groups', () => {
  it('upserts group chat, participants and roles from full metadata', () => {
    const changes = normaliseEvent(
      'groups.upsert',
      [
        {
          id: GROUP,
          subject: 'Team South',
          participants: [
            { id: LID, phoneNumber: PN, admin: 'superadmin' },
            { id: '999@lid', admin: null },
          ],
        },
      ],
      ctx,
    );
    expect(changes.chats).toEqual([
      { jid: GROUP, type: 'group', name: 'Team South', lastMessageAt: null },
    ]);
    expect(changes.members).toEqual([
      { chatJid: GROUP, memberJid: PN, role: 'superadmin', joinedAt: null },
      { chatJid: GROUP, memberJid: '999@lid', role: 'member', joinedAt: null },
    ]);
  });

  it('maps participant actions to joins, leaves and role changes', () => {
    const run = (action: string) =>
      normaliseEvent(
        'group-participants.update',
        { id: GROUP, action, participants: [{ id: PN }] },
        ctx,
      );
    expect(run('add').members).toEqual([
      { chatJid: GROUP, memberJid: PN, role: null, joinedAt: ctx.receivedAt },
    ]);
    expect(run('remove').memberLeaves).toEqual([
      { chatJid: GROUP, memberJid: PN, leftAt: ctx.receivedAt },
    ]);
    expect(run('promote').members[0]).toMatchObject({ role: 'admin' });
    expect(run('demote').members[0]).toMatchObject({ role: 'member' });
    expect(run('modify').members).toEqual([]);
  });

  it('accepts legacy string participants', () => {
    const changes = normaliseEvent(
      'group-participants.update',
      { id: GROUP, action: 'add', participants: [PN] },
      ctx,
    );
    expect(changes.members[0]).toMatchObject({ memberJid: PN });
  });
});

describe('robustness', () => {
  it('returns an empty change set for malformed payloads', () => {
    expect(normaliseEvent('messages.upsert', null, ctx).messages).toEqual([]);
    expect(normaliseEvent('contacts.upsert', { not: 'an array' }, ctx).contacts).toEqual([]);
    expect(normaliseEvent('messages.update', {}, ctx).edits).toEqual([]);
  });
});

describe('offline catch-up merges', () => {
  it('keeps a tombstone when a revoke was merged into the upsert', () => {
    const changes = normaliseEvent(
      'messages.upsert',
      {
        message: {
          key: { remoteJid: PN, id: 'R1' },
          message: null,
          messageStubType: 1,
          messageTimestamp: TS,
        },
      },
      ctx,
    );
    expect(changes.messages[0]).toMatchObject({ messageId: 'R1', type: 'unknown', text: null });
    expect(changes.deletions).toEqual([
      { chatJid: PN, messageId: 'R1', deletedAt: ctx.receivedAt },
    ]);
  });

  it('records an edit when an edit was merged into the upsert', () => {
    const changes = normaliseEvent(
      'messages.upsert',
      {
        message: {
          key: { remoteJid: PN, id: 'E1' },
          message: { editedMessage: { message: { conversation: 'edited' } } },
          messageTimestamp: TS + 5,
        },
      },
      ctx,
    );
    expect(changes.messages[0]).toMatchObject({ text: 'edited' });
    expect(changes.edits).toEqual([
      { chatJid: PN, messageId: 'E1', text: 'edited', editedAt: (TS + 5) * 1000 },
    ]);
  });
});

describe('messageEventChatJids', () => {
  it('reads chats from raw keys of message events only', () => {
    const edit = {
      message: { key: { remoteJid: PN, id: 'P' }, message: { protocolMessage: { type: 14 } } },
    };
    expect(messageEventChatJids('messages.upsert', edit)).toEqual([PN]);
    expect(messageEventChatJids('messages.update', { key: { remoteJid: GROUP } })).toEqual([GROUP]);
    expect(
      messageEventChatJids('messages.delete', { keys: [{ remoteJid: PN }, { remoteJid: PN }] }),
    ).toEqual([PN]);
    expect(messageEventChatJids('contacts.upsert', [])).toBeNull();
  });
});

describe('chat activity', () => {
  it('does not bump chat activity for reactions', () => {
    const changes = normaliseEvent(
      'messages.upsert',
      {
        message: {
          key: { remoteJid: PN, id: 'RX' },
          message: { reactionMessage: { text: '👍', key: { id: 'M1' } } },
          messageTimestamp: TS,
        },
      },
      ctx,
    );
    expect(changes.messages[0]?.type).toBe('reaction');
    expect(changes.chats[0]?.lastMessageAt).toBeNull();
  });
});
