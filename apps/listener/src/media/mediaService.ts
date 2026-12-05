/**
 * Captures media for archived messages in the background with bounded concurrency, so large
 * downloads never stall event ingestion.
 */

import type { MediaIndex, MediaStorage, MessageRecord, MessageRef } from '@wa-archive/core';
import type { Logger } from '../logger.ts';
import { type MediaDownloader, MediaExpiredError } from '../whatsapp/mediaDownloader.ts';

/** Collaborators and limits for the media service. */
export interface MediaServiceDeps {
  downloader: MediaDownloader;
  storage: MediaStorage;
  index: MediaIndex;
  logger: Logger;
  /** Files declared larger than this are skipped (status `skipped`). */
  maxBytes: number;
  /** Parallel downloads across all accounts. */
  concurrency?: number;
}

/** A queued download. */
interface Job {
  ref: MessageRef;
  record: MessageRecord;
  /** Original (non-serialised) Baileys message: it holds the media keys as real Buffers. */
  original: unknown;
}

/** Final state of one capture, returned for tests and logs. */
export type CaptureResult = 'stored' | 'skipped' | 'expired' | 'failed';

/** Background media downloader with a small FIFO queue. */
export class MediaService {
  private readonly queue: Job[] = [];
  private active = 0;
  private readonly concurrency: number;
  private idleWaiters: (() => void)[] = [];

  constructor(private readonly deps: MediaServiceDeps) {
    this.concurrency = deps.concurrency ?? 2;
  }

  /** Number of jobs waiting or running (exposed on the health endpoint). */
  get pending(): number {
    return this.queue.length + this.active;
  }

  /** Queues the media of a stored message. Messages without media are ignored. */
  enqueue(accountId: string, record: MessageRecord, original: unknown): void {
    if (!record.media) return;
    this.queue.push({
      ref: { accountId, chatJid: record.chatJid, messageId: record.messageId },
      record,
      original,
    });
    this.pump();
  }

  /** Resolves when the queue is empty and nothing is running (used on shutdown and in tests). */
  drain(): Promise<void> {
    if (this.pending === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private pump(): void {
    while (this.active < this.concurrency && this.queue.length > 0) {
      const job = this.queue.shift() as Job;
      this.active++;
      void this.capture(job).finally(() => {
        this.active--;
        if (this.pending === 0) {
          for (const resolve of this.idleWaiters.splice(0)) resolve();
        } else {
          this.pump();
        }
      });
    }
  }

  /** Downloads, stores and indexes one file. Never throws: outcomes are recorded on the message. */
  async capture(job: Job): Promise<CaptureResult> {
    const { ref, record } = job;
    const log = this.deps.logger.child({ ...ref, mediaType: record.type });
    const declared = record.media?.sizeBytes ?? null;
    try {
      if (declared !== null && declared > this.deps.maxBytes) {
        await this.deps.index.setStatus(ref, 'skipped');
        log.info({ declared }, 'media skipped: larger than MEDIA_MAX_MB');
        return 'skipped';
      }
      const stream = await this.deps.downloader.open(job.original);
      const blob = await this.deps.storage.put(stream);
      await this.deps.index.recordStored(ref, blob, record.media?.mime ?? null);
      log.debug({ key: blob.key, size: blob.sizeBytes }, 'media stored');
      return 'stored';
    } catch (error) {
      const status = error instanceof MediaExpiredError ? 'expired' : 'failed';
      log.warn({ err: error }, `media ${status}`);
      await this.deps.index.setStatus(ref, status).catch((indexError: unknown) => {
        log.error({ err: indexError }, 'failed to record media status');
      });
      return status;
    }
  }
}
