/**
 * Streams a stored media blob.
 *
 * Security: keys are validated as sha256 hex (no client-controlled paths). The MIME type comes
 * from the sender and is untrusted, so only an allowlist of passive raster/audio/video formats is
 * served inline. Everything else, notably image/svg+xml and text/html which can carry script, is
 * forced to download as octet-stream. A sandboxing CSP and nosniff apply to every response.
 */

import 'server-only';
import { Readable } from 'node:stream';
import { isMediaKey } from '@wa-archive/storage';
import { baseMime, isInlineMedia } from '../../../../lib/mime';
import { archive } from '../../../../lib/server/archive';

export async function GET(_request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  if (!isMediaKey(key)) return new Response('Not found', { status: 404 });

  const { queries, media } = archive();
  const meta = await queries.getMedia(key);
  const stream = meta ? await media.open(key) : null;
  if (!meta || !stream) return new Response('Not found', { status: 404 });

  const mime = baseMime(meta.mime);
  const inline = isInlineMedia(mime);
  const headers = new Headers({
    'content-type': inline ? mime : 'application/octet-stream',
    'content-disposition': inline ? 'inline' : 'attachment',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "sandbox; default-src 'none'; img-src 'self'; media-src 'self'",
    // Content-addressed: the bytes behind a key never change.
    'cache-control': 'private, max-age=31536000, immutable',
  });
  if (meta.sizeBytes !== null) headers.set('content-length', String(meta.sizeBytes));
  return new Response(Readable.toWeb(Readable.from(stream)) as ReadableStream, { headers });
}
