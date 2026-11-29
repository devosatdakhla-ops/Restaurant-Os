CREATE TABLE "order_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"kind" text DEFAULT 'item' NOT NULL,
	"item_id" uuid,
	"name" jsonb NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_minor" integer NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"combo_choices" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"gross_minor" integer NOT NULL,
	"discount_minor" integer DEFAULT 0 NOT NULL,
	"net_minor" integer NOT NULL,
	"tax_minor" integer NOT NULL,
	"tax_rate_id" uuid NOT NULL,
	"tax_rate_bp" integer NOT NULL,
	"station_id" uuid,
	"prep_seconds" integer DEFAULT 0 NOT NULL,
	"line_status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_lines_kind_known" CHECK ("order_lines"."kind" in ('item', 'delivery')),
	CONSTRAINT "order_lines_status_known" CHECK ("order_lines"."line_status" in ('pending', 'cooking', 'ready', 'cancelled')),
	CONSTRAINT "order_lines_quantity_positive" CHECK ("order_lines"."quantity" >= 1),
	CONSTRAINT "order_lines_unit_price_nonnegative" CHECK ("order_lines"."unit_price_minor" >= 0),
	CONSTRAINT "order_lines_money_nonnegative" CHECK ("order_lines"."gross_minor" >= 0 and "order_lines"."discount_minor" >= 0
        and "order_lines"."net_minor" >= 0 and "order_lines"."tax_minor" >= 0),
	CONSTRAINT "order_lines_tax_rate_bp_range" CHECK ("order_lines"."tax_rate_bp" >= 0 and "order_lines"."tax_rate_bp" <= 10000),
	CONSTRAINT "order_lines_prep_seconds_nonnegative" CHECK ("order_lines"."prep_seconds" >= 0),
	CONSTRAINT "order_lines_kind_matches_item" CHECK (("order_lines"."kind" = 'delivery') = ("order_lines"."item_id" is null)),
	CONSTRAINT "name_has_arabic" CHECK (("order_lines"."name" ->> 'ar') is not null and ("order_lines"."name" ->> 'ar') <> '')
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"invoice_number" text,
	"invoice_value" integer,
	"status" text DEFAULT 'parked' NOT NULL,
	"order_type" text NOT NULL,
	"table_number" text,
	"delivery_name" text,
	"delivery_phone" text,
	"delivery_address" text,
	"gross_minor" integer DEFAULT 0 NOT NULL,
	"discount_minor" integer DEFAULT 0 NOT NULL,
	"net_minor" integer DEFAULT 0 NOT NULL,
	"tax_minor" integer DEFAULT 0 NOT NULL,
	"total_minor" integer DEFAULT 0 NOT NULL,
	"discount" jsonb,
	"tax_by_rate" jsonb,
	"quantity_total" integer DEFAULT 0 NOT NULL,
	"prep_seconds_max" integer DEFAULT 0 NOT NULL,
	"payment_status" text DEFAULT 'unpaid' NOT NULL,
	"paid_minor" integer DEFAULT 0 NOT NULL,
	"refunded_minor" integer DEFAULT 0 NOT NULL,
	"idempotency_key" text,
	"device_id" uuid,
	"created_by" uuid,
	"shift_id" uuid,
	"sent_at" timestamp with time zone,
	"ready_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_status_known" CHECK ("orders"."status" in ('parked', 'pending', 'preparing', 'ready', 'completed', 'voided')),
	CONSTRAINT "orders_type_known" CHECK ("orders"."order_type" in ('dine_in', 'takeaway', 'delivery')),
	CONSTRAINT "orders_payment_status_known" CHECK ("orders"."payment_status" in ('unpaid', 'partially_paid', 'paid', 'partially_refunded', 'refunded')),
	CONSTRAINT "orders_money_nonnegative" CHECK ("orders"."gross_minor" >= 0 and "orders"."discount_minor" >= 0 and "orders"."net_minor" >= 0
        and "orders"."tax_minor" >= 0 and "orders"."total_minor" >= 0
        and "orders"."paid_minor" >= 0 and "orders"."refunded_minor" >= 0),
	CONSTRAINT "orders_paid_within_total" CHECK ("orders"."paid_minor" <= "orders"."total_minor"),
	CONSTRAINT "orders_refunded_within_paid" CHECK ("orders"."refunded_minor" <= "orders"."paid_minor"),
	CONSTRAINT "orders_dine_in_needs_table" CHECK ("orders"."order_type" <> 'dine_in' or "orders"."table_number" is not null),
	CONSTRAINT "orders_delivery_needs_customer" CHECK ("orders"."order_type" <> 'delivery' or ("orders"."delivery_name" is not null
        and "orders"."delivery_phone" is not null and "orders"."delivery_address" is not null)),
	CONSTRAINT "orders_customer_belongs_to_delivery" CHECK ("orders"."order_type" = 'delivery' or ("orders"."delivery_name" is null
        and "orders"."delivery_phone" is null and "orders"."delivery_address" is null)),
	CONSTRAINT "orders_takeaway_has_no_table" CHECK ("orders"."order_type" = 'dine_in' or "orders"."table_number" is null),
	CONSTRAINT "orders_invoice_parts_together" CHECK (("orders"."invoice_number" is null) = ("orders"."invoice_value" is null)),
	CONSTRAINT "orders_voided_needs_reason" CHECK ("orders"."status" <> 'voided' or "orders"."void_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"tender_type_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"tendered_minor" integer,
	"change_minor" integer,
	"opens_drawer" boolean DEFAULT false NOT NULL,
	"reference" text,
	"shift_id" uuid,
	"device_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_kind_known" CHECK ("payments"."kind" in ('cash', 'card', 'other')),
	CONSTRAINT "payments_amount_positive" CHECK ("payments"."amount_minor" > 0),
	CONSTRAINT "payments_cash_tendered_covers_amount" CHECK ("payments"."tendered_minor" is null or "payments"."tendered_minor" >= "payments"."amount_minor"),
	CONSTRAINT "payments_change_matches_tendered" CHECK ("payments"."change_minor" is null or ("payments"."tendered_minor" is not null
        and "payments"."change_minor" = "payments"."tendered_minor" - "payments"."amount_minor")),
	CONSTRAINT "payments_non_cash_has_no_tendered" CHECK ("payments"."kind" = 'cash' or ("payments"."tendered_minor" is null and "payments"."change_minor" is null))
);
--> statement-breakpoint
CREATE TABLE "print_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"printer_id" uuid NOT NULL,
	"order_id" uuid,
	"kind" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_error" text,
	"printed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "print_jobs_kind_known" CHECK ("print_jobs"."kind" in ('receipt', 'kitchen', 'drawer', 'test', 'report')),
	CONSTRAINT "print_jobs_status_known" CHECK ("print_jobs"."status" in ('queued', 'printing', 'done', 'failed')),
	CONSTRAINT "print_jobs_attempts_nonnegative" CHECK ("print_jobs"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"payment_id" uuid,
	"amount_minor" integer NOT NULL,
	"reason" text NOT NULL,
	"approver_id" uuid NOT NULL,
	"lines" jsonb,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_amount_positive" CHECK ("refunds"."amount_minor" > 0),
	CONSTRAINT "refunds_reason_present" CHECK ("refunds"."reason" <> '')
);
--> statement-breakpoint
CREATE TABLE "sequences" (
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"day" text NOT NULL,
	"value" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sequences_branch_id_scope_day_pk" PRIMARY KEY("branch_id","scope","day"),
	CONSTRAINT "sequences_scope_known" CHECK ("sequences"."scope" in ('invoice')),
	CONSTRAINT "sequences_day_yyyymmdd" CHECK ("sequences"."day" ~ '^[0-9]{8}$'),
	CONSTRAINT "sequences_value_nonnegative" CHECK ("sequences"."value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_tax_rate_id_tax_rates_id_fk" FOREIGN KEY ("tax_rate_id") REFERENCES "public"."tax_rates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_tender_type_id_tender_types_id_fk" FOREIGN KEY ("tender_type_id") REFERENCES "public"."tender_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_printer_id_printers_id_fk" FOREIGN KEY ("printer_id") REFERENCES "public"."printers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "print_jobs" ADD CONSTRAINT "print_jobs_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_approver_id_users_id_fk" FOREIGN KEY ("approver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_lines_tenant_idx" ON "order_lines" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "order_lines_order_idx" ON "order_lines" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_lines_station_idx" ON "order_lines" USING btree ("station_id");--> statement-breakpoint
CREATE UNIQUE INDEX "order_lines_order_no_key" ON "order_lines" USING btree ("order_id","line_no");--> statement-breakpoint
CREATE INDEX "orders_tenant_idx" ON "orders" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "orders_branch_sent_idx" ON "orders" USING btree ("branch_id","sent_at");--> statement-breakpoint
CREATE INDEX "orders_branch_shift_idx" ON "orders" USING btree ("branch_id","shift_id");--> statement-breakpoint
CREATE INDEX "orders_branch_status_idx" ON "orders" USING btree ("branch_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_tenant_invoice_key" ON "orders" USING btree ("tenant_id","invoice_number") WHERE "orders"."invoice_number" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_branch_idempotency_key" ON "orders" USING btree ("branch_id","idempotency_key") WHERE "orders"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "payments_tenant_idx" ON "payments" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "payments_order_idx" ON "payments" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "payments_branch_created_idx" ON "payments" USING btree ("branch_id","created_at");--> statement-breakpoint
CREATE INDEX "payments_shift_idx" ON "payments" USING btree ("shift_id");--> statement-breakpoint
CREATE INDEX "print_jobs_tenant_idx" ON "print_jobs" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "print_jobs_branch_status_idx" ON "print_jobs" USING btree ("branch_id","status");--> statement-breakpoint
CREATE INDEX "print_jobs_branch_created_idx" ON "print_jobs" USING btree ("branch_id","created_at");--> statement-breakpoint
CREATE INDEX "print_jobs_order_idx" ON "print_jobs" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "refunds_tenant_idx" ON "refunds" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "refunds_order_idx" ON "refunds" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "refunds_branch_created_idx" ON "refunds" USING btree ("branch_id","created_at");