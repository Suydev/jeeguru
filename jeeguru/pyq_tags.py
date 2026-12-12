#!/usr/bin/env python3
"""Unified PYQ tagging index: one tag record per question.

Merges every tagging source the bank has into one shape so the browser
index (bank.db ``question_meta`` / ``question_topics``, the bank-meta
piece) and the drill filters all read the same tags:

- chapter / topic / subtopic: the bank record + ``question_topics``
  sidecar (``pyq-bank/topic_tags.json`` at ingest). Display names are
  canonicalised per id (the most common spelling wins), so name
  variants ("Capacitors with Dielectric" / "Capacitors With
  Dielectric", "RC Circuit" / "Rc Circuit") collapse to one label.
- difficulty / exam / year / type: the bank record. Type is
  canonicalised: ``mcqm`` and any MCQ whose answer key carries more
  than one correct option become ``multi-correct`` (the bank undertags
  multi-correct: only a small set carries ``mcqm`` explicitly).
- unique / repeat + concept-trap: ``jeeguru/unique_redo.json`` (the
  chapter-by-chapter human/agent redo: each kept question is a distinct
  concept/trap/method, repeats point at their representative) wins per
  question; questions no redo chapter covers yet fall back to
  ``jeeguru/derived_unique.json`` (the derived unique/repeat labels).
  ``unique_class`` is ``unique`` / ``repeat`` / ``None`` (unlabelled);
  ``derived_class`` keeps the legacy spelling (``derived_unique`` /
  ``derived_repeat``) the app already filters on, now redo-aware.

Build the redo sidecar from chapter result files with:

  python -m jeeguru.pyq_tags build-redo <results-dir> \
      [--clusters <chapter>-clusters.json ...] \
      --out jeeguru/unique_redo.json

Result files are ``*-result.json`` with ``unique_qids`` (objects with
qid/concept/why, or bare qids) and ``repeat_qids`` (objects with
qid/of_qid/concept, or bare qids). A clusters file (list of
{concept, qids}) fills concept/representative for bare repeat qids.
Every question must be accounted exactly once across the inputs;
overlaps and unique+repeat double-counts fail the build.
"""
from __future__ import annotations

import argparse
import glob
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any, Iterable, Mapping

_HERE = Path(__file__).resolve().parent
DERIVED_PATH = _HERE / "derived_unique.json"
REDO_PATH = _HERE / "unique_redo.json"

_MULTI_TYPES = {"mcqm", "multi", "multi-correct", "multiple-correct",
                "multiple_correct", "mcq-multi"}
_TYPE_ALIASES = {
    "mcq": "mcq", "single": "mcq", "single-correct": "mcq",
    "integer": "integer", "numerical": "numerical", "numeric": "numerical",
    "subjective": "subjective",
}
_DIFFICULTIES = {"easy", "medium", "hard"}


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-")


def canonical_type(raw_type: Any, correct: Any = None) -> str:
    """One type label per question; multi-correct is derived from the
    answer key when the bank type undertags it."""
    t = str(raw_type or "").strip().lower()
    if t in _MULTI_TYPES:
        return "multi-correct"
    if isinstance(correct, (list, tuple)) and len(correct) > 1:
        return "multi-correct"
    return _TYPE_ALIASES.get(t, t)


def canonical_difficulty(raw: Any) -> str | None:
    d = str(raw or "").strip().lower()
    return d if d in _DIFFICULTIES else None


