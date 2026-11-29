CREATE TABLE "branch_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"paired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branch_links_paired_before_last_seen" CHECK ("branch_links"."last_seen_at" >= "branch_links"."paired_at")
);
--> statement-breakpoint
CREATE TABLE "pairing_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "node_settings" ADD COLUMN "cloud_url" text;--> statement-breakpoint
ALTER TABLE "node_settings" ADD COLUMN "cloud_branch_id" uuid;--> statement-breakpoint
ALTER TABLE "node_settings" ADD COLUMN "pairing_token" text;--> statement-breakpoint
ALTER TABLE "node_settings" ADD COLUMN "paired_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "branch_links" ADD CONSTRAINT "branch_links_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_links" ADD CONSTRAINT "branch_links_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pairing_codes" ADD CONSTRAINT "pairing_codes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pairing_codes" ADD CONSTRAINT "pairing_codes_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "branch_links_branch_key" ON "branch_links" USING btree ("branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "branch_links_token_hash_key" ON "branch_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "branch_links_tenant_idx" ON "branch_links" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pairing_codes_code_hash_key" ON "pairing_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "pairing_codes_branch_pending_key" ON "pairing_codes" USING btree ("branch_id") WHERE "pairing_codes"."used_at" is null;--> statement-breakpoint
CREATE INDEX "pairing_codes_branch_idx" ON "pairing_codes" USING btree ("branch_id");--> statement-breakpoint
CREATE INDEX "pairing_codes_tenant_idx" ON "pairing_codes" USING btree ("tenant_id");--> statement-breakpoint
ALTER TABLE "node_settings" ADD CONSTRAINT "node_settings_link_parts_together" CHECK (("node_settings"."mode" = 'linked') = ("node_settings"."cloud_url" is not null)
        and ("node_settings"."mode" = 'linked') = ("node_settings"."cloud_branch_id" is not null)
        and ("node_settings"."mode" = 'linked') = ("node_settings"."pairing_token" is not null)
        and ("node_settings"."mode" = 'linked') = ("node_settings"."paired_at" is not null));--> statement-breakpoint
ALTER TABLE "node_settings" ADD CONSTRAINT "node_settings_cloud_url_plain" CHECK ("node_settings"."cloud_url" is null or "node_settings"."cloud_url" <> '');