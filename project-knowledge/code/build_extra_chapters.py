#!/usr/bin/env python3
"""
build_extra_chapters.py — derive dual chapter membership for jeerag, OFFLINE ONLY.

Writes the sidecar `jeerag/extra_chapters.json`:

    { "<qid>": ["practical-physics", ...], ..., "_meta": {...} }

A question's home chapter (its bank tag) is never changed.  An entry here
means the question ADDITIONALLY belongs to the listed chapters: it appears
in those chapters' browse lists, counts and drill queues as well, and —
because attempts/mastery are keyed by question id — an attempt made from
any one of its chapters counts in all of them.  `jeerag/pyq_drill.py`
loads this sidecar exactly like the derived-unique labels sidecar
(tolerant of absence; joined by qid).

Inputs (all inside the repo, no network, no local staging paths):
  - pyq-bank/papers/*.json (+ pyq-bank/gapfill/*.json when present) —
    the per-paper bank records that `jeerag.pyq_bank.ingest` builds from.

Method (deterministic; Physics only in v1):
  Target chapter: Practical Physics (chapter_id "practical-physics").
  A Physics question joins it when an instrument/experiment term matches:
    Tier 1 — the bank's own topic or concept label (strongest signal);
    Tier 2 — the question text (stem `content` + option texts), matched
             on word boundaries, for measurement-instrument terms only.

  Term decisions (each term's matches were counted and a sample eyeballed
  against the 19,216-question bank before inclusion):
    - vernier, calliper/caliper, screw gauge, spherometer, least count,
      error(s), potentiometer, metre/meter bridge, resistance box,
      stopwatch, metre/meter scale, travelling/traveling microscope,
      sonometer, resonance tube/column: tier 1 + tier 2.  Samples are
      genuine measurement/experiment questions.
    - ammeter, voltmeter, galvanometer: tier 1 ONLY.  Their tier-2 text
      matches (~38) are mostly circuit-theory questions where the meter
      is a passive circuit element ("the reading in the ideal voltmeter
      is…"), not instrument questions; their tier-1 matches are the
      dedicated instrument topics ("Galvanometer, Voltmeter and
      Ammeter", "Moving Coil Galvanometer", "Potentiometer", ...).
    - "focal length" (97 text matches) and "refractive index" (161):
      NOT used as bare terms — the samples are almost entirely pure
      Geometrical Optics theory.  The genuine measurement questions in
      that area (travelling-microscope refractive-index experiments)
      are already caught by the travelling-microscope term.

  Known blind spot (accepted for v1, stated in the report): questions
  whose instrument appears only in a figure carry no searchable text
  and cannot be detected here.

Re-run:  python3 project-knowledge/code/build_extra_chapters.py
         [--papers-dir pyq-bank] [--out jeerag/extra_chapters.json]
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

TARGET_CHAPTER_ID = "practical-physics"
TARGET_CHAPTER_NAME = "Practical Physics"
TARGET_SUBJECT = "Physics"

# term label -> regex (word boundaries, case-insensitive)
TIER1_AND_TIER2_TERMS: dict[str, str] = {
    "vernier": r"\bvernier\b",
    "calliper/caliper": r"\bcallipers?\b|\bcalipers?\b",
    "screw gauge": r"\bscrew[\s-]?gauge\b",
    "spherometer": r"\bspherometer\b",
    "least count": r"\bleast[\s-]?count\b",
    "error analysis": r"\berrors?\b",
    "potentiometer": r"\bpotentiometer\b",
    "metre bridge": r"\b(?:metre|meter)[\s-]?bridge\b",
    "resistance box": r"\bresistance[\s-]?box\b",
    "stopwatch": r"\bstop[\s-]?watch\b|\bstopwatch\b",
    "metre scale": r"\b(?:metre|meter)[\s-]?scale\b",
    "travelling microscope": r"\b(?:travelling|traveling)[\s-]?microscope\b",
    "sonometer": r"\bsonometer\b",
    "resonance tube": r"\bresonance[\s-]?(?:tube|column)\b",
}
TIER1_ONLY_TERMS: dict[str, str] = {
    "ammeter": r"\bammeter\b",
    "voltmeter": r"\bvoltmeter\b",
    "galvanometer": r"\bgalvanometer\b",
}

_TAG_RE = re.compile(r"<[^>]+>")


def _records(path: Path) -> list[dict]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, dict):
        return list(raw.values())
    if isinstance(raw, list):
        return raw
    raise ValueError(f"{path}: expected a JSON object or array")


def _text_of(question: dict) -> str:
    parts = [str(question.get("content") or "")]
    for option in question.get("options") or []:
        if isinstance(option, dict):
            parts.append(str(option.get("text") or ""))
    return _TAG_RE.sub(" ", " ".join(parts))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--papers-dir", default=str(ROOT / "pyq-bank"),
                        help="bank dir holding papers/ (and gapfill/ if present)")
    parser.add_argument("--out", default=str(ROOT / "jeeguru" / "extra_chapters.json"),
                        help="sidecar path to write")
    args = parser.parse_args()

    bank_dir = Path(args.papers_dir)
    paper_files = sorted((bank_dir / "papers").glob("*.json"))
    gapfill = bank_dir / "gapfill"
    if gapfill.is_dir():
        paper_files += sorted(gapfill.glob("*.json"))
    if not paper_files:
        print(f"no question JSON files under {bank_dir}", file=sys.stderr)
        return 1

    questions: list[dict] = []
    for path in paper_files:
        questions.extend(_records(path))

    tier1_patterns = {term: re.compile(pat, re.I)
                      for term, pat in {**TIER1_AND_TIER2_TERMS, **TIER1_ONLY_TERMS}.items()}
    tier2_patterns = {term: re.compile(pat, re.I)
                      for term, pat in TIER1_AND_TIER2_TERMS.items()}

    per_term: dict[str, Counter] = {term: Counter() for term in tier1_patterns}
    members: dict[str, list[str]] = {}
    home_chapters: Counter = Counter()
    for question in questions:
        if str(question.get("subject") or "").strip().casefold() != TARGET_SUBJECT.casefold():
            continue
        qid = str(question.get("id") or "")
        if not qid:
            continue
        if str(question.get("chapterId") or "").strip().casefold() == TARGET_CHAPTER_ID:
            continue  # already home here; an extra entry would be a no-op
        topic_blob = f"{question.get('topic') or ''} | {question.get('concept') or ''}"
        text_blob: str | None = None
        hit = False
        for term, pattern in tier1_patterns.items():
            if pattern.search(topic_blob):
                per_term[term]["topic"] += 1
                hit = True
        for term, pattern in tier2_patterns.items():
            if term in TIER1_ONLY_TERMS:
                continue
            if pattern.search(topic_blob):
                continue  # already counted at tier 1
            if text_blob is None:
                text_blob = _text_of(question)
            if pattern.search(text_blob):
                per_term[term]["text"] += 1
                hit = True
        if hit:
            members[qid] = [TARGET_CHAPTER_ID]
            home_chapters[str(question.get("chapter") or "")] += 1

    sidecar: dict[str, object] = {qid: members[qid] for qid in sorted(members)}
    sidecar["_meta"] = {
        "version": 1,
        "generated_by": "project-knowledge/code/build_extra_chapters.py",
        "source": "pyq-bank/papers (+gapfill) — Physics instrument/experiment detection",
        "chapters": {
            TARGET_CHAPTER_ID: {"name": TARGET_CHAPTER_NAME, "subject": TARGET_SUBJECT},
        },
        "term_counts": {
            term: {"topic": counts["topic"], "text": counts["text"]}
            for term, counts in sorted(per_term.items())
        },
        "member_total": len(members),
        "note": ("Additive membership only: home chapters are untouched. "
                 "Figure-only instrument questions carry no searchable text "
                 "and are not detected in v1."),
    }
    out_path = Path(args.out)
    out_path.write_text(json.dumps(sidecar, indent=1, ensure_ascii=False) + "\n",
                        encoding="utf-8")

    print(f"bank questions scanned: {len(questions)}")
    for term in sorted(per_term):
        counts = per_term[term]
        print(f"  {term:24s} topic {counts['topic']:4d}   text {counts['text']:4d}")
    print(f"members for {TARGET_CHAPTER_ID}: {len(members)}")
    print("by home chapter:")
    for chapter, count in home_chapters.most_common():
        print(f"  {count:4d}  {chapter}")
    print(f"wrote {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
