CREATE TABLE "br_state" (
	"game_id" uuid PRIMARY KEY NOT NULL,
	"seed" integer NOT NULL,
	"played_ms" integer DEFAULT 0 NOT NULL,
	"eliminated" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"victory_team_id" uuid,
	"victory_membership_id" uuid,
	"victory_name" text,
	"victory_reason" text,
	"victory_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "br_state" ADD CONSTRAINT "br_state_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "br_state" ADD CONSTRAINT "br_state_victory_team_id_teams_id_fk" FOREIGN KEY ("victory_team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "br_state" ADD CONSTRAINT "br_state_victory_membership_id_memberships_id_fk" FOREIGN KEY ("victory_membership_id") REFERENCES "public"."memberships"("id") ON DELETE set null ON UPDATE no action;