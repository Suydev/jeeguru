"""Retrieval smoke test on a synthetic index — runs anywhere, no notes data.

Builds a one-file index.db with the real schema in a temp dir, points the
package at it via JEEGURU_DATA_DIR, and exercises retrieval plus a full MCP
stdio round trip. Run: python tests/test_synthetic.py
"""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

SCHEMA = """
CREATE TABLE IF NOT EXISTS files(
    file TEXT PRIMARY KEY, path TEXT, chapter TEXT, topic TEXT, subject TEXT,
    kind TEXT DEFAULT 'notes', pages INTEGER, ocr_pages INTEGER, text_pages INTEGER);
CREATE TABLE IF NOT EXISTS done(file TEXT, page INTEGER, PRIMARY KEY(file, page));
CREATE TABLE IF NOT EXISTS pages(
    file TEXT, page INTEGER, source TEXT, text TEXT, n_diagrams INTEGER,
    PRIMARY KEY(file, page));
CREATE TABLE IF NOT EXISTS diagrams(
    id INTEGER PRIMARY KEY AUTOINCREMENT, file TEXT, page INTEGER,
    path TEXT, w INTEGER, h INTEGER);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks USING fts5(
    text, topic, subject UNINDEXED, file UNINDEXED, page UNINDEXED,
    tokenize='unicode61');
"""


def make_index(data_dir: Path):
    import sqlite3
    con = sqlite3.connect(data_dir / "index.db")
    con.executescript(SCHEMA)
    con.execute("INSERT INTO files(file,path,chapter,topic,subject,kind,pages,"
                "ocr_pages,text_pages) VALUES(?,?,?,?,?,?,?,?,?)",
                ("rotation.pdf", "notes/rotation.pdf", "Rotation",
                 "Rigid body rotation", "physics", "notes", 3, 3, 3))
    con.execute("INSERT INTO pages(file,page,source,text,n_diagrams) "
                "VALUES('rotation.pdf',2,'ocr',?,0)",
                ("moment of inertia I = sum m r^2 about the axis of rotation "
                 "parallel axis theorem shifts I by m d^2",))
    con.execute("INSERT INTO done(file,page) VALUES('rotation.pdf',2)")
    con.execute("INSERT INTO chunks(text,topic,subject,file,page) VALUES(?,?,?,?,?)",
                ("moment of inertia I = sum m r^2 about the axis; parallel axis "
                 "theorem shifts I by m d^2", "Rigid body rotation", "physics",
                 "rotation.pdf", 2))

    # Deliberate one-term distractor. The normal AND pass for
    # "moment of inertia" must not broaden merely because it found fewer than
    # three rows.
    con.execute("INSERT INTO chunks(text,topic,subject,file,page) VALUES(?,?,?,?,?)",
                ("The moment of a force produces torque about a pivot",
                 "Rigid body rotation", "physics", "rotation.pdf", 1))

    # Topic-name-only discovery row. It is useful for finding a topic in UI,
    # but must never become answer context or a diagram/evidence source.
    con.execute("INSERT INTO chunks(text,topic,subject,file,page) VALUES(?,?,?,?,?)",
                ("Unrelated introductory paragraph", "Rotation overview",
                 "physics", "rotation.pdf", 3))

    # PYQ corpus: official question paper + official final answer key (kind='pyq')
    for f, chapter, topic, path in (
        ("JEE Advanced 2024 Paper 1.pdf", "2024", "JEE Advanced Question",
         "papers/jee-adv/2024/JEE Advanced 2024 Paper 1.pdf"),
        ("JEE Advanced 2024 Final Answer Key Paper 1.pdf", "2024",
         "JEE Advanced Answer Key",
         "papers/jee-adv/keys/JEE Advanced 2024 Final Answer Key Paper 1.pdf"),
        ("JEE Main 2023 Optics Question.pdf", "2023",
         "Rotational optics question",
         "papers/jee-main/2023/JEE Main 2023 Optics Question.pdf"),
    ):
        con.execute("INSERT INTO files(file,path,chapter,topic,subject,kind,pages,"
                    "ocr_pages,text_pages) VALUES(?,?,?,?,?,?,?,?,?)",
                    (f, path, chapter, topic, "mixed", "pyq", 2, 2, 0))
    con.execute("INSERT INTO chunks(text,topic,subject,file,page) VALUES(?,?,?,?,?)",
                ("A solid cylinder rolling down an inclined plane; JEE Advanced "
                 "2024 Paper 1 question on rotational dynamics", "JEE Advanced Question",
                 "mixed", "JEE Advanced 2024 Paper 1.pdf", 2))
    con.execute("INSERT INTO chunks(text,topic,subject,file,page) VALUES(?,?,?,?,?)",
                ("Answer Q8: ABC Answer Q9: 6.25 official final answer key "
                 "JEE Advanced 2024", "JEE Advanced Answer Key", "mixed",
                 "JEE Advanced 2024 Final Answer Key Paper 1.pdf", 2))
    con.execute("INSERT INTO chunks(text,topic,subject,file,page) VALUES(?,?,?,?,?)",
                ("An inclined mirror forms an image in a geometrical optics "
                 "question", "Rotational optics question", "physics",
                 "JEE Main 2023 Optics Question.pdf", 1))

    # Structured PYQ bank (Round 8): practice questions live in their own
    # tables and are never OCR chunks. Built with the real ingest so the
    # schema under test is the shipped one.
    con.commit()
    con.close()
    _make_bank(data_dir)


