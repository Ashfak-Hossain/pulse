CREATE TABLE "user_password" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"campus_id" uuid NOT NULL,
	"password_hash" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_password_hash_argon2id" CHECK ("user_password"."password_hash" ~ '^[$]argon2id[$]v=19[$]m=[0-9]+,t=[0-9]+,p=[0-9]+[$][A-Za-z0-9+/]{22,}[$][A-Za-z0-9+/]{43,}$')
);
--> statement-breakpoint
ALTER TABLE "user_password" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "email_otp" ADD COLUMN "purpose" text DEFAULT 'sign_in' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_password" ADD CONSTRAINT "user_password_campus_id_campus_id_fk" FOREIGN KEY ("campus_id") REFERENCES "public"."campus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_password" ADD CONSTRAINT "user_password_user_campus_fk" FOREIGN KEY ("user_id","campus_id") REFERENCES "public"."app_user"("id","campus_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_otp" ADD CONSTRAINT "email_otp_purpose_valid" CHECK ("email_otp"."purpose" in ('sign_in', 'register'));--> statement-breakpoint
CREATE POLICY "user_password_campus" ON "user_password" AS PERMISSIVE FOR ALL TO "pulse_app" USING ("user_password"."campus_id" = nullif(current_setting('app.campus_id', true), '')::uuid) WITH CHECK ("user_password"."campus_id" = nullif(current_setting('app.campus_id', true), '')::uuid);