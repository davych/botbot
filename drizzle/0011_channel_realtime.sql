CREATE TABLE "channel_live_peers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"channel_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"session_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channel_live_signals" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "channel_live_signals_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"sender" uuid NOT NULL,
	"recipient" uuid NOT NULL,
	"negotiation_id" uuid NOT NULL,
	"signal" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mcp_connection_versions" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "channel_live_peers" ADD CONSTRAINT "channel_live_peers_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_live_peers" ADD CONSTRAINT "channel_live_peers_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_live_peers" ADD CONSTRAINT "channel_live_peers_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_live_peers" ADD CONSTRAINT "channel_live_peers_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_live_signals" ADD CONSTRAINT "channel_live_signals_sender_channel_live_peers_id_fk" FOREIGN KEY ("sender") REFERENCES "public"."channel_live_peers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_live_signals" ADD CONSTRAINT "channel_live_signals_recipient_channel_live_peers_id_fk" FOREIGN KEY ("recipient") REFERENCES "public"."channel_live_peers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channel_peer_lease" ON "channel_live_peers" USING btree ("channel_id","expires_at");--> statement-breakpoint
CREATE INDEX "channel_signal_recipient" ON "channel_live_signals" USING btree ("recipient","seq");