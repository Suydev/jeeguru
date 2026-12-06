#!/usr/bin/env python3
"""Build and query the structured PYQ question bank in ``data/index.db``.

The notes index remains authoritative for teaching/evidence.  This module owns
only the separate ``questions`` and ``questions_fts`` tables used for practice
questions.  Run it with ``python -m jeerag.pyq_bank``.
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sqlite3
import zlib
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Iterable

from . import config

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_BANK_DIR = ROOT / "pyq-bank"

_IMG_RE = re.compile(r"<img\b[^>]*>", re.I | re.S)
_BREAK_RE = re.compile(r"<(?:br\s*/?|/p|/div|/li)>\s*", re.I)
_TAG_RE = re.compile(r"<[^>]+>", re.S)
_SPACE_RE = re.compile(r"[ \t\f\v]+")
_TOKEN_RE = re.compile(r"[a-z0-9]+", re.I)

# Named lint signals, seeded from pyq-bank/AUDIT.py's ARTIFACT expression and
# extended with the specific reconstruction failures found during acquisition.
LINT_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("thinspace-subscript", re.compile(r"\\,\s*_\{")),
    ("thinspace-brace", re.compile(r"\\,\s*\{")),
    ("empty-minus-brace", re.compile(r"-\{\}")),
    ("empty-subscript", re.compile(r"_\{\}")),
    ("unit-superscript", re.compile(r"\\mathrm\{[A-Za-z]\}\s*\^")),
    ("garbled-frac-script", re.compile(r"\\frac\{\{\}\^\{")),
    ("spaced-negative-exponent", re.compile(r"\^\{-\s+")),
    ("replacement-character", re.compile("�")),
)


def _database_path() -> Path:
    return Path(config.load()["data_dir"]) / "index.db"


def strip_images(value: str | None) -> tuple[str, int]:
    """Remove unverifiable bank image tags and return (HTML, tag count)."""
    value = value or ""
    return _IMG_RE.subn("", value)


def html_to_text(value: str | None) -> str:
    """Turn the bank's small HTML subset into readable text, preserving LaTeX."""
    value = value or ""
    value = _BREAK_RE.sub("\n", value)
    value = _TAG_RE.sub("", value)
    value = html.unescape(value).replace("\xa0", " ")
    lines = [_SPACE_RE.sub(" ", line).strip() for line in value.splitlines()]
    return "\n".join(line for line in lines if line).strip()


def lint_flags(*values: str) -> list[str]:
    joined = "\n".join(v or "" for v in values)
    return [name for name, pattern in LINT_PATTERNS if pattern.search(joined)]


def _pack_text(value: str | None) -> bytes:
    return zlib.compress((value or "").encode("utf-8"), level=9)


def _unpack_text(value: Any) -> str:
    if value in (None, ""):
        return ""
    if isinstance(value, bytes):
        try:
            return zlib.decompress(value).decode("utf-8")
        except zlib.error:
            return value.decode("utf-8", errors="replace")
    return str(value)


def _answer_missing(q: dict[str, Any]) -> bool:
    if q.get("correct"):
        return False
    if q.get("answer") not in (None, "", []):
        return False
    spec = q.get("answerSpec")
    return not spec or spec.get("kind") in (None, "none")


def _normal_tokens(value: str | None) -> list[str]:
    # Removing TeX command names avoids awarding similarity merely because two
    # maths questions both contain frac/mathit/mathrm markup.
    text = html_to_text(value).lower()
    text = re.sub(r"\\[a-z]+", " ", text)
    return _TOKEN_RE.findall(text)


def stem_similarity(a: str | None, b: str | None) -> float:
    """Conservative normalised token overlap for official-answer cross-fill."""
    left, right = set(_normal_tokens(a)), set(_normal_tokens(b))
    if not left or not right:
        return 0.0
    overlap = len(left & right)
    # Coverage of the shorter wording tolerates markup and minor source edits;
    # Jaccard prevents a tiny generic fragment from passing a long question.
    containment = overlap / min(len(left), len(right))
    jaccard = overlap / len(left | right)
    return 0.65 * containment + 0.35 * jaccard


def _propar_answer_text(row: dict[str, Any]) -> str:
    spec = row.get("correct_answer") or {}
    if spec.get("kind") == "bonus":
        return "BONUS"
    raw = row.get("answer_raw")
    if raw not in (None, "", []):
        return str(raw)
    if "value" in spec:
        value = spec["value"]
        return json.dumps(value, ensure_ascii=False) if isinstance(value, (list, dict)) else str(value)
    return spec.get("note") or spec.get("kind") or ""


