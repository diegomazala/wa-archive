# wa-archive — Technical Plan (local prototype)

## Goal

Passively capture WhatsApp messages (1:1 **and groups**), contacts, group membership and media from up to 3 personal phones into a local Postgres database, and browse them in a clean, Google‑style (Material) web UI.

This is a local prototype to validate the approach before using it for a small business. Later it moves to GCP; the design must make that a swap of adapters, not a rewrite.

## Hard constraints (non‑negotiable)

1. **Listen‑only.** The system must never send anything to WhatsApp: no messages, reactions, read receipts, presence/typing, or media re‑upload requests. This is to minimise the ban risk of using an unofficial client.
2. **Local only.** Everything runs on the developer's machine. The web app binds to `127.0.0.1`, and there is no auth in v1.
3. **No past history.** Only events from pairing onwards are archived. Baileys' initial history sync stays on (it carries LID↔phone mappings; disabling it destabilises sessions), but `messaging-history.set` is never stored.
4. **Raw first.** Every inbound event is persisted raw before it is processed, so the normalised tables can always be rebuilt by replaying.
5. **Privacy filter.** Per chat, a `tracked` flag decides whether messages are stored. Untracked chats store metadata only (name, type), never message content.

## Stack

Pick the latest stable versions at scaffold time and pin exact versions.

| Concern | Choice | Why |
|---|---|---|
| Runtime | Node.js 24 LTS | Current LTS |
| Language | TypeScript, `strict: true`, no `any` | Type safety end to end |
| Monorepo | pnpm workspaces | Simple, fast, no extra build orchestrator |
| WhatsApp | Baileys (`WhiskeySockets/Baileys`, latest stable) | Multi‑device WebSocket protocol, no browser |
| DB | PostgreSQL 18 via Docker Compose | Relational data, JSONB for raw payloads, built‑in full‑text search |
| ORM / migrations | Drizzle ORM + drizzle‑kit | Typed SQL‑first schema, light |
| Validation | Zod | Validate env/config and API inputs |
| Logging | pino | Already used by Baileys; structured JSON |
| Web | Next.js (latest stable, App Router, Server Components) | One app for UI and read API |
| UI kit | MUI (Material UI, latest major) + MUI X DataGrid (community) | Closest to Google's Material look |
| Data fetching (client) | TanStack Query | Polling/refetch for near real‑time updates |
| Lint/format | Biome | One tool instead of ESLint + Prettier |
| Tests | Vitest | Fast, TS‑native |
| QR in terminal | `qrcode-terminal` | Pairing via CLI |

## Repository layout

```
wa-archive/
  apps/
    listener/          # Node process: Baileys sockets → raw events → normalised tables
    web/               # Next.js UI (read-only)
  packages/
    db/                # Drizzle schema, migrations, DB client, repositories
    core/              # Domain types + pure normalisers (no I/O)
  data/                # gitignored: auth state per account, media files
  docker-compose.yml   # postgres only
  biome.json
  pnpm-workspace.yaml
  .env.example
```

Dependency direction: `apps/* → packages/db → packages/core`. `core` imports nothing from the project.

## Architecture

```
[Phone A] [Phone B] [Phone C]
     │ linked device (one Baileys socket per account)
     ▼
apps/listener
  WhatsAppSource (port)  ← BaileysSource (adapter, read-only wrapper)
        │ events
        ▼
  IngestService
    1. RawEventStore.append()          → raw_events
    2. normalise (packages/core, pure)
    3. TrackingPolicy.shouldStore()
    4. Repositories.upsert*()          → contacts, chats, chat_members, messages
    5. MediaService.capture()          → MediaStorage (LocalMediaStorage now, GcsMediaStorage later)
     ▼
PostgreSQL ◄── apps/web (Server Components + route handlers, read-only)
```

### SOLID in practice

- **S:** each class or module does one thing: socket adapter, raw store, normaliser, repository, media storage, ingest orchestration.
- **O/L:** `MediaStorage`, `RawEventStore` and `WhatsAppSource` are interfaces. Adding GCS or Pub/Sub later means a new adapter, with no changes to the services.
- **I:** small interfaces. For example `MediaStorage` has only `put(key, stream, mime)`, `get(key)` and `exists(key)`.
- **D:** the services depend on interfaces. Wiring happens in one composition root (`apps/listener/src/main.ts`).

### DRY / KISS

- Domain types live once in `packages/core`. DB row types are inferred from the Drizzle schema, and API response types are inferred from the repository return types.
- No message bus, no microservices, no GraphQL. One listener process, one web app, one DB.
- Polling (TanStack Query, every 5s) instead of websockets/SSE in v1.

## Data model (Drizzle)

All tables are scoped by `account_id`, because the same group can appear under several phones. Cross‑account dedupe is out of scope for v1.

