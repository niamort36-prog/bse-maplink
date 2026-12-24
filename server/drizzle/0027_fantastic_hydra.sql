ALTER TABLE "missions" ADD COLUMN "phases" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "missions" ADD COLUMN "progressive" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "missions" ADD COLUMN "icons" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "missions" ADD COLUMN "zone_id" uuid;--> statement-breakpoint
ALTER TABLE "missions" ADD COLUMN "duration_min" integer;--> statement-breakpoint
ALTER TABLE "missions" ADD COLUMN "fail_on_timeout" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "missions" ADD COLUMN "due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "missions" ADD COLUMN "remaining_ms" integer;--> statement-breakpoint
ALTER TABLE "missions" ADD COLUMN "reward_score" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "missions" ADD COLUMN "reward_command" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "missions" ADD COLUMN "launch" jsonb;--> statement-breakpoint
ALTER TABLE "missions" ADD COLUMN "report" jsonb;--> statement-breakpoint
ALTER TABLE "missions" ADD CONSTRAINT "missions_zone_id_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."zones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Objectifs existants → phases (D120) ; `progressive` reste faux : rien ne disparaît chez les joueurs.
UPDATE "missions" SET "phases" = (
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'text', o.v, 'photoIds', '[]'::jsonb, 'icons', '[]'::jsonb, 'doneAt', NULL) ORDER BY o.i), '[]'::jsonb)
  FROM jsonb_array_elements_text("objectives") WITH ORDINALITY AS o(v, i)
);
