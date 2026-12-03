ALTER TABLE "assets" ALTER COLUMN "thread_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "draft_id" uuid;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "draft_bot_id" uuid;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "draft_owner_id" text;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_draft_bot_id_bots_id_fk" FOREIGN KEY ("draft_bot_id") REFERENCES "public"."bots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_draft_owner_id_users_id_fk" FOREIGN KEY ("draft_owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "asset_chat_draft" ON "assets" USING btree ("draft_owner_id","draft_id","draft_bot_id");--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "asset_chat_scope" CHECK (("assets"."thread_id" is not null and "assets"."draft_id" is null and "assets"."draft_bot_id" is null and "assets"."draft_owner_id" is null)
    or ("assets"."thread_id" is null and "assets"."draft_id" is not null and "assets"."draft_bot_id" is not null and "assets"."draft_owner_id" is not null));