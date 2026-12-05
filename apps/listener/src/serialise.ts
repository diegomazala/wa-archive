/** Converts Baileys payloads into plain JSON that Postgres `jsonb` accepts. */

import { BufferJSON } from 'baileys';

/** Postgres jsonb cannot store the NUL character inside strings. */
const NUL = String.fromCharCode(0);
/** Lone UTF-16 surrogates (e.g. an emoji cut in half) are invalid JSON for Postgres jsonb. */
const LONE_SURROGATE = /\p{Cs}/gu;

/**
 * Deep-converts a payload to plain JSON:
 * - protobuf objects go through their own `toJSON()` (Longs become strings, enums become names);
 * - Buffers/Uint8Arrays become `{ type: 'Buffer', data: base64 }` via Baileys' BufferJSON, which is
 *   compact and reversible with `BufferJSON.reviver` (needed later to download media);
 * - NUL characters are stripped and lone surrogates replaced with U+FFFD.
 */
export function toJsonSafe(payload: unknown): unknown {
  const json = JSON.stringify(payload, (key, value: unknown) => {
    const replaced: unknown = BufferJSON.replacer(key, value);
    return typeof replaced === 'string'
      ? replaced.replaceAll(NUL, '').replace(LONE_SURROGATE, '\uFFFD')
      : replaced;
  });
  return json === undefined ? null : JSON.parse(json);
}
