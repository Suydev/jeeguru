"""AUDIT-LEFTOVERS regressions for R5, P1, P2 and P4.

All fixtures are local. R5 is a read-only closure proof because the alleged
page-number defect did not reproduce on either the indexer convention or the
production index.
"""
import json
import re
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jeeguru import config, llm, retrieve, walk  # noqa: E402


SCHEMA = """
CREATE TABLE files(
    file TEXT PRIMARY KEY, path TEXT, chapter TEXT, topic TEXT, subject TEXT,
    kind TEXT DEFAULT 'notes', pages INTEGER, ocr_pages INTEGER,
    text_pages INTEGER);
CREATE TABLE pages(
    file TEXT, page INTEGER, source TEXT, text TEXT, n_diagrams INTEGER,
    PRIMARY KEY(file, page));
CREATE TABLE diagrams(
    id INTEGER PRIMARY KEY AUTOINCREMENT, file TEXT, page INTEGER,
    path TEXT, w INTEGER, h INTEGER);
CREATE VIRTUAL TABLE chunks USING fts5(
    text, topic, subject UNINDEXED, file UNINDEXED, page UNINDEXED,
    tokenize='unicode61');
"""
PRODUCTION_INDEX = Path(config.load()["data_dir"]) / "index.db"
TWO_STEPS = {
    "reading": {"lines": [{"id": "r1", "role": "given", "text": "given data"},
                          {"id": "r2", "role": "find", "text": "find this"}]},
    "steps": [
        {"id": "s1", "lines": [{"role": "given", "text": "a"}],
         "gate": {"id": "g1", "type": "your-turn", "prompt": "Pick one?",
                  "options": ["a", "b"], "correctIndex": 0}},
        {"id": "s2", "lines": [{"role": "derivation", "text": "b"}],
         "gate": {"id": "g2", "type": "your-turn", "prompt": "Pick one?",
                  "options": ["a", "b"], "correctIndex": 0}},
    ]
}
PASSAGES = [{"file": "N.pdf", "page": 1, "text": "evidence"}]


class TempIndexTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.original_db_path = retrieve.db_path
        self.addCleanup(self.tmp.cleanup)
        self.addCleanup(setattr, retrieve, "db_path", self.original_db_path)

    def make_index(self, name, script):
        path = Path(self.tmp.name) / name
        con = sqlite3.connect(path)
        con.executescript(script)
        con.commit()
        con.close()
        retrieve.db_path = lambda: path
        return path


class R5DiagramPageClosureTests(TempIndexTest):
    """The index stores pages/diagrams 0-based and chunks 1-based.

    No retrieve.py change is warranted: diagrams_for and page_text already
    perform the one conversion at their storage boundary.
    """

    def test_fixture_returns_only_diagram_from_hit_page(self):
        self.make_index("r5.db", SCHEMA + """
        INSERT INTO files VALUES(
            'a.pdf','','1','topic','physics','notes',4,0,4);
        INSERT INTO pages VALUES('a.pdf',1,'text','page two text',1);
        INSERT INTO pages VALUES('a.pdf',2,'text','page three text',1);
        INSERT INTO diagrams(file,page,path,w,h)
            VALUES('a.pdf',1,'diagrams/a/p2_1.png',9,9);
        INSERT INTO diagrams(file,page,path,w,h)
            VALUES('a.pdf',2,'diagrams/a/p3_1.png',9,9);
        INSERT INTO chunks VALUES(
            'page three text','topic','physics','a.pdf',3);
        """)
        hit = {
            "file": "a.pdf", "page": 3, "text": "page three text",
            "topic": "topic", "retrieval_source": "fts", "score": -10.0,
        }
        diagrams = retrieve.diagrams_for([hit])
        self.assertEqual(
            [(d["page"], d["path"]) for d in diagrams],
            [(3, "diagrams/a/p3_1.png")],
        )
        page = retrieve.page_text("a.pdf", 3)
        self.assertEqual(page["text"], "page three text")
        self.assertEqual(
            [d["path"] for d in page["diagrams"]],
            ["diagrams/a/p3_1.png"],
        )

    @unittest.skipUnless(PRODUCTION_INDEX.exists(), "no production index")
    def test_production_rows_obey_same_page_convention(self):
        retrieve.db_path = lambda: PRODUCTION_INDEX
        con = sqlite3.connect(
            f"file:{PRODUCTION_INDEX}?mode=ro", uri=True)
        rows = con.execute(
            """SELECT DISTINCT c.file, CAST(c.page AS INTEGER)
               FROM chunks c JOIN diagrams d
                 ON c.file=d.file AND CAST(c.page AS INTEGER)=d.page+1
               LIMIT 50""").fetchall()
        con.close()
        self.assertGreater(len(rows), 0)
        checked = 0
        for file, page_number in rows:
            hit = {
                "file": file, "page": page_number, "text": "x", "topic": "",
                "retrieval_source": "fts", "score": -10.0,
            }
            for diagram in retrieve.diagrams_for([hit], limit=10):
                match = re.search(r"p(\d+)_\d+\.png$", diagram["path"])
                self.assertIsNotNone(match)
                self.assertEqual(
                    (int(match.group(1)), diagram["page"]),
                    (page_number, page_number),
                )
                checked += 1
        self.assertGreater(checked, 0)


