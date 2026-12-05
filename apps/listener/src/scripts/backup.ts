/**
 * Backup and restore of the archive: a Postgres dump plus tarballs of the data directory.
 * CLI: see backupCli.ts (`pnpm backup`, `pnpm restore`).
 *
 * Guarantees:
 * - A backup folder exists under its final name only when complete (written as `<dir>.partial`).
 * - Backups are private to the current user (0700 folders, 0600 files).
 * - Restore validates everything before touching the database, then replaces the database
 *   atomically (schemas dropped and re-created inside one psql transaction) and swaps data folders
 *   in only after a safety check of the extracted archive (no links, nothing outside its folder).
 */

import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pipeline } from 'node:stream/promises';
import pg from 'pg';
import { z } from 'zod';
import { type Config, loadConfig, REPO_ROOT } from '../config.ts';

/** Data folders that can be archived. `auth` only on request (it holds live session keys). */
const DATA_FOLDERS = ['media', 'spool', 'auth'] as const;
type DataFolder = (typeof DATA_FOLDERS)[number];

const ManifestSchema = z.object({
  createdAt: z.string(),
  database: z.string(),
  /** Applied drizzle migrations at backup time (used to warn about version skew). */
  migrations: z.number().int().nonnegative(),
  dump: z.literal('database.dump'),
  archives: z.array(z.enum(DATA_FOLDERS)),
  pgTools: z.enum(['docker', 'host']),
});

/** Written next to the dump so a restore can check what it is restoring. */
export type BackupManifest = z.infer<typeof ManifestSchema>;

/** Where pg tools run. */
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

/** Parses and validates a manifest; throws a readable error when malformed. */
export function parseManifest(json: string): BackupManifest {
  const result = ManifestSchema.safeParse(JSON.parse(json));
  if (!result.success) {
    throw new Error(
      `Invalid manifest.json: ${result.error.issues.map((i) => i.message).join('; ')}`,
    );
  }
  return result.data;
}

/**
 * Uses the compose container only when DATABASE_URL actually points at it (local host and the
 * port compose publishes); otherwise a dump/restore could hit a different database.
 */
function detectPgTools(databaseUrl: string): PgTools {
  const url = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return { kind: 'host' };
  const options = { cwd: REPO_ROOT, encoding: 'utf8' as const };
  const ps = spawnSync('docker', ['compose', 'ps', '-q', 'postgres'], options);
  const container = ps.status === 0 ? ps.stdout.trim() : '';
  if (!container) return { kind: 'host' };
  const port = spawnSync('docker', ['compose', 'port', 'postgres', '5432'], options);
  const published = port.status === 0 ? port.stdout.trim().split(':').pop() : undefined;
  return published === (url.port || '5432') ? { kind: 'docker', container } : { kind: 'host' };
}

/** Command for a pg tool, inside the container or on the host (password via env, not argv). */
function pgCommand(
  tools: PgTools,
  tool: 'pg_dump' | 'pg_restore' | 'psql',
  databaseUrl: string,
  args: string[],
  connect = true,
) {
  if (!connect) {
    // Offline conversion (pg_restore to SQL): no connection options allowed.
    return tools.kind === 'docker'
      ? { cmd: 'docker', args: ['exec', '-i', tools.container, tool, ...args], env: process.env }
      : { cmd: tool, args, env: process.env };
  }
  const url = new URL(databaseUrl);
  const user = decodeURIComponent(url.username);
  if (!user) throw new Error('DATABASE_URL must include a user name');
  const db = databaseNameOf(databaseUrl);
  if (tools.kind === 'docker') {
    // Inside the container the server is local and trusts socket connections.
    const dockerArgs = ['exec', '-i', tools.container, tool, '-U', user, '-d', db, ...args];
    return { cmd: 'docker', args: dockerArgs, env: process.env };
  }
  const password = decodeURIComponent(url.password);
  url.password = '';
  return {
    cmd: tool,
    args: ['--dbname', url.toString(), ...args],
    env: password ? { ...process.env, PGPASSWORD: password } : process.env,
  };
}

/** Resolves when a child exits with an accepted code; rejects otherwise. */
function exitOf(child: ChildProcess, label: string, okCodes: number[] = [0]): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) =>
      code !== null && okCodes.includes(code)
        ? resolve()
        : reject(new Error(`${label} exited with code ${code}`)),
    );
  });
}

/**
 * Runs a command with optional stdin (an optional text prefix, then a file) and stdout-to-file.
 * Exit-code errors win over the broken-pipe errors they cause.
 */
