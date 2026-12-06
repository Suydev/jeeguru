-- 0003_runs.sql — TRACK-8 ACCOUNTS-CLOUD
-- Transient generation state, so a reload never kills a running
-- generation. A run is NOT a second archive of user data: its finished
-- result is stored once in the chat it belongs to (generated_items), and
-- a run whose heartbeat_at is older than the function's maximum duration
-- reads as failed, never as running forever.

CREATE TABLE runs (
    id           text PRIMARY KEY,
    account_id   text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    chat_id      text REFERENCES chats(id) ON DELETE SET NULL,
    -- 'answer' | 'walk' | ... owned by the calling track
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
-- stale-run sweep: only live rows are ever scanned
CREATE INDEX runs_live_heartbeat_idx ON runs (heartbeat_at) WHERE status = 'running';

ALTER TABLE runs ENABLE ROW LEVEL SECURITY;