def _make_bank(data_dir: Path):
    import json as _json
    from jeeguru import pyq_bank

    bank = data_dir / "bank"
    (bank / "papers").mkdir(parents=True, exist_ok=True)
    base = {
        "exam": "jee-advanced", "sourceExam": "jee-advanced",
        "paperKey": "jee-advanced-2024-paper-1",
        "paperTitle": "JEE Advanced 2024 Paper 1", "year": 2024, "paper": 1,
        "shift": None, "subject": "physics", "chapter": "Rotational Motion",
        "topic": "Rolling motion", "unit": "Rotational Motion", "type": "mcq",
        "difficulty": "medium", "marks": 4, "negMarks": 1, "images": [],
        "solution": "<p>Use energy conservation.</p>",
        "sourceUrl": "https://example.invalid/q",
    }
    rolling = dict(base, id="bank-rolling", content=(
        "<p>A solid cylinder rolling down an inclined plane without "
        "slipping. Find its acceleration.</p>"),
        options=[{"id": "A", "text": "2g/3"}, {"id": "B", "text": "g/2"}],
        correct=["A"], answer=None, answerSpec=None)
    optics = dict(base, id="bank-optics", year=2023,
                  paperKey="jee-main-2023", paperTitle="JEE Main 2023",
                  exam="jee-main", sourceExam="jee-main", paper=None,
                  chapter="Geometrical Optics", topic="Mirrors",
                  content="<p>An inclined mirror forms an image.</p>",
                  options=[{"id": "A", "text": "real"}, {"id": "B", "text": "virtual"}],
                  correct=["B"], answer=None, answerSpec=None)
    (bank / "papers" / "tiny.json").write_text(
        _json.dumps({"bank-rolling": rolling, "bank-optics": optics}))
    pyq_bank.ingest(bank, data_dir / "index.db")


class McpClient:
    """Minimal stdio JSON-RPC client against python -m jeeguru.mcp_server."""

    def __init__(self, env):
        self.p = subprocess.Popen(
            [sys.executable, "-m", "jeeguru.mcp_server"], cwd=str(ROOT), env=env,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, text=True, bufsize=1)

    def call(self, method, params=None, mid=1):
        self.p.stdin.write(
            __import__("json").dumps(
                {"jsonrpc": "2.0", "id": mid, "method": method,
                 "params": params or {}}) + "\n")
        self.p.stdin.flush()
        line = self.p.stdout.readline()
        assert line, "MCP server closed stdout"
        resp = __import__("json").loads(line)
        assert "error" not in resp, resp["error"]
        return resp["result"]

    def close(self):
        self.p.stdin.close()
        try:
            self.p.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.p.kill()


