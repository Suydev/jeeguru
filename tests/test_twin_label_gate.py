"""Twin-gate label enforcement on finished answers (no network, no LLM).

The OpenRouter proofs run (jeeguru-agent-v2 REPORT, Test 4) caught the
teaching step inventing practice questions OUTSIDE the twin gate under
an off-spec label ("Labelled generated practice for JEE style — these
are not past papers."). The only permitted label for generated practice
is agent_teacher.TWIN_LABEL, and the block may exist at all only when
the gate authorised it. webapp.enforce_generated_practice is the
enforcement at the answer-output layer; these tests pin its behaviour
plus the wiring at the blocking teach call site.
"""
import io
import unittest
from unittest.mock import Mock, patch

from jeeguru import agent_teacher, tracker, webapp  # noqa: F401  (tracker imported unpatched, as in test_answer_pipeline)

LABEL = agent_teacher.TWIN_LABEL
OFF_SPEC = "Labelled generated practice for JEE style — these are not past papers."

TEACHING = (
    "## The idea\n"
    "A muon's mass is about 207 times an electron's, so a muonic atom's "
    "orbit shrinks by that factor and the nuclei come close enough to fuse.\n"
    "\n"
    "## Worked line\n"
    "The Q value of d + t -> He-4 + n is about 17.6 MeV."
)

FREELANCE = (
    TEACHING + "\n\n" + OFF_SPEC + "\n"
    "Q1. A muonic hydrogen atom has radius closest to:\n"
    "(a) 2.5 x 10^-13 m  (b) 5 x 10^-11 m\n"
    "Solution: scale the Bohr radius by 1/207."
)

GATED = (
    TEACHING + "\n\n" + LABEL + "\n"
    "Q. Estimate the muonic Bohr radius for a proton.\n"
    "Solution: a = a0 / 207."
)

CFG = {"llm_base_url": "http://example.invalid/v1", "top_k": 4}
HITS = [{"file": "nuclear.pdf", "page": 39, "text": "Fusion evidence."}]


def stub_res(twin_authorised):
    return {"passages": HITS, "diagrams": [], "pyq": [],
            "notes_covered": True, "twin_authorised": twin_authorised,
            "evidence": {"label": "RELEVANT", "grades": []}}


class EnforceTests(unittest.TestCase):
    def test_freelance_block_stripped_when_gate_closed(self):
        out = webapp.enforce_generated_practice(FREELANCE, False)
        self.assertEqual(out, TEACHING)
        self.assertNotIn("past papers", out)
        self.assertNotIn("Q1.", out)

    def test_exact_label_still_stripped_when_gate_closed(self):
        # Right words, no authority: the block was never authorised.
        out = webapp.enforce_generated_practice(GATED, False)
        self.assertEqual(out, TEACHING)

    def test_gate_open_relabels_off_spec_block(self):
        out = webapp.enforce_generated_practice(FREELANCE, True)
        self.assertIn(LABEL, out)
        self.assertNotIn(OFF_SPEC, out)
        self.assertIn("Q1.", out)  # the question itself survives

    def test_gate_open_exact_label_untouched(self):
        self.assertEqual(webapp.enforce_generated_practice(GATED, True), GATED)

    def test_plain_teaching_untouched_both_ways(self):
        for authorised in (False, True):
            self.assertEqual(
                webapp.enforce_generated_practice(TEACHING, authorised),
                TEACHING)

    def test_bank_practice_wording_is_not_a_generated_block(self):
        answer = (TEACHING + "\n\nNow try this past-paper question from "
                  "the bank above, then check the official solution.")
        for authorised in (False, True):
            self.assertEqual(
                webapp.enforce_generated_practice(answer, authorised), answer)

    def test_empty_answer(self):
        self.assertEqual(webapp.enforce_generated_practice("", False), "")
        self.assertEqual(webapp.enforce_generated_practice("", True), "")


class RouteWiringTests(unittest.TestCase):
    """The blocking teach call site applies the enforcement."""

    def handler(self):
        webapp._answer_cache_clear()
        handler = webapp.Handler.__new__(webapp.Handler)
        handler._json = Mock()
        handler.send_response = Mock()
        handler.send_header = Mock()
        handler.end_headers = Mock()
        handler.wfile = io.BytesIO()
        return handler

    def run_answer(self, answer_text, twin_authorised):
        handler = self.handler()
        manager = Mock()
        manager.chat.return_value = iter([answer_text])
        with patch.object(webapp.config, "load", return_value=CFG), \
             patch.object(webapp, "answer_retrieval",
                          return_value=stub_res(twin_authorised)), \
             patch.object(webapp, "_walk_context_for", return_value=""), \
             patch.object(webapp, "_silent_account_id", return_value=None), \
             patch("jeeguru.tracker.log_query"), \
             patch("jeeguru.llm.manager.llm_manager", return_value=manager):
            handler.answer_json({"question": "muon catalysed fusion",
                                 "mode": "deep", "kind": "notes"})
        return handler._json.call_args.args[0]

    def test_route_strips_freelance_block(self):
        out = self.run_answer(FREELANCE, twin_authorised=False)
        self.assertEqual(out["answer"], TEACHING)

    def test_route_gated_twin_keeps_exact_label(self):
        out = self.run_answer(GATED, twin_authorised=True)
        self.assertEqual(out["answer"], GATED)
        self.assertIn(LABEL, out["answer"])


if __name__ == "__main__":
    unittest.main()
