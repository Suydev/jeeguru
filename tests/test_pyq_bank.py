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

from jeeguru import pyq_bank, retrieve, webapp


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

    def test_rendered_mathjax_blob_recovers_formula_and_lints(self):
        # ml89h5wn (2026-12-10): rendered MathJax pasted into the record
        # printed pages of SVG path data where the formula belonged.
        blob = (
            'from <span class="math-inline ">'
            '<mathml style="display: none;">$2 dm 3^{}$</mathml>'
            '<asciimath style="display: none;">2dm^(3)</asciimath>'
            '<mjx-container class="MathJax" jax="SVG"><svg>'
            '<path data-c="32" d="M109 429Q82 429"></path>'
            "</svg></mjx-container></span> to"
        )
        html_out, _, _ = pyq_bank.sanitize_display_html(blob)
        self.assertEqual(html_out, r"from $2\,\mathrm{dm}^{3}$ to")
        self.assertEqual(pyq_bank.html_to_text(blob), r"from $2\,\mathrm{dm}^{3}$ to")
        self.assertIn("rendered-mathjax-markup", pyq_bank.lint_flags(blob))
        # A blob with no hidden source is dropped whole, never printed.
        bare = 'x <mjx-container class="MathJax"><svg><path d="M1 2"></path></svg></mjx-container> y'
        self.assertEqual(pyq_bank.sanitize_display_html(bare)[0], "x  y")

    def test_image_refs_survive_display_html_but_not_search_text(self):
        image = "img/abcdef1234567890.webp"
        bad = "https://example.invalid/not-local.webp"
        record = {
            "id": "imagey", "exam": "jee-main", "sourceExam": "jee-main",
            "paperKey": "jee-main-2020-image-test", "paperTitle": "Image Test",
            "year": 2020, "date": "2020-01-01T00:00:00.000Z", "shift": 1,
            "session": 1, "paper": None, "number": 1, "subject": "physics",
            "chapter": "Optics", "chapterId": "optics", "topic": "Ray optics",
            "topicId": "ray-optics", "unit": "Optics", "type": "mcq",
            "difficulty": "easy", "marks": 4, "negMarks": 1,
            "content": f"<p>See</p><img src=\"{image}\" srcset=\"{image} 2x\" data-orsrc=\"{image}\" style=\"width:1px\"><img src=\"{bad}\">",
            "options": [{"id": "A", "text": f"<img src=\"{image}\" alt=\"ignored\">"},
                         {"id": "B", "text": "B text"}],
            "correct": ["B"], "answer": None, "answerSpec": None,
            "solution": f"<p>Solution</p><img src=\"{image}\" loading=\"lazy\">",
            "sourceUrl": "", "images": [], "source": "tiny", "tags": [],
        }
        (self.root / "papers" / "tiny.json").write_text(json.dumps({"imagey": record}))
        stats = pyq_bank.ingest(self.root, self.db)
        self.assertEqual(stats["rows_total"], 1)
        self.assertEqual(stats["images_stripped"], 1)
        q = pyq_bank.get_question("imagey", self.db)
        self.assertIn(f'<img src="{image}">', q["stem_html"])
        self.assertIn(f'<img src="{image}">', q["solution_html"])
        self.assertEqual(q["options"][0]["html"], f'<img src="{image}">')
        self.assertNotIn("srcset", q["stem_html"])
        self.assertNotIn("data-orsrc", q["stem_html"])
        self.assertNotIn("https://", q["stem_html"])
        self.assertNotIn("<img", q["stem_text"])
        self.assertNotIn("<img", q["solution_text"])
        self.assertEqual(q["imageRefs"], [image])
        self.assertTrue(q["has_image"])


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

    def test_real_bank_image_refs_cover_stem_solution_and_options(self):
        anchors = {
            "Rzw8UTlKrlh1v0gh": "stem_html",
            "PlmdyG2bKwMy7oRx": "solution_html",
            "0Suq8v7ysInTEviK": "options",
        }
        for qid, field in anchors.items():
            with self.subTest(qid=qid):
                q = pyq_bank.get_question(qid, Path("data/index.db"))
                self.assertIsNotNone(q)
                self.assertTrue(q["imageRefs"])
                self.assertTrue(all(ref.startswith("img/") and ref.endswith(".webp") for ref in q["imageRefs"]))
                if field == "options":
                    self.assertTrue(any("<img src=\"img/" in (opt.get("html") or "") for opt in q["options"]))
                else:
                    self.assertIn("<img src=\"img/", q[field])
                self.assertNotIn("<img", q["stem_text"])

    def test_full_bank_image_ref_coverage_and_gap_anchor(self):
        con = sqlite3.connect("data/index.db")
        total = con.execute("SELECT COUNT(*) FROM questions").fetchone()[0]
        with_refs = con.execute("SELECT COUNT(*) FROM questions WHERE image_refs NOT IN ('[]','')").fetchone()[0]
        rows_total = con.execute(
            "SELECT value FROM questions_build WHERE key='rows_total'").fetchone()[0]
        # The bank grows with every gap fill; pin consistency with the
        # build's own count, not a snapshot total (19216 went stale when
        # the 2026-12-09 gap fill took it to 21486).
        self.assertEqual(total, int(rows_total))
        self.assertGreaterEqual(with_refs, 5000)
        q = pyq_bank.get_question("EkSUDJUk8rGHtxFo", Path("data/index.db"))  # SpidR unscored anchor (no options in source)
        self.assertIn("no_correct_option", q["gapFlags"])
        self.assertIn("no_correct_option", q["gap_flags"])
        con.close()

    def test_q46_anchor_values_and_crossfill_count(self):
        con = sqlite3.connect("data/index.db")
        self.assertEqual(con.execute("SELECT value FROM questions_build WHERE key='answers_crossfilled'").fetchone()[0], "0")  # SpidR answers come from source; no crossfill
        q = pyq_bank.get_question("m6srn3o2", Path("data/index.db"))
        self.assertEqual(q["answer_text"], "BONUS")
        self.assertEqual(q["answerSpec"], {"kind": "text", "text": "BONUS"})
        compact = q["stem_text"].replace(" ", "")
        for value in ("6.67\\times10^{-19}", "9.6\\times10^{-10}", "19.2\\times10^{-27}"):
            self.assertIn(value, compact)
        con.close()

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
