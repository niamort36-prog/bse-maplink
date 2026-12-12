CREATE TABLE "escort_state" (
	"game_id" uuid PRIMARY KEY NOT NULL,
	"progress" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"done" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"inside" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"played_ms" integer DEFAULT 0 NOT NULL,
	"victory_side" text,
	"victory_team_id" uuid,
	"victory_reason" text,
	"victory_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "escort_state" ADD CONSTRAINT "escort_state_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "escort_state" ADD CONSTRAINT "escort_state_victory_team_id_teams_id_fk" FOREIGN KEY ("victory_team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;