async function run(
  cmd: string,
  args: string[],
  options: {
    stdinFrom?: string;
    stdinPrefix?: string;
    stdoutTo?: string;
    /** Discard stdout (e.g. psql echoing SELECT results from the dump). */
    quiet?: boolean;
    env?: NodeJS.ProcessEnv;
    okCodes?: number[];
  } = {},
): Promise<void> {
  const child = spawn(cmd, args, {
    stdio: [
      options.stdinFrom ? 'pipe' : 'ignore',
      options.stdoutTo ? 'pipe' : options.quiet ? 'ignore' : 'inherit',
      'inherit',
    ],
    env: options.env ?? process.env,
  });
  const transfers: Promise<void>[] = [];
  if (options.stdoutTo && child.stdout) {
    transfers.push(pipeline(child.stdout, createWriteStream(options.stdoutTo, { mode: 0o600 })));
  }
  if (options.stdinFrom && child.stdin) {
    const stdin = child.stdin;
    const source = options.stdinFrom;
    transfers.push(
      (async () => {
        if (options.stdinPrefix) stdin.write(options.stdinPrefix);
        await pipeline(createReadStream(source), stdin);
      })(),
    );
  }
  const [exit, ...piped] = await Promise.allSettled([
    exitOf(child, `${cmd} ${args[0] ?? ''}`, options.okCodes),
    ...transfers,
  ]);
  if (exit?.status === 'rejected') throw exit.reason;
  for (const result of piped) if (result.status === 'rejected') throw result.reason;
}

/** tar with metadata that doesn't travel (macOS AppleDouble files, xattrs) disabled. */
async function tar(args: string[], okCodes?: number[]): Promise<void> {
  const env = { ...process.env, COPYFILE_DISABLE: '1' };
  await run('tar', ['--no-xattrs', ...args], { env, okCodes });
}

/** Number of applied drizzle migrations (0 if the table does not exist). */
async function migrationCount(databaseUrl: string): Promise<number> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query<{ n: number }>(
      `select case when to_regclass('drizzle.__drizzle_migrations') is null then 0
        else (select count(*)::int from drizzle.__drizzle_migrations) end as n`,
    );
    return result.rows[0]?.n ?? 0;
  } finally {
    await client.end();
  }
}

