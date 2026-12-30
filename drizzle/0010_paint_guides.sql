-- Replay-safe per the rule in scripts/migrate.mts: Neon's HTTP driver has no
-- transactions, so a failure part-way records nothing and the next run
-- replays from the top. The foreign keys are inline because ADD CONSTRAINT has
-- no IF NOT EXISTS; the names are the ones drizzle's snapshot expects.
CREATE TABLE IF NOT EXISTS "kit_paint_guide" (
	"id" serial PRIMARY KEY NOT NULL,
	"kit_id" integer NOT NULL,
	"manual_id" integer NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"guide" jsonb,
	"usage" jsonb,
	"started_at" timestamp with time zone NOT NULL,
	"built_at" timestamp with time zone,
	CONSTRAINT "kit_paint_guide_kit_id_kit_id_fk" FOREIGN KEY ("kit_id") REFERENCES "public"."kit"("id"),
	CONSTRAINT "kit_paint_guide_manual_id_kit_manual_id_fk" FOREIGN KEY ("manual_id") REFERENCES "public"."kit_manual"("id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "kit_paint_guide_manual_idx" ON "kit_paint_guide" USING btree ("manual_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "kit_paint_guide_kit_idx" ON "kit_paint_guide" USING btree ("kit_id");
