import { Boom } from '@hapi/boom';
import { describe, expect, it } from 'vitest';
import { httpStatusOf } from './mediaDownloader.ts';

describe('httpStatusOf', () => {
  it('reads Boom status codes, which is what Baileys throws', () => {
    expect(httpStatusOf(new Boom('gone', { statusCode: 404 }))).toBe(404);
    expect(httpStatusOf(new Boom('gone', { statusCode: 410 }))).toBe(410);
  });

  it('falls back to a plain status field and handles non-errors', () => {
    expect(httpStatusOf(Object.assign(new Error('x'), { status: 410 }))).toBe(410);
    expect(httpStatusOf(new Error('x'))).toBeNull();
    expect(httpStatusOf(null)).toBeNull();
  });
});
