-- 0011_super_admin.sql — SUPER ADMIN (Suyash only, read-only)
-- Hard-coded owner email in Supabase itself. Direct API (PostgREST)
-- reads of student tables are allowed ONLY when the signed-in JWT
-- email is exactly this address. Everyone else: RLS denies all.
-- The app server repeats the same check (admin_panel.py) from the
-- accounts table. No insert/update/delete policy for anyone here:
-- admin is read-only. Every panel open (and denied attempt) lands
-- in admin_audit_log. Grants are rebuilt from zero below: a fresh
-- Supabase project hands anon/authenticated broad table privileges
-- by default, so ALL privileges are revoked from PUBLIC, anon and
-- authenticated first, then SELECT alone is granted back to
-- authenticated (the RLS policy still decides whose rows). The
-- server's own role (postgres/service_role) is untouched.

CREATE OR REPLACE FUNCTION public.jeeguru_is_super_admin()
RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT lower(coalesce(auth.jwt() ->> 'email', ''))
         = 'elixir.suyashprabhu@gmail.com'
$$;

CREATE TABLE IF NOT EXISTS admin_audit_log (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    admin_account_id text NOT NULL,
    action           text NOT NULL,
    target           text NOT NULL DEFAULT '',
    created_at       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE admin_audit_log ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['accounts','chats','exchanges','settings',
      'deck_entries','pyq_attempts','user_reports','admin_audit_log']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS super_admin_read ON %I', t);
    EXECUTE format(
      'CREATE POLICY super_admin_read ON %I FOR SELECT '
      'TO authenticated USING (public.jeeguru_is_super_admin())', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
      EXECUTE format('REVOKE ALL ON %I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
      EXECUTE format('REVOKE ALL ON %I FROM authenticated', t);
      EXECUTE format('GRANT SELECT ON %I TO authenticated', t);
    END IF;
  END LOOP;
END $$;
