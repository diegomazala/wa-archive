import { describe, expect, it } from 'vitest';
import { baseMime, isInlineMedia } from './mime';

describe('media MIME policy', () => {
  it('allows passive formats, with or without parameters', () => {
    expect(isInlineMedia('image/jpeg')).toBe(true);
    expect(isInlineMedia('audio/ogg; codecs=opus')).toBe(true);
    expect(baseMime(' Video/MP4 ')).toBe('video/mp4');
  });

  it('never inlines formats that can run script', () => {
    expect(isInlineMedia('image/svg+xml')).toBe(false);
    expect(isInlineMedia('text/html')).toBe(false);
    expect(isInlineMedia(null)).toBe(false);
  });
});
