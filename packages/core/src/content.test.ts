import { describe, expect, it } from 'vitest';
import { extractContent, unwrapContent } from './content.ts';

describe('unwrapContent', () => {
  it('unwraps nested ephemeral and view-once wrappers', () => {
    const inner = { conversation: 'hi' };
    expect(
      unwrapContent({ ephemeralMessage: { message: { viewOnceMessageV2: { message: inner } } } }),
    ).toBe(inner);
  });
});

describe('extractContent', () => {
  it('extracts plain and extended text with quotes', () => {
    expect(extractContent({ conversation: '  hello  ' })).toEqual({
      kind: 'content',
      type: 'text',
      text: 'hello',
      quotedMessageId: null,
      media: null,
    });
    expect(
      extractContent({
        extendedTextMessage: { text: 'reply', contextInfo: { stanzaId: 'ORIG1' } },
      }),
    ).toMatchObject({ type: 'text', text: 'reply', quotedMessageId: 'ORIG1' });
  });

  it('extracts media with caption, mime and size', () => {
    expect(
      extractContent({
        imageMessage: {
          caption: 'Window 3',
          mimetype: 'image/jpeg',
          fileLength: { low: 2048, high: 0 },
        },
      }),
    ).toEqual({
      kind: 'content',
      type: 'image',
      text: 'Window 3',
      quotedMessageId: null,
      media: { mime: 'image/jpeg', fileName: null, sizeBytes: 2048 },
    });
  });

  it('uses the file name as text for captionless documents', () => {
    expect(
      extractContent({ documentMessage: { fileName: 'invoice.pdf', mimetype: 'application/pdf' } }),
    ).toMatchObject({ type: 'document', text: 'invoice.pdf' });
  });

  it('describes locations, contacts, reactions and polls', () => {
    expect(
      extractContent({
        locationMessage: { name: 'Depot', degreesLatitude: 51.5, degreesLongitude: -0.1 },
      }),
    ).toMatchObject({ type: 'location', text: 'Depot · 51.5,-0.1' });
    expect(
      extractContent({
        contactsArrayMessage: { contacts: [{ displayName: 'A' }, { displayName: 'B' }] },
      }),
    ).toMatchObject({ type: 'contact', text: 'A, B' });
    expect(extractContent({ reactionMessage: { text: '👍', key: { id: 'T1' } } })).toMatchObject({
      type: 'reaction',
      text: '👍',
      quotedMessageId: 'T1',
    });
    expect(extractContent({ pollCreationMessageV3: { name: 'Lunch?' } })).toMatchObject({
      type: 'poll',
      text: 'Lunch?',
    });
  });

  it('ignores protocol messages and metadata-only payloads', () => {
    expect(extractContent({ protocolMessage: { type: 14 } })).toEqual({
      kind: 'ignore',
      reason: 'protocol-message',
    });
    expect(extractContent({ senderKeyDistributionMessage: {} } as never)).toEqual({
      kind: 'ignore',
      reason: 'no-content',
    });
    expect(extractContent(null)).toEqual({ kind: 'ignore', reason: 'no-content' });
  });

  it('keeps unknown real content as type unknown', () => {
    expect(extractContent({ eventMessage: { name: 'x' } } as never)).toMatchObject({
      kind: 'content',
      type: 'unknown',
    });
  });
});
