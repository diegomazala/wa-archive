CREATE TABLE "accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"me_jid" text,
	"me_lid" text,
	"status" text DEFAULT 'pairing' NOT NULL,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_members" (
	"account_id" text NOT NULL,
	"chat_jid" text NOT NULL,
	"member_jid" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"joined_at" timestamp with time zone,
	"left_at" timestamp with time zone,
	CONSTRAINT "chat_members_account_id_chat_jid_member_jid_pk" PRIMARY KEY("account_id","chat_jid","member_jid")
);
--> statement-breakpoint
CREATE TABLE "chat_tracking" (
	"account_id" text NOT NULL,
	"chat_jid" text NOT NULL,
	"tracked" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_tracking_account_id_chat_jid_pk" PRIMARY KEY("account_id","chat_jid")
);
--> statement-breakpoint
CREATE TABLE "chats" (
	"account_id" text NOT NULL,
	"jid" text NOT NULL,
	"type" text NOT NULL,
	"name" text,
	"last_message_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chats_account_id_jid_pk" PRIMARY KEY("account_id","jid")
);
--> statement-breakpoint
CREATE TABLE "contacts" (
	"account_id" text NOT NULL,
	"jid" text NOT NULL,
	"lid" text,
	"phone_jid" text,
	"name" text,
	"push_name" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contacts_account_id_jid_pk" PRIMARY KEY("account_id","jid")
);
--> statement-breakpoint
CREATE TABLE "media" (
	"key" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"mime" text,
	"size_bytes" bigint,
	"storage_path" text,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"account_id" text NOT NULL,
	"chat_jid" text NOT NULL,
	"message_id" text NOT NULL,
	"sender_jid" text,
	"from_me" boolean NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"type" text NOT NULL,
	"text" text,
	"quoted_message_id" text,
	"media_mime" text,
	"media_file_name" text,
	"media_size_bytes" bigint,
	"media_key" text,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"search" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', coalesce("messages"."text", ''))) STORED,
	CONSTRAINT "messages_account_id_chat_jid_message_id_pk" PRIMARY KEY("account_id","chat_jid","message_id")
);
--> statement-breakpoint
CREATE TABLE "raw_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_tracking" ADD CONSTRAINT "chat_tracking_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_media_key_media_key_fk" FOREIGN KEY ("media_key") REFERENCES "public"."media"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw_events" ADD CONSTRAINT "raw_events_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chats_account_last_message_idx" ON "chats" USING btree ("account_id","last_message_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "contacts_lid_idx" ON "contacts" USING btree ("account_id","lid");--> statement-breakpoint
CREATE INDEX "messages_chat_sent_idx" ON "messages" USING btree ("account_id","chat_jid","sent_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "messages_search_idx" ON "messages" USING gin ("search");--> statement-breakpoint
CREATE INDEX "raw_events_account_received_idx" ON "raw_events" USING btree ("account_id","received_at");--> statement-breakpoint
CREATE INDEX "raw_events_unprocessed_idx" ON "raw_events" USING btree ("id") WHERE "raw_events"."processed_at" is null;