def main():
    with tempfile.TemporaryDirectory() as td:
        data_dir = Path(td)
        make_index(data_dir)
        os.environ["JEEGURU_DATA_DIR"] = str(data_dir)
        from jeeguru import retrieve

        hits = retrieve.search("moment of inertia")
        assert hits, "bm25 search returned nothing"
        h = hits[0]
        assert h["file"] == "rotation.pdf" and h["page"] == 2, h
        assert "inertia" in h["text"], h["text"]
        assert h["retrieval_strategy"] == "and", hits

        # R1: a successful strict pass stays strict. It must not add the
        # one-word "moment" distractor merely to fill top_k.
        assert not any(
            hit["page"] == 1 and hit["retrieval_source"] == "fts"
            for hit in hits
        ), hits

        # R1 recall fallback: no row contains both terms, so search retries
        # with OR and returns the two individually matching rows.
        broad = retrieve.search("inertia torque")
        broad_fts = [
            hit for hit in broad
            if hit["retrieval_source"] == retrieve.FTS_RETRIEVAL_SOURCE
        ]
        assert broad_fts, broad
        assert all(hit["retrieval_strategy"] == "or" for hit in broad_fts), broad
        assert {hit["page"] for hit in broad_fts} >= {1, 2}, broad

        # R4: topic fallback is explicitly a guess. Discovery callers may see
        # it, but it is excluded from grounding context. The probe word is
        # "Rigid": FTS matches it in only two chunk topics, so the result
        # stays under the fallback threshold and the topic-name fallback
        # actually fires, adding the page-3 row as a guess. ("Rotation"
        # FTS-matches all three chunk topics, so the fallback never runs.)
        guessed = retrieve.search("Rigid")
        topic_guesses = [
            hit for hit in guessed
            if hit["retrieval_source"]
            == retrieve.TOPIC_GUESS_RETRIEVAL_SOURCE
        ]
        assert topic_guesses, guessed
        assert all(
            hit["retrieval_strategy"] == "topic_like"
            for hit in topic_guesses
        ), topic_guesses

        context = retrieve.build_context(guessed)
        assert "Unrelated introductory paragraph" not in context, context
        assert all(
            hit not in retrieve.evidence_hits(guessed)
            for hit in topic_guesses
        ), retrieve.evidence_hits(guessed)

        topics = retrieve.topics()
        assert topics and topics[0]["file"] == "rotation.pdf", topics
        stats = retrieve.stats()
        assert isinstance(stats, dict) and stats, stats

        # PYQ enrichment: a question touching the bank gets real bank
        # QUESTION records (stem + options + official answer), never OCR
        # chunk dicts; a notes-only question gets silence.
        pyq = retrieve.related_pyq("rolling cylinder on an inclined plane")
        assert pyq and pyq[0]["qid"] == "bank-rolling", pyq
        assert pyq[0]["score"] < 0, pyq
        assert "file" not in pyq[0] and "page" not in pyq[0], pyq[0]
        assert pyq[0]["options"] and pyq[0]["correct"] == ["A"], pyq[0]
        assert "inclined plane" in pyq[0]["stem_text"], pyq[0]

        # A genuine, high-overlap PYQ match survives even when its bm25 score
        # is weaker than the old corpus-dependent -2.5 absolute floor.
        assert {"rolling", "cylinder", "inclined", "plane"}.issubset(
            set(retrieve._query_terms("rolling cylinder on an inclined plane"))
        )

        # One shared word is not enough for a three-term query, even when FTS
        # returns a negative-score row.
        assert retrieve.related_pyq("cylinder wavelength frequency") == [], (
            "one-token PYQ noise"
        )

        # Topic-name fallback rows still exist for notes/PYQ chunk DISCOVERY,
        # but the practice set no longer reads that corpus at all.
        guesses = retrieve.search("rotat", kind="pyq")
        assert guesses and all(
            h["retrieval_source"] == retrieve.TOPIC_GUESS_RETRIEVAL_SOURCE
            for h in guesses
        ), guesses
        assert retrieve.related_pyq("rotat") == [], "stem-less prefix is not a PYQ"

        assert retrieve.related_pyq("moment of inertia") == [], "pyq noise"
        print("synthetic retrieval: PASS")

        # --- New retrieval features (fallback mode, no LLM) ---
        from jeeguru import rerank, contextual_retrieval, advanced_retrieve
        cfg = {}

        # rerank_passages with fallback scoring
        rr = rerank.rerank_passages("moment of inertia", hits, cfg, top_n=2)
        assert len(rr) <= 2, rr
        assert all("rerank_score" in h for h in rr), rr
        assert all("rerank_source" in h for h in rr), rr
        assert all(h["rerank_source"] == "fallback" for h in rr), rr
        print("rerank_passages (fallback): PASS")

        # two_stage_retrieve with fallback scoring
        ts = rerank.two_stage_retrieve("moment of inertia", k=2, cfg=cfg)
        assert ts["reranked"] is True, ts
        assert ts["recall_pool"] >= 1, ts
        assert len(ts["passages"]) <= 2, ts
        print("two_stage_retrieve (fallback): PASS")

        # contextual_retrieval.search_with_context falls back to plain search
        # when no contexts table exists
        ctx_hits = contextual_retrieval.search_with_context(
            "moment of inertia", k=2, cfg=cfg)
        assert len(ctx_hits) <= 2, ctx_hits
        print("search_with_context (no contexts table): PASS")

        # advanced_search with various options
        res = advanced_retrieve.advanced_search(
            "moment of inertia", k=2, mode="direct", cfg=cfg, use_loop=False)
        assert res["method"] == "direct_bm25_domain", res
        assert len(res["passages"]) <= 2, res
        print("advanced_search (direct): PASS")

        res = advanced_retrieve.advanced_search(
            "moment of inertia", k=2, mode="rag_fusion", fusion="rrf",
            cfg=cfg, use_loop=False)
        assert res["method"] == "rag_fusion_rrf", res
        print("advanced_search (rag_fusion rrf): PASS")

        res = advanced_retrieve.advanced_search(
            "moment of inertia", k=2, mode="rag_fusion", fusion="convex_combination",
            cfg=cfg, use_loop=False)
        assert res["method"] == "rag_fusion_convex_combination", res
        print("advanced_search (rag_fusion convex_combination): PASS")

        # convex_combination_fusion directly
        from jeeguru.rerank import convex_combination_fusion
        fused = convex_combination_fusion(hits[:2], hits[:2], alpha=0.5, top_n=2)
        assert len(fused) <= 2, fused
        assert all("fusion" in h for h in fused), fused
        print("convex_combination_fusion: PASS")

        # Isolate from the developer's config.json: an LLM endpoint configured on
        # this machine must not turn the synthetic "no LLM" checks into calls
        # to a real provider.
        env = dict(os.environ, JEEGURU_DATA_DIR=str(data_dir),
                   JEEGURU_CONFIG=str(data_dir / "no-llm-config.json"))
        c = McpClient(env)
        try:
            init = c.call("initialize", {"protocolVersion": "2025-06-18",
                                         "capabilities": {},
                                         "clientInfo": {"name": "test",
                                                        "version": "0"}})
            assert init["serverInfo"]["name"] == "jeeguru", init
            tools = c.call("tools/list")["tools"]
            names = {t["name"] for t in tools}
            assert "search_notes" in names and "list_topics" in names, names
            for new_tool in ("search_pyq", "get_page_context",
                             "harvest_formulas", "add_study_card",
                             "delete_study_card", "study_stats",
                             "recent_queries", "evaluate_answer",
                             "rag_answer"):
                assert new_tool in names, f"missing new tool {new_tool}"
            for newer_tool in ("search_notes_reranked", "contextualize_index"):
                assert newer_tool in names, f"missing newer tool {newer_tool}"
            res = c.call("tools/call",
                         {"name": "search_notes",
                          "arguments": {"query": "moment of inertia"}})
            text = "".join(x.get("text", "") for x in res["content"])
            assert "rotation.pdf" in text, text
            print("synthetic MCP stdio: PASS")

            # --- new tools ---
            res = c.call("tools/call", {"name": "get_page_context",
                                        "arguments": {"file": "rotation.pdf",
                                                      "page": 3, "radius": 1}})
            out = json.loads("".join(x.get("text", "") for x in res["content"]))
            assert out.get("pages") and "inertia" in out["pages"][0]["text"], out
            print("get_page_context: PASS")

            res = c.call("tools/call", {"name": "harvest_formulas",
                                        "arguments": {"topic": "rotation"}})
            out = json.loads("".join(x.get("text", "") for x in res["content"]))
            assert out.get("topic") == "rotation", out
            assert "sections" in out, out
            print("harvest_formulas: PASS")

            res = c.call("tools/call", {"name": "study_stats",
                                        "arguments": {"days": 7}})
            out = json.loads("".join(x.get("text", "") for x in res["content"]))
            assert "days" in out and "topics" in out, out
            print("study_stats: PASS")

            res = c.call("tools/call", {"name": "recent_queries",
                                        "arguments": {"limit": 5}})
            out = json.loads("".join(x.get("text", "") for x in res["content"]))
            assert "queries" in out, out
            print("recent_queries: PASS")

            res = c.call("tools/call", {"name": "search_pyq",
                                        "arguments": {"query": "inertia"}})
            out = json.loads("".join(x.get("text", "") for x in res["content"]))
            assert "passages" in out and "diagrams" in out, out
            print("search_pyq: PASS")

            res = c.call("tools/call", {"name": "rag_answer",
                                        "arguments": {"question": "moment of inertia"}})
            out = json.loads("".join(x.get("text", "") for x in res["content"]))
            assert out.get("answer") is None and out.get("note"), out
            assert out.get("passages"), out
            print("rag_answer (no LLM): PASS")

            res = c.call("tools/call", {"name": "add_study_card",
                                        "arguments": {"question": "test card q",
                                                      "answer": "test card a",
                                                      "topic": "Rotation"}})
            out = json.loads("".join(x.get("text", "") for x in res["content"]))
            assert out.get("id"), out
            cid = out["id"]
            res = c.call("tools/call", {"name": "delete_study_card",
                                        "arguments": {"id": cid}})
            out = json.loads("".join(x.get("text", "") for x in res["content"]))
            assert out.get("deleted") is True, out
            print("add/delete_study_card: PASS")

            res = c.call("tools/call", {"name": "evaluate_answer",
                                        "arguments": {"question": "moment of inertia",
                                                      "answer": "I = sum m r^2"}})
            out = json.loads("".join(x.get("text", "") for x in res["content"]))
            for metric in ("faithfulness", "answer_relevancy",
                           "context_precision", "context_recall"):
                assert metric in out, (metric, out)
            print("evaluate_answer: PASS", out)
        finally:
            c.close()


if __name__ == "__main__":
    main()