- **accounts**: `id` (text slug, e.g. `diego`), `label`, `me_jid`, `me_lid` (nullable), `status` (`pairing|connected|disconnected|logged_out`), `last_seen_at`, `created_at`
- **raw_events**: `id` (bigserial), `account_id`, `event_type`, `payload` (jsonb), `received_at`, `processed_at` (nullable), `error` (nullable text)
- **contacts**: PK (`account_id`, `jid`); `lid` (nullable), `phone` (nullable), `name`, `push_name`, `updated_at`
- **chats**: PK (`account_id`, `jid`); `type` (`direct|group`), `name` (group subject or contact name), `tracked` (bool), `last_message_at`, `updated_at`
- **chat_members**: PK (`account_id`, `chat_jid`, `member_jid`); `role` (`member|admin|superadmin`), `joined_at`, `left_at` (nullable)
- **messages**: PK (`account_id`, `chat_jid`, `message_id`); `sender_jid`, `from_me`, `sent_at`, `type` (`text|image|video|audio|document|sticker|location|contact|reaction|system|unknown`), `text` (nullable), `quoted_message_id` (nullable), `media_key` (nullable, FK to media), `edited_at`, `deleted_at`, `search` (generated `tsvector` over `text`, GIN index)
- **media**: `key` (text PK = `sha256`), `account_id`, `mime`, `size_bytes`, `storage_path`, `status` (`stored|failed|expired`), `created_at`

Indexes: `messages(account_id, chat_jid, sent_at desc)`, `chats(account_id, last_message_at desc)`, GIN on `messages.search`.

**JID/LID gotcha:** WhatsApp increasingly identifies users by LID (`…@lid`) instead of phone‑number JIDs (`…@s.whatsapp.net`). Never assume a JID contains a phone number. Store both when Baileys exposes the mapping, and resolve display names through `contacts`.

## apps/listener

### Baileys configuration (listen‑only)

- `markOnlineOnConnect: false`
- `syncFullHistory: false`; keep Baileys' default `shouldSyncHistoryMessage` (FULL off). Do **not** return false for all types: Baileys warns this breaks LID mappings.
- `fireInitQueries`: keep the default unless it proves noisy. Don't add extra queries.
- Use a pino logger at `warn` level for Baileys internals.

### Read‑only wrapper

`BaileysSource` wraps the socket and exposes only:
- `on(event, handler)` for the subscribed events below
- `downloadMedia(message)`, which wraps `downloadMediaMessage` **without** a `reuploadRequest`. If the media has expired, mark it `expired` and move on.
- `close()`

The raw socket is never exported. Add a Vitest test that fails if any source file under `apps/` or `packages/` references `sendMessage`, `readMessages`, `sendPresenceUpdate`, `updateMediaMessage`, `sendReceipt` or `chatModify`.

### Events to subscribe

| Event | Handling |
|---|---|
| `connection.update` | Render the QR in the terminal when present. Update `accounts.status`. Reconnect logic below. |
| `creds.update` | Persist auth state |
| `messages.upsert` | Insert messages (types `notify` and `append`) |
| `messages.update` | Edits → `edited_at` + new text. Revokes → `deleted_at` (keep the original text). |
| `messages.delete` | `deleted_at` |
| `chats.upsert` / `chats.update` | Upsert chat metadata |
| `contacts.upsert` / `contacts.update` | Upsert contacts |
| `groups.upsert` / `groups.update` | Upsert group chats (subject) |
| `group-participants.update` | add → insert/reactivate member; remove → set `left_at`; promote/demote → role |
| `messaging-history.set` | Ignore (no past history) |

### Auth state

- v1: `useMultiFileAuthState('data/auth/<accountId>')`. Acceptable for local use.
- Hide it behind an `AuthStateStore` interface so a Postgres‑ or GCS‑backed version can replace it later.

### Connection lifecycle

- If the disconnect reason is `loggedOut`: set `status=logged_out`, stop that account and log loudly. Do not auto re‑pair.
- Any other close: reconnect with exponential backoff and jitter (1s → max 5 min). Reset the backoff after a stable connection lasting 60s.
- Run exactly one socket per account. Use a lock file in `data/auth/<accountId>/.lock` to stop a second process starting for the same account.

### Ingest rules

1. `raw_events` insert happens first, in its own transaction.
2. Normalise and upsert in a second transaction, then set `processed_at`. On failure, set `error` and continue. Never crash the socket on a bad event.
3. Tracking policy: `CAPTURE_MODE=all|allowlist` (env). In `allowlist` mode, new chats default to `tracked=false`, and messages for untracked chats are dropped after the raw insert. **Also purge** the raw payload of dropped messages, keeping only `event_type` and timestamps, so personal content isn't retained.
4. Media: download right after the message is inserted, hash with sha256, store via `MediaStorage` at `data/media/<sha256[0..1]>/<sha256>`, and dedupe by hash.

### CLI (`apps/listener`)

- `pnpm listener pair <accountId> --label "Diego"` creates the account and shows the QR. Pairing‑code mode is an alternative: `--phone 447…` uses `requestPairingCode`.
- `pnpm listener start` runs sockets for all accounts not marked `logged_out`.
- `pnpm listener replay [--account x] [--since ISO]` re‑normalises from `raw_events`, and must be idempotent.
- `pnpm listener unpair <accountId>` closes the socket and deletes the auth state. It does not log out from the phone.

