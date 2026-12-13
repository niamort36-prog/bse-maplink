CREATE TABLE "command_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"reason" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rush_state" (
	"game_id" uuid PRIMARY KEY NOT NULL,
	"captured" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"progress" double precision DEFAULT 0 NOT NULL,
	"played_ms" integer DEFAULT 0 NOT NULL,
	"victory_side" text,
	"victory_team_id" uuid,
	"victory_reason" text,
	"victory_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "command_ledger" ADD CONSTRAINT "command_ledger_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "command_ledger" ADD CONSTRAINT "command_ledger_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rush_state" ADD CONSTRAINT "rush_state_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rush_state" ADD CONSTRAINT "rush_state_victory_team_id_teams_id_fk" FOREIGN KEY ("victory_team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "command_ledger_team_idx" ON "command_ledger" USING btree ("game_id","team_id","at");