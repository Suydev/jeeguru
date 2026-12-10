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

from jeeguru import pyq_drill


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
        from jeeguru import pyq_bank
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


class DuplicateChapterIdTests(unittest.TestCase):
    """Two spellings of one chapter must not dead-end its drill.

    SpidR calls it "Units & Measurements", the ExamSide gap fill calls
    the same chapter "Units and Measurements"; both slug to the chapter
    id units-and-measurements. get_meta used to emit one tile per NAME,
    so each tile carried its own spelling's count (2 and 1) while the
    drill serves the merged id (3) — and PyqDrillScreen throws "Count
    mismatch" for both tiles, so the student gets no question at all.
    get_meta must emit one tile per (subject, chapter_id) with the
    summed count under the majority name, so the tile count is exactly
    what the drill serves.
    """

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "papers").mkdir()
        (self.root / "gapfill").mkdir()
        records = {}
        for qid, chapter in (
            ("u1", "Units & Measurements"),
            ("u2", "Units & Measurements"),
            ("u3", "Units and Measurements"),
            ("t1", "Alpha Chapter"),
            ("t2", "Beta Chapter"),
        ):
            record = _record(qid, None)
            record["chapter"] = chapter
            record["chapterId"] = ("units-and-measurements" if qid.startswith("u")
                                   else "tie-chapter")
            records[qid] = record
        (self.root / "papers" / "tiny.json").write_text(json.dumps(records))
        from jeeguru import pyq_bank
        self.db = self.root / "index.db"
        pyq_bank.ingest(self.root, self.db)

    def tearDown(self):
        self.tmp.cleanup()

    def test_duplicate_spellings_merge_into_one_tile(self):
        meta = pyq_drill.get_meta(self.db)
        tiles = [c for c in meta["chapterDetails"]
                 if c["id"] == "units-and-measurements"]
        self.assertEqual(len(tiles), 1)
        self.assertEqual(tiles[0]["name"], "Units & Measurements")
        self.assertEqual(tiles[0]["subject"], "physics")
        self.assertEqual(tiles[0]["count"], 3)

    def test_merged_tile_count_equals_drill_total(self):
        meta = pyq_drill.get_meta(self.db)
        tile = next(c for c in meta["chapterDetails"]
                    if c["id"] == "units-and-measurements")
        drill = pyq_drill.get_drill(
            {"mode": "chapter", "chapterId": tile["id"],
             "subject": tile["subject"]}, self.db)
        self.assertEqual(drill["total"], tile["count"])
        self.assertEqual(sorted(drill["qids"]), ["u1", "u2", "u3"])

    def test_majority_name_tie_breaks_alphabetically(self):
        meta = pyq_drill.get_meta(self.db)
        tiles = [c for c in meta["chapterDetails"] if c["id"] == "tie-chapter"]
        self.assertEqual(len(tiles), 1)
        self.assertEqual(tiles[0]["name"], "Alpha Chapter")
        self.assertEqual(tiles[0]["count"], 2)

    def test_real_bank_alcohols_tile_matches_its_drill(self):
        # The live worst case: two spellings, 16 + 213 scored questions.
        meta = pyq_drill.get_meta(Path("data/index.db"))
        tiles = [c for c in meta["chapterDetails"]
                 if c["id"] == "alcohols-phenols-and-ethers"]
        self.assertEqual(len(tiles), 1)
        self.assertEqual(tiles[0]["name"], "Alcohols, Phenols and Ethers")
        drill = pyq_drill.get_drill(
            {"mode": "chapter", "chapterId": tiles[0]["id"],
             "subject": tiles[0]["subject"]}, Path("data/index.db"))
        self.assertEqual(drill["total"], tiles[0]["count"])
        self.assertEqual(drill["total"], 229)


if __name__ == "__main__":
    unittest.main()
