CREATE TABLE "branch_settings" (
        "id" uuid PRIMARY KEY NOT NULL,
        "tenant_id" uuid NOT NULL,
        "branch_id" uuid NOT NULL,
        "legal_name" text,
        "ice" text,
        "if_number" text,
        "rc_number" text,
        "cnss_number" text,
        "address" text,
        "phone" text,
        "invoice_header" text,
        "invoice_footer" text,
        "discount_max_bp" integer DEFAULT 1000 NOT NULL,
        "cash_variance_limit_minor" integer DEFAULT 5000 NOT NULL,
        "invoice_number_template" text DEFAULT '{BRANCH}-{YYYYMMDD}-{SEQ:00000}' NOT NULL,
        "archived_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "branch_settings_discount_max_bp_range" CHECK ("branch_settings"."discount_max_bp" >= 0 and "branch_settings"."discount_max_bp" <= 10000),
        CONSTRAINT "branch_settings_cash_variance_nonnegative" CHECK ("branch_settings"."cash_variance_limit_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "categories" (
        "id" uuid PRIMARY KEY NOT NULL,
        "tenant_id" uuid NOT NULL,
        "branch_id" uuid NOT NULL,
        "name" jsonb NOT NULL,
        "sort_order" integer DEFAULT 0 NOT NULL,
        "archived_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "name_has_arabic" CHECK (("categories"."name" ->> 'ar') is not null and ("categories"."name" ->> 'ar') <> '')
);
--> statement-breakpoint
CREATE TABLE "combo_group_items" (
        "combo_group_id" uuid NOT NULL,
        "item_id" uuid NOT NULL,
        "price_delta" integer DEFAULT 0 NOT NULL,
        "sort_order" integer DEFAULT 0 NOT NULL,
        CONSTRAINT "combo_group_items_combo_group_id_item_id_pk" PRIMARY KEY("combo_group_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "combo_groups" (
        "id" uuid PRIMARY KEY NOT NULL,
        "tenant_id" uuid NOT NULL,
        "branch_id" uuid NOT NULL,
        "combo_item_id" uuid NOT NULL,
        "name" jsonb NOT NULL,
        "min_selections" integer DEFAULT 1 NOT NULL,
        "max_selections" integer,
        "sort_order" integer DEFAULT 0 NOT NULL,
        "archived_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "combo_groups_min_nonnegative" CHECK ("combo_groups"."min_selections" >= 0),
        CONSTRAINT "combo_groups_max_positive" CHECK ("combo_groups"."max_selections" is null or "combo_groups"."max_selections" >= 1),
        CONSTRAINT "combo_groups_min_within_max" CHECK ("combo_groups"."max_selections" is null or "combo_groups"."min_selections" <= "combo_groups"."max_selections"),
        CONSTRAINT "name_has_arabic" CHECK (("combo_groups"."name" ->> 'ar') is not null and ("combo_groups"."name" ->> 'ar') <> '')
);
--> statement-breakpoint
CREATE TABLE "item_modifier_groups" (
        "item_id" uuid NOT NULL,
        "modifier_group_id" uuid NOT NULL,
        "sort_order" integer DEFAULT 0 NOT NULL,
        CONSTRAINT "item_modifier_groups_item_id_modifier_group_id_pk" PRIMARY KEY("item_id","modifier_group_id")
);
--> statement-breakpoint
CREATE TABLE "items" (
        "id" uuid PRIMARY KEY NOT NULL,
        "tenant_id" uuid NOT NULL,
        "branch_id" uuid NOT NULL,
        "category_id" uuid NOT NULL,
        "name" jsonb NOT NULL,
        "type" text DEFAULT 'simple' NOT NULL,
        "price" integer NOT NULL,
        "tax_rate_id" uuid NOT NULL,
        "station_id" uuid,
        "prep_seconds" integer DEFAULT 0 NOT NULL,
        "sort_order" integer DEFAULT 0 NOT NULL,
        "is_available" boolean DEFAULT true NOT NULL,
        "archived_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "items_type_known" CHECK ("items"."type" in ('simple', 'combo')),
        CONSTRAINT "items_price_nonnegative" CHECK ("items"."price" >= 0),
        CONSTRAINT "items_prep_seconds_nonnegative" CHECK ("items"."prep_seconds" >= 0),
        CONSTRAINT "name_has_arabic" CHECK (("items"."name" ->> 'ar') is not null and ("items"."name" ->> 'ar') <> '')
);
--> statement-breakpoint
CREATE TABLE "kds_devices" (
        "id" uuid PRIMARY KEY NOT NULL,
        "tenant_id" uuid NOT NULL,
        "branch_id" uuid NOT NULL,
        "name" text NOT NULL,
        "station_id" uuid,
        "device_id" uuid,
        "archived_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "modifier_groups" (
        "id" uuid PRIMARY KEY NOT NULL,
        "tenant_id" uuid NOT NULL,
        "branch_id" uuid NOT NULL,
        "name" jsonb NOT NULL,
        "min_selections" integer DEFAULT 0 NOT NULL,
        "max_selections" integer,
        "sort_order" integer DEFAULT 0 NOT NULL,
        "archived_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "modifier_groups_min_nonnegative" CHECK ("modifier_groups"."min_selections" >= 0),
        CONSTRAINT "modifier_groups_max_positive" CHECK ("modifier_groups"."max_selections" is null or "modifier_groups"."max_selections" >= 1),
        CONSTRAINT "modifier_groups_min_within_max" CHECK ("modifier_groups"."max_selections" is null or "modifier_groups"."min_selections" <= "modifier_groups"."max_selections"),
        CONSTRAINT "name_has_arabic" CHECK (("modifier_groups"."name" ->> 'ar') is not null and ("modifier_groups"."name" ->> 'ar') <> '')
);
--> statement-breakpoint
CREATE TABLE "modifier_options" (
        "id" uuid PRIMARY KEY NOT NULL,
        "tenant_id" uuid NOT NULL,
        "branch_id" uuid NOT NULL,
        "modifier_group_id" uuid NOT NULL,
        "name" jsonb NOT NULL,
        "price_delta" integer DEFAULT 0 NOT NULL,
        "is_default" boolean DEFAULT false NOT NULL,
        "sort_order" integer DEFAULT 0 NOT NULL,
        "archived_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "name_has_arabic" CHECK (("modifier_options"."name" ->> 'ar') is not null and ("modifier_options"."name" ->> 'ar') <> '')
);
--> statement-breakpoint
CREATE TABLE "printers" (
        "id" uuid PRIMARY KEY NOT NULL,
        "tenant_id" uuid NOT NULL,
        "branch_id" uuid NOT NULL,
        "name" text NOT NULL,
        "channel" text NOT NULL,
        "address" text,
        "purpose" text DEFAULT 'receipt' NOT NULL,
        "station_id" uuid,
        "copies" integer DEFAULT 1 NOT NULL,
        "archived_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "printers_channel_known" CHECK ("printers"."channel" in ('tcp', 'usb', 'dummy')),
        CONSTRAINT "printers_purpose_known" CHECK ("printers"."purpose" in ('receipt', 'kitchen')),
        CONSTRAINT "printers_copies_range" CHECK ("printers"."copies" >= 1 and "printers"."copies" <= 4),
        CONSTRAINT "printers_tcp_needs_address" CHECK ("printers"."channel" <> 'tcp' or "printers"."address" is not null)
);
--> statement-breakpoint
CREATE TABLE "stations" (
        "id" uuid PRIMARY KEY NOT NULL,
        "tenant_id" uuid NOT NULL,
        "branch_id" uuid NOT NULL,
        "name" jsonb NOT NULL,
        "sort_order" integer DEFAULT 0 NOT NULL,
        "archived_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "name_has_arabic" CHECK (("stations"."name" ->> 'ar') is not null and ("stations"."name" ->> 'ar') <> '')
);
--> statement-breakpoint
CREATE TABLE "tax_rates" (
        "id" uuid PRIMARY KEY NOT NULL,
        "tenant_id" uuid NOT NULL,
        "branch_id" uuid NOT NULL,
        "name" jsonb NOT NULL,
        "rate_bp" integer NOT NULL,
        "is_default" boolean DEFAULT false NOT NULL,
        "archived_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "tax_rates_rate_bp_range" CHECK ("tax_rates"."rate_bp" >= 0 and "tax_rates"."rate_bp" <= 10000),
        CONSTRAINT "name_has_arabic" CHECK (("tax_rates"."name" ->> 'ar') is not null and ("tax_rates"."name" ->> 'ar') <> '')
);
--> statement-breakpoint
CREATE TABLE "tender_types" (
        "id" uuid PRIMARY KEY NOT NULL,
        "tenant_id" uuid NOT NULL,
        "branch_id" uuid NOT NULL,
        "key" text NOT NULL,
        "name" jsonb NOT NULL,
        "kind" text DEFAULT 'other' NOT NULL,
        "opens_drawer" boolean DEFAULT false NOT NULL,
        "requires_reference" boolean DEFAULT false NOT NULL,
        "sort_order" integer DEFAULT 0 NOT NULL,
        "archived_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "tender_types_kind_known" CHECK ("tender_types"."kind" in ('cash', 'card', 'other')),
        CONSTRAINT "name_has_arabic" CHECK (("tender_types"."name" ->> 'ar') is not null and ("tender_types"."name" ->> 'ar') <> '')
);
--> statement-breakpoint
ALTER TABLE "branch_settings" ADD CONSTRAINT "branch_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_settings" ADD CONSTRAINT "branch_settings_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "combo_group_items" ADD CONSTRAINT "combo_group_items_combo_group_id_combo_groups_id_fk" FOREIGN KEY ("combo_group_id") REFERENCES "public"."combo_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "combo_group_items" ADD CONSTRAINT "combo_group_items_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "combo_groups" ADD CONSTRAINT "combo_groups_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "combo_groups" ADD CONSTRAINT "combo_groups_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "combo_groups" ADD CONSTRAINT "combo_groups_combo_item_id_items_id_fk" FOREIGN KEY ("combo_item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_modifier_groups" ADD CONSTRAINT "item_modifier_groups_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_modifier_groups" ADD CONSTRAINT "item_modifier_groups_modifier_group_id_modifier_groups_id_fk" FOREIGN KEY ("modifier_group_id") REFERENCES "public"."modifier_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_tax_rate_id_tax_rates_id_fk" FOREIGN KEY ("tax_rate_id") REFERENCES "public"."tax_rates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kds_devices" ADD CONSTRAINT "kds_devices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kds_devices" ADD CONSTRAINT "kds_devices_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kds_devices" ADD CONSTRAINT "kds_devices_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kds_devices" ADD CONSTRAINT "kds_devices_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "modifier_groups" ADD CONSTRAINT "modifier_groups_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "modifier_groups" ADD CONSTRAINT "modifier_groups_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "modifier_options" ADD CONSTRAINT "modifier_options_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "modifier_options" ADD CONSTRAINT "modifier_options_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "modifier_options" ADD CONSTRAINT "modifier_options_modifier_group_id_modifier_groups_id_fk" FOREIGN KEY ("modifier_group_id") REFERENCES "public"."modifier_groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "printers" ADD CONSTRAINT "printers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "printers" ADD CONSTRAINT "printers_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "printers" ADD CONSTRAINT "printers_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stations" ADD CONSTRAINT "stations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stations" ADD CONSTRAINT "stations_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_types" ADD CONSTRAINT "tender_types_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_types" ADD CONSTRAINT "tender_types_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "branch_settings_tenant_idx" ON "branch_settings" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "branch_settings_branch_archived_idx" ON "branch_settings" USING btree ("branch_id","archived_at");--> statement-breakpoint
CREATE UNIQUE INDEX "branch_settings_branch_active_key" ON "branch_settings" USING btree ("branch_id") WHERE "branch_settings"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "categories_tenant_idx" ON "categories" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "categories_branch_archived_idx" ON "categories" USING btree ("branch_id","archived_at");--> statement-breakpoint
CREATE UNIQUE INDEX "categories_branch_active_name_key" ON "categories" USING btree ("branch_id", ("name" ->> 'ar')) WHERE "categories"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "combo_group_items_item_idx" ON "combo_group_items" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "combo_groups_tenant_idx" ON "combo_groups" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "combo_groups_branch_archived_idx" ON "combo_groups" USING btree ("branch_id","archived_at");--> statement-breakpoint
CREATE INDEX "combo_groups_item_idx" ON "combo_groups" USING btree ("combo_item_id");--> statement-breakpoint
CREATE INDEX "item_modifier_groups_group_idx" ON "item_modifier_groups" USING btree ("modifier_group_id");--> statement-breakpoint
CREATE INDEX "items_tenant_idx" ON "items" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "items_branch_archived_idx" ON "items" USING btree ("branch_id","archived_at");--> statement-breakpoint
CREATE INDEX "items_category_idx" ON "items" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "items_tax_rate_idx" ON "items" USING btree ("tax_rate_id");--> statement-breakpoint
CREATE INDEX "items_station_idx" ON "items" USING btree ("station_id");--> statement-breakpoint
CREATE INDEX "kds_devices_tenant_idx" ON "kds_devices" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "kds_devices_branch_archived_idx" ON "kds_devices" USING btree ("branch_id","archived_at");--> statement-breakpoint
CREATE INDEX "modifier_groups_tenant_idx" ON "modifier_groups" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "modifier_groups_branch_archived_idx" ON "modifier_groups" USING btree ("branch_id","archived_at");--> statement-breakpoint
CREATE INDEX "modifier_options_tenant_idx" ON "modifier_options" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "modifier_options_branch_archived_idx" ON "modifier_options" USING btree ("branch_id","archived_at");--> statement-breakpoint
CREATE INDEX "modifier_options_group_idx" ON "modifier_options" USING btree ("modifier_group_id");--> statement-breakpoint
CREATE INDEX "printers_tenant_idx" ON "printers" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "printers_branch_archived_idx" ON "printers" USING btree ("branch_id","archived_at");--> statement-breakpoint
CREATE INDEX "stations_tenant_idx" ON "stations" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "stations_branch_archived_idx" ON "stations" USING btree ("branch_id","archived_at");--> statement-breakpoint
CREATE INDEX "tax_rates_tenant_idx" ON "tax_rates" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "tax_rates_branch_archived_idx" ON "tax_rates" USING btree ("branch_id","archived_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_rates_branch_default_key" ON "tax_rates" USING btree ("branch_id") WHERE "tax_rates"."archived_at" is null and "tax_rates"."is_default";--> statement-breakpoint
CREATE INDEX "tender_types_tenant_idx" ON "tender_types" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "tender_types_branch_archived_idx" ON "tender_types" USING btree ("branch_id","archived_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tender_types_branch_active_key" ON "tender_types" USING btree ("branch_id","key") WHERE "tender_types"."archived_at" is null;