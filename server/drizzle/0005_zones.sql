CREATE TABLE "zones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"name" text NOT NULL,
	"shape" text NOT NULL,
	"type" text DEFAULT 'visual' NOT NULL,
	"geometry" geometry(Geometry, 4326) NOT NULL,
	"style" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"visibility" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"triggers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "zones" ADD CONSTRAINT "zones_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "zones_game_idx" ON "zones" USING btree ("game_id");--> statement-breakpoint
-- Index spatial : géofences évaluées à chaque position (§3.3).
CREATE INDEX "zones_geometry_gist" ON "zones" USING gist ("geometry");
