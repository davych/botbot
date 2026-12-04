CREATE TABLE "thread_reads" (
	"actor_id" text NOT NULL,
	"thread_id" uuid NOT NULL,
	"through_seq" bigint NOT NULL,
	CONSTRAINT "thread_reads_actor_id_thread_id_pk" PRIMARY KEY("actor_id","thread_id")
);
--> statement-breakpoint
ALTER TABLE "thread_reads" ADD CONSTRAINT "thread_reads_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thread_reads" ADD CONSTRAINT "thread_reads_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE cascade ON UPDATE no action;