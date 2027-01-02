CREATE TABLE "user_authenticator" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"campus_id" uuid NOT NULL,
	"secret_sealed" text NOT NULL,
	"last_used_step" integer NOT NULL,
	"recovery_code_hashes" text[] NOT NULL,
	"turned_on_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_authenticator_secret_sealed" CHECK ("user_authenticator"."secret_sealed" ~ '^v1[.][A-Za-z0-9_-]{80}$'),
	CONSTRAINT "user_authenticator_recovery_hashes_hex" CHECK (array_to_string("user_authenticator"."recovery_code_hashes", '') ~ '^([0-9a-f]{64}){0,10}$')
);
--> statement-breakpoint
ALTER TABLE "user_authenticator" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "auth_session" DROP CONSTRAINT "auth_session_revoke_reason_valid";--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN "second_factor" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "user_authenticator" ADD CONSTRAINT "user_authenticator_campus_id_campus_id_fk" FOREIGN KEY ("campus_id") REFERENCES "public"."campus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_authenticator" ADD CONSTRAINT "user_authenticator_user_campus_fk" FOREIGN KEY ("user_id","campus_id") REFERENCES "public"."app_user"("id","campus_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_revoke_reason_valid" CHECK ("auth_session"."revoke_reason" in ('sign_out', 'sign_out_all', 'reuse_detected', 'suspended', 'deleted', 'role_changed', 'password_reset', 'authenticator_changed'));--> statement-breakpoint
CREATE POLICY "user_authenticator_campus" ON "user_authenticator" AS PERMISSIVE FOR ALL TO "pulse_app" USING ("user_authenticator"."campus_id" = nullif(current_setting('app.campus_id', true), '')::uuid) WITH CHECK ("user_authenticator"."campus_id" = nullif(current_setting('app.campus_id', true), '')::uuid);