"""Phase-0 backend hardening: PYQ relevance floor + LLM final choice,
the student-facing outage contract, and on-demand PDF fetching for
page rendering (the hosted build carries no corpus on disk)."""
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from jeeguru import retrieve, tracker, webapp  # noqa: F401  (tracker imported
# up front: its module-level DB path must resolve before tests patch
# config.load with a minimal CFG)

CFG = {"llm_base_url": "http://example.invalid/v1", "top_k": 4}
HITS = [{"file": "notes.pdf", "page": 3, "text": "Evidence on friction."}]
RESULT = {"passages": HITS, "diagrams": [], "method": "deep_fusion_rerank",
          "loops": 1, "query_variants": ["friction"], "trace": [],
          "evidence": {"label": "RELEVANT", "grades": []}}
CANDS = [{"qid": "bank-a", "paper_title": "Paper A", "topic": "Friction",
          "score": -12.0, "stem_text": "A block on an incline…",
          "options": [{"id": "A", "text": "mu N"}], "correct": ["A"],
          "answer_text": "A", "solution_text": "Use limiting friction."},
         {"qid": "bank-b", "paper_title": "Paper B", "topic": "Friction",
          "score": -9.5, "stem_text": "A ladder against a wall…",
          "options": [{"id": "A", "text": "wall reaction"}], "correct": ["A"],
          "answer_text": "A", "solution_text": "Resolve forces."}]


def hit(score, qid="bank-p", text="limiting friction equal to mu times the normal reaction",
        topic="Limiting friction"):
    # Stub rows speak the bank-question spec: qid plus real question fields.
    return {"qid": qid, "topic": topic, "chapter": topic, "score": score,
            "stem_text": text, "solution_text": "", "options": [],
            "correct": ["A"], "answer_text": "A", "lint_flags": []}


class RelatedPyqFloorTests(unittest.TestCase):
    def run_floor(self, hits):
        with patch("jeeguru.pyq_bank.search_questions", return_value=hits):
            return retrieve.related_pyq("why does limiting friction equal mu N")

    def test_non_overlapping_bank_rows_are_dropped(self):
        self.assertEqual(self.run_floor(
            [hit(-9.0, text="a fluid flow problem about drag and lift",
                 topic="Fluid mechanics")]), [])

    def test_weak_best_match_returns_nothing(self):
        # "Weak" is now lexical, not a bm25 magnitude: each row shares only
        # one meaningful term ("friction") with the query, below the
        # required overlap of two, so nothing is a genuine candidate.
        weak = "friction in a fluid flow problem about drag and lift"
        self.assertEqual(self.run_floor(
            [hit(-1.5, text=weak, topic="Fluid mechanics"),
             hit(-1.0, "bank-q", text=weak, topic="Fluid mechanics")]), [])

    def test_weak_tail_is_cut_relative_to_best(self):
        out = self.run_floor([hit(-3.0, "bank-c"), hit(-12.0), hit(-8.0, "bank-b")])
        self.assertEqual([h["qid"] for h in out], ["bank-p", "bank-b"])

    def test_strong_matches_survive_in_score_order(self):
        out = self.run_floor([hit(-9.5, "bank-b"), hit(-12.0, "bank-a")])
        self.assertEqual([h["qid"] for h in out], ["bank-a", "bank-b"])


class PyqChoiceParseTests(unittest.TestCase):
    def test_named_subset_wins_and_line_is_stripped(self):
        clean, chosen = webapp.parse_pyq_choice(
            "The lesson.\nPYQ-CHOICE: bank-b", CANDS)
        self.assertEqual(clean, "The lesson.")
        self.assertEqual(chosen, [CANDS[1]])

    def test_none_and_absent_line_choose_nothing(self):
        self.assertEqual(webapp.parse_pyq_choice("Text\nPYQ-CHOICE: none", CANDS),
                         ("Text", []))
        self.assertEqual(webapp.parse_pyq_choice("Text only", CANDS),
                         ("Text only", []))

    def test_invented_picks_are_ignored(self):
        clean, chosen = webapp.parse_pyq_choice(
            "Text\nPYQ-CHOICE: made-up; bank-z", CANDS)
        self.assertEqual(chosen, [])
        self.assertNotIn("PYQ-CHOICE", clean)


class PyqDisplayRecordTests(unittest.TestCase):
    """The practice card must show the bank's full worked solution.

    Candidates gathered through the agent teacher's tools pass through
    tools.execute's payload cap, which trims every string to 300 chars
    for the model's context (a 1,352-char solution arrived at the card
    cut mid-word). webapp._full_pyq_records re-reads the chosen picks
    from the bank so the card never renders the capped copy."""

    FULL = {"qid": "bank-a", "solution_text": "s" * 900, "stem_text": "stem"}
    CAPPED = {"qid": "bank-a", "solution_text": "s" * 300 + "…"}

    def swap(self, chosen, full):
        with patch("jeeguru.pyq_bank.get_question", return_value=full) as get, \
             patch("jeeguru.retrieve.db_path", return_value=Path("unused.db")):
            out = webapp._full_pyq_records(chosen)
        return out, get

    def test_capped_candidate_is_replaced_by_full_bank_record(self):
        out, get = self.swap([dict(self.CAPPED)], dict(self.FULL))
        self.assertEqual(out[0]["solution_text"], "s" * 900)
        get.assert_called_once_with("bank-a", db_path=Path("unused.db"))

    def test_failed_lookup_keeps_the_candidate(self):
        out, _ = self.swap([dict(self.CAPPED)], None)
        self.assertEqual(out, [self.CAPPED])

    def test_empty_choice_stays_empty(self):
        self.assertEqual(webapp._full_pyq_records([]), [])


