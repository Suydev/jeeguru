-- 0007: persistent shared cache for generated solution walks.
--
-- A walk is generated from (question, answer, kind) only — it carries
-- no student data (the attempt echo is re-applied at serve time), so
-- one row serves every student who asks about the same question. The
-- app reads and writes this table through the service-role connection
-- (cloud_store), exactly like walk_records; row-level security stays
-- enabled with no policies, which denies the anon/authenticated roles
-- while the service role bypasses RLS.

create table if not exists public.walk_cache (
    key text primary key,
    payload jsonb not null,
    created_at timestamptz not null default now()
);

alter table public.walk_cache enable row level security;
