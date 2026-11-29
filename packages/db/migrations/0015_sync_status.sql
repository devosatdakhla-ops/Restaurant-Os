ALTER TABLE "node_settings" ADD COLUMN "last_config_pull_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "node_settings" ADD COLUMN "last_push_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "node_settings" ADD COLUMN "last_push_seq" bigint DEFAULT 0 NOT NULL;