-- 0006_walk_records.sql — WALK MEMORY
-- What happened inside a guided walk (the interactive step-by-step
-- solution), kept so the teacher remembers it in later conversation:
-- which question was walked, whether the student finished or left
-- part-way, what they picked at each your-turn gate (right or wrong,
-- in order), where they opened the simpler explanation, and how long
-- they watched. One row per walk engagement; the client generates the
-- id when the walk opens and re-sends the whole snapshot when the
-- walk closes, so the upsert below always lands the latest, fullest
-- version of the same engagement — a retried send changes nothing.
--
-- chat_id is deliberately NOT a foreign key: a walk can belong to a
-- chat that exists only on the student's device so far (chats sync
-- lazily), and a memory must never be rejected because its chat has
-- not synced yet. It is the client's chat id, the same key the
-- on-device chat store and the brief store use.
--
-- Nothing in this table is ever shown to the student. It is context
-- for the teacher only, read back per ask by walk_records.py.

CREATE TABLE walk_records (
    id              text PRIMARY KEY,
    account_id      text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    chat_id         text,
    -- the walk request key (question + answer + scope + attempt hash)
    walk_key        text NOT NULL,
    -- bank question id when the walked question is a known PYQ
    qid             text,
    question_text   text NOT NULL,
    -- normalised question words, for same-question matching at ask time
    question_norm   text NOT NULL,
    -- 'finished' | 'abandoned' — derived server-side from reached_end
    outcome         text NOT NULL DEFAULT 'abandoned',
    reached_end     boolean NOT NULL DEFAULT false,
    furthest_pct    integer NOT NULL DEFAULT 0,
    last_step       text NOT NULL DEFAULT '',
    seconds_watched integer NOT NULL DEFAULT 0,
    -- [{ask_id, step, prompt, options, correct_text, picked, results,
    --   first_try_correct, hints}] — one entry per your-turn gate
    gates           jsonb NOT NULL DEFAULT '[]'::jsonb,
    -- [{step, title, opens}] — simpler-explanation detours the
    -- student opened, with how often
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

-- Defence in depth, same as every other Track-8 table: RLS on with no
-- policy denies the PostgREST roles everything; the app connects as the
-- table owner over the pooler and is unaffected.
ALTER TABLE walk_records ENABLE ROW LEVEL SECURITY;
