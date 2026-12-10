"""Contextual retrieval must actually use its stored contexts.

Two silent failures, both in jeeguru/contextual_retrieval.py (the feature
is off by default, so nothing live changes — but the documented feature
never worked at all):

1. search_with_context selects ``c.score`` — an FTS5 table has no score
   column, so every call raised OperationalError and fell back to plain
   BM25 search. Contexts never influenced a ranking.
2. contextualize_index finds "chunks without context" by joining on
   (file, page) only, while contexts are stored per chunk_index: once one
   chunk on a page has a context, every other chunk on that page reads
   as already-contextualised and is never written.
"""
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from jeeguru import contextual_retrieval, retrieve


def _build_db(path: Path) -> dict[str, int]:
    """Minimal notes index: files + chunks + pages + diagrams + contexts."""
    con = sqlite3.connect(path)
    con.executescript("""
    CREATE TABLE files(file TEXT PRIMARY KEY, chapter TEXT, topic TEXT,
        subject TEXT, kind TEXT DEFAULT 'notes', pages INTEGER,
        text_pages INTEGER, ocr_pages INTEGER);
    CREATE TABLE pages(file TEXT, page INTEGER, source TEXT, text TEXT,
        PRIMARY KEY(file, page));
    CREATE TABLE diagrams(file TEXT, page INTEGER, path TEXT);
    CREATE VIRTUAL TABLE chunks USING fts5(
        text, topic, subject UNINDEXED, file UNINDEXED, page UNINDEXED,
        tokenize='unicode61');
    CREATE TABLE contexts(file TEXT, page INTEGER, chunk_index INTEGER,
        context TEXT, PRIMARY KEY(file, page, chunk_index));
    """)
    con.execute(
        "INSERT INTO files VALUES ('01_TEST_NOTES.pdf','1','Friction',"
        "'physics','notes',2,2,0)")
    rowids = {}
    for key, text, page in (
        ("a", "The block slides on the rough surface and friction opposes motion.", 1),
        ("b", "Limiting friction angle of repose for the block on the incline.", 1),
        ("c", "Friction angle of repose for the block.", 2),
    ):
        cur = con.execute(
            "INSERT INTO chunks(text, topic, subject, file, page) "
            "VALUES(?,?,?,?,?)",
            (text, "Friction", "physics", "01_TEST_NOTES.pdf", page))
        rowids[key] = cur.lastrowid
    con.execute("INSERT INTO contexts VALUES ('01_TEST_NOTES.pdf', 1, ?, ?)",
                (rowids["a"], "limiting friction angle cone static friction"))
    con.execute("INSERT INTO contexts VALUES ('01_TEST_NOTES.pdf', 1, ?, ?)",
                (rowids["b"], "angle of repose on an inclined plane"))
    con.commit()
    con.close()
    return rowids


class SearchWithContextTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Path(self.tmp.name) / "index.db"
        self.rowids = _build_db(self.db)

    def tearDown(self):
        self.tmp.cleanup()

    def test_context_boosts_chunk_whose_text_alone_is_weak(self):
        # Plain BM25 ranks B first (3 of 4 terms in its text) and A last
        # (only "friction"). A's stored context carries the other three
        # terms, so context-augmented overlap must rank A first.
        with patch.object(retrieve, "db_path", return_value=self.db):
            rows = contextual_retrieval.search_with_context(
                "limiting friction angle cone", k=3)
        self.assertEqual(len(rows), 3)
        self.assertEqual(len({(r["file"], r["page"], r["text"]) for r in rows}), 3,
                         "same chunk returned twice (context join duplicated rows)")
        self.assertEqual(rows[0]["text"],
                         "The block slides on the rough surface and friction opposes motion.",
                         f"context did not boost the weak-text chunk: "
                         f"{[r['text'][:20] for r in rows]}")
        self.assertTrue(rows[0]["context_augmented"])

    def test_no_chunk_with_all_terms_still_returns_results(self):
        # AND-only candidate fetching returns nothing when the terms are
        # split across chunks; the pool must fall back to OR like plain search.
        with patch.object(retrieve, "db_path", return_value=self.db):
            rows = contextual_retrieval.search_with_context(
                "limiting friction angle cone", k=3)
        self.assertTrue(rows, "contextual search returned nothing for a covered query")


class ContextualizeIndexTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Path(self.tmp.name) / "index.db"
        self.rowids = _build_db(self.db)
        # Simulate a resumed run: chunk A already has a context, B (same
        # page) does not.
        con = sqlite3.connect(self.db)
        con.execute("DELETE FROM contexts WHERE chunk_index=?",
                    (self.rowids["b"],))
        con.commit()
        con.close()

    def tearDown(self):
        self.tmp.cleanup()

    def test_second_chunk_on_a_page_gets_its_context(self):
        # B (page 1, no context) and C (page 2, no context) both need one;
        # A already has one. Before the fix the per-page join hid B, so
        # only C was written.
        with patch.object(retrieve, "db_path", return_value=self.db):
            with patch.object(contextual_retrieval, "_llm_context",
                              return_value="fresh context") as llm:
                out = contextual_retrieval.contextualize_index(cfg={})
        self.assertEqual(out["contextualized"], 2)
        self.assertEqual(llm.call_count, 2)
        con = sqlite3.connect(self.db)
        have = {r[0] for r in con.execute("SELECT chunk_index FROM contexts")}
        con.close()
        self.assertIn(self.rowids["b"], have,
                      "chunk B never got a context: the per-page join hid it")
        self.assertIn(self.rowids["c"], have)


if __name__ == "__main__":
    unittest.main()
