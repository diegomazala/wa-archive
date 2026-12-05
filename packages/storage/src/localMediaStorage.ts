/**
 * Local-disk implementation of MediaStorage, content-addressed by sha256.
 * Layout: `<root>/<first two hex chars>/<sha256>` (sharding keeps directories small).
 */

import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { MediaStorage, StoredBlob } from '@wa-archive/core';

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
   * Streams to a temp file while hashing, then renames into place. The bytes are never held in
   * memory, and a crash mid-write leaves only a temp file, never a corrupt blob under a valid key.
   */
  async put(data: AsyncIterable<Uint8Array>): Promise<StoredBlob> {
    const tmpDir = join(this.root, 'tmp');
    await mkdir(tmpDir, { recursive: true });
    const tmpPath = join(tmpDir, randomUUID());
    const hash = createHash('sha256');
    let sizeBytes = 0;

    const hasher = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        hash.update(chunk);
        sizeBytes += chunk.length;
        callback(null, chunk);
      },
    });

    try {
      await pipeline(data, hasher, createWriteStream(tmpPath));
      const key = hash.digest('hex');
      const storagePath = LocalMediaStorage.relativePath(key);
      const finalPath = join(this.root, storagePath);
      if (await exists(finalPath)) {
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

  async open(key: string): Promise<AsyncIterable<Uint8Array> | null> {
    if (!isMediaKey(key)) return null;
    const path = join(this.root, LocalMediaStorage.relativePath(key));
    return (await exists(path)) ? createReadStream(path) : null;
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
