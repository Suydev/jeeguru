"""Ensure JSON and SSE answers use the SAME evidence they expose to the UI."""
import io
import json
import pathlib
import unittest
from unittest.mock import Mock, patch

from jeeguru import webapp, tracker

CFG = {"llm_base_url": "http://example.invalid/v1", "top_k": 4}
HITS = [{"file": "selected.pdf", "page": 3, "text": "Selected evidence on friction."}]
RESULT = {"passages": HITS, "diagrams": [], "method": "deep_fusion_rerank",
          "loops": 1, "query_variants": ["friction"], "trace": [],
          "evidence": {"label": "RELEVANT", "grades": []}}


class AnswerPipelineTests(unittest.TestCase):
    def handler(self):
        # The answer cache is a cross-call layer by design; each route
        # under test here must start from a cold cache.
        webapp._answer_cache_clear()
        handler = webapp.Handler.__new__(webapp.Handler)
        handler._json = Mock()
        handler.send_response = Mock()
        handler.send_header = Mock()
        handler.end_headers = Mock()
        handler.wfile = io.BytesIO()
        return handler

    def test_json_and_sse_retrieve_once_and_use_selected_evidence(self):
        for route in ("answer_json", "chat_stream"):
            with self.subTest(route=route):
                handler = self.handler()
                manager = Mock()
                manager.chat.return_value = iter(["An answer (selected.pdf, p.3)."])
                with patch.object(webapp.config, "load", return_value=CFG), \
                     patch.object(webapp.advanced_retrieve, "advanced_search", return_value=dict(RESULT)) as search, \
                     patch.object(webapp.advanced_retrieve, "build_advanced_context") as extra_search, \
                     patch.object(webapp, "_related_pyq", return_value=[]), \
                     patch("jeeguru.tracker.log_query"), \
                     patch("jeeguru.llm.manager.llm_manager", return_value=manager):
                    getattr(handler, route)({"question": "friction", "mode": "deep", "kind": "notes"})
                search.assert_called_once()
                extra_search.assert_not_called()
                self.assertIs(search.call_args.kwargs["cfg"], CFG)
                self.assertEqual(search.call_args.kwargs["mode"], "deep")
                self.assertEqual(search.call_args.kwargs["kind"], "notes")
                prompt = manager.chat.call_args.args[0][-1]["content"]
                self.assertIn("Selected evidence on friction.", prompt)
                self.assertIn("selected.pdf", prompt)
                if route == "chat_stream":
                    stream = handler.wfile.getvalue().decode()
                    self.assertTrue(stream.startswith("event: status"))
                    context = json.loads(stream.split("event: context\ndata: ")[1].split("\n\n")[0])
                    self.assertEqual(context["passages"], HITS)
                    self.assertIn("event: done", stream)
                else:
                    self.assertEqual(handler._json.call_args.args[0]["passages"], HITS)

    def test_json_answer_degrades_to_passages_when_generation_fails(self):
        handler = self.handler()
        manager = Mock()
        manager.chat.side_effect = RuntimeError("no provider produced output")
        with patch.object(webapp.config, "load", return_value=CFG), \
             patch.object(webapp.advanced_retrieve, "advanced_search", return_value=dict(RESULT)), \
             patch.object(webapp, "_related_pyq", return_value=[]), \
             patch("jeeguru.tracker.log_query"), \
             patch("jeeguru.llm.manager.llm_manager", return_value=manager):
            handler.answer_json({"question": "friction", "mode": "deep", "kind": "notes"})
        out = handler._json.call_args.args[0]
        self.assertEqual(out["passages"], HITS)
        self.assertIsNone(out["answer"])
        self.assertTrue(out["generation_failed"])
        self.assertIn("answer generation unavailable", out["note"])
        self.assertNotIn("error", out)

    def test_quick_disables_expensive_retrieval(self):
        with patch.object(webapp.advanced_retrieve, "advanced_search", return_value=dict(RESULT)) as search, \
             patch.object(webapp, "_related_pyq", return_value=[]):
            webapp.answer_retrieval("q", CFG, {"mode": "quick"})
        args = search.call_args.kwargs
        self.assertEqual(args["mode"], "direct")
        self.assertFalse(args["use_loop"])
        self.assertFalse(args["rerank"])
        self.assertFalse(args["contextual"])

    def test_fallback_respects_scope_and_limit_and_reports_warning(self):
        with patch.object(webapp.advanced_retrieve, "advanced_search", side_effect=RuntimeError), \
             patch.object(webapp.retrieve, "search", return_value=HITS) as search, \
             patch.object(webapp.retrieve, "diagrams_for", return_value=[]):
            out = webapp.answer_retrieval("q", CFG, {"mode": "deep", "kind": "pyq"})
        search.assert_called_once_with("q", k=4, kind="pyq")
        self.assertEqual(out["evidence"]["label"], "UNASSESSED")
        self.assertIn("warning", out)
        self.assertEqual(out["pyq"], [])

    def test_weak_evidence_cautions_answer_generation(self):
        messages = webapp.build_messages("q", [], CFG, "partial excerpt", [],
                                         evidence={"label": "AMBIGUOUS"})
        self.assertIn("supporting material for this question is thin",
                      messages[0]["content"])
        self.assertIn("partial excerpt", messages[-1]["content"])

    def test_bad_controls_are_rejected_before_retrieval(self):
        for options in ({"mode": "bad"}, {"kind": "bad"}):
            with self.assertRaises(ValueError):
                webapp.answer_retrieval("q", CFG, options)

    def test_empty_optional_controls_use_defaults(self):
        with patch.object(webapp.advanced_retrieve, "advanced_search",
                          return_value=dict(RESULT)) as search, \
             patch.object(webapp, "_related_pyq", return_value=[]):
            out = webapp.answer_retrieval("q", CFG, {"mode": "", "kind": ""})
        self.assertEqual(out["mode"], "auto")
        self.assertIsNone(out["kind"])
        self.assertEqual(search.call_args.kwargs["mode"], "auto")
        self.assertIsNone(search.call_args.kwargs["kind"])



