"""Round 4 hybrid-retrieval tests on tiny, deterministic SQLite indexes.

The production builder learns its semantic space with corpus TF-IDF + LSA.
These tests store a two-dimensional model directly so fusion, provenance and
admission policy are tested without making assertions depend on unstable SVD
geometry in a four-row toy corpus. There are no network or LLM calls.
"""
from __future__ import annotations

import json
import sqlite3
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

import numpy as np

from jeeguru import retrieve, semantic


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


def _insert_file(con, file: str, topic: str, kind: str) -> None:
    con.execute(
        "INSERT INTO files(file,path,chapter,topic,subject,kind,pages,"
        "ocr_pages,text_pages) VALUES(?,?,?,?,?,?,?,?,?)",
        (file, file, "1", topic, "physics", kind, 1, 0, 1),
    )


def make_index(data_dir: Path, with_vectors: bool) -> dict[str, int]:
    con = sqlite3.connect(data_dir / "index.db")
    con.executescript(SCHEMA)

    rows = [
        # The desired notes passage shares no content word with "bob loop".
        ("target.pdf", "Vertical circular motion", "notes",
         "critical velocity in vertical circular motion requires centripetal "
         "acceleration and positive string tension"),
        # The strict lexical pass can find this, proving the target did not
        # arrive through an OR or topic-name fallback.
        ("literal.pdf", "Practice prompts", "notes",
         "bob loop practice prompt with no worked mechanics explanation"),
        # Correct PYQ: deliberately no lexical overlap with "bob stays attached".
        ("correct-pyq.pdf", "Official mechanics paper", "pyq",
         "minimum speed condition for a particle completing a vertical circle"),
        # Similar candidate in the semantic pool, but below the PYQ threshold.
        ("off-topic-pyq.pdf", "Official optics paper", "pyq",
         "minimum deviation condition for a prism and refractive index"),
    ]
    rowids: dict[str, int] = {}
    for file, topic, kind, text in rows:
        _insert_file(con, file, topic, kind)
        cur = con.execute(
            "INSERT INTO chunks(text,topic,subject,file,page) VALUES(?,?,?,?,?)",
            (text, topic, "physics", file, 1),
        )
        rowids[file] = int(cur.lastrowid)

    if with_vectors:
        semantic.ensure_schema(con)
        vocab = ["bob", "loop", "stays", "attached"]
        # Every query term projects onto semantic axis zero. The vectors below
        # encode the deterministic ranking expected from the stored model.
        components = np.array(
            [[1.0, 0.0], [1.0, 0.0], [1.0, 0.0], [1.0, 0.0]],
            dtype=np.float32,
        )
        idf = np.ones(len(vocab), dtype=np.float32)
        con.executemany(
            "INSERT INTO semantic_model(key,value) VALUES(?,?)",
            [
                ("vocab", json.dumps(vocab).encode()),
                ("idf", idf.tobytes()),
                ("components", components.tobytes()),
                ("dim", json.dumps(2).encode()),
                ("version", json.dumps(semantic.SEMANTIC_VERSION).encode()),
            ],
        )
        vectors = {
            "target.pdf": (1.0, 0.0),
            "literal.pdf": (0.0, 1.0),
            "correct-pyq.pdf": (1.0, 0.0),
            "off-topic-pyq.pdf": (0.60, 0.80),
        }
        con.executemany(
            "INSERT INTO semantic_vectors(rowid,vec) VALUES(?,?)",
            [
                (rowids[file], np.asarray(vec, dtype=np.float16).tobytes())
                for file, vec in vectors.items()
            ],
        )

    con.commit()
    con.close()
    return rowids


@contextmanager
def retrieval_config(data_dir: Path, hybrid: bool):
    cfg = {
        "data_dir": str(data_dir),
        "top_k": 8,
        "hybrid_retrieval": hybrid,
        "hybrid_semantic_pool": 8,
        "hybrid_semantic_threshold_pyq": 0.75,
    }
    with patch("jeeguru.retrieve.config.load", return_value=cfg):
        yield


