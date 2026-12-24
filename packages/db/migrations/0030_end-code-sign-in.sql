-- The DELETE is written by hand: codes for signing in have no use any more, and the new CHECK would
-- refuse them. They lived 10 minutes
DELETE FROM "email_otp" WHERE "purpose" = 'sign_in';--> statement-breakpoint
ALTER TABLE "email_otp" DROP CONSTRAINT "email_otp_purpose_valid";--> statement-breakpoint
ALTER TABLE "email_otp" ALTER COLUMN "purpose" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "email_otp" ADD CONSTRAINT "email_otp_purpose_valid" CHECK ("email_otp"."purpose" in ('register', 'reset'));