/**
 * CLI for backup/restore (kept separate from backup.ts so importing the module never runs it).
 *
 *   pnpm backup [--out ./backups] [--include-auth]
 *   pnpm restore <backup-dir> --yes
 *
 * Relative paths are resolved from the directory the user ran pnpm in (INIT_CWD), not from the
 * package directory pnpm switches to.
 */

import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from '../config.ts';
import { backup, restore } from './backup.ts';

/** Directory the user invoked pnpm from. */
const userCwd = process.env.INIT_CWD ?? process.cwd();

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      'include-auth': { type: 'boolean', default: false },
      yes: { type: 'boolean', default: false },
    },
  });

  if (command === 'backup') {
    const outDir = values.out ? resolve(userCwd, values.out) : resolve(REPO_ROOT, 'backups');
    const dir = await backup({ outDir, includeAuth: values['include-auth'] ?? false });
    console.log(`Backup written to ${dir}`);
    if (values['include-auth'])
      console.warn('⚠️  Contains WhatsApp session keys: store it securely.');
    return 0;
  }
  if (command === 'restore') {
    const dir = positionals[0];
    if (!dir) {
      console.error('Usage: pnpm restore <backup-dir> --yes');
      return 1;
    }
    if (!values.yes) {
      console.error(
        'Restore REPLACES the database and data folders. Stop the listener and web app, then re-run with --yes.',
      );
      return 1;
    }
    const { manifest, warnings } = await restore(resolve(userCwd, dir));
    for (const warning of warnings) console.warn(`⚠️  ${warning}`);
    console.log(
      `Restored backup from ${manifest.createdAt} (database${manifest.archives.map((a) => `, ${a}`).join('')}).`,
    );
    return 0;
  }
  console.error('Usage: pnpm backup [--out dir] [--include-auth] | pnpm restore <dir> --yes');
  return 1;
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
