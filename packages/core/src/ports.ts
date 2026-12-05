/**
 * Storage ports (Dependency Inversion): services depend on these interfaces; packages/db
 * implements them with Postgres. Swapping storage later means a new adapter, not new services.
 */

import type { AccountStatus, ChangeSet, MediaStatus } from './types.ts';

/** A paired phone as stored. */
export interface Account {
  id: string;
  label: string;
  meJid: string | null;
  meLid: string | null;
  status: AccountStatus;
  lastSeenAt: Date | null;
}

/** Persistence for paired accounts. */
export interface AccountStore {
  /** Creates the account, or updates its label if it already exists. */
  upsert(account: { id: string; label: string }): Promise<void>;
  get(id: string): Promise<Account | null>;
  /** Accounts that should be connected (everything not logged out). */
  listActive(): Promise<Account[]>;
  setStatus(
    id: string,
    status: AccountStatus,
    identity?: { meJid?: string | null; meLid?: string | null },
  ): Promise<void>;
  /** Records that the account was alive at `at`. */
  touch(id: string, at: Date): Promise<void>;
}

/** A raw event read back for replay. */
export interface StoredRawEvent {
  id: number;
  accountId: string;
  eventType: string;
  payload: unknown;
  receivedAt: Date;
}

/** Filter for replaying raw events. */
export interface RawEventFilter {
  accountId?: string;
  since?: Date;
  /** Only events never processed successfully (failed or interrupted). */
  onlyUnprocessed?: boolean;
}

/** Append-only log of inbound events. */
export interface RawEventStore {
  /** Persists an event and returns its id. Must succeed before any processing happens. */
  append(accountId: string, eventType: string, payload: unknown, receivedAt: Date): Promise<number>;
  markProcessed(id: number): Promise<void>;
  markFailed(id: number, error: string): Promise<void>;
  /** Replaces the payload with a marker so dropped (untracked) content is not retained. */
  purgePayload(id: number): Promise<void>;
  /** Streams events in id order, in batches, for replay. */
  iterate(filter: RawEventFilter, batchSize?: number): AsyncIterable<StoredRawEvent>;
}

/** Applies normalised changes to the archive tables. */
export interface ArchiveWriter {
  /** Stored `tracked` flags for the given chats; chats not yet stored are absent from the map. */
  trackedFlags(accountId: string, chatJids: string[]): Promise<Map<string, boolean>>;
  /**
   * Writes a ChangeSet atomically. Must be idempotent: applying the same ChangeSet twice leaves
   * the archive unchanged (this is what makes replay safe).
   *
   * @param defaultTracked `tracked` value for chats inserted by this call.
   */
  apply(accountId: string, changes: ChangeSet, defaultTracked: boolean): Promise<void>;
}

/** A blob written to media storage, addressed by the sha256 of its content. */
export interface StoredBlob {
  /** Lowercase hex sha256 of the content: identical files are stored once. */
  key: string;
  sizeBytes: number;
  /** Location inside the storage backend (relative path for local disk, object name for GCS). */
  storagePath: string;
}

/** Content-addressed blob storage for media (local disk now, GCS later). */
export interface MediaStorage {
  /** Stores a stream and returns its content address. Writing the same bytes twice is a no-op. */
  put(data: AsyncIterable<Uint8Array>): Promise<StoredBlob>;
  /** Opens a stored blob, or returns null when it does not exist. */
  open(key: string): Promise<AsyncIterable<Uint8Array> | null>;
}

/** Identifies one archived message. */
export interface MessageRef {
  accountId: string;
  chatJid: string;
  messageId: string;
}

/** Records media download outcomes against messages. */
export interface MediaIndex {
  /** Registers a stored blob and links it to the message (status becomes `stored`). */
  recordStored(ref: MessageRef, blob: StoredBlob, mime: string | null): Promise<void>;
  /** Sets a non-stored outcome (`failed`, `expired`, `skipped`). */
  setStatus(ref: MessageRef, status: Exclude<MediaStatus, 'stored'>): Promise<void>;
}

/** Marker stored in place of a purged raw payload. */
export const PURGED_PAYLOAD = { purged: true } as const;
