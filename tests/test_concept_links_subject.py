"""No Concept Sheet may link PYQs from another subject.

The Physics basic-maths tool chapters (Pre Calculus, Differentiation,
Application of Derivatives, Integration, Vectors) once linked
Mathematics PYQs; Suyash ordered them removed (2026-12-11) — those
questions are Maths, not Physics.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "jeeguru"
BASIC_MATHS_PHYSICS = [
    "1 PRE CALCULUS BASIC MATHS NOTES T25J1-min.pdf",
    "2 DIFFERENTIATION NOTES T25J1-min.pdf",
    "3 APPLICATION OF DERIVATIVES NOTES T25J1-min.pdf",
    "4 INTEGRATION NOTES T25J1-min.pdf",
    "5 VECTORS NOTES T25J1-min.pdf",
]


def _load(name):
    return json.loads((ROOT / name).read_text(encoding="utf-8"))


def test_no_cross_subject_bank_links():
    notes = _load("concept_notes.json")
    links = _load("concept_links.json")
    for file, link in links.items():
        if file.startswith("_"):
            continue
        bank = str(link.get("bankSubject") or "").strip().lower()
        if not bank or file not in notes:
            continue
        assert bank == str(notes[file].get("subject", "")).strip().lower(), file


def test_physics_basic_maths_has_no_pyq_link():
    links = _load("concept_links.json")
    topics = _load("concept_topics.json")
    for file in BASIC_MATHS_PHYSICS:
        assert file not in links, file
        for topic in topics[file]["topics"]:
            assert not topic.get("bankTopic"), (file, topic.get("name"))


def test_no_orphan_bank_topics():
    links = _load("concept_links.json")
    topics = _load("concept_topics.json")
    for file, entry in topics.items():
        for topic in entry.get("topics", []):
            if topic.get("bankTopic"):
                assert links.get(file, {}).get("bankChapter"), (file, topic["name"])
