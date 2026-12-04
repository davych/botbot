CREATE TABLE "slide_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"status" text NOT NULL,
	"spec" jsonb,
	"checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"screenshot_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "slide_draft_attempt" UNIQUE("task_id","attempt"),
	CONSTRAINT "slide_repair_limit" CHECK ("slide_drafts"."attempt" between 0 and 2)
);
--> statement-breakpoint
DROP INDEX "task_one_running";--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "storage_version_id" uuid;--> statement-breakpoint
ALTER TABLE "slide_drafts" ADD CONSTRAINT "slide_drafts_task_id_agent_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."agent_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD CONSTRAINT "agent_tasks_storage_version_id_storage_config_versions_id_fk" FOREIGN KEY ("storage_version_id") REFERENCES "public"."storage_config_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "task_one_running" ON "agent_tasks" USING btree ("thread_id") WHERE "agent_tasks"."state" in ('running','waiting_approval','waiting_tool','cancel_requested');