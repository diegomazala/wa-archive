/**
 * Listener CLI. Usage: `pnpm listener <command> [...args]` from the repo root.
 * Argument parsing uses node:util parseArgs to avoid a CLI framework dependency.
 */

import { parseArgs } from 'node:util';
import {
  accountsCommand,
  chatsCommand,
  trackCommand,
  unpairCommand,
} from './commands/accountAdmin.ts';
import { pairCommand } from './commands/pair.ts';
import { replayCommand } from './commands/replay.ts';
import { startCommand } from './commands/start.ts';
import { type AppContext, createContext } from './context.ts';

const USAGE = `wa-archive listener (listen-only)

Usage: pnpm listener <command> [options]

  pair <accountId> [--label "Name"] [--phone 447700900123]   Link a phone (QR, or pairing code with --phone)
  start [--account <id>]                                      Run listeners for paired accounts
  accounts                                                    List accounts and status
  chats <accountId>                                           List chats and tracked flags
  track <accountId> <chatJid> [--off]                         Turn content capture on/off for a chat
  replay [--account <id>] [--since 2026-12-01T00:00:00Z]      Rebuild archive tables from raw events
  unpair <accountId>                                          Delete local credentials (data is kept)
`;

/** Parses argv and dispatches to a command. Returns the process exit code. */
async function main(argv: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      label: { type: 'string' },
      phone: { type: 'string' },
      account: { type: 'string' },
      since: { type: 'string' },
      off: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command, ...args] = positionals;
  if (!command || values.help || command === 'help') {
    console.log(USAGE);
    return command || values.help ? 0 : 1;
  }

  const ctx = createContext();
  try {
    return await dispatch(ctx, command, args, values);
  } finally {
    await ctx.close();
  }
}

async function dispatch(
  ctx: AppContext,
  command: string,
  args: string[],
  values: { label?: string; phone?: string; account?: string; since?: string; off?: boolean },
): Promise<number> {
  const required = (index: number, name: string): string => {
    const value = args[index];
    if (!value) throw new UsageError(`Missing <${name}>.`);
    return value;
  };

  switch (command) {
    case 'pair': {
      const accountId = required(0, 'accountId');
      return pairCommand(ctx, accountId, { label: values.label ?? accountId, phone: values.phone });
    }
    case 'start':
      return startCommand(ctx, values.account);
    case 'accounts':
      return accountsCommand(ctx);
    case 'chats':
      return chatsCommand(ctx, required(0, 'accountId'));
    case 'track':
      return trackCommand(ctx, required(0, 'accountId'), required(1, 'chatJid'), !values.off);
    case 'replay': {
      const since = values.since ? new Date(values.since) : undefined;
      if (since && Number.isNaN(since.getTime()))
        throw new UsageError(`Invalid --since: ${values.since}`);
      return replayCommand(ctx, { accountId: values.account, since });
    }
    case 'unpair':
      return unpairCommand(ctx, required(0, 'accountId'));
    default:
      throw new UsageError(`Unknown command "${command}".`);
  }
}

/** Error caused by bad CLI input: printed with usage, no stack trace. */
class UsageError extends Error {}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    if (error instanceof UsageError) console.error(`${error.message}\n\n${USAGE}`);
    else console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
