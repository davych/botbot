CREATE TABLE "collaboration_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"collaboration_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"request_id" uuid NOT NULL,
	"request_message_id" uuid NOT NULL,
	"brief" text NOT NULL,
	"assignments" jsonb NOT NULL,
	"decision" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "collaboration_revision" UNIQUE("collaboration_id","version"),
	CONSTRAINT "collaboration_request" UNIQUE("collaboration_id","request_id")
);
--> statement-breakpoint
CREATE TABLE "collaborations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "collaborations_thread_id_unique" UNIQUE("thread_id")
);
--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "collaboration_revision_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "collaboration_role" text;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "collaboration_order" integer;--> statement-breakpoint
ALTER TABLE "collaboration_revisions" ADD CONSTRAINT "collaboration_revisions_collaboration_id_collaborations_id_fk" FOREIGN KEY ("collaboration_id") REFERENCES "public"."collaborations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collaboration_revisions" ADD CONSTRAINT "collaboration_revisions_request_message_id_messages_id_fk" FOREIGN KEY ("request_message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collaborations" ADD CONSTRAINT "collaborations_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collaborations" ADD CONSTRAINT "collaborations_source_id_messages_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collaborations" ADD CONSTRAINT "collaborations_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD CONSTRAINT "agent_tasks_collaboration_revision_id_collaboration_revisions_id_fk" FOREIGN KEY ("collaboration_revision_id") REFERENCES "public"."collaboration_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_collaboration_revision" ON "agent_tasks" USING btree ("collaboration_revision_id","collaboration_order");