/** Creates a backup and returns its folder. */
export async function backup(options: { outDir: string; includeAuth: boolean }): Promise<string> {
  const config = loadConfig();
  const previousUmask = process.umask(0o077); // everything created below is private to this user
  const finalDir = join(options.outDir, backupDirName(new Date()));
  const partialDir = `${finalDir}.partial`;
  try {
    const tools = detectPgTools(config.databaseUrl);
    await mkdir(partialDir, { recursive: true, mode: 0o700 });

    // Custom format: compressed and restorable with pg_restore.
    const dump = pgCommand(tools, 'pg_dump', config.databaseUrl, ['--format=custom', '--no-owner']);
    await run(dump.cmd, dump.args, { stdoutTo: join(partialDir, 'database.dump'), env: dump.env });

    const archives: DataFolder[] = [];
    for (const folder of DATA_FOLDERS) {
      if (folder === 'auth' && !options.includeAuth) continue;
      if (!existsSync(join(config.dataDir, folder))) continue;
      const file = join(partialDir, `${folder}.tar.gz`);
      const excludes = ['--exclude=media/tmp', '--exclude=*/.lock'];
      // GNU tar exit 1 = "a file changed while reading" (listener running): the archive is usable.
      await tar(['-czf', file, ...excludes, '-C', config.dataDir, folder], [0, 1]);
      archives.push(folder);
    }

    const manifest: BackupManifest = {
      createdAt: new Date().toISOString(),
      database: databaseNameOf(config.databaseUrl),
      migrations: await migrationCount(config.databaseUrl),
      dump: 'database.dump',
      archives,
      pgTools: tools.kind,
    };
    await writeFile(join(partialDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, {
      mode: 0o600,
    });
    await rename(partialDir, finalDir);
    return finalDir;
  } catch (error) {
    await rm(partialDir, { recursive: true, force: true });
    throw error;
  } finally {
    process.umask(previousUmask);
  }
}

/**
 * Rejects an extracted archive containing anything but plain files and folders under `folder`.
 * Links are refused outright: a planted symlink could redirect later writes outside dataDir.
 */
export async function assertSafeTree(root: string, folder: string): Promise<void> {
  const top = await readdir(root);
  if (top.length !== 1 || top[0] !== folder) {
    throw new Error(
      `Archive for "${folder}" contains unexpected top-level entries: ${top.join(', ')}`,
    );
  }
  const walk = async (dir: string): Promise<void> => {
    for (const name of await readdir(dir)) {
      const path = join(dir, name);
      const info = await lstat(path);
      if (info.isDirectory()) await walk(path);
      else if (!info.isFile() || info.nlink > 1) {
        throw new Error(
          `Archive for "${folder}" contains a link or special file: ${relative(root, path)}`,
        );
      }
    }
  };
  await walk(join(root, folder));
}

/** Extracts every archive into staging folders and validates them, before anything is replaced. */
async function stageArchives(
  dir: string,
  manifest: BackupManifest,
  config: Config,
): Promise<Map<DataFolder, string>> {
  await mkdir(config.dataDir, { recursive: true });
  const staged = new Map<DataFolder, string>();
  try {
    for (const folder of manifest.archives) {
      const staging = await mkdtemp(join(config.dataDir, `.restore-${folder}-`));
      staged.set(folder, staging);
      await tar(['-xzf', join(dir, `${folder}.tar.gz`), '-C', staging]);
      await assertSafeTree(staging, folder);
    }
    return staged;
  } catch (error) {
    for (const path of staged.values()) await rm(path, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Replaces the database atomically. The dump is first converted to a complete SQL file (checked by
 * pg_restore's exit code); only then does psql run "drop schemas + that SQL" as one transaction,
 * so a failed or truncated conversion can never commit the drop.
 */
async function replaceDatabase(
  dumpPath: string,
  databaseUrl: string,
  tools: PgTools,
): Promise<void> {
  const work = await mkdtemp(join(tmpdir(), 'wa-restore-'));
  const sqlPath = join(work, 'restore.sql');
  try {
    const toSql = pgCommand(tools, 'pg_restore', databaseUrl, ['--no-owner', '--file=-'], false);
    await run(toSql.cmd, toSql.args, { stdinFrom: dumpPath, stdoutTo: sqlPath, env: toSql.env });

    const psql = pgCommand(tools, 'psql', databaseUrl, [
      '--quiet',
      '--single-transaction',
      '--set=ON_ERROR_STOP=1',
      '--file=-',
    ]);
    const reset =
      'SET client_min_messages = warning;\nDROP SCHEMA IF EXISTS drizzle CASCADE;\nDROP SCHEMA IF EXISTS public CASCADE;\nCREATE SCHEMA public;\n';
    await run(psql.cmd, psql.args, {
      stdinPrefix: reset,
      stdinFrom: sqlPath,
      env: psql.env,
      quiet: true,
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/**
 * Restores a backup: replaces the configured database and the archived data folders.
 * Stop the listener and the web app first.
 */
export async function restore(
  dir: string,
): Promise<{ manifest: BackupManifest; warnings: string[] }> {
  const config = loadConfig();
  const manifestPath = join(dir, 'manifest.json');
  if (!existsSync(manifestPath))
    throw new Error(`No manifest.json in ${dir}: not a complete backup.`);
  const manifest = parseManifest(await readFile(manifestPath, 'utf8'));
  for (const file of [manifest.dump, ...manifest.archives.map((a) => `${a}.tar.gz`)]) {
    if (!existsSync(join(dir, file))) throw new Error(`Backup is incomplete: ${file} is missing.`);
  }

  const warnings: string[] = [];
  const current = await migrationCount(config.databaseUrl).catch(() => 0);
  if (current > manifest.migrations) {
    warnings.push(
      `Backup is from an older schema (${manifest.migrations} migrations, database had ${current}). Run "pnpm db:migrate" now.`,
    );
  }

  // Validate archives before the database is touched, so a bad backup changes nothing.
  const staged = await stageArchives(dir, manifest, config);
  const tools = detectPgTools(config.databaseUrl);
  try {
    await replaceDatabase(join(dir, manifest.dump), config.databaseUrl, tools);
  } catch (error) {
    for (const path of staged.values()) await rm(path, { recursive: true, force: true });
    const hint =
      manifest.pgTools === 'docker' && tools.kind === 'host'
        ? ' (the dump was made with the container tools: start the compose Postgres, or use a pg_restore at least as new as that server)'
        : '';
    throw new Error(
      `Database restore failed, nothing was changed${hint}: ${(error as Error).message}`,
    );
  }

  // Swap data folders: replace, don't merge (stale files must not survive a restore).
  for (const [folder, staging] of staged) {
    const target = join(config.dataDir, folder);
    const old = `${target}.old-${Date.now()}`;
    if (existsSync(target)) await rename(target, old);
    await rename(join(staging, folder), target);
    await rm(staging, { recursive: true, force: true });
    await rm(old, { recursive: true, force: true });
  }
  return { manifest, warnings };
}
