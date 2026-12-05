import { describe, expect, it } from 'vitest';
import { closeReasonOf, splitEvent } from './baileysSource.ts';

describe('closeReasonOf', () => {
  it('maps disconnect codes to reconnect decisions', () => {
    expect(closeReasonOf(401)).toBe('logged_out');
    expect(closeReasonOf(403)).toBe('logged_out');
    expect(closeReasonOf(515)).toBe('restart_required');
    expect(closeReasonOf(440)).toBe('replaced');
    expect(closeReasonOf(408)).toBe('transient');
    expect(closeReasonOf(null)).toBe('transient');
  });
});

describe('splitEvent', () => {
  it('splits upserts into one payload per message, keeping the upsert type', () => {
    const items = splitEvent('messages.upsert', {
      type: 'notify',
      messages: [{ key: { id: 'a' } }, { key: { id: 'b' } }],
    } as never);
    expect(items).toEqual([
      { type: 'notify', message: { key: { id: 'a' } } },
      { type: 'notify', message: { key: { id: 'b' } } },
    ]);
  });

  it('splits updates per item and keeps other events whole', () => {
    expect(splitEvent('messages.update', [{ key: {} }, { key: {} }] as never)).toHaveLength(2);
    expect(splitEvent('contacts.upsert', [{ id: 'x' }] as never)).toEqual([[{ id: 'x' }]]);
  });
});
