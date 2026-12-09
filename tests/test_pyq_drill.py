"""The default (mixed) drill must not crash on the current bank.

The 2026-12-09 gap fill added the bank's first numbered records (1,256
old-bank questions carry a per-paper number); the other 20,230 rows have
number NULL. The mixed-mode Python sort compared those two kinds in one
tuple position, so GET /api/pyq/drill with no filters — the default drill
the app opens — raised TypeError and served a 500. Chapter drills were
unaffected: their ordering happens in SQL, where NULLs sort first.
"""
import json
import tempfile
import unittest
from pathlib import Path

from jeerag import pyq_drill


def _record(qid, number):
    return {
        "id": qid, "exam": "jee-main", "sourceExam": "jee-main",
        "paperKey": "jee-main-2024-mixed-crash", "paperTitle": "JEE Main 2024",
        "year": 2024, "paper": None, "shift": 1, "session": 1,
        "number": number, "subject": "physics",
        "chapter": "Dual Nature of Radiation and Matter",
        "chapterId": "dual-nature", "topic": "Photoelectric Effect",
        "topicId": "photoelectric-effect", "unit": "Modern Physics",
        "type": "mcq", "difficulty": "medium", "marks": 4, "negMarks": 1,
        "content": f"Question {qid} about the photoelectric effect.",
        "solution": "Answer is option B.",
        "options": [{"id": "A", "text": "Option A"},
                    {"id": "B", "text": "Option B"},
                    {"id": "C", "text": "Option C"},
                    {"id": "D", "text": "Option D"}],
        "correct": ["B"], "answer": None, "answerSpec": None,
        "sourceUrl": "", "images": [],
    }


class MixedDrillTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "papers").mkdir()
        (self.root / "gapfill").mkdir()
        records = {
            "unnumbered": _record("unnumbered", None),
            "numbered": _record("numbered", 7),
        }
        (self.root / "papers" / "tiny.json").write_text(json.dumps(records))
        from jeerag import pyq_bank
        self.db = self.root / "index.db"
        pyq_bank.ingest(self.root, self.db)

    def tearDown(self):
        self.tmp.cleanup()

    def test_mixed_drill_serves_numbered_and_unnumbered(self):
        payload = pyq_drill.get_drill({"mode": "mixed"}, self.db)
        self.assertEqual(payload["total"], 2)
        self.assertEqual(payload["qids"], ["unnumbered", "numbered"],
                         "unnumbered rows sort first, mirroring the SQL order")

    def test_mixed_drill_on_real_bank(self):
        # The live bank has 73 mixed (year, paper, paper_key) groups; the
        # default drill must serve instead of 500ing.
        payload = pyq_drill.get_drill({"mode": "mixed"}, Path("data/index.db"))
        self.assertGreater(payload["total"], 0)


if __name__ == "__main__":
    unittest.main()
