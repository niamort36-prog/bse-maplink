ALTER TABLE "mortar_shots" ADD COLUMN "kind" text DEFAULT 'he' NOT NULL;--> statement-breakpoint
ALTER TABLE "mortar_shots" ADD COLUMN "tail_lon" double precision;--> statement-breakpoint
ALTER TABLE "mortar_shots" ADD COLUMN "tail_lat" double precision;--> statement-breakpoint
ALTER TABLE "mortar_shots" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mortar_shots" ADD COLUMN "delay_sec" integer;