class RevisionContinueTests(unittest.TestCase):
    """Revision = whole-chapter course with a working Continue.

    Regression: a real student asked for every concept of Solutions
    and a Thermodynamics revision stopped after four topics with no
    continue. The prompt, planner and UI helper must stay in step.
    """

    def test_teacher_prompt_carries_revision_contract(self):
        from pathlib import Path
        prompt = (Path(webapp.__file__).parent / "agent_prompt.md").read_text(
            encoding="utf-8")
        for marker in ("Revision and whole-chapter asks",
                       "Chapter map first",
                       "EVERY topic",
                       "**Remaining:**",
                       "Tap **Continue** below",
                       "Continue means resume",
                       "Revision complete"):
            self.assertIn(marker, prompt)

    def test_planner_revision_intent_and_notes_first(self):
        from jeeguru import agent_teacher
        self.assertTrue(agent_teacher._revision_intent(
            "Revise Thermodynamics, every concept"))
        self.assertTrue(agent_teacher._revision_intent(
            "Continue the revision. Remaining topics: Entropy, Carnot cycle"))
        self.assertFalse(agent_teacher._revision_intent(
            "What is the efficiency of a Carnot engine?"))
        # Real student phrasings that used to slip past both regexes.
        for ask in (
                "Explain every smallest concept from solution in chemistry",
                "poora chapter samjhao Solutions ka",
                "sab topics cover karo Thermodynamics ke",
                "Teach me Solutions chapter"):
            self.assertTrue(agent_teacher._revision_intent(ask), ask)
        plan = {"need": "x", "steps": [
            {"tool": "web_search", "args": {"query": "solutions"}}]}
        fixed = agent_teacher._revision_first(
            plan, "Teach me every concept of Solutions")
        self.assertEqual(fixed["steps"][0]["tool"], "search_notes")
        self.assertIn("chapter map", agent_teacher.PLAN_PROMPT)
        fallback = agent_teacher._fallback_plan("Revise Thermodynamics")
        self.assertIn("chapter map", fallback["need"])

    def test_ui_helper_parity_markers(self):
        from pathlib import Path
        ts = (Path(webapp.__file__).parent.parent
              / "web/src/lib/answerPipeline.ts").read_text(encoding="utf-8")
        for marker in ("revisionContinueInfo", "Remaining topics:",
                       "Do not repeat topics already covered",
                       "revision complete"):
            self.assertIn(marker, ts)
        exchange = (Path(webapp.__file__).parent.parent
                    / "web/src/components/shell/Exchange.tsx").read_text(
                        encoding="utf-8")
        self.assertIn('data-testid="continue-revision"', exchange)
        self.assertIn("isLatest", exchange)

    def test_one_word_chapter_teach_keeps_passages(self):
        # Live defect 2026-12-12: "teach me the coordination chapter"
        # showed 0 passages cited + "beyond class notes". Intent words
        # (teach/chapter/deep) counted as topic terms, so the relevance
        # floor demanded overlap 2 from a one-word chapter name.
        from jeeguru import retrieve
        hit = {"file": "Coordination Compounds.pdf", "page": 3,
               "topic": "Coordination compounds ligands",
               "text": "Coordination compounds contain a central metal "
                       "atom bonded to ligands. Werner theory.",
               "score": -15.0, "bm25_score": -15.0,
               "retrieval_source": "fts", "lexical_strategy": "or"}
        for ask in ("can you teach me the coordination chapter in",
                    "Teach Coordination deep", "Revise Coordination",
                    "teach me coordination deeply"):
            self.assertEqual(
                len(retrieve.relevance_floor_hits(ask, [hit], {})), 1, ask)
            self.assertFalse(
                retrieve.no_coverage_verdict(ask, [hit], {})["not_covered"],
                ask)
        from jeeguru import agent_teacher
        self.assertTrue(agent_teacher._revision_intent(
            "teach me coordination deeply"))
        prompt = (pathlib.Path(webapp.__file__).parent
                  / "agent_prompt.md").read_text(encoding="utf-8")
        self.assertIn("Physics, Chemistry and Mathematics", prompt)
        self.assertNotIn("physics teacher", prompt)


if __name__ == "__main__":
    unittest.main()
