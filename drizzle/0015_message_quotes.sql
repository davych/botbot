ALTER TABLE "messages" ADD COLUMN "quote" jsonb;--> statement-breakpoint
WITH quotes AS (
  SELECT DISTINCT ON ("message_id") "message_id", "options"->'quote' AS value
  FROM "agent_tasks"
  WHERE jsonb_typeof("options"->'quote') = 'object'
  ORDER BY "message_id", "created_at", "id"
)
UPDATE "messages" m SET "quote" = quotes.value FROM quotes WHERE m."id" = quotes."message_id";--> statement-breakpoint
UPDATE "messages" parent SET "quote" = root."quote"
FROM "threads" reply JOIN "messages" root ON root."thread_id" = reply."id"
WHERE reply."parent_message_id" = parent."id"
  AND root."client_id" = 'origin:' || parent."id"::text AND root."quote" IS NOT NULL;
