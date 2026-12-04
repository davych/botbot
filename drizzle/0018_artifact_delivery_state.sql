ALTER TABLE "agent_tasks" ADD COLUMN "delivery_status" text;--> statement-breakpoint
ALTER TABLE "usage_records" ADD COLUMN "input_source" text;--> statement-breakpoint
ALTER TABLE "usage_records" ADD COLUMN "output_source" text;