def _propar_correct(row: dict[str, Any]) -> list[Any]:
    spec = row.get("correct_answer") or {}
    value = spec.get("value")
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def _records(path: Path) -> list[dict[str, Any]]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, dict):
        return list(raw.values())
    if isinstance(raw, list):
        return raw
    raise ValueError(f"{path}: expected a JSON object or array")


def _paper_number(q: dict[str, Any]) -> int | None:
    value = q.get("paper")
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _prepare_crossfill(
    questions: list[dict[str, Any]], propar_rows: list[dict[str, Any]], threshold: float
) -> tuple[dict[str, dict[str, Any]], int]:
    """Return verified qid->official-row fills and unverified skip count.

    Studio numbering is deliberately ignored.  Within each
    (year, paper, subject) group, acquisition order supplies the ordinal, which
    is matched to Propar's q_number and then independently verified by stem
    overlap before any answer is accepted.
    """
    official: dict[tuple[int, int, str, int], dict[str, Any]] = {}
    for row in propar_rows:
        try:
            key = (int(row["year"]), int(row["paper"]),
                   str(row["subject"]).lower(), int(row["q_number"]))
        except (KeyError, TypeError, ValueError):
            continue
        official[key] = row

    ordinals: defaultdict[tuple[int, int, str], int] = defaultdict(int)
    fills: dict[str, dict[str, Any]] = {}
    skipped = 0
    for q in questions:
        if str(q.get("exam") or "").lower() != "jee-advanced":
            continue
        paper = _paper_number(q)
        try:
            year = int(q.get("year"))
        except (TypeError, ValueError):
            continue
        subject = str(q.get("subject") or "").lower()
        if paper not in (1, 2) or not subject:
            continue
        group = (year, paper, subject)
        ordinals[group] += 1
        if not _answer_missing(q):
            continue
        candidate = official.get((*group, ordinals[group]))
        if candidate is None:
            continue
        if stem_similarity(q.get("content"), candidate.get("question_text")) >= threshold:
            fills[str(q["id"])] = candidate
        else:
            skipped += 1
    return fills, skipped


def _schema(con: sqlite3.Connection) -> None:
    # Rebuild only the bank-owned tables. Notes, diagrams and semantic tables
    # are neither dropped nor modified.
    con.executescript("""
    DROP TABLE IF EXISTS questions_fts;
    DROP TABLE IF EXISTS questions;
    DROP TABLE IF EXISTS questions_build;
    CREATE TABLE questions(
        qid TEXT PRIMARY KEY,
        exam TEXT,
        year INTEGER,
        paper_key TEXT,
        paper_title TEXT,
        shift TEXT,
        subject TEXT,
        chapter TEXT,
        topic TEXT,
        unit TEXT,
        type TEXT,
        difficulty TEXT,
        marks REAL,
        neg_marks REAL,
        stem_html TEXT,
        stem_text TEXT,
        options_json TEXT NOT NULL,
        correct_json TEXT NOT NULL,
        answer_text TEXT,
        answer_spec_json TEXT NOT NULL,
        solution_html TEXT,
        solution_text TEXT,
        source_url TEXT,
        has_image INTEGER NOT NULL DEFAULT 0,
        lint_flags TEXT NOT NULL DEFAULT '[]',
        answer_source TEXT NOT NULL DEFAULT 'studio'
    );
    CREATE INDEX questions_filters ON questions(year, exam, subject, chapter, type);
    CREATE VIRTUAL TABLE questions_fts USING fts5(
        stem_text, solution_text, subject, chapter, topic,
        content='', tokenize='unicode61'
    );
    CREATE TABLE questions_build(
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    """)


