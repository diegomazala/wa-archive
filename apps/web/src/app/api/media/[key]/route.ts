/**
 * Streams a stored media blob. Keys are validated as sha256 hex, so no path ever comes from the
 * client. Only image/video/audio render inline; everything else downloads, so a malicious file
 * (e.g. HTML) can never execute in the app's origin.
 */

import { Readable } from 'node:stream';
import { isMediaKey } from '@wa-archive/storage';
import { archive } from '../../../../lib/server/archive';

const INLINE_TYPES = /^(image|video|audio)\//;

export async function GET(_request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  if (!isMediaKey(key)) return new Response('Not found', { status: 404 });

  const { queries, media } = archive();
  const meta = await queries.getMedia(key);
  const stream = meta ? await media.open(key) : null;
  if (!meta || !stream) return new Response('Not found', { status: 404 });

  const mime = meta.mime ?? 'application/octet-stream';
  const headers = new Headers({
    'content-type': INLINE_TYPES.test(mime) ? mime : 'application/octet-stream',
    'content-disposition': INLINE_TYPES.test(mime) ? 'inline' : 'attachment',
    'x-content-type-options': 'nosniff',
    // Content-addressed: the bytes behind a key never change.
    'cache-control': 'private, max-age=31536000, immutable',
  });
  if (meta.sizeBytes !== null) headers.set('content-length', String(meta.sizeBytes));
  return new Response(Readable.toWeb(Readable.from(stream)) as ReadableStream, { headers });
}
