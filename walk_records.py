"""Walk memory: what a guided walk did, kept for the teacher (migration 0006).

When a guided walk (the interactive step-by-step solution) closes, the
player's own analytics events have already measured everything worth
remembering: the gates the student answered and what they picked, the
simpler explanations they opened, how far they got, whether they
finished. The client folds those events into ONE small record and
POSTs it here; this module is its durable home (Supabase, beside
pyq_attempts) and its read path back into the teacher's context.

Two rules shape the module:

1. The record is teacher context, never a UI object. Nothing here is
   ever returned to a student-facing surface; the only reader is
   :func:`context_for`, which renders a few compact lines that
   webapp.build_messages weaves into the teaching prompt.
2. The record lives OUTSIDE the chat history on purpose. It is fetched
   fresh at ask time, so chat compaction (jeeguru/compaction.py) can
   never squeeze it away, and the stored chat never gains a copy.

Handlers are framework-neutral, exactly like attempts.py / sync.py:
they take an account id (resolved by auth.current_account in the
adapter) plus plain dicts and return JSON-ready dicts.
"""
from __future__ import annotations

import re
from typing import Any

from psycopg.types.json import Jsonb

import cloud_store

MAX_GATES = 12
MAX_DETOURS = 12
MAX_CONTEXT_RECORDS = 3
_CONTEXT_CHARS = 1600
_RECENT_SCAN = 25

_UPSERT = (
    "INSERT INTO walk_records (id, account_id, chat_id, walk_key, qid, "
    "question_text, question_norm, outcome, reached_end, furthest_pct, "
    "last_step, seconds_watched, gates, detours, started_at, ended_at) "
    "VALUES (%(id)s, %(account_id)s, %(chat_id)s, %(walk_key)s, %(qid)s, "
    "%(question_text)s, %(question_norm)s, %(outcome)s, %(reached_end)s, "
    "%(furthest_pct)s, %(last_step)s, %(seconds_watched)s, %(gates)s, "
    "%(detours)s, %(started_at)s, %(ended_at)s) "
    "ON CONFLICT (id) DO UPDATE SET "
    "chat_id = EXCLUDED.chat_id, walk_key = EXCLUDED.walk_key, "
    "qid = EXCLUDED.qid, question_text = EXCLUDED.question_text, "
    "question_norm = EXCLUDED.question_norm, outcome = EXCLUDED.outcome, "
    "reached_end = EXCLUDED.reached_end, "
    "furthest_pct = EXCLUDED.furthest_pct, last_step = EXCLUDED.last_step, "
    "seconds_watched = EXCLUDED.seconds_watched, gates = EXCLUDED.gates, "
    "detours = EXCLUDED.detours, started_at = EXCLUDED.started_at, "
    "ended_at = EXCLUDED.ended_at, updated_at = now() "
    # The conflict guard is the account, exactly like sync.py's upserts:
    # a record id is client-chosen, so without it one account could
    # overwrite another account's walk memory by reusing its id.
    "WHERE walk_records.account_id = EXCLUDED.account_id "
    "RETURNING id"
)


def _str(value: Any, cap: int) -> str:
    return str(value)[:cap] if isinstance(value, str) else ""


def _int(value: Any, lo: int, hi: int) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return lo
    return max(lo, min(hi, int(value)))


def _norm(text: str) -> str:
    """Question words, comparable: case/punctuation/spacing removed."""
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ",
                                      (text or "").lower())).strip()


