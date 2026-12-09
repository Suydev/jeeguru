"""Permanent per-question PYQ attempt records (migration 0005).

The browser's drill store (web/src/lib/pyqAttemptStore.ts) stays the
first write and the read path for stats/mastery; this module is the
durable copy. Records are append-only check events: the client's
attemptId is the row id, so a flush retried after a lost response
inserts nothing twice (ON CONFLICT DO NOTHING). Handlers are
framework-neutral: they take an account id (resolved by
auth.current_account in the adapter) plus plain dicts and return
JSON-ready dicts, exactly like sync.py / runs.py.
"""
from __future__ import annotations

from typing import Any

from psycopg.types.json import Jsonb

import cloud_store

MAX_RECORDS = 500

_INSERT = (
    "INSERT INTO pyq_attempts (id, account_id, session_id, qid, mode, "
    "picked, correct_answer, is_correct, is_partial, score, max_score, "
    "time_spent_ms, checked_at, question_type, exam, year, paper_key, "
    "subject, chapter_id, topic_id) "
    "VALUES (%(id)s, %(account_id)s, %(session_id)s, %(qid)s, %(mode)s, "
    "%(picked)s, %(correct_answer)s, %(is_correct)s, %(is_partial)s, "
    "%(score)s, %(max_score)s, %(time_spent_ms)s, %(checked_at)s, "
    "%(question_type)s, %(exam)s, %(year)s, %(paper_key)s, %(subject)s, "
    "%(chapter_id)s, %(topic_id)s) "
    "ON CONFLICT (id) DO NOTHING RETURNING id"
)


def _num(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def _params(account_id: str, rec: dict[str, Any]) -> dict[str, Any] | None:
    """One client AttemptRecord -> row params, or None when the record
    lacks the fields a check event cannot exist without."""
    attempt_id = rec.get("attemptId")
    qid = rec.get("qid")
    session_id = rec.get("sessionId")
    checked_at = rec.get("checkedAt")
    time_spent = _num(rec.get("timeSpentMs"))
    if not (isinstance(attempt_id, str) and attempt_id
            and isinstance(qid, str) and qid
            and isinstance(session_id, str) and session_id
            and isinstance(checked_at, str) and checked_at
            and time_spent is not None and time_spent >= 0):
        return None
    picked = rec.get("picked")
    correct = rec.get("correctAnswer")
    year = _num(rec.get("year"))
    return {
        "id": attempt_id,
        "account_id": account_id,
        "session_id": session_id,
        "qid": qid,
        "mode": str(rec.get("mode") or ""),
        "picked": Jsonb(picked) if picked is not None else None,
        "correct_answer": Jsonb(correct) if correct is not None else None,
        "is_correct": bool(rec.get("isCorrect")),
        "is_partial": bool(rec.get("isPartial")),
        "score": _num(rec.get("score")),
        "max_score": _num(rec.get("maxScore")),
        "time_spent_ms": int(time_spent),
        "checked_at": checked_at,
        "question_type": str(rec.get("questionType") or ""),
        "exam": str(rec.get("exam") or ""),
        "year": int(year) if year is not None else 0,
        "paper_key": str(rec.get("paperKey") or ""),
        "subject": str(rec.get("subject") or ""),
        "chapter_id": str(rec.get("chapterId") or ""),
        "topic_id": str(rec.get("topicId") or ""),
    }


def record(account_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """POST /api/pyq/attempts with {records: [...]}; returns how many
    rows were newly stored (retries of known attemptIds count 0)."""
    records = body.get("records") or []
    accepted = 0
    with cloud_store.connect() as con:
        for rec in records[:MAX_RECORDS]:
            if not isinstance(rec, dict):
                continue
            params = _params(account_id, rec)
            if params is None:
                continue
            if con.execute(_INSERT, params).fetchone():
                accepted += 1
    return {"ok": True, "accepted": accepted}