class HybridRetrievalTests(unittest.TestCase):
    def test_paraphrase_surfaces_semantic_only_target_with_provenance(self):
        with tempfile.TemporaryDirectory() as td:
            data_dir = Path(td)
            make_index(data_dir, with_vectors=True)

            with retrieval_config(data_dir, hybrid=False):
                lexical = retrieve.search("bob loop", k=2, kind="notes")
            self.assertFalse(
                any(hit["file"] == "target.pdf" for hit in lexical), lexical
            )
            self.assertTrue(
                any(hit["file"] == "literal.pdf" and
                    hit["retrieval_strategy"] == "and" for hit in lexical),
                lexical,
            )

            with retrieval_config(data_dir, hybrid=True):
                hybrid = retrieve.search("bob loop", k=2, kind="notes")
            target = next(
                (hit for hit in hybrid if hit["file"] == "target.pdf"), None
            )
            self.assertIsNotNone(target, hybrid)
            self.assertEqual(target["retrieval_source"], "semantic")
            self.assertEqual(target["retrieval_strategy"], "cosine")
            self.assertGreater(target["semantic_score"], 0.99)

    def test_topic_guess_with_high_semantic_score_is_never_evidence(self):
        guessed = {
            "file": "guess.pdf",
            "page": 1,
            "topic": "Vertical circular motion",
            "text": "THIS TOPIC GUESS MUST NOT GROUND AN ANSWER",
            "score": retrieve.TOPIC_GUESS_SCORE,
            "semantic_score": 1.0,
            "retrieval_source": retrieve.TOPIC_GUESS_RETRIEVAL_SOURCE,
            "retrieval_strategy": "topic_like",
        }
        self.assertEqual(retrieve.evidence_hits([guessed]), [])
        self.assertNotIn(
            guessed["text"], retrieve.build_context([guessed])
        )

    def test_semantic_pyq_chunks_do_not_become_practice_cards(self):
        """Round 4 semantic chunk search stays available for discovery, but
        Round 8 practice-card selection reads only the structured bank."""
        with tempfile.TemporaryDirectory() as td:
            data_dir = Path(td)
            make_index(data_dir, with_vectors=True)

            with retrieval_config(data_dir, hybrid=True):
                candidates = retrieve.search(
                    "bob stays attached", k=8, kind="pyq"
                )
                correct = next(
                    hit for hit in candidates
                    if hit["file"] == "correct-pyq.pdf"
                )
                self.assertEqual(correct["retrieval_source"], "semantic")
                self.assertEqual(correct["retrieval_strategy"], "cosine")
                # This toy DB deliberately has no questions/questions_fts.
                # OCR/semantic chunks must never leak through related_pyq.
                self.assertEqual(retrieve.related_pyq("bob stays attached"), [])

            self.assertIn("off-topic-pyq.pdf",
                          {hit["file"] for hit in candidates})

    def test_vectorless_index_is_byte_for_byte_same_search_shape(self):
        with tempfile.TemporaryDirectory() as td:
            data_dir = Path(td)
            make_index(data_dir, with_vectors=False)

            with retrieval_config(data_dir, hybrid=False):
                expected = retrieve.search("bob loop", k=4, kind="notes")
            with retrieval_config(data_dir, hybrid=True):
                actual = retrieve.search("bob loop", k=4, kind="notes")

            self.assertEqual(actual, expected)
            self.assertTrue(actual)
            self.assertTrue(all(
                hit["retrieval_source"] in {"fts", "topic_guess"}
                for hit in actual
            ), actual)


class SemanticBuilderTests(unittest.TestCase):
    def _corpus(self, data_dir: Path) -> sqlite3.Connection:
        con = sqlite3.connect(data_dir / "index.db")
        con.executescript(SCHEMA)
        texts = [
            "critical velocity vertical circular motion string tension",
            "vertical circle minimum speed string tension at the top",
            "circular motion centripetal acceleration tension speed",
            "prism minimum deviation refractive index angle",
            "refractive index lens focal length angle of incidence",
            "prism dispersion refractive index angle deviation",
        ]
        for i, text in enumerate(texts):
            _insert_file(con, f"f{i}.pdf", "topic", "notes")
            con.execute(
                "INSERT INTO chunks(text,topic,subject,file,page) "
                "VALUES(?,?,?,?,?)", (text, "topic", "physics", f"f{i}.pdf", 1))
        con.commit()
        return con

    def test_real_lsa_build_stores_one_vector_per_chunk(self):
        with tempfile.TemporaryDirectory() as td:
            con = self._corpus(Path(td))
            try:
                self.assertFalse(semantic.has_vectors(con))
                written = semantic.build_vectors(con, dim=4, max_vocab=64)
                n_chunks = con.execute(
                    "SELECT COUNT(*) FROM chunks").fetchone()[0]
                self.assertEqual(written, n_chunks)
                self.assertTrue(semantic.has_vectors(con))
                scores = semantic.semantic_scores(con, "string tension speed")
                self.assertEqual(len(scores), n_chunks)
                self.assertTrue(all(-1.01 <= s <= 1.01
                                    for s in scores.values()), scores)
            finally:
                con.close()

    def test_builder_with_knob_off_leaves_schema_untouched(self):
        try:
            from jeeguru import index as index_mod
        except ImportError as exc:  # OCR deps absent on this machine
            self.skipTest(f"index builder deps unavailable: {exc}")
        with tempfile.TemporaryDirectory() as td:
            con = self._corpus(Path(td))
            try:
                before = sorted(r[0] for r in con.execute(
                    "SELECT name FROM sqlite_master"))
                for off in (False, "false", "0", None):
                    with patch.object(index_mod._config, "load",
                                      return_value={"hybrid_retrieval": off}):
                        self.assertEqual(
                            index_mod.build_semantic_vectors(con), 0)
                after = sorted(r[0] for r in con.execute(
                    "SELECT name FROM sqlite_master"))
                self.assertEqual(after, before)
                self.assertFalse(semantic.has_vectors(con))
            finally:
                con.close()


if __name__ == "__main__":
    unittest.main()
