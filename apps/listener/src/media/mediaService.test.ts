import {
  type MediaIndex,
  type MediaStatus,
  type MediaStorage,
  MediaTooLargeError,
  type MessageRecord,
  type MessageRef,
  type PendingMedia,
  type StoredBlob,
} from '@wa-archive/core';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { type MediaDownloader, MediaExpiredError } from '../whatsapp/mediaDownloader.ts';
import { MediaService } from './mediaService.ts';

class FakeIndex implements MediaIndex {
  results = new Map<string, MediaStatus>();
  notNeeded = new Set<string>();
  pending: PendingMedia[] = [];
  async recordStored(ref: MessageRef) {
    this.results.set(ref.messageId, 'stored');
  }
  async setStatus(ref: MessageRef, status: Exclude<MediaStatus, 'stored'>) {
    this.results.set(ref.messageId, status);
  }
  async needsDownload(ref: MessageRef) {
    return !this.notNeeded.has(ref.messageId);
  }
  async pendingMedia(limit: number) {
    return this.pending.slice(0, limit);
  }
}

class FakeStorage implements MediaStorage {
  async put(
    data: AsyncIterable<Uint8Array>,
    options: { maxBytes?: number } = {},
  ): Promise<StoredBlob> {
    let size = 0;
    for await (const chunk of data) size += chunk.length;
    if (options.maxBytes !== undefined && size > options.maxBytes) {
      throw new MediaTooLargeError(options.maxBytes);
    }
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
  async open(message: unknown, signal: AbortSignal) {
    const id = (message as { id: string }).id;
    this.running++;
    this.peak = Math.max(this.peak, this.running);
    try {
      if (id === 'slow') {
        await new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        });
      }
      await new Promise((r) => setTimeout(r, 5));
      if (id === 'expired') throw new MediaExpiredError(new Error('410'));
      if (id === 'broken') throw new Error('decrypt failed');
      const body = id === 'undeclared-huge' ? 'x'.repeat(500) : 'data';
      return (async function* () {
        yield Buffer.from(body);
      })();
    } finally {
      this.running--;
    }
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

function setup(options: { maxQueue?: number } = {}) {
  const index = new FakeIndex();
  const downloader = new FakeDownloader();
  const service = new MediaService({
    downloader,
    storage: new FakeStorage(),
    index,
    logger: pino({ level: 'silent' }),
    maxBytes: 100,
    concurrency: 2,
    ...options,
  });
  return { index, downloader, service };
}

const ref = (messageId: string) => ({ accountId: 'acc', chatJid: 'c@s.whatsapp.net', messageId });

describe('MediaService', () => {
  it('records every outcome with bounded concurrency', async () => {
    const { index, downloader, service } = setup();
    for (const id of ['ok1', 'ok2', 'ok3', 'expired', 'broken']) {
      service.enqueue('acc', record(id), { id });
    }
    service.enqueue('acc', record('huge', 1_000), { id: 'huge' });
    service.enqueue('acc', record('undeclared-huge', null), { id: 'undeclared-huge' });
    service.enqueue('acc', { ...record('text'), media: null }, { id: 'text' });
    await service.drain();

    expect(Object.fromEntries(index.results)).toEqual({
      ok1: 'stored',
      ok2: 'stored',
      ok3: 'stored',
      expired: 'expired',
      broken: 'failed',
      huge: 'skipped',
      'undeclared-huge': 'skipped',
    });
    expect(downloader.peak).toBe(2);
    expect(service.pending).toBe(0);
  });

  it('skips media that no longer needs downloading', async () => {
    const { index, service } = setup();
    index.notNeeded.add('done');
    service.enqueue('acc', record('done'), { id: 'done' });
    await service.drain();
    expect(index.results.has('done')).toBe(false);
  });

  it('defers beyond the queue cap and resumes pending media from the index', async () => {
    const { index, service } = setup({ maxQueue: 1 });
    // Concurrency 2 starts a and b at once, c waits in the queue, d is deferred to the sweep.
    for (const id of ['a', 'b', 'c', 'd']) service.enqueue('acc', record(id), { id });
    await service.drain();
    expect(index.results.has('d')).toBe(false);

    index.pending = [{ ref: ref('d'), mime: null, sizeBytes: 4, rawMessage: { id: 'd' } }];
    expect(await service.resumePending()).toBe(1);
    await service.drain();
    expect(index.results.get('d')).toBe('stored');
  });

  it('marks pending media without a raw event as failed', async () => {
    const { index, service } = setup();
    index.pending = [{ ref: ref('gone'), mime: null, sizeBytes: 4, rawMessage: null }];
    expect(await service.resumePending()).toBe(0);
    expect(index.results.get('gone')).toBe('failed');
  });

  it('stop aborts running downloads and leaves them pending', async () => {
    const { index, service } = setup();
    service.enqueue('acc', record('slow'), { id: 'slow' });
    service.enqueue('acc', record('queued'), { id: 'queued' });
    service.enqueue('acc', record('queued2'), { id: 'queued2' });
    await new Promise((r) => setTimeout(r, 1));
    await service.stop();
    expect(index.results.has('slow')).toBe(false);
    expect(service.pending).toBe(0);
    service.enqueue('acc', record('after'), { id: 'after' });
    expect(service.pending).toBe(0);
  });
});
