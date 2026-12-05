DROP INDEX "messages_chat_sent_idx";--> statement-breakpoint
CREATE INDEX "chat_members_member_idx" ON "chat_members" USING btree ("account_id","member_jid");--> statement-breakpoint
CREATE INDEX "messages_sender_idx" ON "messages" USING btree ("account_id","sender_jid","sent_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "messages_reactions_idx" ON "messages" USING btree ("account_id","chat_jid","quoted_message_id","sent_at" DESC NULLS LAST) WHERE "messages"."type" = 'reaction';--> statement-breakpoint
CREATE INDEX "messages_chat_sent_idx" ON "messages" USING btree ("account_id","chat_jid","sent_at" DESC NULLS LAST,"message_id" DESC NULLS LAST);