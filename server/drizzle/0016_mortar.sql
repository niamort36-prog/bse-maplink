CREATE TABLE "mortar_positions" (
	"game_id" uuid NOT NULL,
	"bsm_team" text NOT NULL,
	"lon" double precision NOT NULL,
	"lat" double precision NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mortar_positions_game_id_bsm_team_pk" PRIMARY KEY("game_id","bsm_team")
);
--> statement-breakpoint
CREATE TABLE "mortar_shots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"bsm_key" text NOT NULL,
	"bsm_team" text NOT NULL,
	"team_id" uuid,
	"start_lon" double precision NOT NULL,
	"start_lat" double precision NOT NULL,
	"end_lon" double precision NOT NULL,
	"end_lat" double precision NOT NULL,
	"radius" double precision NOT NULL,
	"by" text,
	"impact_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"hit_count" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mortar_positions" ADD CONSTRAINT "mortar_positions_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mortar_shots" ADD CONSTRAINT "mortar_shots_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mortar_shots" ADD CONSTRAINT "mortar_shots_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mortar_shots_key_idx" ON "mortar_shots" USING btree ("game_id","bsm_key");--> statement-breakpoint
CREATE INDEX "mortar_shots_game_idx" ON "mortar_shots" USING btree ("game_id","impact_at");