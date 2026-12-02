CREATE TABLE "bot_mcp_bindings" (
	"bot_version_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	CONSTRAINT "bot_mcp_unique" UNIQUE("bot_version_id","connection_id")
);
--> statement-breakpoint
CREATE TABLE "mcp_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"scope" text NOT NULL,
	"owner_id" text NOT NULL,
	"channel_id" uuid,
	"current_id" uuid,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_channel_scope" CHECK (("mcp_connections"."scope" = 'channel') = ("mcp_connections"."channel_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "mcp_connection_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"url" text NOT NULL,
	"secret_id" uuid,
	"auth_kind" text NOT NULL,
	"tools" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_version_number" UNIQUE("connection_id","version"),
	CONSTRAINT "mcp_version_scope" UNIQUE("connection_id","id")
);
--> statement-breakpoint
CREATE TABLE "task_mcp_pins" (
	"task_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	CONSTRAINT "task_mcp_unique" UNIQUE("task_id","version_id")
);
--> statement-breakpoint
CREATE TABLE "thread_contexts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"through_seq" bigint NOT NULL,
	"source_ids" jsonb NOT NULL,
	"summary" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "thread_summary_version" UNIQUE("thread_id","version"),
	CONSTRAINT "thread_summary_coverage" UNIQUE("thread_id","through_seq")
);
--> statement-breakpoint
CREATE TABLE "tool_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"call_id" uuid NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_approvals_call_id_unique" UNIQUE("call_id")
);
--> statement-breakpoint
CREATE TABLE "user_bot_memories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"bot_id" uuid NOT NULL,
	"text" text NOT NULL,
	"source_id" uuid NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bot_mcp_bindings" ADD CONSTRAINT "bot_mcp_bindings_bot_version_id_bot_versions_id_fk" FOREIGN KEY ("bot_version_id") REFERENCES "public"."bot_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bot_mcp_bindings" ADD CONSTRAINT "bot_mcp_bindings_connection_id_mcp_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."mcp_connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_connections" ADD CONSTRAINT "mcp_connections_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_connections" ADD CONSTRAINT "mcp_connections_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_connection_versions" ADD CONSTRAINT "mcp_connection_versions_connection_id_mcp_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."mcp_connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_connection_versions" ADD CONSTRAINT "mcp_connection_versions_secret_id_secret_refs_id_fk" FOREIGN KEY ("secret_id") REFERENCES "public"."secret_refs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_mcp_pins" ADD CONSTRAINT "task_mcp_pins_task_id_agent_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."agent_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_mcp_pins" ADD CONSTRAINT "task_mcp_pins_version_id_mcp_connection_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."mcp_connection_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thread_contexts" ADD CONSTRAINT "thread_contexts_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_approvals" ADD CONSTRAINT "tool_approvals_task_id_agent_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."agent_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_approvals" ADD CONSTRAINT "tool_approvals_call_id_tool_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."tool_calls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_bot_memories" ADD CONSTRAINT "user_bot_memories_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_bot_memories" ADD CONSTRAINT "user_bot_memories_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_bot_memories" ADD CONSTRAINT "user_bot_memories_source_id_threads_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."threads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_owner_scope" ON "mcp_connections" USING btree ("owner_id","scope");--> statement-breakpoint
CREATE INDEX "mcp_channel" ON "mcp_connections" USING btree ("channel_id");--> statement-breakpoint
CREATE INDEX "task_approval_state" ON "tool_approvals" USING btree ("task_id","state");--> statement-breakpoint
CREATE INDEX "memory_private_scope" ON "user_bot_memories" USING btree ("user_id","bot_id","deleted");--> statement-breakpoint
ALTER TABLE "mcp_connections" ADD CONSTRAINT "mcp_current_version_scope" FOREIGN KEY ("id", "current_id") REFERENCES "mcp_connection_versions"("connection_id", "id");