def ingest(
    bank_dir: Path | str = DEFAULT_BANK_DIR,
    db_path: Path | str | None = None,
    similarity_threshold: float = 0.55,
) -> dict[str, Any]:
    """Rebuild bank tables and return the persisted build statistics."""
    bank_dir = Path(bank_dir)
    db_path = Path(db_path) if db_path else _database_path()
    paper_files = sorted((bank_dir / "papers").glob("*.json"))
    paper_files += sorted((bank_dir / "gapfill").glob("*.json"))
    if not paper_files:
        raise FileNotFoundError(f"no question JSON files under {bank_dir}")

    questions: list[dict[str, Any]] = []
    for path in paper_files:
        questions.extend(_records(path))
    propar_path = bank_dir / "propar-advanced-answers.json"
    propar = json.loads(propar_path.read_text(encoding="utf-8")) if propar_path.exists() else []
    fills, skipped = _prepare_crossfill(questions, propar, similarity_threshold)

    db_path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(db_path)
    exams: Counter[str] = Counter()
    flagged = images_stripped = crossfilled = 0
    try:
        con.execute("BEGIN IMMEDIATE")
        _schema(con)
        for q in questions:
            qid = str(q.get("id") or "")
            if not qid:
                raise ValueError("bank record has no id")

            stem_html, n = strip_images(q.get("content"))
            images_stripped += n
            solution_html, n = strip_images(q.get("solution"))
            images_stripped += n
            clean_options = []
            option_lint_values = []
            option_had_image = False
            for option in q.get("options") or []:
                option = dict(option)
                original = str(option.get("text") or "")
                clean, n = strip_images(original)
                images_stripped += n
                option_had_image = option_had_image or bool(n)
                option["text"] = html_to_text(clean)
                option_lint_values.append(original)
                clean_options.append(option)

            flags = lint_flags(str(q.get("content") or ""),
                               *option_lint_values,
                               str(q.get("solution") or ""))
            flagged += bool(flags)
            source = "studio"
            correct = q.get("correct") or []
            answer = q.get("answer")
            spec = q.get("answerSpec") or {}
            official = fills.get(qid)
            if official is not None:
                source = "propar-crossfill"
                crossfilled += 1
                correct = _propar_correct(official)
                answer = _propar_answer_text(official)
                spec = official.get("correct_answer") or {}

            if answer in (None, "", []):
                if correct:
                    answer = ", ".join(str(x) for x in correct)
                elif spec.get("kind") == "bonus":
                    answer = "BONUS"
                elif spec.get("value") is not None:
                    answer = _propar_answer_text({"correct_answer": spec})
                elif spec.get("text") not in (None, ""):
                    answer = str(spec["text"])
                else:
                    answer = ""

            stem_text = html_to_text(stem_html)
            solution_text = html_to_text(solution_html)
            has_image = bool(q.get("has_image") or q.get("images") or
                             option_had_image or _IMG_RE.search(str(q.get("content") or "")) or
                             _IMG_RE.search(str(q.get("solution") or "")))
            exam = str(q.get("exam") or q.get("sourceExam") or "")
            exams[exam] += 1
            row = (
                qid, exam, q.get("year"), q.get("paperKey") or "",
                q.get("paperTitle") or "", q.get("shift"),
                q.get("subject") or "", q.get("chapter") or "",
                q.get("topic") or "", q.get("unit") or "", q.get("type") or "",
                q.get("difficulty") or "", q.get("marks"), q.get("negMarks"),
                _pack_text(stem_html), _pack_text(stem_text),
                json.dumps(clean_options, ensure_ascii=False, separators=(",", ":")),
                json.dumps(correct, ensure_ascii=False, separators=(",", ":")),
                str(answer), json.dumps(spec, ensure_ascii=False, separators=(",", ":")),
                _pack_text(solution_html), _pack_text(solution_text), q.get("sourceUrl") or q.get("source_url") or "",
                int(has_image), json.dumps(flags, separators=(",", ":")), source,
            )
            cur = con.execute("INSERT INTO questions VALUES (" + ",".join("?" * 26) + ")", row)
            con.execute("INSERT INTO questions_fts(rowid,stem_text,solution_text,subject,chapter,topic) "
                        "VALUES (?,?,?,?,?,?)",
                        (cur.lastrowid, stem_text, solution_text, q.get("subject") or "",
                         q.get("chapter") or "", q.get("topic") or ""))

        stats: dict[str, Any] = {
            "rows_total": len(questions),
            "by_exam": dict(sorted(exams.items())),
            "answers_crossfilled": crossfilled,
            "crossfill_skipped_unverified": skipped,
            "lint_flagged": flagged,
            "images_stripped": images_stripped,
            "paper_files": len(paper_files),
            "similarity_threshold": similarity_threshold,
            "storage": "zlib-compressed-display-fields",
        }
        for key, value in stats.items():
            con.execute("INSERT INTO questions_build(key,value) VALUES (?,?)",
                        (key, json.dumps(value, ensure_ascii=False)))
        con.commit()
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()

    # Rebuilds free whole pages; without a VACUUM the file keeps its old
    # high-water mark and the shipped bundle would be needlessly large.
    con = sqlite3.connect(db_path)
    try:
        con.execute("VACUUM")
    finally:
        con.close()
    stats["db_size_bytes"] = db_path.stat().st_size
    return stats


