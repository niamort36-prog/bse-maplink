CREATE TABLE "map_overlays" (
	"id" uuid PRIMARY KEY NOT NULL,
	"game_id" uuid NOT NULL,
	"name" text NOT NULL,
	"mime" text NOT NULL,
	"image" "bytea" NOT NULL,
	"image_width" integer NOT NULL,
	"image_height" integer NOT NULL,
	"placement" jsonb NOT NULL,
	"visibility" text DEFAULT 'all' NOT NULL,
	"team_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "map_overlays" ADD CONSTRAINT "map_overlays_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "map_overlays" ADD CONSTRAINT "map_overlays_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "map_overlays_game_idx" ON "map_overlays" USING btree ("game_id");