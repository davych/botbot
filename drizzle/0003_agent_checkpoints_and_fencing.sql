CREATE TABLE "agent_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"parent_id" uuid,
	"fence" integer NOT NULL,
	"state" text DEFAULT 'running' NOT NULL,
	"protocol" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_fence" UNIQUE("task_id","fence")
);
--> statement-breakpoint
CREATE TABLE "task_checkpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"step" integer NOT NULL,
	"message_id" uuid NOT NULL,
	"text" text NOT NULL,
	"finish" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checkpoint_step" UNIQUE("task_id","step")
);
--> statement-breakpoint
CREATE TABLE "task_notes" (
	"call_id" uuid PRIMARY KEY NOT NULL,
	"thread_id" uuid NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tool_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"step" integer NOT NULL,
	"position" integer NOT NULL,
	"model_id" text NOT NULL,
	"name" text NOT NULL,
	"args" jsonb NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"output" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_call_step" UNIQUE("task_id","step","position")
);
--> statement-breakpoint
ALTER TABLE "messages" DROP CONSTRAINT "message_author";--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "author_bot_id" uuid;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "reply_task_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "job_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "run_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "fence" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "detail" text;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "options" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_task_id_agent_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."agent_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_parent_id_agent_runs_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_checkpoints" ADD CONSTRAINT "task_checkpoints_task_id_agent_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."agent_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_notes" ADD CONSTRAINT "task_notes_call_id_tool_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."tool_calls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_notes" ADD CONSTRAINT "task_notes_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_calls" ADD CONSTRAINT "tool_calls_task_id_agent_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."agent_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "thread_task_notes" ON "task_notes" USING btree ("thread_id","created_at");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_author_bot_id_bots_id_fk" FOREIGN KEY ("author_bot_id") REFERENCES "public"."bots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_reply_task_id_agent_tasks_id_fk" FOREIGN KEY ("reply_task_id") REFERENCES "public"."agent_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_reply_task_id_unique" UNIQUE("reply_task_id");--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD CONSTRAINT "task_thread_scope" UNIQUE("id","thread_id");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "message_author" CHECK (("messages"."role" = 'user' and "messages"."author_id" is not null and "messages"."author_bot_id" is null and "messages"."reply_task_id" is null) or ("messages"."role" = 'assistant' and "messages"."author_id" is null));--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "message_reply_task_scope" FOREIGN KEY ("reply_task_id", "thread_id") REFERENCES "agent_tasks"("id", "thread_id");--> statement-breakpoint
ALTER TABLE "provider_connections" ADD CONSTRAINT "provider_current_version_scope" FOREIGN KEY ("id", "current_id") REFERENCES "provider_connection_versions"("provider_id", "id");--> statement-breakpoint
ALTER TABLE "model_profiles" ADD CONSTRAINT "model_current_version_scope" FOREIGN KEY ("id", "current_id") REFERENCES "model_profile_versions"("profile_id", "id");--> statement-breakpoint
ALTER TABLE "bots" ADD CONSTRAINT "bot_current_version_scope" FOREIGN KEY ("id", "current_id") REFERENCES "bot_versions"("bot_id", "id");--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD CONSTRAINT "task_bot_version_scope" FOREIGN KEY ("bot_id", "bot_version_id") REFERENCES "bot_versions"("bot_id", "id");--> statement-breakpoint
INSERT INTO "tool_definitions" ("id", "name", "description") VALUES ('record_task_note', '整理需求', '将明确要求和决定保存到当前会话。');--> statement-breakpoint
DO $$
BEGIN
  IF to_regclass('pgboss.job') IS NOT NULL THEN
    WITH existing AS (
      SELECT DISTINCT ON (data->>'taskId') id, data->>'taskId' AS task
      FROM pgboss.job
      WHERE name = 'agent-task' AND state IN ('created', 'active', 'retry')
      ORDER BY data->>'taskId', created_on DESC
    )
    UPDATE agent_tasks SET job_id = existing.id FROM existing
    WHERE agent_tasks.id::text = existing.task AND agent_tasks.state IN ('queued', 'running', 'cancel_requested');
  END IF;
END
$$;
