-- 0013_super_admin_second_owner.sql — second owner admin
-- Suyash order 2026-12-12: prabhusuyash6@gmail.com is also super
-- admin, alongside elixir.suyashprabhu@gmail.com (0011). Only the
-- hard-coded check widens; policies/grants from 0011 stay as-is
-- (SELECT-only, read-only). Server mirror: admin_panel.py
-- SUPER_ADMIN_EMAILS.

CREATE OR REPLACE FUNCTION public.jeeguru_is_super_admin()
RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT lower(coalesce(auth.jwt() ->> 'email', ''))
         IN ('elixir.suyashprabhu@gmail.com',
             'prabhusuyash6@gmail.com')
$$;
