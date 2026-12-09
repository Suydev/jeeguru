-- 0004_auth_link.sql — Supabase Auth migration (Suyash's chosen route,
-- 2026-12-09). Additive only: the accounts table stays forever as the
-- link/profile record; nothing is deleted, rewritten or re-keyed.
--
-- email:        the address a student signs up / claims with (NULL until
--               a legacy account claims or a new account signs up).
-- auth_user_id: the Supabase Auth (auth.users) id this account is linked
--               to (NULL until linked). Data tables keep keying rows by
--               the unchanged text accounts.id.
-- password_hash becomes nullable: new accounts live entirely in
-- Supabase Auth and have no argon2id hash. Legacy rows keep theirs; the
-- claim step verifies against it once, then the account moves to Auth.

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS auth_user_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_key
    ON accounts (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS accounts_auth_user_id_key
    ON accounts (auth_user_id) WHERE auth_user_id IS NOT NULL;

ALTER TABLE accounts ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_hash_argon2id;
ALTER TABLE accounts ADD CONSTRAINT accounts_hash_argon2id
    CHECK (password_hash IS NULL OR password_hash LIKE '$argon2id$%');