def _fts_query(value: str, operator: str = "OR") -> str:
    """FTS5 query over the same meaningful terms notes retrieval uses
    (stop words such as 'of'/'the' never match every stem)."""
    from .retrieve import _query_terms
    terms = [t for t in _query_terms(value) if _TOKEN_RE.fullmatch(t)]
    if not terms:
        terms = list(dict.fromkeys(_TOKEN_RE.findall(value.lower())))
    joiner = " AND " if operator.upper() == "AND" else " OR "
    return joiner.join('"' + term.replace('"', '""') + '"' for term in terms)


def row_to_question(row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
    data = dict(row)
    return {
        "qid": data["qid"], "exam": data.get("exam"), "year": data.get("year"),
        "paper_key": data.get("paper_key"), "paper_title": data.get("paper_title"),
        "shift": data.get("shift"), "subject": data.get("subject"),
        "chapter": data.get("chapter"), "topic": data.get("topic"),
        "unit": data.get("unit"), "type": data.get("type"),
        "difficulty": data.get("difficulty"), "marks": data.get("marks"),
        "neg_marks": data.get("neg_marks"), "stem_html": _unpack_text(data.get("stem_html")),
        "stem_text": _unpack_text(data.get("stem_text")),
        "options": json.loads(data.get("options_json") or "[]"),
        "correct": json.loads(data.get("correct_json") or "[]"),
        "answer_text": data.get("answer_text") or "",
        "answer_spec": json.loads(data.get("answer_spec_json") or "{}"),
        "solution_html": _unpack_text(data.get("solution_html")),
        "solution_text": _unpack_text(data.get("solution_text")),
        "solution_available": bool(_unpack_text(data.get("solution_text")).strip()),
        "source_url": data.get("source_url") or "",
        "has_image": bool(data.get("has_image")),
        "lint_flags": json.loads(data.get("lint_flags") or "[]"),
        "answer_source": data.get("answer_source") or "studio",
        "score": data.get("score"),
    }


def search_questions(
    query: str = "", limit: int = 10, *, year: int | None = None,
    subject: str | None = None, exam: str | None = None,
    chapter: str | None = None, qtype: str | None = None,
    db_path: Path | str | None = None, operator: str = "OR",
) -> list[dict[str, Any]]:
    """Search bank records with optional exact metadata filters.

    ``operator='AND'`` requires every meaningful term (student search box);
    ``'OR'`` is the recall mode ``related_pyq`` gates by lexical overlap."""
    path = Path(db_path) if db_path else _database_path()
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    try:
        exists = con.execute("SELECT 1 FROM sqlite_master WHERE name='questions'").fetchone()
        if not exists:
            return []
        where, params = [], []
        for column, value in (("q.year", year), ("q.subject", subject),
                              ("q.exam", exam), ("q.chapter", chapter),
                              ("q.type", qtype)):
            if value not in (None, ""):
                where.append(f"{column} = ?")
                params.append(value)
        if query.strip():
            match = _fts_query(query, operator)
            if not match:
                return []
            sql = ("SELECT q.*, bm25(questions_fts, 0, 8, 2, 1, 1, 1) score "
                   "FROM questions_fts JOIN questions q ON q.rowid=questions_fts.rowid "
                   "WHERE questions_fts MATCH ?")
            args: list[Any] = [match]
            if where:
                sql += " AND " + " AND ".join(where)
            sql += " ORDER BY score LIMIT ?"
            args.extend(params)
            args.append(max(1, min(int(limit), 100)))
        else:
            sql = "SELECT q.*, NULL score FROM questions q"
            args = list(params)
            if where:
                sql += " WHERE " + " AND ".join(where)
            sql += " ORDER BY q.year DESC, q.paper_key, q.qid LIMIT ?"
            args.append(max(1, min(int(limit), 100)))
        return [row_to_question(row) for row in con.execute(sql, args)]
    finally:
        con.close()


def get_question(qid: str, db_path: Path | str | None = None) -> dict[str, Any] | None:
    path = Path(db_path) if db_path else _database_path()
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    try:
        row = con.execute("SELECT *, NULL score FROM questions WHERE qid=?", (qid,)).fetchone()
        return row_to_question(row) if row else None
    finally:
        con.close()


def main(argv: Iterable[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build the structured PYQ bank")
    parser.add_argument("--bank-dir", default=str(DEFAULT_BANK_DIR))
    parser.add_argument("--db", default=None)
    parser.add_argument("--similarity-threshold", type=float, default=0.55)
    args = parser.parse_args(list(argv) if argv is not None else None)
    stats = ingest(args.bank_dir, args.db, args.similarity_threshold)
    print(json.dumps(stats, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
