-- database-schema.sql — the COMPLETE current structure of jeeguru's
-- cloud database, as one SQL file. Generated 2026-12-10 from the live
-- database's own catalog after the hardening pass (migration 0008),
-- and verified: applying this file to an empty Postgres produces the
-- same tables, columns, constraints, indexes and access rules as
-- applying the migration set (see docs/REBUILD-DATABASE.md for the
-- drill record).
--
-- The migrations in migrations/ remain the living source — change the
-- schema by adding the next numbered migration, then refresh this
-- snapshot. This file exists so a human (or a future rebuild on a
-- system where the migration runner is unavailable) can recreate the
-- whole structure from one place.
--
-- Access posture baked in at the end: row-level security ON with no
-- policies on every table (the PostgREST API roles can see nothing),
-- and no table grants at all for the anon/authenticated roles. The
-- app connects directly to Postgres as the table owner and is
-- unaffected; service_role keeps its grants and bypasses RLS.

CREATE TABLE _jeerag_migrations (
    filename    text PRIMARY KEY,
    checksum    text NOT NULL,
    applied_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE accounts (
    id            text PRIMARY KEY,
    name          text NOT NULL,
    name_key      text NOT NULL UNIQUE,
    password_hash text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    imported_at   timestamptz,
    email         text,
    auth_user_id  uuid,
    CONSTRAINT accounts_name_len CHECK (char_length(name) BETWEEN 2 AND 40),
    CONSTRAINT accounts_name_key_lower CHECK (name_key = lower(name)),
    CONSTRAINT accounts_hash_argon2id
        CHECK (password_hash IS NULL OR password_hash LIKE '$argon2id$%')
);
CREATE UNIQUE INDEX accounts_email_key
    ON accounts (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX accounts_auth_user_id_key
    ON accounts (auth_user_id) WHERE auth_user_id IS NOT NULL;

CREATE TABLE settings (
    account_id text PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    payload    jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
    id           text PRIMARY KEY,
    account_id   text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at   timestamptz NOT NULL,
    last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_account_idx ON sessions (account_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

CREATE TABLE login_attempts (
    key          text PRIMARY KEY,
    failures     integer NOT NULL DEFAULT 0,
    window_start timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE chats (
    id         text PRIMARY KEY,
    account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    title      text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz
);
CREATE INDEX chats_account_updated_idx ON chats (account_id, updated_at DESC);

CREATE TABLE exchanges (
    id         text PRIMARY KEY,
    chat_id    text NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    seq        integer NOT NULL,
    payload    jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT exchanges_chat_seq_uniq UNIQUE (chat_id, seq)
);
CREATE INDEX exchanges_account_chat_idx ON exchanges (account_id, chat_id, seq);
CREATE INDEX exchanges_account_updated_idx ON exchanges (account_id, updated_at DESC);

CREATE TABLE generated_items (
    id          text PRIMARY KEY,
    account_id  text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    exchange_id text NOT NULL REFERENCES exchanges(id) ON DELETE CASCADE,
    kind        text NOT NULL,
    payload     jsonb NOT NULL,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT generated_items_exchange_kind_uniq UNIQUE (exchange_id, kind)
);
CREATE INDEX generated_items_account_idx ON generated_items (account_id, updated_at DESC);

CREATE TABLE deck_entries (
    id         text PRIMARY KEY,
    account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    payload    jsonb NOT NULL,
    status     text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz
);
CREATE INDEX deck_entries_account_updated_idx ON deck_entries (account_id, updated_at DESC);

CREATE TABLE runs (
    id           text PRIMARY KEY,
    account_id   text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    chat_id      text REFERENCES chats(id) ON DELETE SET NULL,
    kind         text NOT NULL,
    status       text NOT NULL DEFAULT 'running',
    request      jsonb,
    progress     jsonb,
    result       jsonb,
    error        text,
    heartbeat_at timestamptz NOT NULL DEFAULT now(),
    created_at   timestamptz NOT NULL DEFAULT now(),
    finished_at  timestamptz,
    CONSTRAINT runs_status_known
        CHECK (status IN ('running', 'done', 'failed'))
);
CREATE INDEX runs_account_created_idx ON runs (account_id, created_at DESC);
CREATE INDEX runs_live_heartbeat_idx ON runs (heartbeat_at) WHERE status = 'running';

CREATE TABLE pyq_attempts (
    id             text PRIMARY KEY,
    account_id     text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    session_id     text NOT NULL,
    qid            text NOT NULL,
    mode           text NOT NULL,
    picked         jsonb,
    correct_answer jsonb,
    is_correct     boolean NOT NULL DEFAULT false,
    is_partial     boolean NOT NULL DEFAULT false,
    score          double precision,
    max_score      double precision,
    time_spent_ms  bigint NOT NULL,
    checked_at     timestamptz NOT NULL,
    question_type  text NOT NULL DEFAULT '',
    exam           text NOT NULL DEFAULT '',
    year           integer NOT NULL DEFAULT 0,
    paper_key      text NOT NULL DEFAULT '',
    subject        text NOT NULL DEFAULT '',
    chapter_id     text NOT NULL DEFAULT '',
    topic_id       text NOT NULL DEFAULT '',
    created_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pyq_attempts_time_nonneg CHECK (time_spent_ms >= 0)
);
CREATE INDEX pyq_attempts_account_checked_idx
    ON pyq_attempts (account_id, checked_at DESC);
CREATE INDEX pyq_attempts_account_chapter_idx
    ON pyq_attempts (account_id, chapter_id);

CREATE TABLE walk_records (
    id              text PRIMARY KEY,
    account_id      text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    chat_id         text,
    walk_key        text NOT NULL,
    qid             text,
    question_text   text NOT NULL,
    question_norm   text NOT NULL,
    outcome         text NOT NULL DEFAULT 'abandoned',
    reached_end     boolean NOT NULL DEFAULT false,
    furthest_pct    integer NOT NULL DEFAULT 0,
    last_step       text NOT NULL DEFAULT '',
    seconds_watched integer NOT NULL DEFAULT 0,
    gates           jsonb NOT NULL DEFAULT '[]'::jsonb,
    detours         jsonb NOT NULL DEFAULT '[]'::jsonb,
    started_at      timestamptz,
    ended_at        timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT walk_records_pct_range
        CHECK (furthest_pct >= 0 AND furthest_pct <= 100),
    CONSTRAINT walk_records_seconds_nonneg
        CHECK (seconds_watched >= 0)
);
CREATE INDEX walk_records_account_chat_idx
    ON walk_records (account_id, chat_id, ended_at DESC);
CREATE INDEX walk_records_account_qid_idx
    ON walk_records (account_id, qid, ended_at DESC);
CREATE INDEX walk_records_account_ended_idx
    ON walk_records (account_id, ended_at DESC);

CREATE TABLE error_logs (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id    text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    dedupe_key    text NOT NULL,
    surface       text NOT NULL DEFAULT 'other',
    model         text NOT NULL DEFAULT '',
    provider_host text NOT NULL DEFAULT '',
    mode          text NOT NULL DEFAULT '',
    error_text    text NOT NULL DEFAULT '',
    status        integer,
    context       jsonb NOT NULL DEFAULT '{}'::jsonb,
    client_at     timestamptz,
    created_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT error_logs_surface_known
        CHECK (surface IN ('ask', 'walk', 'byo', 'tts', 'transport', 'other')),
    CONSTRAINT error_logs_text_cap
        CHECK (char_length(error_text) <= 1000),
    CONSTRAINT error_logs_status_range
        CHECK (status IS NULL OR (status >= 100 AND status <= 599)),
    CONSTRAINT error_logs_dedupe_unique UNIQUE (account_id, dedupe_key)
);
CREATE INDEX error_logs_created_idx
    ON error_logs (created_at DESC);
CREATE INDEX error_logs_account_created_idx
    ON error_logs (account_id, created_at DESC);
CREATE INDEX error_logs_surface_created_idx
    ON error_logs (surface, created_at DESC);

CREATE TABLE walk_cache (
    key        text PRIMARY KEY,
    payload    jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Row-level security ON, no policies, on every table: the API roles
-- are denied every row even where they hold a grant.
ALTER TABLE _jeerag_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts           ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings           ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions           ENABLE ROW LEVEL SECURITY;
ALTER TABLE login_attempts     ENABLE ROW LEVEL SECURITY;
ALTER TABLE chats              ENABLE ROW LEVEL SECURITY;
ALTER TABLE exchanges          ENABLE ROW LEVEL SECURITY;
ALTER TABLE generated_items    ENABLE ROW LEVEL SECURITY;
ALTER TABLE deck_entries       ENABLE ROW LEVEL SECURITY;
ALTER TABLE runs               ENABLE ROW LEVEL SECURITY;
ALTER TABLE pyq_attempts       ENABLE ROW LEVEL SECURITY;
ALTER TABLE walk_records       ENABLE ROW LEVEL SECURITY;
ALTER TABLE error_logs         ENABLE ROW LEVEL SECURITY;
CREATE TABLE user_reports (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    category   text NOT NULL DEFAULT 'other',
    message    text NOT NULL,
    page       text NOT NULL DEFAULT '',
    context    jsonb NOT NULL DEFAULT '{}'::jsonb,
    status     text NOT NULL DEFAULT 'new',
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT user_reports_category_known
        CHECK (category IN ('rendering', 'wrong-answer', 'broken', 'idea', 'other')),
    CONSTRAINT user_reports_message_len
        CHECK (char_length(message) BETWEEN 3 AND 2000),
    CONSTRAINT user_reports_status_known
        CHECK (status IN ('new', 'seen', 'fixed', 'wontfix'))
);
CREATE INDEX user_reports_created_idx ON user_reports (created_at DESC);
CREATE INDEX user_reports_account_created_idx ON user_reports (account_id, created_at DESC);
CREATE INDEX user_reports_status_created_idx ON user_reports (status, created_at DESC);

ALTER TABLE walk_cache         ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_reports       ENABLE ROW LEVEL SECURITY;

-- The unused API roles hold no grants (guarded, so this file also
-- applies to a plain Postgres where those roles do not exist).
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
