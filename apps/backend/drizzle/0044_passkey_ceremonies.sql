CREATE TABLE "account_passkeys" (
	"credential_id" text PRIMARY KEY NOT NULL,
	"rp_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"public_key" "bytea" NOT NULL,
	"counter" bigint NOT NULL,
	"device_type" text NOT NULL,
	"backed_up" boolean NOT NULL,
	"transports" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "account_passkeys_counter_range" CHECK ("account_passkeys"."counter" >= 0 and "account_passkeys"."counter" <= 4294967295),
	CONSTRAINT "account_passkeys_device_type" CHECK ("account_passkeys"."device_type" in ('singleDevice', 'multiDevice')),
	CONSTRAINT "account_passkeys_label_length" CHECK (char_length("account_passkeys"."label") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "passkey_ceremonies" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"challenge" text NOT NULL,
	"purpose" text NOT NULL,
	"user_id" uuid,
	"session_id" uuid,
	"origin" text NOT NULL,
	"rp_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "passkey_ceremonies_purpose_binding" CHECK (("passkey_ceremonies"."purpose" = 'signin' AND "passkey_ceremonies"."user_id" IS NULL AND "passkey_ceremonies"."session_id" IS NULL) OR ("passkey_ceremonies"."purpose" IN ('register', 'reauth') AND "passkey_ceremonies"."user_id" IS NOT NULL AND "passkey_ceremonies"."session_id" IS NOT NULL)),
	CONSTRAINT "passkey_ceremonies_expiry" CHECK ("passkey_ceremonies"."expires_at" > "passkey_ceremonies"."created_at")
);
--> statement-breakpoint
ALTER TABLE "account_passkeys" ADD CONSTRAINT "account_passkeys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passkey_ceremonies" ADD CONSTRAINT "passkey_ceremonies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passkey_ceremonies" ADD CONSTRAINT "passkey_ceremonies_session_id_browser_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."browser_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_passkeys_user_idx" ON "account_passkeys" USING btree ("user_id","rp_id");--> statement-breakpoint
CREATE INDEX "passkey_ceremonies_expiry_idx" ON "passkey_ceremonies" USING btree ("expires_at");