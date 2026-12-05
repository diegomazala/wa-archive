import { describe, expect, it } from 'vitest';
import { backupDirName, databaseNameOf } from './backup.ts';

describe('backup helpers', () => {
  it('extracts the database name from a URL', () => {
    expect(databaseNameOf('postgres://wa:wa@127.0.0.1:5432/wa_archive')).toBe('wa_archive');
    expect(() => databaseNameOf('postgres://wa@127.0.0.1:5432')).toThrow(/no database name/);
  });

  it('builds filesystem-safe directory names', () => {
    expect(backupDirName(new Date('2026-12-05T22:31:07.123Z'))).toBe('2026-12-05T22-31-07Z');
  });
});
