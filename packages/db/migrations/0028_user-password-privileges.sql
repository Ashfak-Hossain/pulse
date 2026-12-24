-- Custom migration, written by hand: what pulse_app may do with a password hash. It adds one when
-- an account is created and replaces it later. It never deletes one (account deletion, S73, needs
-- its own way to erase it), and never moves a hash to another user, which would hand over the account
REVOKE DELETE, UPDATE ON user_password FROM pulse_app;
--> statement-breakpoint
GRANT UPDATE (password_hash) ON user_password TO pulse_app;
--> statement-breakpoint
-- Same trigger as term and section (migration 0012): updated_at changes only when a column did
CREATE TRIGGER user_password_set_updated_at BEFORE UPDATE ON user_password
FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION set_updated_at();
