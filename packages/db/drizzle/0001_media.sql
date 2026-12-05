ALTER TABLE "media" DROP CONSTRAINT "media_account_id_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "media" ALTER COLUMN "account_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "media_status" text;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "raw_events_message_id_idx" ON "raw_events" USING btree (("payload"->'message'->'key'->>'id')) WHERE "raw_events"."event_type" = 'messages.upsert';--> statement-breakpoint
-- Backfill: messages archived before this migration that carry media become pending, so the
-- listener's startup sweep tries to download them (old links will simply be marked expired).
UPDATE "messages" SET "media_status" = 'pending' WHERE "media_status" IS NULL AND "type" IN ('image', 'video', 'audio', 'document', 'sticker');
