# wa-archive

Passive, **listen-only** archive of WhatsApp chats (1:1 and groups) into Postgres, for a small business that runs its customer and staff communication on WhatsApp.

It links to a phone as a **linked device** (like WhatsApp Web) using [Baileys](https://github.com/WhiskeySockets/Baileys), and stores messages, contacts, groups and group membership as they arrive. The phone keeps working normally.

> ⚠️ Baileys is an unofficial client, and using it is against WhatsApp's terms. The number can be banned. This project keeps the risk low by **never sending anything**: no messages, no read receipts, no presence, no media re-upload requests. The risk is still not zero. Turn on WhatsApp's own chat backup on every phone you link. Details are in [Risks](#risks).

Status: all phases of [docs/PLAN.md](docs/PLAN.md) are done: listener, media capture, health endpoint, web UI, and backup/restore.

## Requirements

- Node.js 24 LTS (22 works), pnpm 10
- Docker (for Postgres), or any local Postgres 16+

## Setup

```bash
pnpm install
cp .env.example .env          # CAPTURE_MODE=all is handy for a first test
docker compose up -d          # Postgres 18 on 127.0.0.1:5432
pnpm db:migrate
```

## Pair a phone

```bash
pnpm listener pair diego --label "Diego"
```

Scan the QR code in the terminal with WhatsApp → **Settings → Linked devices → Link a device**. To use a pairing code instead of a QR, add `--phone 447700900123` (international format, no `+`).

Repeat with another account id (`christiane`, `luiza`, …) for each phone.

## Run

```bash
pnpm listener start                 # all paired accounts
pnpm listener start --account diego # just one
```

Ctrl+C stops it cleanly. The listener reconnects by itself after network drops, with exponential backoff (1 s up to 5 min). If you unlink the device on the phone, the account is marked `logged_out` and is not retried.

## Media

Images, video, voice notes, documents and stickers from tracked chats are downloaded in the background into `data/media/<ab>/<sha256>`. Identical files are stored once.

- `MEDIA_MAX_MB` (default 64) skips larger files. The limit is checked against the declared size and enforced on the bytes actually received.
- Every message with media has a `media_status`: `pending` → `stored`, `failed`, `expired` (gone from WhatsApp's servers) or `skipped`.
- Anything left `pending` (full queue, shutdown, crash, or messages rebuilt by `replay`) is picked up again from `raw_events` at start and every 5 minutes.
- Expired media is never re-requested from the sender's phone, because that would mean sending something to WhatsApp.

## Health

While `start` runs, `curl -f http://127.0.0.1:4100/health` returns JSON with each account's state, last event time and event counts, plus the media queue size. It returns HTTP 200 when every account is connected and 503 otherwise. Set `HEALTH_PORT=0` to disable it.

## Web UI

```bash
pnpm web            # dev server on http://127.0.0.1:3000
pnpm web:build && pnpm --filter @wa-archive/web start   # production build
```

It's a Gmail-style, read-only UI built with Next.js and Material UI:

- **Chats:** chat list with filters (All, Direct, Groups, Tracked) and the conversation next to it. Conversations show quotes, reactions, media, edits and deletions (deleted text is kept and marked). The page refreshes every 5 seconds.
- **Groups:** a table of groups, plus members with their roles and join/leave dates.
- **Contacts:** a sortable, filterable table of everyone seen.
- **Search:** full-text search with highlighted matches. Clicking a result jumps to the message.
- **Settings:** account status and a per-chat **tracked** switch. This is the only write the UI makes, and it goes to the local database only, never to WhatsApp.

The account switcher in the top bar filters every page. The server binds to 127.0.0.1 and has no login, so don't expose it on a network as it is.

To try the UI without pairing a phone, run `pnpm demo:seed`. It creates a clearly fictional `demo` account.

## Backup and restore

```bash
pnpm backup                              # → backups/<timestamp>/ (database.dump, media/spool tarballs, manifest.json)
pnpm backup --include-auth               # also WhatsApp session keys (store securely!)
pnpm restore backups/<timestamp> --yes   # replaces the database and the archived data folders
```

- Backups are private to your user (0700/0600). A folder appears under its final name only when complete.
- Restore checks the manifest and the archives first. It refuses archives containing links or files outside their folder, then replaces the database in a **single transaction**. If anything fails, nothing is changed. Data folders are swapped in only after the database restore succeeds.
- When the docker compose Postgres is running and `DATABASE_URL` points at it, `pg_dump`/`pg_restore` run inside the container, so their version matches the server. Otherwise the host's tools are used.
- If you restore a backup from an older schema, run `pnpm db:migrate` afterwards (the restore warns you).
- Stop the listener and the web app before restoring. `backups/` is gitignored.

Auth state is excluded by default because it lets whoever holds it read the account. Without it, re-link each phone with `pair` after a restore.

## Other commands

| Command                                             | What it does                                              |
| --------------------------------------------------- | --------------------------------------------------------- |
| `pnpm listener accounts`                            | Paired accounts, status, number, last seen                |
| `pnpm listener chats <id>`                          | Chats with tracked flag, message count and last activity  |
| `pnpm listener track <id> <chatJid> [--off]`        | Turn content capture on or off for one chat               |
| `pnpm listener replay [--account id] [--since ISO]` | Rebuild the archive tables from `raw_events` (idempotent) |
| `pnpm listener unpair <id>`                         | Delete local credentials (archived data is kept)          |

## Privacy: capture modes

- `CAPTURE_MODE=all`: every chat's messages are stored. Use this for the family test.
- `CAPTURE_MODE=allowlist` (the default if unset): new chats are **untracked**, so only their name and type are stored. Messages from untracked chats are dropped, and their raw payload is purged. Turn chats on with `track`. Use this on a phone that also carries personal chats.

Changing a chat's tracked flag only affects messages received after the change. Statuses (stories), broadcast lists and channels are never archived.

## How it works

```
phone ──linked device──► BaileysSource (read-only) ──► IngestService
                                                         1. raw_events  (append first, always)
                                                         2. normalise   (pure, packages/core)
                                                         3. tracking policy
                                                         4. contacts / chats / chat_members / messages
```

- `packages/core`: domain types, JID helpers, pure normalisers, tracking policy and the storage **ports** (interfaces). It has no dependencies.
- `packages/db`: Drizzle schema, migrations, and Postgres implementations of the ports.
- `apps/listener`: Baileys adapter, ingest orchestration, reconnect loop and CLI. `context.ts` is the only place that wires concrete classes together.

Design choices worth knowing:

- **Raw first, replayable.** Every event is stored in `raw_events` before it's processed. A processing error is recorded on the row and never stops the socket. After fixing a normaliser bug, run `replay`.
- **Idempotent writes.** Re-delivered messages don't overwrite edits or deletions, an older edit never overwrites a newer one, and a deletion keeps the original text.
- **Phone number vs LID.** WhatsApp increasingly identifies people by a LID (`…@lid`), an opaque ID that is **not** a phone number. When an event carries both forms, the phone-number form is used as the key. When it only carries a LID, the LID is stored, and names are resolved through `contacts.lid`.
- **History.** Baileys' initial sync stays enabled because it carries the LID↔phone mappings, and disabling it destabilises sessions. Its content isn't stored, so only messages received after pairing are archived.

## Development

```bash
pnpm lint          # Biome
pnpm typecheck     # tsc (strict) in every package
pnpm test          # Vitest; DB integration tests run when TEST_DATABASE_URL is set
TEST_DATABASE_URL=postgres://wa:wa@127.0.0.1:5432/wa_archive_test pnpm test
```

Create the test database once with `docker compose exec postgres createdb -U wa wa_archive_test`. Integration tests truncate its tables.

`tests/readOnly.test.ts` fails if any source file calls a WhatsApp write API (`sendMessage`, `readMessages`, `sendPresenceUpdate`, `logout`, …). Keep it green.

After changing `packages/db/src/schema.ts`, run `pnpm db:generate` and commit the new SQL file in `packages/db/drizzle/`.

## Risks

- **Ban risk:** low for a passive listener on an established number, but not zero. Keep WhatsApp's own backup on (Google Drive or iCloud).
- **Protocol changes:** WhatsApp changes its protocol from time to time, which breaks Baileys until it's updated. Keep `baileys` up to date.
- **Phone offline for about 14 days:** WhatsApp drops the linked device and the account goes `logged_out`. Run `pair` again.
- **Personal data:** the archive holds other people's messages (UK GDPR). Postgres is bound to localhost, and `data/` (auth state) is gitignored. Treat both as secrets.

## Known limitations (v1)

- The same person can end up with two contact rows: one keyed by phone number and one by LID, when an event only carried the LID.
- A message edited before its original arrives keeps the original text. This is rare.
