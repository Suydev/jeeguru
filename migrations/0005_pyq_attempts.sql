-- 0005_pyq_attempts.sql — DRILLS-NOT-TESTS
-- The permanent home of per-question PYQ attempt records. Until now a
-- checked drill or daily-challenge question lived only in the student's
-- browser (localStorage jeerag:pyq-drill:v1), so per-question time died
-- with that browser. The same record now also lands here. Append-only:
-- one row per check event; id is the client's attemptId, so a retried
-- flush inserts nothing twice. The browser copy stays the read path for
-- drill stats and mastery — this table is the durable record.

CREATE TABLE pyq_attempts (
    id             text PRIMARY KEY,
    account_id     text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    session_id     text NOT NULL,
    qid            text NOT NULL,
    -- 'chapter' | 'attempt' | 'daily' — owned by the calling surface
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

-- Defence in depth, same as every other Track-8 table: RLS on with no
-- policy denies the PostgREST roles everything; the app connects as the
-- table owner over the pooler and is unaffected.
ALTER TABLE pyq_attempts ENABLE ROW LEVEL SECURITY;
