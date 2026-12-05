/**
 * Guard for the project's hard constraint: the system never sends anything to WhatsApp.
 * Fails if any source file references a Baileys API that writes to WhatsApp.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Socket methods that send messages, receipts, presence, media requests or chat changes. */
const FORBIDDEN = [
  'sendMessage',
  'relayMessage',
  'readMessages',
  'sendReceipt',
  'sendReceipts',
  'sendPresenceUpdate',
  'presenceSubscribe',
  'updateMediaMessage',
  'chatModify',
  'sendMessageAck',
  'rejectCall',
  'logout',
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

describe('listen-only guard', () => {
  it('no source file calls a WhatsApp write API', () => {
    const offenders: string[] = [];
    for (const file of [
      ...sourceFiles(join(ROOT, 'apps')),
      ...sourceFiles(join(ROOT, 'packages')),
    ]) {
      const code = readFileSync(file, 'utf8');
      for (const name of FORBIDDEN) {
        // Match member access or calls, e.g. `sock.sendMessage(` or `.logout(`.
        if (new RegExp(`\\.${name}\\s*\\(|\\b${name}\\s*:`).test(code)) {
          offenders.push(`${relative(ROOT, file)}: ${name}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
