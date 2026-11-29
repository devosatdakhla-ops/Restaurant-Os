ALTER TABLE "sessions" ALTER COLUMN "token_hash" SET DATA TYPE text USING "token_hash"::text;--> statement-breakpoint
ALTER TABLE "sessions" DROP COLUMN "ip";--> statement-breakpoint
ALTER TABLE "sessions" DROP COLUMN "user_agent";--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "mfa" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL;
