"""Regression: follow-up questions must be resolved against the chat.

Bug (2026-12-09, Suyash's screenshot): inside one chat, after a full
thermodynamics answer, the follow-up "go more deep" was searched
verbatim, retrieved nothing, and dead-ended at "These notes do not
cover this question." with 0 passages cited — even though the client
sent the history and the teaching prompt already received it. Retrieval
never saw the history. These tests pin the fix in webapp:
``_effective_question`` resolves the follow-up once and every retrieval
consumer (planner, search, floor, coverage verdict) grades against the
resolved standalone question.
"""
import unittest
from pathlib import Path
from unittest.mock import patch

from jeeguru import retrieve, webapp

VDW_Q = ("Derive the work done in a reversible process for a van der Waals "
         "gas: w = - integral of P_ext dV, with P_ext = P_gas = "
         "RT/(V-b) - a/V^2")
VDW_A = ("For a reversible process P_ext = P_gas at every step, so "
         "w_rev = - integral of (RT/(V-b) - a/V^2) dV.")
HIST = [{"role": "user", "content": VDW_Q},
        {"role": "assistant", "content": VDW_A}]
NO_LANE = {"llm_base_url": "", "llm_api_key": "", "top_k": 4}
LANE = {"llm_base_url": "http://lane.invalid/v1", "llm_api_key": "k",
        "top_k": 4}


class EffectiveQuestionTests(unittest.TestCase):
    def test_first_turn_is_untouched(self):
        self.assertEqual(
            webapp._effective_question("go more deep", [], NO_LANE, "quick"),
            ("go more deep", False))

    def test_dependent_followup_gets_previous_question(self):
        eff, ctx = webapp._effective_question(
            "go more deep", HIST, NO_LANE, "quick")
        self.assertTrue(ctx)
        self.assertIn("van der Waals", eff)
        self.assertIn("go more deep", eff)

    def test_why_and_example_followups_are_dependent(self):
        for followup in ("why?", "explain again", "one more example"):
            with self.subTest(followup=followup):
                _eff, ctx = webapp._effective_question(
                    followup, HIST, NO_LANE, "quick")
                self.assertTrue(ctx)

    def test_new_topic_is_not_dragged_into_the_old_one(self):
        q = ("Explain the photoelectric effect and write Einstein's "
             "photoelectric equation")
        eff, ctx = webapp._effective_question(q, HIST, NO_LANE, "quick")
        self.assertEqual((eff, ctx), (q, False))

    def test_lane_rewrite_is_used_in_auto_mode(self):
        def fake_chat(messages, temperature=0.0, max_tokens=400):
            return ("Explain in more depth the reversible work done by a "
                    "van der Waals gas, w = - integral of P_ext dV")
        with patch.object(webapp, "_agent_chat", return_value=fake_chat):
            eff, ctx = webapp._effective_question(
                "go more deep", HIST, LANE, "auto")
        self.assertTrue(ctx)
        self.assertTrue(eff.startswith("Explain in more depth"))

    def test_lane_verbatim_reply_means_new_topic(self):
        def fake_chat(messages, temperature=0.0, max_tokens=400):
            return "What is entropy?"
        hist = [{"role": "user", "content": "Explain a conical pendulum"},
                {"role": "assistant", "content": "Tension provides the centripetal force."}]
        with patch.object(webapp, "_agent_chat", return_value=fake_chat):
            self.assertEqual(
                webapp._effective_question("What is entropy?", hist, LANE, "auto"),
                ("What is entropy?", False))

    def test_lane_failure_falls_back_to_heuristic(self):
        def dead_chat(messages, temperature=0.0, max_tokens=400):
            raise RuntimeError("lane down")
        with patch.object(webapp, "_agent_chat", return_value=dead_chat):
            eff, ctx = webapp._effective_question(
                "go more deep", HIST, LANE, "auto")
        self.assertTrue(ctx)
        self.assertIn("van der Waals", eff)

    def test_teach_question_carries_standalone_form(self):
        res = {"contextualized": True,
               "effective_question": "Derive the vdW work in depth"}
        teach = webapp._teach_question("go more deep", res)
        self.assertTrue(teach.startswith("go more deep"))
        self.assertIn("Derive the vdW work in depth", teach)
        self.assertEqual(webapp._teach_question("why?", {}), "why?")


@unittest.skipUnless(Path(retrieve.db_path()).exists(),
                     "needs the real notes index")
class TwoTurnRetrievalTests(unittest.TestCase):
    """The screenshot case at retrieval level (quick mode: no lane)."""

    def test_go_more_deep_refinds_the_topic(self):
        cfg = dict(NO_LANE)
        first = webapp.answer_retrieval(VDW_Q, cfg, {"mode": "quick"})
        self.assertFalse(first["not_covered"])
        self.assertTrue(first["passages"])
        second = webapp.answer_retrieval(
            "go more deep", cfg, {"mode": "quick", "history": HIST})
        self.assertTrue(second["contextualized"])
        self.assertFalse(second["not_covered"],
                         "follow-up dead-ended as not covered")
        self.assertTrue(second["passages"],
                        "follow-up cited 0 passages")
        first_pages = {(p["file"], p["page"]) for p in first["passages"]}
        second_pages = {(p["file"], p["page"]) for p in second["passages"]}
        self.assertTrue(first_pages & second_pages,
                        "follow-up did not re-find the previous turn's pages")

    def test_new_topic_in_same_chat_stays_clean(self):
        cfg = dict(NO_LANE)
        q = ("Explain the photoelectric effect and write Einstein's "
             "photoelectric equation")
        res = webapp.answer_retrieval(
            q, cfg, {"mode": "quick", "history": HIST})
        self.assertFalse(res["contextualized"])
        self.assertFalse(res["not_covered"])
        files = {p["file"] for p in res["passages"]}
        self.assertTrue(any("DUAL NATURE" in f for f in files), files)


if __name__ == "__main__":
    unittest.main()
