/**
 * Downloads and decrypts message media from WhatsApp's CDN.
 *
 * LISTEN-ONLY: `downloadMediaMessage` is called WITHOUT a `reuploadRequest` context, so when media
 * has expired on the server Baileys throws instead of asking the sender's phone to re-upload it
 * (a re-upload request is a message sent to WhatsApp).
 */

import { BufferJSON, downloadMediaMessage, type WAMessage } from 'baileys';

/** Thrown when WhatsApp no longer has the media (HTTP 404/410). Not worth retrying. */
export class MediaExpiredError extends Error {
  constructor(cause: unknown) {
    super('media no longer available on WhatsApp servers', { cause });
    this.name = 'MediaExpiredError';
  }
}

/** Port: opens a decrypted media stream for a message. */
export interface MediaDownloader {
  /**
   * @param message the live Baileys message, or its JSON form read back from raw_events.
   * @throws MediaExpiredError when the media is gone; any other error is a transient failure.
   */
  open(message: unknown, signal: AbortSignal): Promise<AsyncIterable<Uint8Array>>;
}

/** HTTP statuses Baileys reports when media would need a re-upload (i.e. it is gone for us). */
const EXPIRED_STATUSES = new Set([404, 410]);

/** Extracts an HTTP status from Boom errors (`output.statusCode`) or plain errors (`status`). */
export function httpStatusOf(error: unknown): number | null {
  const e = error as { output?: { statusCode?: unknown }; status?: unknown } | null;
  const status = e?.output?.statusCode ?? e?.status;
  return typeof status === 'number' ? status : null;
}

/** Baileys implementation of MediaDownloader. */
export class BaileysMediaDownloader implements MediaDownloader {
  async open(message: unknown, signal: AbortSignal): Promise<AsyncIterable<Uint8Array>> {
    // Messages read back from the database hold Buffers as { type: 'Buffer', data } objects;
    // revive them (base64 strings for keys are accepted by Baileys as they are).
    const revived = isJsonMessage(message)
      ? (JSON.parse(JSON.stringify(message), BufferJSON.reviver) as WAMessage)
      : (message as WAMessage);
    try {
      // The fourth argument (re-upload context) is deliberately omitted.
      return await downloadMediaMessage(revived, 'stream', { options: { signal } });
    } catch (error) {
      const status = httpStatusOf(error);
      if (status !== null && EXPIRED_STATUSES.has(status)) throw new MediaExpiredError(error);
      throw error;
    }
  }
}

/** True for plain JSON objects (raw_events payloads) as opposed to protobuf instances. */
function isJsonMessage(message: unknown): boolean {
  return (
    typeof message === 'object' &&
    message !== null &&
    Object.getPrototypeOf(message) === Object.prototype
  );
}
