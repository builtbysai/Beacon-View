CREATE TABLE "reverse_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"installation_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"proof_hash" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"household_id" uuid,
	"requester_id" uuid,
	"source_key" text,
	"name" text,
	"device_id" uuid,
	CONSTRAINT "reverse_claims_code_hash_unique" UNIQUE("code_hash"),
	CONSTRAINT "reverse_claims_proof_hash_unique" UNIQUE("proof_hash"),
	CONSTRAINT "reverse_claims_window" CHECK ("reverse_claims"."expires_at"-"reverse_claims"."created_at" IN (interval '5 minutes',interval '10 minutes',interval '15 minutes')),
	CONSTRAINT "reverse_claims_state" CHECK (
  ("reverse_claims"."state" IN ('pending','rejected','cancelled','expired') AND num_nonnulls("reverse_claims"."household_id","reverse_claims"."requester_id","reverse_claims"."source_key","reverse_claims"."name","reverse_claims"."device_id")=0)
  OR ("reverse_claims"."state" IN ('requested','claimed') AND "reverse_claims"."household_id" IS NOT NULL AND "reverse_claims"."requester_id" IS NOT NULL
    AND "reverse_claims"."source_key" IS NOT NULL AND length(trim("reverse_claims"."source_key")) BETWEEN 1 AND 200
    AND "reverse_claims"."name" IS NOT NULL AND length(trim("reverse_claims"."name")) BETWEEN 1 AND 100
    AND ("reverse_claims"."state"='claimed')=("reverse_claims"."device_id" IS NOT NULL)))
);
--> statement-breakpoint
ALTER TABLE "reverse_claims" ADD CONSTRAINT "reverse_claims_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reverse_claims" ADD CONSTRAINT "reverse_claims_requester_id_users_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reverse_claims" ADD CONSTRAINT "reverse_claims_device_id_cameras_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."cameras"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reverse_claims_active_installation" ON "reverse_claims" USING btree ("installation_id") WHERE "reverse_claims"."state" IN ('pending','requested');--> statement-breakpoint
CREATE INDEX "reverse_claims_expiry" ON "reverse_claims" USING btree ("expires_at");