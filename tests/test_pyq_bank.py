"""Structured PYQ-bank ingest and consumer integration."""
import io
import json
import sqlite3
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path
from unittest.mock import patch

from jeerag import pyq_bank, retrieve, webapp


class TinyBankTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "papers").mkdir()
        (self.root / "gapfill").mkdir()
        base = {
            "exam": "jee-advanced", "sourceExam": "jee-advanced",
            "paperKey": "jee-advanced-2020-paper-1", "paperTitle": "JEE Advanced 2020 Paper 1",
            "year": 2020, "paper": 1, "shift": None, "subject": "physics",
            "chapter": "Electrostatics", "topic": "Electric charge", "unit": "Electricity",
            "type": "mcq", "difficulty": "medium", "marks": 4, "negMarks": 1,
            "correct": [], "answer": None, "answerSpec": None, "solution": "",
            "sourceUrl": "https://example.invalid/question", "images": [], "options": [],
        }
        match = dict(base, id="match", content=(
            r"A charge of $10^{- 19}$ coulomb moves in a uniform electric field. "
            r"Find the force $\frac{{}^{1}}{r^2}$."))
        mismatch = dict(base, id="mismatch", content="A pendulum oscillates with a small amplitude.")
        mismatch["topic"] = "Oscillations"
        (self.root / "papers" / "tiny.json").write_text(
            json.dumps({"match": match, "mismatch": mismatch}))
        propar = [
            {"id": "2020_P1_Physics_Q01", "year": 2020, "paper": 1,
             "subject": "physics", "q_number": 1, "type": "single_correct",
             "question_text": "A charge of 10^-19 coulomb moves in a uniform electric field. Find the force 1/r^2.",
             "correct_answer": {"kind": "option", "value": ["B"]}, "answer_raw": "(B)"},
            {"id": "2020_P1_Physics_Q02", "year": 2020, "paper": 1,
             "subject": "physics", "q_number": 2, "type": "single_correct",
             "question_text": "Which reagent oxidises a primary alcohol to an acid?",
             "correct_answer": {"kind": "option", "value": ["D"]}, "answer_raw": "(D)"},
        ]
        (self.root / "propar-advanced-answers.json").write_text(json.dumps(propar))
        self.db = self.root / "index.db"

    def tearDown(self):
        self.tmp.cleanup()

    def test_ingest_fts_verified_crossfill_and_lint(self):
        stats = pyq_bank.ingest(self.root, self.db)
        self.assertEqual(stats["rows_total"], 2)
        self.assertEqual(stats["answers_crossfilled"], 1)
        self.assertEqual(stats["crossfill_skipped_unverified"], 1)
        con = sqlite3.connect(self.db)
        con.row_factory = sqlite3.Row
        matched = con.execute("SELECT * FROM questions WHERE qid='match'").fetchone()
        refused = con.execute("SELECT * FROM questions WHERE qid='mismatch'").fetchone()
        self.assertEqual(matched["answer_source"], "propar-crossfill")
        self.assertEqual(matched["answer_text"], "(B)")
        self.assertEqual(refused["answer_source"], "studio")
        self.assertEqual(refused["answer_text"], "")
        flags = json.loads(matched["lint_flags"])
        self.assertIn("spaced-negative-exponent", flags)
        self.assertIn("garbled-frac-script", flags)
        fts = con.execute(
            "SELECT q.qid FROM questions_fts f JOIN questions q ON q.rowid=f.rowid "
            "WHERE questions_fts MATCH 'coulomb'").fetchall()
        self.assertEqual([r["qid"] for r in fts], ["match"])
        con.close()


class RealBankTests(unittest.TestCase):
    def test_q46_anchor_is_complete_bonus_and_flagged(self):
        q = pyq_bank.get_question("m6srn3o2", Path("data/index.db"))
        self.assertIsNotNone(q)
        compact = q["stem_text"].replace(" ", "")
        for value in ("6.67\\times10^{-19}", "9.6\\times10^{-10}",
                      "19.2\\times10^{-27}", "9\\times10^{-27}"):
            self.assertIn(value, compact)
        self.assertEqual(q["answer_text"], "BONUS")
        self.assertTrue(q["lint_flags"])

    def test_related_pyq_returns_bank_records_not_ocr_chunks(self):
        hits = retrieve.related_pyq("positive negative ions charges electrostatic gravitational force", limit=10)
        self.assertTrue(hits)
        self.assertTrue(any(h["qid"] == "m6srn3o2" for h in hits))
        for hit in hits:
            self.assertIn("qid", hit)
            self.assertIn("stem_text", hit)
            self.assertIn("options", hit)
            self.assertIn("correct", hit)
            self.assertIn("answer_text", hit)
            self.assertNotIn("file", hit)
            self.assertNotIn("page", hit)
            self.assertNotIn("text", hit)

    def test_api_pyq_returns_bank_records(self):
        server = webapp.ThreadingHTTPServer(("127.0.0.1", 0), webapp.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = (f"http://127.0.0.1:{server.server_port}/api/pyq?"
                   "q=positive+negative+ions+charges&year=2025&k=10")
            with urllib.request.urlopen(url, timeout=10) as response:
                payload = json.load(response)
            self.assertIn("questions", payload)
            self.assertTrue(payload["questions"])
            row = payload["questions"][0]
            self.assertIn("qid", row)
            self.assertIn("stem_text", row)
            self.assertIn("lint_flags", row)
            self.assertNotIn("file", row)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def test_qid_choice_returns_full_record_and_strips_control_line(self):
        q = pyq_bank.get_question("m6srn3o2", Path("data/index.db"))
        clean, chosen = webapp.parse_pyq_choice(
            "Explanation.\nPYQ-CHOICE: m6srn3o2", [q])
        self.assertEqual(clean, "Explanation.")
        self.assertEqual(chosen, [q])
        self.assertIn("solution_text", chosen[0])


if __name__ == "__main__":
    unittest.main()
