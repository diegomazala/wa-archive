/**
 * Downloads and decrypts message media from WhatsApp's CDN.
 *
 * LISTEN-ONLY: `downloadMediaMessage` is called WITHOUT a `reuploadRequest` context, so when media
 * has expired on the server Baileys throws instead of asking the sender's phone to re-upload it
 * (a re-upload request is a message sent to WhatsApp).
 */

import { downloadMediaMessage, type WAMessage } from 'baileys';

/** Thrown when WhatsApp no longer has the media (HTTP 404/410). Not worth retrying. */
export class MediaExpiredError extends Error {
  constructor(cause: unknown) {
    super('media no longer available on WhatsApp servers', { cause });
    this.name = 'MediaExpiredError';
  }
}

/** Port: opens a decrypted media stream for a message. */
export interface MediaDownloader {
  /** @throws MediaExpiredError when the media is gone; any other error is a transient failure. */
  open(message: unknown): Promise<AsyncIterable<Uint8Array>>;
}

/** HTTP statuses Baileys reports when media must be re-uploaded (i.e. it is gone for us). */
const EXPIRED_STATUSES = new Set([404, 410]);

/** Baileys implementation of MediaDownloader. */
export class BaileysMediaDownloader implements MediaDownloader {
  async open(message: unknown): Promise<AsyncIterable<Uint8Array>> {
    try {
      // Third argument: download options; the fourth (reupload context) is deliberately omitted.
      return await downloadMediaMessage(message as WAMessage, 'stream', {});
    } catch (error) {
      const status = (error as { status?: unknown }).status;
      if (typeof status === 'number' && EXPIRED_STATUSES.has(status))
        throw new MediaExpiredError(error);
      throw error;
    }
  }
}
