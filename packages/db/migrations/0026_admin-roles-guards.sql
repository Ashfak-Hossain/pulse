-- Custom migration, written by hand: how roles change. Migration 0024 kept app_user.role out of
-- pulse_app's reach so that no bug in a profile endpoint can change what a user may do. Admin
-- appointment keeps that promise: the app still has no UPDATE on role, and calls
-- set_user_role(), which checks the actor in the database itself.
--
-- Every guard here skips its check only for the table owner (the migration role, the admin:grant
-- CLI, psql as owner), never "for everyone but pulse_app": a login that holds pulse_app's rights
-- under another name (a pooler user, a renamed role) must be checked like pulse_app.
--
-- A new account made by anyone but the owner starts as a pending student, so no insert can create
-- an admin. A trigger, not a column grant: Drizzle names every column in an INSERT (sending
-- DEFAULT for the ones not set), and naming a column needs the grant even for DEFAULT
CREATE FUNCTION app_user_insert_by_app() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT pg_has_role(current_user, (SELECT relowner FROM pg_class WHERE oid = 'public.app_user'::regclass), 'MEMBER')
    AND (NEW.role <> 'student' OR NEW.status <> 'pending_profile') THEN
    RAISE EXCEPTION 'the app creates users only as pending students'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER app_user_insert_by_app BEFORE INSERT ON app_user
FOR EACH ROW EXECUTE FUNCTION app_user_insert_by_app();
--> statement-breakpoint
-- Same rule for migration 0024's status guard, which compared the role name and so let any
-- other non-owner login change a status freely
CREATE OR REPLACE FUNCTION app_user_status_by_app() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT pg_has_role(current_user, (SELECT relowner FROM pg_class WHERE oid = 'public.app_user'::regclass), 'MEMBER')
    AND NEW.status IS DISTINCT FROM OLD.status
    AND (OLD.status, NEW.status) IS DISTINCT FROM ('pending_profile', 'active') THEN
    RAISE EXCEPTION 'the app may only move app_user.status from pending_profile to active'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Changes one user's role and returns the role they had. SECURITY DEFINER so it may write a
-- column pulse_app may not; everything it allows is checked here:
-- - Anyone but the owner must name an actor who is a live platform admin. The actor's row is
--   locked (FOR SHARE), so a platform admin being demoted at the same moment either finishes
--   first (and this check then refuses) or waits until this change is done. The actor id comes
--   from the API's authenticated session: this checks that id, it does not authenticate anyone.
-- - The target must be a user of the campus the transaction names (withCampus), so a
--   cross-campus change always says which campus it is for. Only a live user can be made an
--   admin; taking a role away works on a suspended one too, or unsuspending would restore it.
-- Each refusal names a CONSTRAINT, so the API maps exactly these errors and nothing else.
-- Search path pinned and every table qualified, so nobody can slip in a table of their own
CREATE FUNCTION set_user_role(p_user_id uuid, p_role text, p_actor_id uuid) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  previous text;
  current_status text;
BEGIN
  IF NOT pg_has_role(session_user, (SELECT relowner FROM pg_class WHERE oid = 'public.app_user'::regclass), 'MEMBER') THEN
    PERFORM 1 FROM public.app_user
    WHERE id = p_actor_id AND role = 'platform_admin' AND status IN ('pending_profile', 'active')
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'only a platform admin may change roles'
        USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'set_user_role_actor';
    END IF;
  END IF;

  SELECT role, status INTO previous, current_status FROM public.app_user
  WHERE id = p_user_id
    AND campus_id = nullif(current_setting('app.campus_id', true), '')::uuid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'no user with that id in this campus'
      USING ERRCODE = 'no_data_found', CONSTRAINT = 'set_user_role_target';
  END IF;

  IF p_role IN ('campus_admin', 'platform_admin')
    AND current_status NOT IN ('pending_profile', 'active') THEN
    RAISE EXCEPTION 'only a live user can be made an admin'
      USING ERRCODE = 'object_not_in_prerequisite_state', CONSTRAINT = 'set_user_role_live_target';
  END IF;

  IF previous IS DISTINCT FROM p_role THEN
    UPDATE public.app_user SET role = p_role WHERE id = p_user_id;
  END IF;

  RETURN previous;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION set_user_role(uuid, text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION set_user_role(uuid, text, uuid) TO pulse_app;
--> statement-breakpoint
-- Pulse must never lose its last platform admin: nobody could create campuses or appoint admins,
-- and only the CLI on the server could recover. A trigger, not a service check, so it also holds
-- for the CLI, psql and any future suspend or delete endpoint.
-- The count must see every campus, so the function runs as the owner (RLS does not apply to it)
-- and does nothing but count. The advisory lock makes two demotions run one after the other:
-- the second waits, then counts with a fresh snapshot that sees the first one committed. That
-- fresh snapshot exists only under READ COMMITTED (a REPEATABLE READ transaction keeps its first
-- snapshot, and two demotions could both pass), so any other isolation level is refused.
-- A pending_profile platform admin counts as one: the CLI's first admin is pending until they
-- sign in. Accounts are soft-deleted (status 'deleted'), so DELETE needs no trigger
CREATE FUNCTION keep_one_platform_admin() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'demote a platform admin only under READ COMMITTED'
      USING ERRCODE = 'invalid_transaction_state', CONSTRAINT = 'keep_one_platform_admin_isolation';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('app_user.platform_admin'));

  IF NOT EXISTS (
    SELECT 1 FROM public.app_user
    WHERE role = 'platform_admin' AND status IN ('pending_profile', 'active')
  ) THEN
    RAISE EXCEPTION 'the last platform admin cannot be removed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'keep_one_platform_admin';
  END IF;

  RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION keep_one_platform_admin() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER keep_one_platform_admin AFTER UPDATE OF role, status ON app_user
FOR EACH ROW
WHEN (
  OLD.role = 'platform_admin'
  AND OLD.status IN ('pending_profile', 'active')
  AND (NEW.role <> 'platform_admin' OR NEW.status NOT IN ('pending_profile', 'active'))
)
EXECUTE FUNCTION keep_one_platform_admin();
