ALTER TABLE "games" ADD COLUMN "parent_game_id" uuid;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_parent_game_id_games_id_fk" FOREIGN KEY ("parent_game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "games_parent_idx" ON "games" USING btree ("parent_game_id");