import { describe, expect, it } from 'vitest';
import { describeMessage, previewText } from './messagePreview';

describe('message previews', () => {
  it('describes content types', () => {
    expect(describeMessage('text', 'hi')).toBe('hi');
    expect(describeMessage('image', null)).toBe('📷 Photo');
    expect(describeMessage('document', 'invoice.pdf')).toBe('📄 Document: invoice.pdf');
    expect(describeMessage(null, null)).toBe('');
  });

  it('prefixes own and group messages', () => {
    const base = { lastText: 'Done', lastType: 'text' as const, lastSenderName: 'Bob' };
    expect(previewText({ ...base, type: 'group', lastFromMe: false })).toBe('Bob: Done');
    expect(previewText({ ...base, type: 'direct', lastFromMe: false })).toBe('Done');
    expect(previewText({ ...base, type: 'group', lastFromMe: true })).toBe('You: Done');
    expect(
      previewText({ ...base, lastText: null, lastType: null, type: 'direct', lastFromMe: null }),
    ).toBe('No messages archived');
  });
});