def _gate(raw: Any) -> dict[str, Any] | None:
    """One client gate entry, sanitised; None when it has no identity."""
    if not isinstance(raw, dict):
        return None
    ask_id = _str(raw.get("askId"), 80)
    if not ask_id:
        return None
    options = [_str(o, 200) for o in (raw.get("options") or [])
               if isinstance(o, str) and o.strip()][:5]
    picked = [_str(p, 200) for p in (raw.get("picked") or [])
              if isinstance(p, str) and p.strip()][:6]
    results = [r for r in (raw.get("results") or [])
               if r in ("Correct", "Incorrect")][:6]
    return {
        "ask_id": ask_id,
        "step": _str(raw.get("step"), 120),
        "prompt": _str(raw.get("prompt"), 200),
        "options": options,
        "correct_text": _str(raw.get("correctText"), 200),
        "picked": picked,
        "results": results,
        "first_try_correct": bool(raw.get("firstTryCorrect")),
        "hints": _int(raw.get("hints"), 0, 20),
    }


def _detour(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    title = _str(raw.get("title"), 160)
    if not title:
        return None
    return {"step": _str(raw.get("step"), 120), "title": title,
            "opens": _int(raw.get("opens"), 1, 50)}


def _params(account_id: str, rec: dict[str, Any]) -> dict[str, Any] | None:
    """One client walk record -> row params, or None when the record
    lacks the fields a memory cannot exist without (its id and the
    question it belongs to). Malformed gate/detour entries are dropped
    individually — a partial memory beats none."""
    record_id = rec.get("recordId")
    question = rec.get("questionText")
    if not (isinstance(record_id, str) and record_id
            and isinstance(question, str) and question.strip()):
        return None
    gates = [g for g in (_gate(x) for x in (rec.get("gates") or []))
             if g is not None][:MAX_GATES]
    detours = [d for d in (_detour(x) for x in (rec.get("detours") or []))
               if d is not None][:MAX_DETOURS]
    reached = bool(rec.get("reachedEnd"))
    started = rec.get("startedAt")
    ended = rec.get("endedAt")
    return {
        "id": record_id[:120],
        "account_id": account_id,
        "chat_id": _str(rec.get("chatId"), 120) or None,
        "walk_key": _str(rec.get("walkKey"), 120),
        "qid": _str(rec.get("qid"), 120) or None,
        "question_text": question.strip()[:500],
        "question_norm": _norm(question)[:500],
        "outcome": "finished" if reached else "abandoned",
        "reached_end": reached,
        "furthest_pct": _int(rec.get("furthestPct"), 0, 100),
        "last_step": _str(rec.get("lastStep"), 160),
        "seconds_watched": _int(rec.get("secondsWatched"), 0, 86400),
        "gates": Jsonb(gates),
        "detours": Jsonb(detours),
        "started_at": started if isinstance(started, str) and started else None,
        "ended_at": ended if isinstance(ended, str) and ended else None,
    }


def record(account_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """POST /api/walk-records with one record; the same record id
    re-sent (a retried flush, a second close event) updates in place."""
    params = _params(account_id, body or {})
    if params is None:
        return {"ok": False, "stored": 0}
    with cloud_store.connect() as con:
        stored = 1 if con.execute(_UPSERT, params).fetchone() else 0
    return {"ok": True, "stored": stored}


# --- the read path: compact teacher context ---------------------------------

def _text_matches(norm_text: str, targets: set[str]) -> bool:
    """Same-question test on normalised words: exact, or one side
    containing the other when the shorter side is long enough to be a
    real question (short follow-ups never match by containment)."""
    if not norm_text:
        return False
    for target in targets:
        if not target:
            continue
        if target == norm_text:
            return True
        shorter = min(len(target), len(norm_text))
        if shorter >= 40 and (target in norm_text or norm_text in target):
            return True
    return False


def _gate_line(gate: dict[str, Any]) -> str:
    step = gate.get("step") or "a step"
    prompt = (gate.get("prompt") or "")[:90]
    where = f"Your-turn gate at {step}" + (f" ('{prompt}')" if prompt else "")
    picked = gate.get("picked") or []
    results = gate.get("results") or []
    if not picked:
        return f"{where}: the student did not answer it."
    if results and results[0] == "Correct":
        line = f"{where}: picked '{picked[0]}' — right on the first try."
    elif len(picked) > 1:
        line = (f"{where}: first picked '{picked[0]}' (wrong), "
                f"then '{picked[-1]}' (right).")
    else:
        line = f"{where}: picked '{picked[0]}' (wrong)."
    if gate.get("hints"):
        line += f" Used {gate['hints']} hint(s)."
    return line


def format_context(records: list[dict[str, Any]]) -> str:
    """Records -> the compact block the teacher reads (a few lines per
    walk, hard-capped). Pure function of the rows — the test surface."""
    blocks = []
    for rec in records[:MAX_CONTEXT_RECORDS]:
        lines = [f"Walked question: {(rec.get('question_text') or '')[:220]}"]
        if rec.get("reached_end"):
            lines.append("Outcome: the student finished this walk.")
        else:
            where = rec.get("last_step") or "part-way"
            lines.append(
                f"Outcome: the student left this walk at {where} "
                f"({rec.get('furthest_pct') or 0}% through, "
                f"{rec.get('seconds_watched') or 0}s watched).")
        gates = rec.get("gates") or []
        for gate in gates[:4]:
            lines.append(_gate_line(gate))
        if gates:
            # Stored rows carry the snake_case key _params wrote; the
            # client-shaped spelling is accepted too so the formatter
            # never undercounts a first-try gate.
            first = sum(1 for g in gates
                        if g.get("first_try_correct",
                                 g.get("firstTryCorrect")))
            wrong = sum((g.get("results") or []).count("Incorrect")
                        for g in gates)
            lines.append(
                f"Your-turn totals: {first} of {len(gates)} gates right "
                f"on the first try, {wrong} wrong pick(s) in all.")
        for detour in (rec.get("detours") or [])[:3]:
            lines.append(
                f"Stuck: opened the simpler explanation "
                f"'{detour.get('title')}' at {detour.get('step') or 'a step'} "
                f"({detour.get('opens') or 1}x).")
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks)[:_CONTEXT_CHARS]


def context_for(account_id: str, chat_id: str | None = None,
                question: str = "", qids=(), stems=()) -> str:
    """The walk-memory block for one ask ("" when nothing is relevant).

    A record is relevant when the walk belonged to this chat, or was
    for the same past-year question — by bank id, or by the question's
    own words matching the current question or one of the bank stems
    this ask resolved to. Newest first, at most MAX_CONTEXT_RECORDS.
    """
    found: dict[str, dict[str, Any]] = {}

    def take(rows):
        for row in rows or []:
            found.setdefault(row["id"], row)

    with cloud_store.connect() as con:
        if chat_id:
            take(con.execute(
                "SELECT * FROM walk_records WHERE account_id = %s "
                "AND chat_id = %s ORDER BY ended_at DESC NULLS LAST, "
                "created_at DESC LIMIT %s",
                [account_id, chat_id, MAX_CONTEXT_RECORDS]).fetchall())
        qid_list = [q for q in (qids or []) if isinstance(q, str) and q]
        if qid_list:
            take(con.execute(
                "SELECT * FROM walk_records WHERE account_id = %s "
                "AND qid = ANY(%s) ORDER BY ended_at DESC NULLS LAST, "
                "created_at DESC LIMIT %s",
                [account_id, qid_list, MAX_CONTEXT_RECORDS]).fetchall())
        targets = {_norm(question)} | {_norm(s) for s in (stems or [])}
        targets.discard("")
        if targets:
            recent = con.execute(
                "SELECT * FROM walk_records WHERE account_id = %s "
                "ORDER BY ended_at DESC NULLS LAST, created_at DESC "
                "LIMIT %s", [account_id, _RECENT_SCAN]).fetchall()
            take([r for r in recent
                  if _text_matches(r.get("question_norm") or "", targets)])
    rows = sorted(found.values(),
                  key=lambda r: str(r.get("ended_at") or
                                    r.get("created_at") or ""),
                  reverse=True)
    return format_context(rows)
