import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediaTooLargeError } from '@wa-archive/core';
import { describe, expect, it } from 'vitest';
import { LocalMediaStorage } from './localMediaStorage.ts';

async function* chunks(...parts: string[]) {
  for (const part of parts) yield Buffer.from(part);
}

async function readAll(stream: AsyncIterable<Uint8Array>): Promise<string> {
  const parts: Buffer[] = [];
  for await (const chunk of stream) parts.push(Buffer.from(chunk));
  return Buffer.concat(parts).toString();
}

describe('LocalMediaStorage', () => {
  it('stores content under its sha256 and reads it back', async () => {
    const root = mkdtempSync(join(tmpdir(), 'wa-media-'));
    const storage = new LocalMediaStorage(root);
    const blob = await storage.put(chunks('hello ', 'world'));

    expect(blob.key).toBe(createHash('sha256').update('hello world').digest('hex'));
    expect(blob.sizeBytes).toBe(11);
    expect(blob.storagePath).toBe(join(blob.key.slice(0, 2), blob.key));
    const stream = await storage.open(blob.key);
    expect(stream && (await readAll(stream))).toBe('hello world');
  });

  it('dedupes identical content and leaves no temp files', async () => {
    const root = mkdtempSync(join(tmpdir(), 'wa-media-'));
    const storage = new LocalMediaStorage(root);
    const a = await storage.put(chunks('same'));
    const b = await storage.put(chunks('sa', 'me'));
    expect(b).toEqual(a);
    expect(readdirSync(join(root, 'tmp'))).toEqual([]);
  });

  it('cleans up the temp file when the source stream fails', async () => {
    const root = mkdtempSync(join(tmpdir(), 'wa-media-'));
    const storage = new LocalMediaStorage(root);
    async function* failing() {
      yield Buffer.from('partial');
      throw new Error('network');
    }
    await expect(storage.put(failing())).rejects.toThrow('network');
    expect(readdirSync(join(root, 'tmp'))).toEqual([]);
  });

  it('rejects malformed keys and missing blobs', async () => {
    const storage = new LocalMediaStorage(mkdtempSync(join(tmpdir(), 'wa-media-')));
    expect(await storage.open('../../etc/passwd')).toBeNull();
    expect(await storage.open('a'.repeat(64))).toBeNull();
  });

  it('enforces the size limit on actual bytes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'wa-media-'));
    const storage = new LocalMediaStorage(root);
    await expect(storage.put(chunks('12345', '6789'), { maxBytes: 8 })).rejects.toBeInstanceOf(
      MediaTooLargeError,
    );
    expect(readdirSync(join(root, 'tmp'))).toEqual([]);
    await expect(storage.put(chunks('1234'), { maxBytes: 8 })).resolves.toMatchObject({
      sizeBytes: 4,
    });
  });

  it('repairs a torn blob and cleans up stale temp files', async () => {
    const root = mkdtempSync(join(tmpdir(), 'wa-media-'));
    const storage = new LocalMediaStorage(root);
    const blob = await storage.put(chunks('complete'));
    writeFileSync(join(root, blob.storagePath), 'torn');
    await storage.put(chunks('complete'));
    const stream = await storage.open(blob.key);
    expect(stream && (await readAll(stream))).toBe('complete');

    mkdirSync(join(root, 'tmp'), { recursive: true });
    writeFileSync(join(root, 'tmp', 'stale'), 'x');
    utimesSync(join(root, 'tmp', 'stale'), new Date(0), new Date(0));
    writeFileSync(join(root, 'tmp', 'fresh'), 'x');
    expect(await storage.cleanupTemp()).toBe(1);
    expect(readdirSync(join(root, 'tmp'))).toEqual(['fresh']);
  });
});
