import type { Account, AccountStatus, AccountStore } from '@wa-archive/core';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { AccountRunner } from './accountRunner.ts';
import type { IngestService } from './ingest/ingestService.ts';
import type {
  CloseReason,
  SessionHandlers,
  WhatsAppSession,
  WhatsAppSource,
} from './whatsapp/source.ts';

/** Fake source: each connect() plays the next scripted session (open, events, then close). */
class ScriptedSource implements WhatsAppSource {
  connects = 0;
  constructor(private readonly script: { open: boolean; close: CloseReason }[]) {}
  async connect(_id: string, handlers: SessionHandlers): Promise<WhatsAppSession> {
    const step = this.script[this.connects++] ?? { open: true, close: 'logged_out' };
    queueMicrotask(async () => {
      if (step.open) {
        handlers.onConnection({ kind: 'open', meJid: 'me@s.whatsapp.net', meLid: null });
        await handlers.onEvent('contacts.upsert', [{ id: 'x@s.whatsapp.net' }]);
      }
      handlers.onConnection({ kind: 'close', reason: step.close, statusCode: null, message: null });
    });
    return { close: async () => undefined };
  }
}

class MemoryAccounts implements AccountStore {
  statuses: AccountStatus[] = [];
  async upsert() {}
  async get(): Promise<Account | null> {
    return null;
  }
  async listActive() {
    return [];
  }
  async setStatus(_id: string, status: AccountStatus) {
    this.statuses.push(status);
  }
  async touch() {}
}

function setup(script: { open: boolean; close: CloseReason }[]) {
  const source = new ScriptedSource(script);
  const accounts = new MemoryAccounts();
  const ingested: unknown[] = [];
  const sleeps: number[] = [];
  const ingest = {
    ingest: async (_a: string, _t: string, p: unknown) => {
      ingested.push(p);
      return { outcome: 'stored', stored: [] };
    },
  } as unknown as IngestService;
  const runner = new AccountRunner({
    source,
    accounts,
    ingest,
    logger: pino({ level: 'silent' }),
    sleep: async (ms) => void sleeps.push(ms),
  });
  return { runner, source, accounts, ingested, sleeps };
}

describe('AccountRunner', () => {
  it('reconnects with backoff on transient errors and stops on logout', async () => {
    const { runner, source, accounts, ingested, sleeps } = setup([
      { open: true, close: 'transient' },
      { open: false, close: 'restart_required' },
      { open: true, close: 'logged_out' },
    ]);
    const result = await runner.run('acc', new AbortController().signal);

    expect(result).toBe('logged_out');
    expect(source.connects).toBe(3);
    expect(sleeps).toHaveLength(1); // restart_required reconnects immediately
    expect(ingested).toHaveLength(2);
    expect(accounts.statuses.at(-1)).toBe('logged_out');
    expect(accounts.statuses).toContain('connected');
  });

  it('stops when the session is replaced', async () => {
    const { runner, accounts } = setup([{ open: true, close: 'replaced' }]);
    expect(await runner.run('acc', new AbortController().signal)).toBe('replaced');
    expect(accounts.statuses.at(-1)).toBe('disconnected');
  });

  it('returns immediately when already aborted', async () => {
    const { runner, source } = setup([]);
    const controller = new AbortController();
    controller.abort();
    expect(await runner.run('acc', controller.signal)).toBe('stopped');
    expect(source.connects).toBe(0);
  });
});
