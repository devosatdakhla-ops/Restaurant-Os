CREATE TABLE "cash_movements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"reason" text,
	"approver_id" uuid NOT NULL,
	"device_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_movements_kind_known" CHECK ("cash_movements"."kind" in ('cash_in', 'cash_out', 'drawer_open')),
	CONSTRAINT "cash_movements_money_rules" CHECK (("cash_movements"."kind" in ('cash_in', 'cash_out') and "cash_movements"."amount_minor" > 0
            and "cash_movements"."reason" is not null and "cash_movements"."reason" <> '')
        or ("cash_movements"."kind" = 'drawer_open' and "cash_movements"."amount_minor" = 0))
);
--> statement-breakpoint
CREATE TABLE "shifts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"opened_by" uuid NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"opening_float_minor" integer DEFAULT 0 NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"close_mode" text,
	"close_reason" text,
	"counted_by_kind" jsonb,
	"z_report" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shifts_float_nonnegative" CHECK ("shifts"."opening_float_minor" >= 0),
	CONSTRAINT "shifts_close_parts_together" CHECK (("shifts"."closed_at" is null) = ("shifts"."closed_by" is null)
        and ("shifts"."closed_at" is null) = ("shifts"."close_mode" is null)),
	CONSTRAINT "shifts_close_mode_known" CHECK ("shifts"."close_mode" is null or "shifts"."close_mode" in ('normal', 'forced')),
	CONSTRAINT "shifts_forced_needs_reason" CHECK ("shifts"."close_mode" is distinct from 'forced'
        or ("shifts"."close_reason" is not null and "shifts"."close_reason" <> '')),
	CONSTRAINT "shifts_report_at_close" CHECK (("shifts"."closed_at" is null) = ("shifts"."z_report" is null))
);
--> statement-breakpoint
ALTER TABLE "branch_settings" ADD COLUMN "require_open_shift" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "shift_id" uuid;--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_approver_id_users_id_fk" FOREIGN KEY ("approver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_opened_by_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cash_movements_tenant_idx" ON "cash_movements" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "cash_movements_shift_idx" ON "cash_movements" USING btree ("shift_id");--> statement-breakpoint
CREATE INDEX "cash_movements_branch_created_idx" ON "cash_movements" USING btree ("branch_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "shifts_device_open_key" ON "shifts" USING btree ("device_id") WHERE "shifts"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "shifts_tenant_idx" ON "shifts" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "shifts_branch_opened_idx" ON "shifts" USING btree ("branch_id","opened_at");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "refunds_shift_idx" ON "refunds" USING btree ("shift_id");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_kind_with_payment" CHECK (("refunds"."payment_id" is null) = ("refunds"."kind" is null));--> statement-breakpoint
-- A closed shift is a financial record (M3-1): nothing edits or deletes it, and
-- the close itself is the only update a running shift ever takes. These
-- triggers hold that for any connection, as `audit_logs` is held append-only.
-- (Written by hand after `npm run db:generate`: drizzle-kit does not model triggers.)
CREATE OR REPLACE FUNCTION "ros_shifts_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'shifts are financial records: % is not allowed', TG_OP
      USING ERRCODE = 'restrict_check_violation';
  END IF;
  IF OLD."closed_at" IS NOT NULL THEN
    RAISE EXCEPTION 'a closed shift is frozen: % is not allowed', TG_OP
      USING ERRCODE = 'restrict_check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "shifts_closed_frozen"
  BEFORE UPDATE ON "shifts"
  FOR EACH ROW EXECUTE FUNCTION "ros_shifts_frozen"();
--> statement-breakpoint
CREATE TRIGGER "shifts_no_delete"
  BEFORE DELETE ON "shifts"
  FOR EACH ROW EXECUTE FUNCTION "ros_shifts_frozen"();
--> statement-breakpoint
CREATE TRIGGER "shifts_no_truncate"
  BEFORE TRUNCATE ON "shifts"
  FOR EACH STATEMENT EXECUTE FUNCTION "ros_shifts_frozen"();
