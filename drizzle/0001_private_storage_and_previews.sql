CREATE TABLE "artifact_asset_refs" (
	"version_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	CONSTRAINT "artifact_asset_unique" UNIQUE("version_id","asset_id")
);
--> statement-breakpoint
CREATE TABLE "artifact_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"artifact_id" uuid NOT NULL,
	"task_id" uuid,
	"version" integer NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"renderer_version" integer DEFAULT 1 NOT NULL,
	"template_version" integer DEFAULT 1 NOT NULL,
	"hash" text NOT NULL,
	"storage_id" uuid NOT NULL,
	"object_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artifact_versions_task_id_unique" UNIQUE("task_id"),
	CONSTRAINT "artifact_version_number" UNIQUE("artifact_id","version"),
	CONSTRAINT "artifact_version_scope" UNIQUE("artifact_id","id"),
	CONSTRAINT "artifact_immutable_object" UNIQUE("storage_id","object_key")
);
--> statement-breakpoint
CREATE TABLE "artifacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"title" text NOT NULL,
	"current_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artifact_thread_scope" UNIQUE("id","thread_id")
);
--> statement-breakpoint
CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"size" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"hash" text NOT NULL,
	"storage_id" uuid NOT NULL,
	"object_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_immutable_object" UNIQUE("storage_id","object_key")
);
--> statement-breakpoint
CREATE TABLE "pending_objects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"storage_id" uuid NOT NULL,
	"object_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"hold_until" timestamp with time zone NOT NULL,
	"cleaning" boolean DEFAULT false NOT NULL,
	CONSTRAINT "pending_object_key" UNIQUE("storage_id","object_key")
);
--> statement-breakpoint
CREATE TABLE "secret_refs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ciphertext" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "storage_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"current_id" uuid,
	"default_write" boolean DEFAULT false NOT NULL,
	"write_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "storage_config_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"config_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"kind" text NOT NULL,
	"endpoint" text NOT NULL,
	"bucket" text NOT NULL,
	"region" text NOT NULL,
	"force_path_style" boolean NOT NULL,
	"timeout_ms" integer NOT NULL,
	"prefix" text NOT NULL,
	"secret_id" uuid NOT NULL,
	"read_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "storage_version_number" UNIQUE("config_id","version"),
	CONSTRAINT "storage_version_scope" UNIQUE("config_id","id")
);
--> statement-breakpoint
ALTER TABLE "artifact_asset_refs" ADD CONSTRAINT "artifact_asset_refs_version_id_artifact_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."artifact_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_asset_refs" ADD CONSTRAINT "artifact_asset_refs_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_versions" ADD CONSTRAINT "artifact_versions_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_versions" ADD CONSTRAINT "artifact_versions_task_id_agent_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."agent_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_versions" ADD CONSTRAINT "artifact_versions_storage_id_storage_config_versions_id_fk" FOREIGN KEY ("storage_id") REFERENCES "public"."storage_config_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_storage_id_storage_config_versions_id_fk" FOREIGN KEY ("storage_id") REFERENCES "public"."storage_config_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_objects" ADD CONSTRAINT "pending_objects_storage_id_storage_config_versions_id_fk" FOREIGN KEY ("storage_id") REFERENCES "public"."storage_config_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storage_config_versions" ADD CONSTRAINT "storage_config_versions_config_id_storage_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."storage_configs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storage_config_versions" ADD CONSTRAINT "storage_config_versions_secret_id_secret_refs_id_fk" FOREIGN KEY ("secret_id") REFERENCES "public"."secret_refs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artifact_thread" ON "artifacts" USING btree ("thread_id");--> statement-breakpoint
CREATE INDEX "asset_thread" ON "assets" USING btree ("thread_id");--> statement-breakpoint
CREATE INDEX "pending_expiry" ON "pending_objects" USING btree ("hold_until");--> statement-breakpoint
CREATE UNIQUE INDEX "only_one_default_storage" ON "storage_configs" USING btree ("default_write") WHERE "storage_configs"."default_write";--> statement-breakpoint
ALTER TABLE "storage_configs" ADD CONSTRAINT "storage_current_version_scope" FOREIGN KEY ("id", "current_id") REFERENCES "storage_config_versions"("config_id", "id");--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifact_current_version_scope" FOREIGN KEY ("id", "current_id") REFERENCES "artifact_versions"("artifact_id", "id");
