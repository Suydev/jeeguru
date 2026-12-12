-- 0010_user_reports.sql — STUDENT REPORTS
-- The Report button (More menu) stores what a student tells us is
-- wrong: rendering errors, wrong answers/keys, broken screens, ideas.
-- One row per report. The account comes from the session server-side
-- (user_reports.record), never from the request body.
--
-- Access posture, same as every other table: RLS ON with no policy
-- denies the PostgREST anon/authenticated roles every row; the app
-- connects as table owner over the pooler and is unaffected. No
-- student can read another student's reports through the API.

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
        CHECK (category IN ('rendering', 'wrong-answer', 'broken',
                            'idea', 'other')),
    CONSTRAINT user_reports_message_len
        CHECK (char_length(message) BETWEEN 3 AND 2000),
    CONSTRAINT user_reports_status_known
        CHECK (status IN ('new', 'seen', 'fixed', 'wontfix'))
);
CREATE INDEX user_reports_created_idx
    ON user_reports (created_at DESC);
CREATE INDEX user_reports_account_created_idx
    ON user_reports (account_id, created_at DESC);
CREATE INDEX user_reports_status_created_idx
    ON user_reports (status, created_at DESC);

ALTER TABLE user_reports ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE ALL ON user_reports FROM anon';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE 'REVOKE ALL ON user_reports FROM authenticated';
    END IF;
END $$;
