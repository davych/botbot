CREATE TABLE "skills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"owner_id" text,
	"published" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_owner_scope" CHECK (("skills"."kind" = 'custom' AND "skills"."owner_id" IS NOT NULL AND NOT "skills"."published") OR ("skills"."kind" = 'platform' AND "skills"."owner_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "skill_versions" DROP CONSTRAINT "skill_version_number";--> statement-breakpoint
ALTER TABLE "threads" DROP CONSTRAINT "threads_channel_id_unique";--> statement-breakpoint
ALTER TABLE "bot_skill_bindings" ADD COLUMN "track_latest" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_events" ADD COLUMN "thread_id" uuid;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "skill_versions" ADD COLUMN "catalog_id" uuid;--> statement-breakpoint
INSERT INTO "skills" ("id", "kind", "published", "created_at")
SELECT DISTINCT ON ("name") "id", 'platform', true, "created_at"
FROM "skill_versions" ORDER BY "name", "version";--> statement-breakpoint
UPDATE "skill_versions" AS revision SET "catalog_id" = first_version."id"
FROM (SELECT DISTINCT ON ("name") "id", "name" FROM "skill_versions" ORDER BY "name", "version") AS first_version
WHERE revision."name" = first_version."name";--> statement-breakpoint
ALTER TABLE "skill_versions" ALTER COLUMN "catalog_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN "created_by" text;--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
UPDATE "threads" SET "created_by" = "channels"."owner_id"
FROM "channels" WHERE "threads"."channel_id" = "channels"."id";--> statement-breakpoint
ALTER TABLE "skills" ADD CONSTRAINT "skills_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "skill_owner" ON "skills" USING btree ("owner_id");--> statement-breakpoint
ALTER TABLE "channel_events" ADD CONSTRAINT "channel_events_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_versions" ADD CONSTRAINT "skill_versions_catalog_id_skills_id_fk" FOREIGN KEY ("catalog_id") REFERENCES "public"."skills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "threads" ADD CONSTRAINT "threads_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "thread_channel" ON "threads" USING btree ("channel_id","created_at");--> statement-breakpoint
ALTER TABLE "skill_versions" ADD CONSTRAINT "skill_catalog_version_number" UNIQUE("catalog_id","version");
