ALTER TABLE "artifact_versions" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN "kind" text DEFAULT 'slide_deck' NOT NULL;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifact_kind" CHECK ("artifacts"."kind" in ('document', 'table', 'slide_deck'));