-- 0009_usage_days.sql — SHARED-LANE DAILY FREE LIMIT
-- One row per account per India day counting shared-lane teacher
-- answers and walk generations (free_limit.py). A student's own
-- (BYO) model is never counted. Rows are tiny and old days can be
-- pruned freely; nothing here is shown except the student's own
-- used/remaining in Settings.

CREATE TABLE usage_days (
    account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    day        date NOT NULL,
    answers    integer NOT NULL DEFAULT 0,
    walks      integer NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (account_id, day),
    CONSTRAINT usage_days_nonneg CHECK (answers >= 0 AND walks >= 0)
);

-- Defence in depth, same as every other cloud table: RLS on with no
-- policy denies the PostgREST roles; the app connects as owner.
ALTER TABLE usage_days ENABLE ROW LEVEL SECURITY;
