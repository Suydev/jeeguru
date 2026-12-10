-- 0008_db_hardening.sql — DATABASE HARDENING (full audit, 2026-12-10)
-- The audit compared the live database against this migration set
-- object by object. The schema itself matched exactly — every table,
-- column, default, constraint and index the files describe is what is
-- live, and the tracker checksums for 0001-0005 match their files.
-- What was wrong lived in the access layer and in the ledger:
--
-- 1. THE LEDGER WAS UNPROTECTED. Every data table has row-level
--    security switched ON with no policies, which denies the
--    PostgREST roles (anon / authenticated) every row. But the
--    _jeerag_migrations ledger itself was created (in 0001) without
--    RLS — and Supabase's default grants hand anon/authenticated full
--    read/write on every public table. Anyone holding the project's
--    public anon key could read, rewrite or wipe the migration
--    ledger through the API. Fix: RLS on for the ledger too, like
--    every other table.
--
-- 2. THE API ROLES HELD FULL GRANTS ON EVERY TABLE. Supabase grants
--    anon/authenticated SELECT/INSERT/UPDATE/DELETE (and more) on
--    public tables by default. jeerag never uses those roles: the app
--    connects directly to Postgres as the table owner, the backups
--    run through the Management API, and Supabase Auth works inside
--    its own schema. RLS was the only lock; this file also removes
--    the grants, so the API roles hold nothing at all — and tightens
--    default privileges so a future table does not silently
--    re-inherit them. (service_role keeps its grants on purpose: it
--    bypasses RLS by design and its key is a server-only secret.)
--    The revokes run inside a guarded block so this file still
--    applies cleanly to a plain Postgres, where those roles do not
--    exist — the one-command rebuild keeps working everywhere.
--
-- 3. THE LEDGER WAS BEHIND. 0006 and both 0007 files were applied to
--    the live database but never recorded — their tables exist and
--    match their files exactly. Their rows are backfilled below with
--    the files' true sha256 checksums, so the rebuild script's
--    applied/pending view is honest again. ON CONFLICT DO NOTHING
--    keeps this file safe on a fresh rebuild, where the script
--    records those files itself before reaching this one.

-- (1) the ledger gets the same protection as every data table
ALTER TABLE _jeerag_migrations ENABLE ROW LEVEL SECURITY;

-- (2) the unused API roles lose their default grants, now and by default
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon';
        EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon';
        EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon';
        EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated';
        EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated';
        EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated';
        EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated';
    END IF;
END $$;

-- (3) backfill the three applied-but-unrecorded migrations
INSERT INTO _jeerag_migrations (filename, checksum) VALUES
    ('0006_walk_records.sql',
     'd6c89044ea405e80d0b022c3aecc5b971fa8b2281380346875c7f961ec8ef4f3'),
    ('0007_error_logs.sql',
     '636e315ba30264366c45ac1845206d1efeb8982438797f2ae0486c24f6323141'),
    ('0007_walk_cache.sql',
     'f6a800d3871c3c40b87e1cac3a2c140a91c9d0b855adaa68b7ff8ccde770e9da')
ON CONFLICT (filename) DO NOTHING;
