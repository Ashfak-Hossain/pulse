-- Custom migration, written by hand: what pulse_app may do with an authenticator. It adds one,
-- replaces it, uses it up code by code, and deletes it when the user turns it off. It never moves
-- one to another user, which would let that user's app sign in to the account.
-- auth_session.second_factor needs nothing here: 0017 lists the columns pulse_app may update, and a
-- session that could gain it later would open the admin routes without a code
REVOKE UPDATE ON user_authenticator FROM pulse_app;
--> statement-breakpoint
GRANT UPDATE (secret_sealed, last_used_step, recovery_code_hashes, turned_on_at) ON user_authenticator TO pulse_app;
