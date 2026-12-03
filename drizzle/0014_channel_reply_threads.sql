ALTER TABLE "channels" ADD COLUMN "main_thread_id" uuid;--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN "parent_message_id" uuid;--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_main_thread_id_threads_id_fk" FOREIGN KEY ("main_thread_id") REFERENCES "public"."threads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "threads" ADD CONSTRAINT "threads_parent_message_id_messages_id_fk" FOREIGN KEY ("parent_message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "threads" ADD CONSTRAINT "threads_parent_message_id_unique" UNIQUE("parent_message_id");--> statement-breakpoint
ALTER TABLE "threads" ADD CONSTRAINT "thread_reply_scope" CHECK ("threads"."parent_message_id" IS NULL OR "threads"."kind" = 'channel');--> statement-breakpoint
INSERT INTO "threads" ("name", "kind", "channel_id", "created_by")
SELECT c."name", 'channel', c."id", c."owner_id"
FROM "channels" c
WHERE c."deleted_at" IS NULL
  AND NOT EXISTS (
    SELECT FROM "threads" t WHERE t."channel_id" = c."id"
      AND t."deleted_at" IS NULL AND t."archived_at" IS NULL
  );--> statement-breakpoint
UPDATE "channels" c
SET "main_thread_id" = (
  SELECT t."id" FROM "threads" t
  WHERE t."channel_id" = c."id" AND t."deleted_at" IS NULL AND t."archived_at" IS NULL
  ORDER BY t."created_at", t."id" LIMIT 1
)
WHERE c."deleted_at" IS NULL;
