ALTER TABLE "device_credentials" ADD COLUMN "pending_credential_hash" text;--> statement-breakpoint
ALTER TABLE "device_credentials" ADD COLUMN "pending_credential_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "device_credentials" ADD COLUMN "rotation_v2" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "device_credentials_pending_hash_unique" ON "device_credentials" USING btree ("pending_credential_hash");--> statement-breakpoint
ALTER TABLE "device_credentials" ADD CONSTRAINT "device_credentials_pending_pair_check" CHECK (("device_credentials"."pending_credential_hash" IS NULL) = ("device_credentials"."pending_credential_expires_at" IS NULL));