def canonical_names(rows: Iterable[Mapping[str, Any]],
                    id_key: str, name_key: str,
                    scope_key: str = "subject") -> dict[tuple[str, str], str]:
    """(scope, id) -> most common display name (ties: first seen sorted).
    Collapses spelling variants of one chapter/topic/subtopic id."""
    counts: dict[tuple[str, str], Counter] = {}
    for row in rows:
        rid = str(row.get(id_key) or "").strip()
        name = str(row.get(name_key) or "").strip()
        if not rid or not name:
            continue
        key = (str(row.get(scope_key) or "").strip().lower(), rid)
        counts.setdefault(key, Counter())[name] += 1
    return {key: sorted(c.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
            for key, c in counts.items()}


def _load_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def load_unique_index(repo: Path | str | None = None) -> dict[str, dict[str, Any]]:
    """qid -> {unique_class, derived_class, concept_trap, repeat_of,
    unique_source}. Redo labels win over derived labels per question."""
    base = Path(repo) / "jeeguru" if repo else _HERE
    index: dict[str, dict[str, Any]] = {}
    derived = _load_json(base / "derived_unique.json")
    if isinstance(derived, dict):
        for qid, entry in derived.items():
            if qid == "_meta" or not isinstance(entry, dict):
                continue
            cls = entry.get("class")
            if cls not in ("derived_unique", "derived_repeat"):
                continue
            index[str(qid)] = {
                "unique_class": "unique" if cls == "derived_unique" else "repeat",
                "derived_class": cls,
                "concept_trap": None,
                "repeat_of": None,
                "unique_source": "derived",
            }
    redo = _load_json(base / "unique_redo.json")
    entries = redo.get("questions") if isinstance(redo, dict) else None
    if isinstance(entries, dict):
        for qid, entry in entries.items():
            if not isinstance(entry, dict):
                continue
            cls = entry.get("class")
            if cls not in ("unique", "repeat"):
                continue
            index[str(qid)] = {
                "unique_class": cls,
                "derived_class": "derived_unique" if cls == "unique" else "derived_repeat",
                "concept_trap": entry.get("concept") or None,
                "repeat_of": entry.get("of_qid") or None,
                "unique_source": "redo",
            }
    return index


def tag_record(question: Mapping[str, Any],
               topic_row: Mapping[str, Any] | None,
               unique: Mapping[str, Any] | None,
               chapter_name: str | None = None,
               topic_name: str | None = None,
               subtopic_name: str | None = None) -> dict[str, Any]:
    """The unified tag record for one question (export + drill shape)."""
    topic_row = topic_row or {}
    unique = unique or {}
    subject = str(question.get("subject") or "").strip().lower()
    chapter_id = str(question.get("chapterId") or question.get("chapter_id")
                     or topic_row.get("chapter_id") or "")
    topic_id = str(question.get("topicId") or question.get("topic_id")
                   or topic_row.get("topic_id") or "")
    subtopic_id = str(topic_row.get("subtopic_id") or "")
    qtype = canonical_type(question.get("type"), question.get("correct"))
    difficulty = canonical_difficulty(question.get("difficulty"))
    exam = str(question.get("exam") or "").strip().lower() or None
    year = question.get("year")
    tags = [t for t in (
        f"subject:{subject}" if subject else None,
        f"chapter:{chapter_id}" if chapter_id else None,
        f"topic:{topic_id}" if topic_id else None,
        f"subtopic:{subtopic_id}" if subtopic_id else None,
        f"difficulty:{difficulty}" if difficulty else None,
        f"unique:{unique.get('unique_class')}" if unique.get("unique_class") else None,
        f"exam:{exam}" if exam else None,
        f"year:{year}" if year else None,
        f"type:{qtype}" if qtype else None,
    ) if t]
    return {
        "subject": subject or None,
        "chapter": chapter_name or question.get("chapter") or topic_row.get("chapter"),
        "chapterId": chapter_id or None,
        "topic": topic_name or question.get("topic") or topic_row.get("topic"),
        "topicId": topic_id or None,
        "subtopic": subtopic_name or topic_row.get("subtopic") or None,
        "subtopicId": subtopic_id or None,
        "difficulty": difficulty,
        "type": qtype or None,
        "exam": exam,
        "year": year,
        "uniqueClass": unique.get("unique_class"),
        "derivedClass": unique.get("derived_class"),
        "conceptTrap": unique.get("concept_trap"),
        "repeatOf": unique.get("repeat_of"),
        "uniqueSource": unique.get("unique_source"),
        "tags": tags,
    }


# ----------------------------------------------------------------------
# Redo sidecar builder
# ----------------------------------------------------------------------

def _entries(raw: Any) -> list[dict[str, Any]]:
    out = []
    for item in raw or []:
        if isinstance(item, dict) and item.get("qid"):
            out.append({"qid": str(item["qid"]),
                        "concept": item.get("concept") or None,
                        "of_qid": item.get("of_qid") or None})
        elif isinstance(item, str) and item:
            out.append({"qid": item, "concept": None, "of_qid": None})
    return out


def build_redo(result_files: list[Path],
               cluster_files: list[Path] | None = None) -> dict[str, Any]:
    """Merge chapter redo results into the sidecar payload.

    Fails loudly on any question counted twice (unique+repeat, or in
    two chapters): the redo rule is every question exactly once.
    """
    # Clusters fill concept + representative for bare repeat qids: the
    # representative is the cluster member the result kept as unique.
    cluster_of: dict[str, dict[str, Any]] = {}
    for path in cluster_files or []:
        data = _load_json(path)
        if not isinstance(data, list):
            raise ValueError(f"{path}: clusters file must be a list")
        for cluster in data:
            for qid in cluster.get("qids") or []:
                cluster_of[str(qid)] = {
                    "concept": cluster.get("concept") or None,
                    "members": [str(q) for q in cluster.get("qids") or []],
                }

    questions: dict[str, dict[str, Any]] = {}
    chapters = []
    for path in result_files:
        data = _load_json(path)
        if not isinstance(data, dict) or "unique_qids" not in data:
            raise ValueError(f"{path}: not a unique-redo result file")
        unique = _entries(data.get("unique_qids"))
        repeat = _entries(data.get("repeat_qids"))
        unique_ids = {e["qid"] for e in unique}
        overlap = unique_ids & {e["qid"] for e in repeat}
        if overlap:
            raise ValueError(f"{path}: {len(overlap)} qids both unique and repeat")
        total = data.get("total")
        if total is not None and int(total) != len(unique) + len(repeat):
            raise ValueError(
                f"{path}: total {total} != unique {len(unique)} + repeat {len(repeat)}")
        for entry in unique:
            if entry["qid"] in questions:
                raise ValueError(f"{path}: qid {entry['qid']} already in another chapter")
            questions[entry["qid"]] = {
                "class": "unique", "concept": entry["concept"],
                "chapter": data.get("chapter"),
            }
        for entry in repeat:
            if entry["qid"] in questions:
                raise ValueError(f"{path}: qid {entry['qid']} already in another chapter")
            concept, of_qid = entry["concept"], entry["of_qid"]
            cluster = cluster_of.get(entry["qid"])
            if cluster:
                concept = concept or cluster["concept"]
                if not of_qid:
                    reps = [q for q in cluster["members"] if q in unique_ids]
                    of_qid = reps[0] if len(reps) == 1 else None
            questions[entry["qid"]] = {
                "class": "repeat", "concept": concept, "of_qid": of_qid,
                "chapter": data.get("chapter"),
            }
        chapters.append({
            "chapter": data.get("chapter"), "source": path.name,
            "total": len(unique) + len(repeat),
            "unique": len(unique), "repeat": len(repeat),
        })
    counts = Counter(e["class"] for e in questions.values())
    return {
        "_meta": {
            "format": "jeeguru-unique-redo-v1",
            "rule": "each kept question = distinct concept/trap/method; "
                    "same concept+method = repeat of its representative; "
                    "every covered question counted exactly once",
            "chapters": chapters,
            "counts": {"total": len(questions),
                       "unique": counts.get("unique", 0),
                       "repeat": counts.get("repeat", 0)},
        },
        "questions": dict(sorted(questions.items())),
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    build = sub.add_parser("build-redo", help="merge chapter redo results")
    build.add_argument("results_dir")
    build.add_argument("--clusters", action="append", default=[],
                       help="clusters JSON filling bare repeat qids (repeatable)")
    build.add_argument("--out", default=str(REDO_PATH))
    args = ap.parse_args(argv)
    if args.cmd == "build-redo":
        files = [Path(p) for p in sorted(
            glob.glob(str(Path(args.results_dir) / "*-result.json")))]
        if not files:
            print(f"no *-result.json under {args.results_dir}", file=sys.stderr)
            return 1
        payload = build_redo(files, [Path(p) for p in args.clusters])
        out = Path(args.out)
        out.write_text(json.dumps(payload, ensure_ascii=False,
                                  separators=(",", ":"), sort_keys=True),
                       encoding="utf-8")
        print(f"wrote {out}: {payload['_meta']['counts']} "
              f"from {len(files)} chapters")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
