ALTER TABLE "combo_group_items" ADD COLUMN "is_default" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "modifier_options" ADD COLUMN "station_id" uuid;--> statement-breakpoint
ALTER TABLE "modifier_options" ADD CONSTRAINT "modifier_options_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "combo_group_items_group_default_key" ON "combo_group_items" USING btree ("combo_group_id") WHERE "combo_group_items"."is_default";--> statement-breakpoint
CREATE INDEX "modifier_options_station_idx" ON "modifier_options" USING btree ("station_id");--> statement-breakpoint
CREATE UNIQUE INDEX "modifier_options_group_default_key" ON "modifier_options" USING btree ("modifier_group_id") WHERE "modifier_options"."archived_at" is null and "modifier_options"."is_default";