class P1SchemaValidationTests(TempIndexTest):
    def test_missing_tables_raise_clear_connect_error(self):
        self.make_index(
            "missing.db",
            "CREATE TABLE files(file TEXT, topic TEXT);",
        )
        with self.assertRaises(sqlite3.OperationalError) as raised:
            retrieve.connect()
        message = str(raised.exception)
        self.assertIn("missing table 'chunks'", message)
        self.assertIn("missing table 'pages'", message)
        self.assertIn("missing table 'diagrams'", message)
        self.assertIn("Rebuild it with the indexer", message)

    def test_plain_chunks_table_is_not_accepted_as_fts5(self):
        plain = SCHEMA.replace(
            "CREATE VIRTUAL TABLE chunks USING fts5(\n"
            "    text, topic, subject UNINDEXED, file UNINDEXED, page UNINDEXED,\n"
            "    tokenize='unicode61');",
            "CREATE TABLE chunks(text, topic, subject, file, page);",
        )
        self.make_index("plain.db", plain)
        with self.assertRaises(sqlite3.OperationalError) as raised:
            retrieve.connect()
        self.assertIn("not an FTS5 virtual table", str(raised.exception))

    def test_existing_kind_migration_is_preserved(self):
        legacy = SCHEMA.replace("    kind TEXT DEFAULT 'notes', ", "    ")
        path = self.make_index("legacy.db", legacy)
        retrieve.connect().close()
        con = sqlite3.connect(path)
        columns = {row[1] for row in con.execute("PRAGMA table_info(files)")}
        con.close()
        self.assertIn("kind", columns)

    @unittest.skipUnless(PRODUCTION_INDEX.exists(), "no production index")
    def test_production_index_passes_validation(self):
        retrieve.db_path = lambda: PRODUCTION_INDEX
        retrieve.connect().close()


class P2SearchErrorTests(TempIndexTest):
    BASE = SCHEMA + """
    INSERT INTO files VALUES(
        'a.pdf','','1','zz','physics','notes',1,0,1);
    INSERT INTO chunks VALUES(
        'friction coefficient incline','zz','physics','a.pdf',1);
    """

    def test_malformed_match_input_retains_empty_result_contract(self):
        self.make_index("malformed.db", self.BASE)
        original = retrieve.sanitize_query
        retrieve.sanitize_query = lambda question, operator="AND": '"unterminated'
        self.addCleanup(setattr, retrieve, "sanitize_query", original)
        self.assertEqual(retrieve.search("mu"), [])

    def test_corrupt_fts_error_is_raised_instead_of_empty_result(self):
        path = self.make_index("corrupt.db", self.BASE)
        con = sqlite3.connect(path)
        con.execute("DROP TABLE chunks_idx")
        con.commit()
        con.close()
        with self.assertRaises(sqlite3.OperationalError) as raised:
            retrieve.search("friction")
        self.assertIn("index search failed", str(raised.exception))


class P4WalkDeadlineTests(unittest.TestCase):
    def setUp(self):
        self.original_configured = llm.configured
        self.original_complete = llm.complete
        self.had_clock = hasattr(walk, "_clock")
        self.original_clock = getattr(walk, "_clock", None)
        llm.configured = lambda cfg=None: True
        self.addCleanup(self.restore)

    def restore(self):
        llm.configured = self.original_configured
        llm.complete = self.original_complete
        if self.had_clock:
            walk._clock = self.original_clock
        elif hasattr(walk, "_clock"):
            delattr(walk, "_clock")

    def test_retry_is_suppressed_after_total_deadline(self):
        now = [100.0]
        calls = []
        walk._clock = lambda: now[0]

        def slow_failure(messages, cfg=None, max_tokens=None):
            calls.append((messages, max_tokens))
            now[0] += 11.0
            raise RuntimeError("provider timeout")

        llm.complete = slow_failure
        with self.assertRaises(RuntimeError) as raised:
            walk.generate_walk(
                "audit deadline exhausted", "answer", PASSAGES, [],
                cfg={"llm_walk_total_budget": 10},
            )
        self.assertEqual(
            str(raised.exception), "The walk could not be generated this time.")
        # One chunk-1 attempt at the derived chunk budget; the spent
        # budget suppresses its diet retry and every later strategy (P4).
        self.assertEqual(
            [c for _, c in calls],
            [walk.walk_chunk1_tokens({"llm_walk_total_budget": 10},
                                     calls[0][0])])

    def test_reduced_retry_runs_when_budget_remains(self):
        now = [200.0]
        calls = []
        walk._clock = lambda: now[0]

        def fail_then_succeed(messages, cfg=None, max_tokens=None):
            calls.append((messages, max_tokens))
            if len(calls) == 1:
                now[0] += 9.0
                raise RuntimeError("provider timeout")
            return json.dumps(TWO_STEPS)

        llm.complete = fail_then_succeed
        result = walk.generate_walk(
            "audit deadline remains", "answer", PASSAGES, [],
            cfg={"llm_walk_total_budget": 10},
        )
        # Chunked: part 1 fails, its diet retry runs while budget
        # remains and succeeds, part 2 completes the walk (the stub
        # answers both parts with the same two-step payload).
        self.assertEqual(len(result["steps"]), 4)
        cfg = {"llm_walk_total_budget": 10}
        self.assertEqual(
            [c for _, c in calls],
            [walk.walk_chunk1_tokens(cfg, calls[0][0]),
             walk.walk_chunk1_tokens(cfg, calls[1][0]),
             walk.walk_chunk2_tokens(cfg, calls[2][0])])


if __name__ == "__main__":
    unittest.main()
