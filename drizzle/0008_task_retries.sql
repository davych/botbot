ALTER TABLE "agent_tasks" DROP CONSTRAINT "task_message_target";--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD COLUMN "retry_of" uuid;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD CONSTRAINT "agent_tasks_retry_of_thread_id_agent_tasks_id_thread_id_fk" FOREIGN KEY ("retry_of","thread_id") REFERENCES "public"."agent_tasks"("id","thread_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "task_message_target" ON "agent_tasks" USING btree ("message_id","bot_id") WHERE "agent_tasks"."retry_of" is null and "agent_tasks"."bot_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "task_message_default_target" ON "agent_tasks" USING btree ("message_id") WHERE "agent_tasks"."retry_of" is null and "agent_tasks"."bot_id" is null;--> statement-breakpoint
CREATE INDEX "task_message" ON "agent_tasks" USING btree ("message_id");--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD CONSTRAINT "task_single_retry" UNIQUE("retry_of");