ALTER TABLE "auth_session" DROP CONSTRAINT "auth_session_revoke_reason_valid";--> statement-breakpoint
ALTER TABLE "email_otp" DROP CONSTRAINT "email_otp_purpose_valid";--> statement-breakpoint
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_revoke_reason_valid" CHECK ("auth_session"."revoke_reason" in ('sign_out', 'sign_out_all', 'reuse_detected', 'suspended', 'deleted', 'role_changed', 'password_reset'));--> statement-breakpoint
ALTER TABLE "email_otp" ADD CONSTRAINT "email_otp_purpose_valid" CHECK ("email_otp"."purpose" in ('sign_in', 'register', 'reset'));