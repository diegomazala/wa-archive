import type {
  MediaIndex,
  MediaStatus,
  MediaStorage,
  MessageRecord,
  MessageRef,
  StoredBlob,
} from '@wa-archive/core';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { type MediaDownloader, MediaExpiredError } from '../whatsapp/mediaDownloader.ts';
import { MediaService } from './mediaService.ts';

class FakeIndex implements MediaIndex {
  results = new Map<string, MediaStatus>();
  async recordStored(ref: MessageRef) {
    this.results.set(ref.messageId, 'stored');
  }
  async setStatus(ref: MessageRef, status: Exclude<MediaStatus, 'stored'>) {
    this.results.set(ref.messageId, status);
  }
}

class FakeStorage implements MediaStorage {
  async put(data: AsyncIterable<Uint8Array>): Promise<StoredBlob> {
    let size = 0;
    for await (const chunk of data) size += chunk.length;
    return { key: 'k'.repeat(64), sizeBytes: size, storagePath: 'kk/k' };
  }
  async open() {
    return null;
  }
}

/** Downloader whose behaviour depends on the message id; tracks peak concurrency. */
class FakeDownloader implements MediaDownloader {
  running = 0;
  peak = 0;
  async open(message: unknown) {
    const id = (message as { id: string }).id;
    this.running++;
    this.peak = Math.max(this.peak, this.running);
    await new Promise((r) => setTimeout(r, 5));
    this.running--;
    if (id === 'expired') throw new MediaExpiredError(new Error('410'));
    if (id === 'broken') throw new Error('decrypt failed');
    return (async function* () {
      yield Buffer.from('data');
    })();
  }
}

function record(messageId: string, sizeBytes: number | null = 10): MessageRecord {
  return {
    chatJid: 'c@s.whatsapp.net',
    messageId,
    senderJid: null,
    fromMe: false,
    sentAt: 1,
    type: 'image',
    text: null,
    quotedMessageId: null,
    media: { mime: 'image/jpeg', fileName: null, sizeBytes },
  };
}

describe('MediaService', () => {
  it('records stored, expired, failed and skipped outcomes with bounded concurrency', async () => {
    const index = new FakeIndex();
    const downloader = new FakeDownloader();
    const service = new MediaService({
      downloader,
      storage: new FakeStorage(),
      index,
      logger: pino({ level: 'silent' }),
      maxBytes: 100,
      concurrency: 2,
    });

    for (const id of ['ok1', 'ok2', 'ok3', 'expired', 'broken'])
      service.enqueue('acc', record(id), { id });
    service.enqueue('acc', record('huge', 1_000), { id: 'huge' });
    service.enqueue('acc', { ...record('text'), media: null }, { id: 'text' });
    await service.drain();

    expect(Object.fromEntries(index.results)).toEqual({
      ok1: 'stored',
      ok2: 'stored',
      ok3: 'stored',
      expired: 'expired',
      broken: 'failed',
      huge: 'skipped',
    });
    expect(downloader.peak).toBe(2);
    expect(service.pending).toBe(0);
  });

  it('drain resolves immediately when idle', async () => {
    const service = new MediaService({
      downloader: new FakeDownloader(),
      storage: new FakeStorage(),
      index: new FakeIndex(),
      logger: pino({ level: 'silent' }),
      maxBytes: 1,
    });
    await expect(service.drain()).resolves.toBeUndefined();
  });
});
