CREATE TABLE "flag_score_state" (
	"game_id" uuid PRIMARY KEY NOT NULL,
	"played_ms" integer DEFAULT 0 NOT NULL,
	"victory_team_id" uuid,
	"victory_reason" text,
	"victory_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "flag_scores" (
	"game_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"points" double precision DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flag_scores_game_id_team_id_pk" PRIMARY KEY("game_id","team_id")
);
--> statement-breakpoint
ALTER TABLE "flags" ADD COLUMN "value" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "flag_score_state" ADD CONSTRAINT "flag_score_state_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flag_score_state" ADD CONSTRAINT "flag_score_state_victory_team_id_teams_id_fk" FOREIGN KEY ("victory_team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flag_scores" ADD CONSTRAINT "flag_scores_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flag_scores" ADD CONSTRAINT "flag_scores_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;