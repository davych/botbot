CREATE TABLE "message_feedback" (
	"message_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"rating" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_feedback_actor" UNIQUE("message_id","actor_id")
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN "head_message_id" uuid;--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN "has_branches" boolean DEFAULT false NOT NULL;--> statement-breakpoint
WITH ordered AS (
  SELECT id, lag(id) OVER (PARTITION BY thread_id ORDER BY seq) AS parent FROM messages
)
UPDATE messages SET parent_id = ordered.parent FROM ordered WHERE messages.id = ordered.id;--> statement-breakpoint
WITH heads AS (SELECT DISTINCT ON (thread_id) thread_id, id FROM messages ORDER BY thread_id, seq DESC)
UPDATE threads SET head_message_id = heads.id FROM heads WHERE threads.id = heads.thread_id;--> statement-breakpoint
ALTER TABLE "message_feedback" ADD CONSTRAINT "message_feedback_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_feedback" ADD CONSTRAINT "message_feedback_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_parent_id_messages_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_parent" ON "messages" USING btree ("thread_id","parent_id");
