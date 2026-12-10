"""Bank search must rank a question by its STEM, not only its solution.

Regression test for the questions_fts bm25 weights: the stem_text column
carried weight 0, so an exact stem match scored only from its topic tag
while a question whose SOLUTION merely discussed the terms scored far
stronger. The /api/pyq search box then buried the exact match, and
retrieve.related_pyq's relative tail cut dropped it outright even though
it passed the lexical gate.
"""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from jeeguru import pyq_bank, retrieve


def _record(qid, content, solution, number):
    return {
        "id": qid, "exam": "jee-main", "sourceExam": "jee-main",
        "paperKey": "jee-main-2024-stem-rank", "paperTitle": "JEE Main 2024",
        "year": 2024, "paper": None, "shift": 1, "session": 1,
        "number": number, "subject": "physics",
        "chapter": "Dual Nature of Radiation and Matter",
        "chapterId": "dual-nature", "topic": "Photoelectric Effect",
        "topicId": "photoelectric-effect", "unit": "Modern Physics",
        "type": "mcq", "difficulty": "medium", "marks": 4, "negMarks": 1,
        "content": content, "solution": solution,
        "options": [{"id": "A", "text": "Option A"},
                    {"id": "B", "text": "Option B"},
                    {"id": "C", "text": "Option C"},
                    {"id": "D", "text": "Option D"}],
        "correct": ["B"], "answer": None, "answerSpec": None,
        "sourceUrl": "", "images": [],
    }


STEM = ("Photoelectric effect: Einstein equation for work function "
        "and threshold frequency.")
SOLUTION = ("The photoelectric effect follows the Einstein equation for "
            "the work function and threshold frequency of the metal "
            "surface. The work function determines the threshold "
            "frequency.")
TERSE = "Answer is option B."


class StemRankingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "papers").mkdir()
        (self.root / "gapfill").mkdir()
        records = {
            "stem-exact": _record(
                "stem-exact", STEM, TERSE, 1),
            "solution-heavy": _record(
                "solution-heavy",
                "A metal plate is illuminated by light of wavelength 400 nm.",
                SOLUTION, 2),
            "both": _record("both", STEM, SOLUTION, 3),
        }
        (self.root / "papers" / "tiny.json").write_text(json.dumps(records))
        self.db = self.root / "index.db"
        pyq_bank.ingest(self.root, self.db)

    def tearDown(self):
        self.tmp.cleanup()

    def _order(self, operator):
        rows = pyq_bank.search_questions(
            "photoelectric effect einstein equation", limit=10,
            db_path=self.db, operator=operator)
        return [row["qid"] for row in rows]

    def test_and_search_ranks_stem_match_above_solution_only_match(self):
        order = self._order("AND")
        self.assertIn("stem-exact", order)
        self.assertIn("solution-heavy", order)
        self.assertLess(order.index("stem-exact"),
                        order.index("solution-heavy"),
                        f"exact stem match buried below solution-only match: {order}")

    def test_or_search_ranks_stem_match_above_solution_only_match(self):
        order = self._order("OR")
        self.assertIn("stem-exact", order)
        self.assertIn("solution-heavy", order)
        self.assertLess(order.index("stem-exact"),
                        order.index("solution-heavy"),
                        f"exact stem match buried below solution-only match: {order}")

    def test_related_pyq_keeps_exact_stem_match(self):
        question = ("Photoelectric effect Einstein equation work function "
                    "threshold frequency metal surface")
        with patch.object(retrieve, "db_path", return_value=self.db):
            rows = retrieve.related_pyq(question, k=12, limit=3)
        qids = [row["qid"] for row in rows]
        self.assertIn("stem-exact", qids,
                      f"exact stem match dropped by the related-PYQ tail cut: {qids}")


if __name__ == "__main__":
    unittest.main()