class AnswerRouteChoiceTests(unittest.TestCase):
    def handler(self):
        webapp._answer_cache_clear()
        handler = webapp.Handler.__new__(webapp.Handler)
        handler._json = Mock()
        handler.send_response = Mock()
        handler.send_header = Mock()
        handler.end_headers = Mock()
        handler.wfile = io.BytesIO()
        return handler

    def run_answer(self, handler, manager):
        with patch.object(webapp.config, "load", return_value=CFG), \
             patch.object(webapp.advanced_retrieve, "advanced_search",
                          return_value=dict(RESULT)), \
             patch.object(webapp, "_related_pyq", return_value=list(CANDS)), \
             patch("jeeguru.tracker.log_query"), \
             patch("jeeguru.llm.manager.llm_manager", return_value=manager):
            handler.answer_json({"question": "limiting friction", "mode": "auto"})
        return handler._json.call_args.args[0]

    def test_llm_choice_limits_pyq_and_strips_line(self):
        manager = Mock()
        manager.chat.return_value = iter(
            ["Friction caps at mu N.\nPYQ-CHOICE: bank-a"])
        out = self.run_answer(self.handler(), manager)
        self.assertEqual(out["pyq"], [CANDS[0]])
        self.assertEqual(out["pyq_candidates"], CANDS)
        self.assertNotIn("PYQ-CHOICE", out["answer"])

    def test_no_choice_line_shows_no_pyq(self):
        manager = Mock()
        manager.chat.return_value = iter(["A theory answer, no practice set."])
        out = self.run_answer(self.handler(), manager)
        self.assertEqual(out["pyq"], [])
        self.assertEqual(out["pyq_candidates"], CANDS)

    def test_outage_note_never_names_internal_errors(self):
        class LLMManagerError(Exception):
            pass
        manager = Mock()
        manager.chat.side_effect = LLMManagerError("no provider produced output")
        out = self.run_answer(self.handler(), manager)
        self.assertTrue(out["generation_failed"])
        self.assertIsNone(out["answer"])
        self.assertNotIn("LLMManagerError", out["note"])
        self.assertNotIn("no provider produced output", out["note"])
        self.assertIn("passages only", out["note"])

    def test_chat_done_event_carries_the_choice(self):
        handler = self.handler()
        manager = Mock()
        manager.chat.return_value = iter(
            ["Friction caps at mu N.\nPYQ-CHOICE: bank-b"])
        with patch.object(webapp.config, "load", return_value=CFG), \
             patch.object(webapp.advanced_retrieve, "advanced_search",
                          return_value=dict(RESULT)), \
             patch.object(webapp, "_related_pyq", return_value=list(CANDS)), \
             patch("jeeguru.tracker.log_query"), \
             patch("jeeguru.llm.manager.llm_manager", return_value=manager):
            handler.chat_stream({"question": "limiting friction", "mode": "auto"})
        stream = handler.wfile.getvalue().decode()
        done = json.loads(stream.split("event: done\ndata: ")[1].split("\n\n")[0])
        self.assertEqual(done["pyq_choice"], [CANDS[1]])
        # the streamed deltas are the client's business, but the cached /
        # final answer text must not carry the machine line
        self.assertIn("Friction caps", stream)


class PdfFetchTests(unittest.TestCase):
    """_fetch_repo_pdf: one download, cached; junk is not cached as PDF."""

    def fake_response(self, payload):
        resp = Mock()
        resp.read = Mock(side_effect=[payload[:5], payload[5:], b""])
        resp.__enter__ = Mock(return_value=resp)
        resp.__exit__ = Mock(return_value=False)
        return resp

    def test_fetch_caches_and_reuses(self):
        payload = b"%PDF-1.4\nfake-pdf-body"
        name = "99 TEST NOTES XYZ-min.pdf"
        with tempfile.TemporaryDirectory() as td, \
             patch.object(webapp, "DATA_DIR", Path(td)), \
             patch("urllib.request.urlopen",
                   return_value=self.fake_response(payload)) as open_:
            got = webapp._fetch_repo_pdf(name)
            self.assertIsNotNone(got)
            self.assertTrue(got.read_bytes().startswith(b"%PDF-"))
            again = webapp._fetch_repo_pdf(name)
            self.assertEqual(again, got)
            self.assertEqual(open_.call_count, 1)  # second call hit the cache

    def test_non_pdf_payloads_are_rejected_and_negative_cached(self):
        name = "98 MISSING NOTES XYZ-min.pdf"
        with tempfile.TemporaryDirectory() as td, \
             patch.object(webapp, "DATA_DIR", Path(td)), \
             patch("urllib.request.urlopen",
                   return_value=self.fake_response(b"<html>404</html>")) as open_:
            self.assertIsNone(webapp._fetch_repo_pdf(name))
            calls = open_.call_count
            self.assertGreater(calls, 0)
            self.assertIsNone(webapp._fetch_repo_pdf(name))
            self.assertEqual(open_.call_count, calls)  # negative cache

    def test_path_traversal_names_are_refused(self):
        self.assertIsNone(webapp._fetch_repo_pdf("../secret.pdf"))
        self.assertIsNone(webapp._fetch_repo_pdf("a/b.pdf"))


if __name__ == "__main__":
    unittest.main()
