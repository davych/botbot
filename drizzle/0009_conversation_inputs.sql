CREATE TABLE "message_asset_refs" (
	"message_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "message_asset_unique" UNIQUE("message_id","asset_id")
);
--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "model_name" text;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "provider_name" text;--> statement-breakpoint
ALTER TABLE "tool_approvals" ADD COLUMN "preview" jsonb;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "asset_scope" UNIQUE("id","thread_id");--> statement-breakpoint
ALTER TABLE "message_asset_refs" ADD CONSTRAINT "message_asset_refs_message_id_thread_id_messages_id_thread_id_fk" FOREIGN KEY ("message_id","thread_id") REFERENCES "public"."messages"("id","thread_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_asset_refs" ADD CONSTRAINT "message_asset_refs_asset_id_thread_id_assets_id_thread_id_fk" FOREIGN KEY ("asset_id","thread_id") REFERENCES "public"."assets"("id","thread_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
INSERT INTO "message_asset_refs" ("message_id", "thread_id", "asset_id", "position")
SELECT task.message_id, task.thread_id, asset.id, min(picked.position)::integer - 1
FROM "agent_tasks" task
CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(task.options->'assetIds') = 'array'
  THEN task.options->'assetIds' ELSE '[]'::jsonb END) WITH ORDINALITY AS picked(id, position)
JOIN "assets" asset ON asset.id::text = picked.id AND asset.thread_id = task.thread_id
GROUP BY task.message_id, task.thread_id, asset.id;