### Health

Log a heartbeat per account every 60s. Expose `GET 127.0.0.1:4100/health`, which returns JSON with each account's status and last event time.

## apps/web (Google‑style, read‑only)

### Look and feel

- MUI theme close to Material 3 / Google Workspace: white surfaces, light grey app background, Google‑blue primary (`#1a73e8`), rounded corners (12–16px on cards, pill‑shaped search), Roboto (or Inter), generous whitespace, subtle elevation.
- Light theme only in v1. Responsive: the drawer collapses on narrow screens.

### Layout (Gmail‑like)

- **Top app bar:** product name on the left, a large pill‑shaped **search** box in the centre, and an account switcher (All / Diego / …) on the right.
- **Left nav drawer:** Chats, Groups, Contacts, Settings.
- **Main area:** list–detail on desktop (chat list on the left, conversation on the right).

### Pages

1. **Chats** (`/chats`): list with avatar initial, name, last message snippet and relative time. Filter chips: All · Groups · Direct · Tracked. Clicking opens `/chats/[accountId]/[chatJid]`.
2. **Conversation:** read‑only timeline with date separators, sender name and colour in groups, quoted replies, image thumbnails (click for full size), audio/video players, document download, and "edited"/"deleted" badges. Infinite scroll upwards (cursor pagination on `sent_at`).
3. **Groups** (`/groups`): DataGrid with subject, member count, last activity. Detail drawer shows members with roles and joined/left dates.
4. **Contacts** (`/contacts`): DataGrid with name, phone (if known), chats in common, last message. Search and sort.
5. **Search** (`/search?q=`): Postgres full‑text results with the term highlighted and a link to the message in context.
6. **Settings** (`/settings`): accounts with status chips (connected/disconnected/logged out) and last seen, plus a per‑chat **tracked** toggle. This is the only write in the UI, and it goes to the DB only, never to WhatsApp.

### Data access

- Server Components call repository functions from `packages/db` directly.
- Route handlers exist only where the client needs them: polling endpoints, media streaming (`/api/media/[key]`), and the `tracked` toggle.
- The media route validates `key` as a sha256 hex string and resolves through `MediaStorage`. Never take a raw path from the client.
- Validate all route inputs with Zod.

## Engineering rules for Claude Code

- TypeScript strict and no `any`. Prefer `unknown` plus Zod at the boundaries.
- Small, single‑purpose functions and modules. Normalisers in `packages/core` are pure and fully unit‑tested.
- Every exported function, type and interface gets a JSDoc comment explaining purpose and intent. Inline comments only for a non‑obvious *why*.
- Error handling: never swallow errors silently. Log with context (`accountId`, `eventType`, `messageId`). A bad event must not crash the listener.
- Config through env, validated by Zod at startup (`DATABASE_URL`, `CAPTURE_MODE`, `DATA_DIR`, `LOG_LEVEL`). Provide `.env.example`.
- `.gitignore` must include `data/`, `.env*` (except `.env.example`), and any captured fixtures that contain real messages.
- Test fixtures: hand‑written or anonymised Baileys payloads only. Never commit real message content.
- Use conventional commits and keep each phase in its own PR‑sized commits.

## Phases and acceptance criteria

1. **Scaffold:** monorepo, Biome, Vitest, Docker Compose Postgres, Drizzle schema plus first migration. ✅ `pnpm i && docker compose up -d && pnpm db:migrate` works, and `pnpm test` passes.
2. **Pair and raw capture (1 account):** pair CLI, socket with listen‑only config, `raw_events` populated. ✅ Messages sent to and from the paired phone appear in `raw_events` within seconds, and the phone shows a linked device.
3. **Normalise:** core normalisers, repositories, ingest service, and the read‑only guard test. ✅ 1:1 and group text messages, edits, deletes, contacts and group participants appear in the normalised tables, and `replay` rebuilds them identically.
4. **Media:** download, hash, store, dedupe. ✅ Images, voice notes and documents are retrievable from disk via `media`, and expired media is marked, not retried.
5. **Multi‑account and resilience:** 3 accounts at once, lock file, backoff, `logged_out` handling, health endpoint, tracking policy with purge. ✅ Killing the network reconnects automatically, and unlinking the device from the phone sets `logged_out`.
6. **Web UI:** layout, Chats, Conversation, Groups, Contacts, Search, Settings. ✅ Everything captured is browsable, search finds messages, and toggling `tracked` takes effect for new messages.
7. **Ops scripts:** `pnpm backup` (pg_dump plus a tar of `data/media`) and a README (setup, pairing, risks). ✅ Restoring from a backup to a fresh DB works.

## Out of scope (v1)

Sending anything; past history import; auth; cloud deployment; cross‑account dedupe; AI features; mobile app.

## Path to production (later, not now)

Swap adapters, not services: `GcsMediaStorage`, a Postgres‑backed `AuthStateStore`, Cloud SQL, the listener on a small always‑on VM (one persistent socket per number), the web app on Cloud Run with Google sign‑in (Auth.js), and `CAPTURE_MODE=allowlist` by default.
