ALTER TABLE "games" ADD COLUMN "ended_at" timestamp with time zone;
--> statement-breakpoint
-- Parties déjà finies : la conservation part de cette mise à jour, jamais d'un effacement immédiat (D68).
UPDATE "games" SET "ended_at" = now() WHERE "kind" = 'standard' AND "status" IN ('ended', 'archived');
