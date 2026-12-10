"""Lane/walk fixes (2026-12-10): walk budget honoured, provider error
status surfaced, qids stripped from prose, batched topic counts.

    python tests/test_lane_fixes.py
"""
import os
import sqlite3
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


class StripQidsTests(unittest.TestCase):
    def test_prose_shapes(self):
        from jeeguru.webapp import strip_qids, parse_pyq_choice
        self.assertEqual(
            strip_qids("(JEE Main 2014, qid kMjbNAINowqU3Q4SdJzYM) shows this."),
            "(JEE Main 2014) shows this.")
        self.assertEqual(strip_qids("Try [qid abc123 | JEE Main 2020] now."),
                         "Try now.")
        self.assertEqual(strip_qids("No ids here."), "No ids here.")
        clean, chosen = parse_pyq_choice(
            "Body (JEE Main 2014, qid abc123).\nPYQ-CHOICE: abc123",
            [{"qid": "abc123"}])
        self.assertEqual(clean, "Body (JEE Main 2014).")
        self.assertEqual([c["qid"] for c in chosen], ["abc123"])


class WalkBudgetTests(unittest.TestCase):
    def test_manager_passes_retry_budget(self):
        from jeeguru.llm.manager import LLMManager
        from jeeguru.walk import _walk_llm_cfg
        wcfg = _walk_llm_cfg({})
        self.assertEqual(wcfg["llm_retries"], 0)
        self.assertTrue(wcfg["llm_no_complete_fallback"])
        self.assertGreaterEqual(wcfg["llm_first_event_timeout"], 45)
        mgr = LLMManager.from_config({
            "llm_base_url": "https://openrouter.ai/api/v1",
            "llm_model": "m", "llm_api_key": "k", **wcfg})
        provider = mgr.providers[0]
        self.assertEqual(provider.cfg.get("llm_retries"), 0)
        self.assertTrue(provider.no_complete_fallback)
        self.assertEqual(provider.first_event_timeout,
                         wcfg["llm_first_event_timeout"])


class ProviderStatusTests(unittest.TestCase):
    def test_429_surfaces_with_reason(self):
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = b'{"error":{"message":"Rate limit exceeded"}}'
                self.send_response(429)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        srv = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            from jeeguru.llm.providers.openai_compat import (
                OpenAICompatibleProvider)
            provider = OpenAICompatibleProvider({
                "base_url": f"http://127.0.0.1:{srv.server_port}/v1",
                "model": "m", "key": "k",
                "llm_retries": 0, "llm_no_complete_fallback": True})
            with self.assertRaises(Exception) as cm:
                list(provider.stream_chat(
                    [{"role": "user", "content": "hi"}], 0.1, 100))
            self.assertIn("HTTP 429", str(cm.exception))
            self.assertIn("Rate limit", str(cm.exception))
        finally:
            srv.shutdown()


class TopicCountsTests(unittest.TestCase):
    def test_batched_counts_match_scored_rule(self):
        from jeeguru import pyq_drill
        fd, path = tempfile.mkstemp(suffix=".db")
        os.close(fd)
        try:
            con = sqlite3.connect(path)
            con.execute(
                "CREATE TABLE questions (qid TEXT, exam TEXT, subject TEXT,"
                " chapter TEXT, topic TEXT, type TEXT, gap_flags TEXT,"
                " answer_text TEXT, answer_spec_json TEXT)")
            con.executemany(
                "INSERT INTO questions VALUES (?,?,?,?,?,?,?,?,?)", [
                    ("1", "jee-main", "physics", "Optics", "Lenses",
                     "mcq", "[]", "A", "{}"),
                    ("2", "jee-main", "physics", "Optics", "Lenses",
                     "mcq", "[]", "B", "{}"),
                    ("3", "jee-main", "physics", "Optics", "Mirrors",
                     "mcq", '["gap"]', "A", "{}"),
                    ("4", "jee-main", "physics", "Optics", "Mirrors",
                     "mcq", "[]", "BONUS", "{}"),
                ])
            con.commit()
            con.close()
            self.assertEqual(
                pyq_drill.topic_question_counts("Physics", "optics", path),
                {"Lenses": 2})
        finally:
            os.unlink(path)


if __name__ == "__main__":
    unittest.main()
