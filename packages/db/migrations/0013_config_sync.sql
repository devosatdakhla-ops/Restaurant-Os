CREATE TABLE "config_changes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "config_changes_revision_positive" CHECK ("config_changes"."revision" >= 1)
);
--> statement-breakpoint
ALTER TABLE "node_settings" ADD COLUMN "config_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "config_changes" ADD CONSTRAINT "config_changes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "config_changes" ADD CONSTRAINT "config_changes_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "config_changes_branch_revision_key" ON "config_changes" USING btree ("branch_id","revision");--> statement-breakpoint
CREATE INDEX "config_changes_branch_idx" ON "config_changes" USING btree ("branch_id","revision");--> statement-breakpoint
CREATE INDEX "config_changes_tenant_idx" ON "config_changes" USING btree ("tenant_id");