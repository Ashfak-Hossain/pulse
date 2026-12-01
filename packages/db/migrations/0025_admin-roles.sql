ALTER TABLE "app_user" DROP CONSTRAINT "app_user_role_valid";--> statement-breakpoint
ALTER TABLE "auth_session" DROP CONSTRAINT "auth_session_revoke_reason_valid";--> statement-breakpoint
ALTER TABLE "audit_log" DROP CONSTRAINT "audit_log_actor_campus_fk";
--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_id_app_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_user" ADD CONSTRAINT "app_user_role_valid" CHECK ("app_user"."role" in ('student', 'faculty', 'staff', 'operator', 'campus_admin', 'platform_admin'));--> statement-breakpoint
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_revoke_reason_valid" CHECK ("auth_session"."revoke_reason" in ('sign_out', 'sign_out_all', 'reuse_detected', 'suspended', 'deleted', 'role_changed'));