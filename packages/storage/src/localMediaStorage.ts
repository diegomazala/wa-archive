/**
 * Local-disk implementation of MediaStorage, content-addressed by sha256.
 * Layout: `<root>/<first two hex chars>/<sha256>` (sharding keeps directories small).
 */

import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { type MediaStorage, MediaTooLargeError, type StoredBlob } from '@wa-archive/core';

/** Valid content keys: lowercase hex sha256. Also guards against path traversal. */
export const MEDIA_KEY_PATTERN = /^[a-f0-9]{64}$/;

/** True when `key` is a well-formed media key. */
export function isMediaKey(key: string): boolean {
  return MEDIA_KEY_PATTERN.test(key);
}

/** Stores media under a root directory on local disk. */
export class LocalMediaStorage implements MediaStorage {
  constructor(private readonly root: string) {}

  /** Relative path of a key inside the root. */
  static relativePath(key: string): string {
    return join(key.slice(0, 2), key);
  }

  /**
   * Streams to a temp file while hashing, fsyncs, then renames into place. Bytes are never held in
   * memory, and a crash mid-write leaves only a temp file, never a corrupt blob under a valid key.
   */
  async put(
    data: AsyncIterable<Uint8Array>,
    options: { maxBytes?: number } = {},
  ): Promise<StoredBlob> {
    const tmpDir = join(this.root, 'tmp');
    await mkdir(tmpDir, { recursive: true });
    const tmpPath = join(tmpDir, randomUUID());
    const hash = createHash('sha256');
    const maxBytes = options.maxBytes ?? Number.POSITIVE_INFINITY;
    let sizeBytes = 0;

    const hasher = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        sizeBytes += chunk.length;
        // Enforced on actual bytes: the size a sender declares can be missing or wrong.
        if (sizeBytes > maxBytes) return callback(new MediaTooLargeError(maxBytes));
        hash.update(chunk);
        callback(null, chunk);
      },
    });

    try {
      await pipeline(data, hasher, createWriteStream(tmpPath));
      await fsync(tmpPath);
      const key = hash.digest('hex');
      const storagePath = LocalMediaStorage.relativePath(key);
      const finalPath = join(this.root, storagePath);
      // Reuse an existing blob only if it is complete (guards against a torn earlier write).
      if ((await sizeOf(finalPath)) === sizeBytes) {
        await rm(tmpPath, { force: true });
      } else {
        await mkdir(join(this.root, key.slice(0, 2)), { recursive: true });
        await rename(tmpPath, finalPath);
      }
      return { key, sizeBytes, storagePath };
    } catch (error) {
      await rm(tmpPath, { force: true });
      throw error;
    }
  }

  /** Deletes temp files older than `olderThanMs` left behind by a crash. Returns how many. */
  async cleanupTemp(olderThanMs = 60 * 60_000): Promise<number> {
    const tmpDir = join(this.root, 'tmp');
    let removed = 0;
    let names: string[];
    try {
      names = await readdir(tmpDir);
    } catch {
      return 0;
    }
    for (const name of names) {
      const path = join(tmpDir, name);
      const info = await stat(path).catch(() => null);
      if (info && Date.now() - info.mtimeMs > olderThanMs) {
        await rm(path, { force: true });
        removed++;
      }
    }
    return removed;
  }

  async open(key: string): Promise<AsyncIterable<Uint8Array> | null> {
    if (!isMediaKey(key)) return null;
    const path = join(this.root, LocalMediaStorage.relativePath(key));
    return (await exists(path)) ? createReadStream(path) : null;
  }
}

/** Flushes a file to disk so a power cut after rename cannot leave a torn blob. */
async function fsync(path: string): Promise<void> {
  const handle = await open(path, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** File size, or null when it does not exist. */
async function sizeOf(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch {
    return null;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
