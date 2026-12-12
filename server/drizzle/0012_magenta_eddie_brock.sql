CREATE TABLE "flag_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flag_tags_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "flags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game_id" uuid NOT NULL,
	"name" text NOT NULL,
	"lon" double precision NOT NULL,
	"lat" double precision NOT NULL,
	"owner_team_id" uuid,
	"orga_locked" boolean DEFAULT false NOT NULL,
	"prerequisites" jsonb DEFAULT '{"flagIds":[],"mode":"all"}'::jsonb NOT NULL,
	"tag_id" uuid,
	"captured_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "perk_activations" ADD COLUMN "flag_id" uuid;--> statement-breakpoint
ALTER TABLE "flag_tags" ADD CONSTRAINT "flag_tags_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flags" ADD CONSTRAINT "flags_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flags" ADD CONSTRAINT "flags_owner_team_id_teams_id_fk" FOREIGN KEY ("owner_team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flags" ADD CONSTRAINT "flags_tag_id_flag_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."flag_tags"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "flag_tags_account_idx" ON "flag_tags" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "flags_game_idx" ON "flags" USING btree ("game_id");--> statement-breakpoint
CREATE UNIQUE INDEX "flags_game_tag_idx" ON "flags" USING btree ("game_id","tag_id");--> statement-breakpoint
ALTER TABLE "perk_activations" ADD CONSTRAINT "perk_activations_flag_id_flags_id_fk" FOREIGN KEY ("flag_id") REFERENCES "public"."flags"("id") ON DELETE set null ON UPDATE no action;