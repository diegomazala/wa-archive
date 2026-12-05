# wa-archive: notes for Claude Code

Read `docs/PLAN.md` (the spec) and `README.md` before changing anything.

## Hard rules

- **Listen-only.** Never call any WhatsApp write API (send, receipts, presence, media re-upload, chat modify, logout). `tests/readOnly.test.ts` enforces this, so don't weaken it.
- **Raw first.** `IngestService.ingest` appends to `raw_events` before processing. Normalised tables must stay rebuildable with `pnpm listener replay`.
- **Idempotent writes.** Every `ArchiveWriter` statement must be safe to apply twice.
- Never commit `data/`, `.env`, or real message content. Test fixtures are hand-written.

## Architecture

- `packages/core`: pure (no I/O, no deps). Domain types, normalisers, tracking policy, storage ports.
- `packages/db`: Drizzle schema plus Postgres implementations of the ports. Schema change → `pnpm db:generate`, then commit the SQL.
- `packages/storage`: content-addressed media storage (local disk).
- `apps/listener`: Baileys adapter (`whatsapp/`), ingest, media capture, health, reconnect loop, CLI. Wiring lives only in `context.ts`.
- `apps/web`: Next.js App Router + MUI. Server pages read via `PgArchiveQueries` (`lib/server/archive.ts`). Client components may import **types only** from `@wa-archive/db`; runtime values must come from `@wa-archive/core` (pure), or the DB driver ends up in the browser bundle.
- Dependency direction: apps → db → core. Services depend on interfaces from `core/ports.ts` or `whatsapp/source.ts`.

## Conventions

- TypeScript strict, no `any`. Use `unknown` plus guards or Zod at the boundaries.
- JSDoc on every exported symbol (purpose and intent). Inline comments only for a non-obvious _why_.
- Biome for lint and format (`pnpm lint`, `pnpm format`). Vitest for tests. Normalisers need unit tests.
- Before finishing: `pnpm lint && pnpm typecheck && TEST_DATABASE_URL=… pnpm test`.
- Conventional commits.

## Status

All plan phases are implemented. Backup/restore lives in `apps/listener/src/scripts/backup.ts` (CLI entry: `backupCli.ts`).
