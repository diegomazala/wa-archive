import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertSafeTree, backupDirName, databaseNameOf, parseManifest } from './backup.ts';

describe('backup helpers', () => {
  it('extracts the database name from a URL', () => {
    expect(databaseNameOf('postgres://wa:wa@127.0.0.1:5432/wa_archive')).toBe('wa_archive');
    expect(() => databaseNameOf('postgres://wa@127.0.0.1:5432')).toThrow(/no database name/);
  });

  it('builds filesystem-safe directory names', () => {
    expect(backupDirName(new Date('2026-12-05T22:31:07.123Z'))).toBe('2026-12-05T22-31-07Z');
  });

  it('validates manifests', () => {
    const valid = {
      createdAt: '2026-12-05T00:00:00Z',
      database: 'wa_archive',
      migrations: 3,
      dump: 'database.dump',
      archives: ['media'],
      pgTools: 'host',
    };
    expect(parseManifest(JSON.stringify(valid)).archives).toEqual(['media']);
    expect(() => parseManifest(JSON.stringify({ ...valid, archives: 'database.dump' }))).toThrow(
      /Invalid manifest/,
    );
    expect(() => parseManifest(JSON.stringify({ ...valid, archives: ['../etc'] }))).toThrow(
      /Invalid manifest/,
    );
  });
});

describe('assertSafeTree', () => {
  function staging(): string {
    const root = mkdtempSync(join(tmpdir(), 'wa-restore-'));
    mkdirSync(join(root, 'media', 'ab'), { recursive: true });
    writeFileSync(join(root, 'media', 'ab', 'file'), 'x');
    return root;
  }

  it('accepts plain files under the expected folder', async () => {
    await expect(assertSafeTree(staging(), 'media')).resolves.toBeUndefined();
  });

  it('rejects symlinks and unexpected top-level entries', async () => {
    const withLink = staging();
    symlinkSync('/etc', join(withLink, 'media', 'evil'));
    await expect(assertSafeTree(withLink, 'media')).rejects.toThrow(/link or special file/);

    const extraTop = staging();
    mkdirSync(join(extraTop, 'auth'));
    await expect(assertSafeTree(extraTop, 'media')).rejects.toThrow(/unexpected top-level/);
  });
});
