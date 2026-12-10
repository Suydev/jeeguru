"""The Daily Challenge must keep its 7 / 7 / 6 subject split.

A topic id spans subjects in the live bank (Photoelectric Effect is
Physics and Chemistry). The generator's per-topic pools were keyed by
topic id alone, so one subject's round-robin could draw the other
subject's questions and the sitting's subject balance would skew. The
pools are keyed by (topic, subject) now; this gate builds a tiny bank
where the two subjects share one topic id and asserts the split holds
for thirty dates.
"""
import json
import tempfile
import unittest
from collections import Counter
from pathlib import Path

from jeeguru import daily_challenge as dc
from jeeguru import pyq_bank


def _record(qid, subject, topic, topic_id):
    return {
        "id": qid, "exam": "jee-main", "sourceExam": "jee-main",
        "paperKey": "jee-main-2024-daily", "paperTitle": "JEE Main 2024",
        "year": 2024, "paper": None, "shift": 1, "session": 1,
        "number": None, "subject": subject,
        "chapter": f"{subject} chapter",
        "chapterId": f"{subject}-chapter", "topic": topic,
        "topicId": topic_id, "unit": "Unit",
        "type": "mcq", "difficulty": "medium", "marks": 4, "negMarks": 1,
        "content": f"Question {qid}.",
        "solution": "Answer is option B.",
        "options": [{"id": "A", "text": "Option A"},
                    {"id": "B", "text": "Option B"},
                    {"id": "C", "text": "Option C"},
                    {"id": "D", "text": "Option D"}],
        "correct": ["B"], "answer": None, "answerSpec": None,
        "sourceUrl": "", "images": [],
    }


class DailyChallengeSubjectSplitTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "papers").mkdir()
        (self.root / "gapfill").mkdir()
        records = {}
        # One topic id, two subjects: the shared bucket in the old code.
        for i in range(20):
            records[f"phys-{i}"] = _record(
                f"phys-{i}", "physics", "Photoelectric Effect", "shared-topic")
            records[f"chem-{i}"] = _record(
                f"chem-{i}", "chemistry", "Photoelectric Effect", "shared-topic")
            records[f"math-{i}"] = _record(
                f"math-{i}", "mathematics", "Definite Integration", "maths-only")
        (self.root / "papers" / "tiny.json").write_text(json.dumps(records))
        self.db = self.root / "index.db"
        pyq_bank.ingest(self.root, self.db)

    def tearDown(self):
        self.tmp.cleanup()

    def test_shared_topic_keeps_subject_split(self):
        for day in range(1, 31):
            date = f"2026-01-{day:02d}"
            sitting = dc.generate(date, self.db)
            self.assertEqual(sitting["count"], 20, date)
            counts = Counter(q["subject"] for q in sitting["questions"])
            self.assertEqual(dict(counts), {
                "physics": 7, "chemistry": 7, "mathematics": 6,
            }, date)

    def test_shared_topic_draws_only_its_own_subject(self):
        # A cross-draw can hide in the overall split (a swap cancels),
        # so count inside the shared topic itself: the Physics quota
        # must draw Physics rows and the Chemistry quota Chemistry rows.
        for day in range(1, 31):
            date = f"2026-01-{day:02d}"
            sitting = dc.generate(date, self.db)
            shared = [q for q in sitting["questions"]
                      if q["topicId"] == "shared-topic"]
            counts = Counter(q["subject"] for q in shared)
            self.assertEqual(dict(counts), {"physics": 7, "chemistry": 7}, date)


if __name__ == "__main__":
    unittest.main()
