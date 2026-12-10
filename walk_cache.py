"""Persistent shared walk cache (migration 0007).

A generated walk depends only on (question, answer, kind) — never on
the student. The first student to generate one pays the model calls;
every later student with the same question reads it back here and the
attempt echo is re-applied at serve time (jeeguru/walk.py). Walks
generated on a student's own BYO provider enter this cache exactly
like server-lane walks (Suyash's parity ruling, 2026-12-10: no feature
or data difference because the model is ours or theirs).

Every caller treats this module as best-effort: any failure here must
never break walk generation.
"""
from psycopg.types.json import Jsonb

import cloud_store


def get(key):
    with cloud_store.connect() as con:
        row = con.execute(
            "SELECT payload FROM walk_cache WHERE key = %s", [key]
        ).fetchone()
    return row["payload"] if row else None


def put(key, walk):
    with cloud_store.connect() as con:
        con.execute(
            "INSERT INTO walk_cache (key, payload) VALUES (%s, %s) "
            "ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload",
            [key, Jsonb(walk)],
        )
