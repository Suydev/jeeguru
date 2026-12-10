"""Notes-flow machinery tests (jeeguru/index.py):

- tags_for: new-pack names ("NN SUBJECT TOPIC NOTES BEST1-min.pdf") get
  the right chapter/topic/subject; old-corpus names keep exactly the
  tags they have always had.
- The changed-PDF guard: a PDF replaced under the same name is purged
  and re-indexed (its old text stops being searchable); an unchanged
  PDF is skipped with identical chunk counts.
- Sidecar chapters (rebuilt PDFs with landed diagram images): pages
  take the text path even when a page's text layer is short, diagram
  rows are registered from the images on disk (0-based pages), and a
  second build is idempotent.

Run: python -m unittest tests.test_index_notes_flow -v
"""
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import fitz  # noqa: E402
from PIL import Image  # noqa: E402

from jeeguru.index import slug_for, tags_for  # noqa: E402


class TagsForTest(unittest.TestCase):
    def test_new_pack_names(self):
        cases = {
            "74 CHEMISTRY ALCOHOLS NOTES BEST1-min.pdf":
                ("74", "ALCOHOLS NOTES", "chemistry"),
            "111 CHEMISTRY SOLID STATE NOTES BEST1-min.pdf":
                ("111", "SOLID STATE NOTES", "chemistry"),
            "114 CHEMISTRY THERMODYNAMICS NOTES BEST1-min.pdf":
                ("114", "THERMODYNAMICS NOTES", "chemistry"),
            "115 MATHEMATICS APPLICATION OF DERIVATIVES NOTES BEST1-min.pdf":
                ("115", "APPLICATION OF DERIVATIVES NOTES", "maths"),
            "156 PHYSICS ALTERNATING CURRENT NOTES BEST1-min.pdf":
                ("156", "ALTERNATING CURRENT NOTES", "physics"),
        }
        for name, expected in cases.items():
            with self.subTest(name=name):
                self.assertEqual(tags_for(Path(name)), expected)

    def test_old_corpus_names_unchanged(self):
        # The stored tags of the existing 73 files were produced by the
        # pre-guard tags_for; these expectations pin that behaviour.
        cases = {
            "1 PRE CALCULUS BASIC MATHS NOTES T25J1-min.pdf":
                ("1", "PRE CALCULUS BASIC MATHS NOTES", "maths"),
            "11 FRICTION NOTES T25J1-min.pdf":
                ("11", "FRICTION NOTES", "physics"),
            "19 FIXED AXIS ROTATION AND MOMENT OF INERTIA T25J1-min.pdf":
                ("19", "FIXED AXIS ROTATION AND MOMENT OF INERTIA", "physics"),
        }
        for name, expected in cases.items():
            with self.subTest(name=name):
                self.assertEqual(tags_for(Path(name)), expected)


def _text_pdf(path: Path, page_texts: list[str]):
    doc = fitz.open()
    for text in page_texts:
        page = doc.new_page()
        page.insert_textbox(fitz.Rect(40, 40, 550, 800), text, fontsize=11)
    doc.save(path)
    doc.close()


def _rebuilt_pdf(path: Path, page_texts: list[str]):
    """A rebuilt-intake PDF: each page is one full-page picture with the
    verified text laid invisibly over it (render mode 3)."""
    doc = fitz.open()
    for text in page_texts:
        page = doc.new_page(width=595, height=842)
        import io
        buf = io.BytesIO()
        Image.new("RGB", (72, 100), (220, 220, 220)).save(buf, format="PNG")
        page.insert_image(page.rect, stream=buf.getvalue())
        if text.strip():
            page.insert_textbox(page.rect, text, fontsize=6, render_mode=3)
    doc.save(path)
    doc.close()


class FlowBuildTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="jeeguru-flow-"))
        self.notes = self.tmp / "notes"
        self.data = self.tmp / "data"
        self.notes.mkdir()
        self.data.mkdir()
        cfg = {"notes_dir": str(self.notes), "data_dir": str(self.data),
               "hybrid_retrieval": False}
        self.cfg_path = self.tmp / "config.json"
        self.cfg_path.write_text(json.dumps(cfg))

    def build(self) -> str:
        env = dict(os.environ, JEEGURU_CONFIG=str(self.cfg_path),
                   PYTHONPATH=str(ROOT))
        out = subprocess.run(
            [sys.executable, "-m", "jeeguru.index", "--notes-dir", str(self.notes)],
            capture_output=True, text=True, env=env, cwd=str(ROOT))
        self.assertEqual(out.returncode, 0, out.stderr[-2000:])
        return out.stdout

    def db(self):
        return sqlite3.connect(self.data / "index.db")

    def test_hash_guard_reindexes_changed_pdf(self):
        name = "900 PHYSICS HASH GUARD NOTES BEST1-min.pdf"
        pdf = self.notes / name
        _text_pdf(pdf, ["alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima",
                        "mike november oscar papa quebec romeo sierra tango uniform victor whiskey"])
        self.build()
        con = self.db()
        self.assertEqual(con.execute(
            "SELECT COUNT(*) FROM chunks WHERE text LIKE '%alpha bravo%'").fetchone()[0], 1)
        n_chunks = con.execute("SELECT COUNT(*) FROM chunks").fetchone()[0]
        con.close()

        # Unchanged rerun: skipped, identical chunk count.
        out = self.build()
        self.assertIn("[skip]", out)
        con = self.db()
        self.assertEqual(con.execute("SELECT COUNT(*) FROM chunks").fetchone()[0], n_chunks)
        con.close()

        # Same name, same page count, different content: purged + fresh.
        _text_pdf(pdf, ["zulu yankee xray whisky victor uniform tango sierra romeo quebec papa",
                        "oscar november mike lima kilo juliet india hotel golf foxtrot echo"])
        out = self.build()
        self.assertIn("[rehash]", out)
        con = self.db()
        self.assertEqual(con.execute(
            "SELECT COUNT(*) FROM chunks WHERE text LIKE '%alpha bravo%'").fetchone()[0], 0)
        self.assertEqual(con.execute(
            "SELECT COUNT(*) FROM chunks WHERE text LIKE '%zulu yankee%'").fetchone()[0], 1)
        con.close()

    def test_sidecar_chapter_registers_diagrams(self):
        name = "901 CHEMISTRY SIDECAR CHAPTER NOTES BEST1-min.pdf"
        pdf = self.notes / name
        _rebuilt_pdf(pdf, [
            "Sodium chloride lattice notes: each sodium ion is surrounded by six chloride ions in the crystal.",
            "# SHORT",  # title-only page: verified text, however short
        ])
        slug = slug_for(pdf)
        ddir = self.data / "diagrams" / slug
        ddir.mkdir(parents=True)
        (ddir / "sidecar.json").write_text(json.dumps({"source": "test"}))
        for fname in ("p1_1.png", "p1_2.png", "p2_1.png"):
            Image.new("RGB", (120, 80), (10, 20, 30)).save(ddir / fname)

        self.build()
        con = self.db()
        row = con.execute(
            "SELECT subject, pages, ocr_pages, text_pages FROM files WHERE file=?",
            (name,)).fetchone()
        self.assertEqual(row, ("chemistry", 2, 0, 2))
        rows = con.execute(
            "SELECT page, path FROM diagrams WHERE file=? ORDER BY path",
            (name,)).fetchall()
        self.assertEqual([r[0] for r in rows], [0, 0, 1])  # 0-based pages
        self.assertTrue(all(r[1].startswith("diagrams/") for r in rows))
        self.assertEqual(con.execute(
            "SELECT n_diagrams FROM pages WHERE file=? AND page=0",
            (name,)).fetchone()[0], 2)
        con.close()

        # Second build: registration is idempotent.
        self.build()
        con = self.db()
        self.assertEqual(con.execute(
            "SELECT COUNT(*) FROM diagrams WHERE file=?", (name,)).fetchone()[0], 3)
        con.close()


if __name__ == "__main__":
    unittest.main()
