-- 0012_usage_windows.sql — 12-HOUR FREE LIMIT WINDOWS
-- Suyash, 2026-12-12: limit resets every 12 hours, windows
-- 01:00-13:00 and 13:00-01:00 IST (refresh at 1 o'clock).
-- One row per account per window (free_limit.py). Old
-- usage_days rows stay for history; nothing reads them after
-- this lands. A student's own (BYO) model is never counted.
CREATE TABLE IF NOT EXISTS usage_windows (
    account_id   text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    window_start timestamptz NOT NULL,
    answers      integer NOT NULL DEFAULT 0,
    walks        integer NOT NULL DEFAULT 0,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (account_id, window_start),
    CONSTRAINT usage_windows_nonneg CHECK (answers >= 0 AND walks >= 0)
);
ALTER TABLE usage_windows ENABLE ROW LEVEL SECURITY;
