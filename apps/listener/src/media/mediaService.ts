/**
 * Captures media for archived messages in the background with bounded concurrency and a bounded
 * queue, so large downloads never stall event ingestion or exhaust memory.
 *
 * The database is the source of truth: a message's media stays `pending` until captured. Anything
 * not finished (full queue, shutdown, crash) is picked up again by the sweep from raw_events.
 */

import {
  type MediaIndex,
  type MediaStorage,
  MediaTooLargeError,
  type MessageRecord,
  type MessageRef,
} from '@wa-archive/core';
import type { Logger } from '../logger.ts';
import { type MediaDownloader, MediaExpiredError } from '../whatsapp/mediaDownloader.ts';

/** Collaborators and limits for the media service. */
export interface MediaServiceDeps {
  downloader: MediaDownloader;
  storage: MediaStorage;
  index: MediaIndex;
  logger: Logger;
  /** Files larger than this (declared or actual) are skipped (status `skipped`). */
  maxBytes: number;
  /** Parallel downloads across all accounts. */
  concurrency?: number;
  /** Jobs held in memory; beyond this, media stays `pending` for the next sweep. */
  maxQueue?: number;
  /** Hard deadline per download, so a trickling connection cannot hold a slot forever. */
  downloadTimeoutMs?: number;
}

/** A queued download. */
export interface MediaJob {
  ref: MessageRef;
  /** Declared size, checked before downloading. */
  declaredBytes: number | null;
  mime: string | null;
  /** Live Baileys message (Buffers intact) or its JSON form from raw_events. */
  message: unknown;
}

/** Final state of one capture, returned for tests and logs. */
export type CaptureResult =
  | 'stored'
  | 'skipped'
  | 'expired'
  | 'failed'
  | 'not-needed'
  | 'interrupted';

/** Background media downloader. */
export class MediaService {
  private readonly queue: MediaJob[] = [];
  private active = 0;
  private stopped = false;
  private sweeping = false;
  private sweeper: NodeJS.Timeout | undefined;
  private readonly shutdown = new AbortController();
  private idleWaiters: (() => void)[] = [];
  private readonly concurrency: number;
  private readonly maxQueue: number;
  private readonly timeoutMs: number;

  constructor(private readonly deps: MediaServiceDeps) {
    this.concurrency = deps.concurrency ?? 2;
    this.maxQueue = deps.maxQueue ?? 500;
    this.timeoutMs = deps.downloadTimeoutMs ?? 10 * 60_000;
  }

  /** Number of jobs waiting or running (exposed on the health endpoint). */
  get pending(): number {
    return this.queue.length + this.active;
  }

  /** Queues the media of a just-stored message. Messages without media are ignored. */
  enqueue(accountId: string, record: MessageRecord, original: unknown): void {
    if (!record.media) return;
    this.push({
      ref: { accountId, chatJid: record.chatJid, messageId: record.messageId },
      declaredBytes: record.media.sizeBytes,
      mime: record.media.mime,
      message: original,
    });
  }

  private push(job: MediaJob): boolean {
    if (this.stopped) return false;
    if (this.queue.length >= this.maxQueue) {
      // Not lost: the row stays `pending` and the sweep will pick it up.
      this.deps.logger.debug({ ...job.ref }, 'media queue full; deferring to sweep');
      return false;
    }
    this.queue.push(job);
    this.pump();
    return true;
  }

  /**
   * Re-queues pending media recorded in the database (after restarts, crashes, a full queue or
   * replay). Returns how many jobs were queued.
   */
  async resumePending(): Promise<number> {
    if (this.stopped || this.sweeping) return 0;
    this.sweeping = true;
    try {
      const room = this.maxQueue - this.queue.length;
      if (room <= 0) return 0;
      const pending = await this.deps.index.pendingMedia(room);
      let queued = 0;
      for (const item of pending) {
        if (item.rawMessage === null) {
          // The raw event is gone (should not happen for tracked chats): nothing to download from.
          await this.deps.index.setStatus(item.ref, 'failed');
          continue;
        }
        const job = {
          ref: item.ref,
          declaredBytes: item.sizeBytes,
          mime: item.mime,
          message: item.rawMessage,
        };
        if (this.push(job)) queued++;
      }
      if (queued > 0) this.deps.logger.info({ queued }, 'resumed pending media downloads');
      return queued;
    } finally {
      this.sweeping = false;
    }
  }

  /** Periodically resumes pending media while the queue is idle. */
  startSweeper(intervalMs = 5 * 60_000): void {
    this.sweeper = setInterval(() => {
      if (this.pending > 0) return;
      this.resumePending().catch((error: unknown) => {
        this.deps.logger.error({ err: error }, 'media sweep failed');
      });
    }, intervalMs);
    this.sweeper.unref();
  }

  /** Stops accepting work, aborts running downloads and waits for them to settle. */
  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.sweeper);
    this.queue.length = 0; // their rows remain `pending` for the next run
    this.shutdown.abort();
    await this.drain();
  }

  /** Resolves when nothing is queued or running. */
  drain(): Promise<void> {
    if (this.pending === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private pump(): void {
    while (this.active < this.concurrency && this.queue.length > 0) {
      const job = this.queue.shift() as MediaJob;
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
  async capture(job: MediaJob): Promise<CaptureResult> {
    const { ref } = job;
    const log = this.deps.logger.child({ ...ref });
    let stream: AsyncIterable<Uint8Array> | null = null;
    try {
      // Skips re-delivered messages already stored and chats untracked since queueing.
      if (!(await this.deps.index.needsDownload(ref))) return 'not-needed';
      if (job.declaredBytes !== null && job.declaredBytes > this.deps.maxBytes) {
        await this.deps.index.setStatus(ref, 'skipped');
        log.info({ declared: job.declaredBytes }, 'media skipped: larger than MEDIA_MAX_MB');
        return 'skipped';
      }
      const signal = AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(this.timeoutMs)]);
      stream = await this.deps.downloader.open(job.message, signal);
      const blob = await this.deps.storage.put(stream, { maxBytes: this.deps.maxBytes });
      await this.deps.index.recordStored(ref, blob, job.mime);
      log.debug({ key: blob.key, size: blob.sizeBytes }, 'media stored');
      return 'stored';
    } catch (error) {
      destroyQuietly(stream);
      if (this.shutdown.signal.aborted) return 'interrupted'; // stays pending for the next run
      const status = statusOf(error);
      log.warn({ err: error }, `media ${status}`);
      await this.deps.index.setStatus(ref, status).catch((indexError: unknown) => {
        log.error({ err: indexError }, 'failed to record media status');
      });
      return status;
    }
  }
}

/** Maps a capture error to the stored media status. */
function statusOf(error: unknown): 'skipped' | 'expired' | 'failed' {
  if (error instanceof MediaTooLargeError) return 'skipped';
  if (error instanceof MediaExpiredError) return 'expired';
  return 'failed';
}

/** Releases the underlying HTTP response if the stream was never fully consumed. */
function destroyQuietly(stream: AsyncIterable<Uint8Array> | null): void {
  const destroyable = stream as { destroy?: () => void } | null;
  try {
    destroyable?.destroy?.();
  } catch {
    // Already closed.
  }
}
