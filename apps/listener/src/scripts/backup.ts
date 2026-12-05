/**
 * Backup and restore of the archive: a Postgres dump plus a tarball of downloaded media.
 *
 *   pnpm backup [--out ./backups] [--include-auth]
 *   pnpm restore <backup-dir> --yes
 *
 * Postgres tools run inside the docker compose container when it is up (so their version always
 * matches the server), otherwise the host's pg_dump/pg_restore are used.
 *
 * WhatsApp auth state is excluded by default: it holds live session keys, and a stolen copy
 * would let someone read the account. Use --include-auth only for backups you store securely.
 */

import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { loadConfig, REPO_ROOT } from '../config.ts';

/** Written next to the dump so a restore can check what it is restoring. */
export interface BackupManifest {
  createdAt: string;
  database: string;
  files: string[];
  includesAuth: boolean;
  /** How the dump was taken: inside the compose container or with host tools. */
  pgTools: 'docker' | 'host';
}

/** Where pg_dump/pg_restore run. */
type PgTools = { kind: 'docker'; container: string } | { kind: 'host' };

/** Database name from a postgres:// URL. */
export function databaseNameOf(databaseUrl: string): string {
  const name = new URL(databaseUrl).pathname.replace(/^\//, '');
  if (!name) throw new Error('DATABASE_URL has no database name');
  return decodeURIComponent(name);
}

/** Timestamped directory name, e.g. 2026-12-05T22-31-07Z (filesystem-safe). */
export function backupDirName(date: Date): string {
  return `${date.toISOString().slice(0, 19).replaceAll(':', '-')}Z`;
}

/** Prefers the running compose container; falls back to host tools. */
function detectPgTools(): PgTools {
  const ps = spawnSync('docker', ['compose', 'ps', '-q', 'postgres'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  const container = ps.status === 0 ? ps.stdout.trim() : '';
  return container ? { kind: 'docker', container } : { kind: 'host' };
}

/** Command and args for a pg tool, run in the container or on the host. */
function pgCommand(
  tools: PgTools,
  tool: 'pg_dump' | 'pg_restore',
  databaseUrl: string,
  args: string[],
) {
  if (tools.kind === 'docker') {
    // Inside the container the server is local; credentials come from the compose environment.
    const db = databaseNameOf(databaseUrl);
    const url = new URL(databaseUrl);
    const user = decodeURIComponent(url.username || 'postgres');
    return {
      cmd: 'docker',
      args: ['exec', '-i', tools.container, tool, '-U', user, '-d', db, ...args],
    };
  }
  return { cmd: tool, args: ['--dbname', databaseUrl, ...args] };
}

/** Runs a command, streaming stdout to a file or stdin from a file. */
async function run(
  cmd: string,
  args: string[],
  io: { stdoutTo?: string; stdinFrom?: string } = {},
): Promise<void> {
  const child = spawn(cmd, args, {
    stdio: [io.stdinFrom ? 'pipe' : 'ignore', io.stdoutTo ? 'pipe' : 'inherit', 'inherit'],
  });
  const exited = new Promise<void>((resolveExit, reject) => {
    child.once('error', reject);
    child.once('close', (code) =>
      code === 0
        ? resolveExit()
        : reject(new Error(`${cmd} ${args[0] ?? ''} exited with code ${code}`)),
    );
  });
  const transfers: Promise<void>[] = [];
  if (io.stdoutTo && child.stdout)
    transfers.push(pipeline(child.stdout, createWriteStream(io.stdoutTo)));
  if (io.stdinFrom && child.stdin)
    transfers.push(pipeline(createReadStream(io.stdinFrom), child.stdin));
  await Promise.all([exited, ...transfers]);
}

/** Creates a backup directory and returns its path. */
export async function backup(options: { outDir: string; includeAuth: boolean }): Promise<string> {
  const config = loadConfig();
  const tools = detectPgTools();
  const dir = join(options.outDir, backupDirName(new Date()));
  await mkdir(dir, { recursive: true });
  const files: string[] = [];

  // Custom format: compressed, and restorable selectively with pg_restore.
  const dump = pgCommand(tools, 'pg_dump', config.databaseUrl, ['--format=custom', '--no-owner']);
  await run(dump.cmd, dump.args, { stdoutTo: join(dir, 'database.dump') });
  files.push('database.dump');

  const archives: [name: string, folder: string][] = [['media.tar.gz', 'media']];
  if (options.includeAuth) archives.push(['auth.tar.gz', 'auth']);
  for (const [name, folder] of archives) {
    if (!existsSync(join(config.dataDir, folder))) continue;
    // Exclude in-flight temp files and process locks: they are meaningless after a restore.
    await run('tar', [
      '-czf',
      join(dir, name),
      '--exclude=media/tmp',
      '--exclude=*/.lock',
      '-C',
      config.dataDir,
      folder,
    ]);
    files.push(name);
  }

  const manifest: BackupManifest = {
    createdAt: new Date().toISOString(),
    database: databaseNameOf(config.databaseUrl),
    files,
    includesAuth: files.includes('auth.tar.gz'),
    pgTools: tools.kind,
  };
  await writeFile(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return dir;
}

/**
 * Restores a backup into the configured database (replacing its contents) and data directory.
 * Stop the listener and the web app first.
 */
export async function restore(dir: string): Promise<BackupManifest> {
  const config = loadConfig();
  const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as BackupManifest;
  const tools = detectPgTools();

  const restoreCmd = pgCommand(tools, 'pg_restore', config.databaseUrl, [
    '--clean',
    '--if-exists',
    '--no-owner',
    '--single-transaction',
  ]);
  await run(restoreCmd.cmd, restoreCmd.args, { stdinFrom: join(dir, 'database.dump') });

  for (const name of manifest.files.filter((f) => f.endsWith('.tar.gz'))) {
    await mkdir(config.dataDir, { recursive: true });
    await run('tar', ['-xzf', join(dir, name), '-C', config.dataDir]);
  }
  return manifest;
}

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
    const outDir = resolve(REPO_ROOT, values.out ?? 'backups');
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
        'Restore REPLACES the current database contents. Stop the listener and web app, then re-run with --yes.',
      );
      return 1;
    }
    const manifest = await restore(resolve(process.cwd(), dir));
    console.log(`Restored backup from ${manifest.createdAt} (${manifest.files.join(', ')}).`);
    return 0;
  }
  console.error('Usage: pnpm backup [--out dir] [--include-auth] | pnpm restore <dir> --yes');
  return 1;
}

// CLI entry point only when executed directly.
if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(dirname(new URL(import.meta.url).pathname), 'backup.ts')
) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
}
