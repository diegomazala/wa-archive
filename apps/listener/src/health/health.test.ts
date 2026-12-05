import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { buildHealthReport, startHealthServer } from './healthServer.ts';
import { StatusRegistry } from './statusRegistry.ts';

describe('StatusRegistry', () => {
  it('tracks state, connection time and event counters', () => {
    const registry = new StatusRegistry(() => new Date('2026-12-05T10:00:00Z'));
    registry.setState('a', 'connected');
    registry.recordEvent('a', 'stored');
    registry.recordEvent('a', 'failed');
    registry.setState('b', 'disconnected');
    expect(registry.snapshot()).toEqual([
      {
        accountId: 'a',
        state: 'connected',
        connectedSince: '2026-12-05T10:00:00.000Z',
        lastEventAt: '2026-12-05T10:00:00.000Z',
        eventsTotal: 2,
        eventsFailed: 1,
      },
      {
        accountId: 'b',
        state: 'disconnected',
        connectedSince: null,
        lastEventAt: null,
        eventsTotal: 0,
        eventsFailed: 0,
      },
    ]);
  });
});

describe('health endpoint', () => {
  it('is ok only when every account is connected', () => {
    const connected = {
      accountId: 'a',
      state: 'connected' as const,
      connectedSince: null,
      lastEventAt: null,
      eventsTotal: 0,
      eventsFailed: 0,
    };
    expect(buildHealthReport([connected], 0, 1).status).toBe('ok');
    expect(
      buildHealthReport([connected, { ...connected, state: 'disconnected' }], 0, 1).status,
    ).toBe('degraded');
    expect(buildHealthReport([], 0, 1).status).toBe('degraded');
  });

  it('serves JSON on 127.0.0.1 with 200/503 and 404 elsewhere', async () => {
    const registry = new StatusRegistry();
    registry.setState('a', 'connected');
    const { server, close } = await startHealthServer(0, registry, () => 3);
    const { port, address } = server.address() as AddressInfo;
    try {
      expect(address).toBe('127.0.0.1');
      const ok = await fetch(`http://127.0.0.1:${port}/health`);
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({ status: 'ok', mediaPending: 3 });

      registry.setState('a', 'disconnected');
      expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(503);
      expect((await fetch(`http://127.0.0.1:${port}/other`)).status).toBe(404);
    } finally {
      await close();
    }
  });
});
