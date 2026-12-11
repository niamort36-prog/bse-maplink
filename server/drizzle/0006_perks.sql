CREATE TABLE "perk_activations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"perk_id" text NOT NULL,
	"team_id" uuid NOT NULL,
	"membership_id" uuid,
	"launched_by" text NOT NULL,
	"lon" double precision NOT NULL,
	"lat" double precision NOT NULL,
	"radius" double precision NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"neutralized_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "perk_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"perk_id" text NOT NULL,
	"uses" integer,
	"allowed_levels" integer[] NOT NULL,
	"cooldown_sec" integer DEFAULT 300 NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "perk_activations" ADD CONSTRAINT "perk_activations_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "perk_activations" ADD CONSTRAINT "perk_activations_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "perk_activations" ADD CONSTRAINT "perk_activations_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "perk_grants" ADD CONSTRAINT "perk_grants_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "perk_grants" ADD CONSTRAINT "perk_grants_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "perk_activations_game_idx" ON "perk_activations" USING btree ("game_id","ends_at");--> statement-breakpoint
CREATE INDEX "perk_activations_team_idx" ON "perk_activations" USING btree ("team_id","perk_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "perk_grants_team_perk_idx" ON "perk_grants" USING btree ("team_id","perk_id");