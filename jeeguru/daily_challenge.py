"""Daily Challenge generation — deterministic, bank-derived, no LLM.

The daily sitting is 20 questions in 30 minutes, drawn from the bank's
highest-frequency topics.  Everything here is a pure function of (date,
bank contents): the only randomness is a PRNG seeded from the date string,
so the same date always yields the same 20 qids.

Frequency rule (computed here, stated on screen):
  * only scored/drillable records count — gap records and official BONUS
    rows are excluded, matching the scored-drill contract in
    contracts/CONTRACTS.md,
  * restricted to FREQ_YEAR_FROM..FREQ_YEAR_TO,
  * frequency of a topic = number of such questions carrying its topicId,
  * topics rank by count descending, ties broken by topicId ascending.

Selection round-robins the ranked topics inside each subject, so a sitting
spans many high-frequency topics instead of hammering one; which question
comes out of a topic is decided by the date-seeded PRNG.
"""
from __future__ import annotations

import sqlite3
from collections import defaultdict
from pathlib import Path
from typing import Any, Mapping

from . import pyq_drill

#: A sitting is 20 questions.
DAILY_QUESTION_COUNT = 20
#: A sitting is 30 minutes.
DAILY_DURATION_MS = 30 * 60 * 1000
#: Frequency window — the bank's own JEE Main + Advanced span.
FREQ_YEAR_FROM = 2013
FREQ_YEAR_TO = 2026
#: How many ranked topics per subject feed the round-robin.
TOPICS_PER_SUBJECT = 24
#: Subjects in fixed order; 20 questions split 7 / 7 / 6.
SUBJECT_ORDER = ("physics", "chemistry", "mathematics")
SUBJECT_QUOTA = {"physics": 7, "chemistry": 7, "mathematics": 6}


def seed_for_date(date_key: str) -> int:
    """FNV-1a 32-bit hash of the ISO date — the only source of randomness."""
    h = 0x811C9DC5
    for ch in str(date_key):
        h ^= ord(ch) & 0xFF
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


class Rng:
    """mulberry32 — tiny, deterministic, mirrored exactly in TypeScript."""

    def __init__(self, seed: int) -> None:
        self.state = seed & 0xFFFFFFFF

    def next_u32(self) -> int:
        self.state = (self.state + 0x6D2B79F5) & 0xFFFFFFFF
        z = self.state
        z = (z ^ (z >> 15)) * (1 | z) & 0xFFFFFFFF
        z = (z + ((z ^ (z >> 7)) * (61 | z) & 0xFFFFFFFF)) & 0xFFFFFFFF
        return (z ^ (z >> 14)) & 0xFFFFFFFF

    def below(self, n: int) -> int:
        if n <= 1:
            return 0
        return self.next_u32() % n


def _subject_of(row: Mapping[str, Any]) -> str:
    return str(row.get("subject") or "").strip().casefold()


def _rows(db_path: Path | str | None) -> list[dict[str, Any]]:
    con = sqlite3.connect(pyq_drill._path(db_path))
    con.row_factory = sqlite3.Row
    try:
        return [dict(row) for row in con.execute(
            "SELECT qid,exam,source_exam,year,date,paper_key,paper_title,shift,session,"
            "paper,number,subject,chapter,chapter_id,topic,topic_id,type,difficulty,"
            "marks,neg_marks,gap_flags,answer_text,answer_spec_json FROM questions "
            "WHERE year >= ? AND year <= ?", (FREQ_YEAR_FROM, FREQ_YEAR_TO))]
    finally:
        con.close()


def _scored(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [row for row in rows if not pyq_drill._is_unscored(row)]


def topic_frequency(db_path: Path | str | None = None) -> list[dict[str, Any]]:
    """Every topic ranked by its scored-question count in the bank."""
    counts: dict[tuple[str, str, str], int] = defaultdict(int)
    for row in _scored(_rows(db_path)):
        topic_id = str(row.get("topic_id") or "").strip()
        if not topic_id:
            continue
        counts[(topic_id, _subject_of(row), str(row.get("topic") or "").strip())] += 1
    ranked = [
        {"topicId": tid, "subject": subject, "topic": topic, "count": count}
        for (tid, subject, topic), count in counts.items()
    ]
    ranked.sort(key=lambda item: (-item["count"], item["topicId"]))
    return ranked


def generate(date_key: str, db_path: Path | str | None = None) -> dict[str, Any]:
    """The sitting for one ISO date (YYYY-MM-DD).  Pure in (date, bank)."""
    date_key = str(date_key).strip()
    rows = _scored(_rows(db_path))

    by_topic: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        topic_id = str(row.get("topic_id") or "").strip()
        if topic_id:
            # Buckets are (topic, subject): a topic id spans subjects
            # (Photoelectric Effect is Physics and Chemistry), and a
            # shared bucket would let one subject's round-robin draw the
            # other subject's questions, breaking the 7 / 7 / 6 split.
            by_topic[(topic_id, _subject_of(row))].append(row)
    for bucket in by_topic.values():
        bucket.sort(key=lambda row: str(row.get("qid")))

    per_subject: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in topic_frequency(db_path):
        bucket = per_subject[item["subject"]]
        if len(bucket) < TOPICS_PER_SUBJECT:
            bucket.append(item)

    rng = Rng(seed_for_date(date_key))
    picked: list[dict[str, Any]] = []
    used: set[str] = set()
    topics_used: list[str] = []

    for subject in SUBJECT_ORDER:
        topics = per_subject.get(subject, [])
        if not topics:
            continue
        quota = SUBJECT_QUOTA[subject]
        taken = 0
        exhausted = False
        while taken < quota and not exhausted:
            exhausted = True
            for item in topics:
                if taken >= quota:
                    break
                pool = [row for row in by_topic.get((item["topicId"], item["subject"]), [])
                        if str(row["qid"]) not in used]
                if not pool:
                    continue
                row = pool[rng.below(len(pool))]
                used.add(str(row["qid"]))
                picked.append(row)
                topics_used.append(item["topicId"])
                taken += 1
                exhausted = False

    # Deterministic presentation order: subject block, then qid.
    def order(row: Mapping[str, Any]) -> tuple[int, str]:
        subject = _subject_of(row)
        rank = SUBJECT_ORDER.index(subject) if subject in SUBJECT_ORDER else len(SUBJECT_ORDER)
        return (rank, str(row["qid"]))

    picked.sort(key=order)
    questions = [pyq_drill._light(row, False) for row in picked]
    return {
        "date": date_key,
        "seed": seed_for_date(date_key),
        "durationMs": DAILY_DURATION_MS,
        "count": len(questions),
        "target": DAILY_QUESTION_COUNT,
        "yearFrom": FREQ_YEAR_FROM,
        "yearTo": FREQ_YEAR_TO,
        "topicsUsed": sorted(set(topics_used)),
        "qids": [q["qid"] for q in questions],
        "questions": questions,
    }


def request_date(query: Mapping[str, list[str]], today: str) -> str:
    """Pull a YYYY-MM-DD date out of a query string, else today."""
    values = query.get("date") or []
    candidate = str(values[0]).strip() if values else ""
    if (len(candidate) == 10 and candidate[4] == "-" and candidate[7] == "-"
            and candidate.replace("-", "").isdigit()):
        return candidate
    return today
