CREATE TABLE "game_covers" (
	"game_id" uuid PRIMARY KEY NOT NULL,
	"mime" text NOT NULL,
	"image" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "game_covers" ADD CONSTRAINT "game_covers_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;