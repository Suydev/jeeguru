-- 0002_chats.sql — TRACK-8 ACCOUNTS-CLOUD
-- Category (3) all their chats, with their contents stored ONCE each:
-- chats -> exchanges -> generated_items. Payloads are the owning tracks'
-- JSON (TRACK-3 exchanges, TRACK-2/3 generated items) stored opaquely
-- with their own schema-version field; this track never reinterprets them.
-- Category (5) their Doubt Deck: deck_entries, TRACK-5's payload, opaque.

CREATE TABLE chats (
    id         text PRIMARY KEY,
    account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    title      text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz
);
-- every read is per-account; the sync pull is ordered by updated_at
CREATE INDEX chats_account_updated_idx ON chats (account_id, updated_at DESC);

CREATE TABLE exchanges (
    id         text PRIMARY KEY,
    chat_id    text NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    seq        integer NOT NULL,
    payload    jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    -- one row per message position: a re-sync updates, never duplicates
    CONSTRAINT exchanges_chat_seq_uniq UNIQUE (chat_id, seq)
);
CREATE INDEX exchanges_account_chat_idx ON exchanges (account_id, chat_id, seq);
CREATE INDEX exchanges_account_updated_idx ON exchanges (account_id, updated_at DESC);

CREATE TABLE generated_items (
    id          text PRIMARY KEY,
    account_id  text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    exchange_id text NOT NULL REFERENCES exchanges(id) ON DELETE CASCADE,
    -- 'answer' | 'walk' | 'hint' | ... owned by the generating track
    kind        text NOT NULL,
    payload     jsonb NOT NULL,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    -- one stored copy per (exchange, kind): the run result is written here once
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

ALTER TABLE chats           ENABLE ROW LEVEL SECURITY;
ALTER TABLE exchanges       ENABLE ROW LEVEL SECURITY;
ALTER TABLE generated_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE deck_entries    ENABLE ROW LEVEL SECURITY;
