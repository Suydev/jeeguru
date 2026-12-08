"""Contract tests for the AI Revise Concept card (jeerag/concept_card.py).

Covers the validation layer (normalise_card), generate_card with a stubbed
LLM (no_llm sentinel, unreadable output, cache), and card_for_request's
request/record rules (qid required, unknown qid, unscored exclusion).
No network and no real LLM are touched.
"""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jeerag import concept_card, llm, pyq_drill, retrieve  # noqa: E402

RECORD = {
    "qid": "q-test-1",
    "subject": "Mathematics",
    "chapter": "Complex Numbers",
    "topic": "Locus & Regions",
    "stemText": "If (z-1)/(z+1) is purely imaginary, find the locus of z.",
    "options": [{"id": "A", "text": "A circle"}, {"id": "B", "text": "A line"}],
    "correct": ["A"],
    "solutionText": "Put z = x + iy and separate real and imaginary parts.",
    "unscored": False,
}
PASSAGES = [
    {"file": "NOTES.pdf", "page": 4, "text": "Re z and Im z excerpt"},
]
PAYLOAD = {
    "title": "Locus from Re and Im Conditions",
    "concept": "Put $z = x + iy$, separate the real and imaginary parts, "
               "and read the equation in $x, y$.",
    "callout": {"title": "Two Tests", "lines": ["$w$ real: $w = \\bar w$",
                                               "$w$ imaginary: $w + \\bar w = 0"]},
    "asks": [
        {"pattern": "A fraction is real", "move": "Set $w = \\bar w$, then factor"},
        {"pattern": "Re or Im of a fraction = k",
         "move": "Multiply by the conjugate of the denominator"},
    ],
    "remember": ["Remove the point where the denominator is 0.",
                 "$x^2 + y^2$ present: a circle; absent: a line."],
}


def _copy():
    return json.loads(json.dumps(PAYLOAD))


class NormaliseCardTests(unittest.TestCase):
    def test_valid_card_passes_with_record_breadcrumb(self):
        card = concept_card.normalise_card(_copy(), RECORD)
        self.assertEqual(card["qid"], "q-test-1")
        self.assertEqual(card["title"], "Locus from Re and Im Conditions")
        self.assertEqual(card["chapter"], "Complex Numbers")
        self.assertEqual(card["callout"]["title"], "Two Tests")
        self.assertEqual(len(card["asks"]), 2)
        self.assertEqual(len(card["remember"]), 2)

    def test_missing_title_or_concept_rejected(self):
        for bad in ({}, {"title": "x"}, {"concept": "y"},
                    {"title": " ", "concept": "y"}):
            with self.assertRaises(ValueError):
                concept_card.normalise_card(bad, RECORD)

    def test_too_few_asks_or_remember_rejected(self):
        p = _copy()
        p["asks"] = [{"pattern": "a", "move": "b"}]
        with self.assertRaises(ValueError):
            concept_card.normalise_card(p, RECORD)
        p = _copy()
        p["remember"] = ["only one"]
        with self.assertRaises(ValueError):
            concept_card.normalise_card(p, RECORD)

    def test_bad_rows_dropped_and_caps_applied(self):
        p = _copy()
        p["asks"] = [{"pattern": "", "move": "b"}, "junk"] + p["asks"] * 4
        p["remember"] = p["remember"] * 4
        card = concept_card.normalise_card(p, RECORD)
        self.assertEqual(len(card["asks"]), concept_card.MAX_ASKS)
        self.assertEqual(len(card["remember"]), concept_card.MAX_REMEMBER)

    def test_missing_callout_is_none_not_fatal(self):
        p = _copy()
        del p["callout"]
        card = concept_card.normalise_card(p, RECORD)
        self.assertIsNone(card["callout"])


class GenerateCardStubbedTests(unittest.TestCase):
    def setUp(self):
        self._configured = llm.configured
        self._complete = llm.complete
        self.addCleanup(self._restore)

    def _restore(self):
        llm.configured = self._configured
        llm.complete = self._complete

    def test_no_llm_raises_sentinel(self):
        llm.configured = lambda cfg=None: False
        rec = dict(RECORD, qid="q-test-nollm")
        with self.assertRaises(RuntimeError) as cm:
            concept_card.generate_card(rec, PASSAGES, cfg={})
        self.assertEqual(str(cm.exception), "no_llm")

    def test_valid_generation_and_cache(self):
        llm.configured = lambda cfg=None: True
        calls = []
        llm.complete = lambda messages, cfg=None, max_tokens=None: (
            calls.append(1) or json.dumps(PAYLOAD))
        rec = dict(RECORD, qid="q-test-cache")
        card = concept_card.generate_card(rec, PASSAGES, cfg={})
        again = concept_card.generate_card(rec, PASSAGES, cfg={})
        self.assertEqual(card, again)
        self.assertEqual(len(calls), 1)

    def test_unreadable_output_raises_plain_message(self):
        llm.configured = lambda cfg=None: True
        llm.complete = lambda messages, cfg=None, max_tokens=None: "no json here"
        rec = dict(RECORD, qid="q-test-garbage")
        with self.assertRaises(RuntimeError) as cm:
            concept_card.generate_card(rec, PASSAGES, cfg={})
        self.assertIn("could not read", str(cm.exception))

    def test_provider_failure_raises_plain_message(self):
        llm.configured = lambda cfg=None: True

        def boom(messages, cfg=None, max_tokens=None):
            raise RuntimeError("provider exploded")
        llm.complete = boom
        rec = dict(RECORD, qid="q-test-boom")
        with self.assertRaises(RuntimeError) as cm:
            concept_card.generate_card(rec, PASSAGES, cfg={})
        self.assertIn("could not be generated", str(cm.exception))

    def test_prompt_carries_question_solution_and_notes(self):
        llm.configured = lambda cfg=None: True
        seen = {}

        def fake(messages, cfg=None, max_tokens=None):
            seen["system"] = messages[0]["content"]
            seen["user"] = messages[1]["content"]
            return json.dumps(PAYLOAD)
        llm.complete = fake
        rec = dict(RECORD, qid="q-test-prompt")
        concept_card.generate_card(rec, PASSAGES, cfg={})
        self.assertIn("purely imaginary", seen["user"])
        self.assertIn("separate real and imaginary", seen["user"])
        self.assertIn("Re z and Im z excerpt", seen["user"])
        self.assertIn("JSON", seen["system"])


class CardForRequestTests(unittest.TestCase):
    def setUp(self):
        self._get_question = pyq_drill.get_question
        self._search = retrieve.search
        self._configured = llm.configured
        self._complete = llm.complete
        self.addCleanup(self._restore)

    def _restore(self):
        pyq_drill.get_question = self._get_question
        retrieve.search = self._search
        llm.configured = self._configured
        llm.complete = self._complete

    def test_qid_required(self):
        with self.assertRaises(ValueError):
            concept_card.card_for_request({}, cfg={})

    def test_unknown_qid_is_lookup_error(self):
        pyq_drill.get_question = lambda qid, db: None
        with self.assertRaises(LookupError):
            concept_card.card_for_request({"qid": "nope"}, cfg={})

    def test_unscored_record_excluded(self):
        pyq_drill.get_question = lambda qid, db: dict(RECORD, unscored=True)
        with self.assertRaises(ValueError) as cm:
            concept_card.card_for_request({"qid": "q-test-1"}, cfg={})
        self.assertIn("incomplete", str(cm.exception))

    def test_happy_path(self):
        pyq_drill.get_question = lambda qid, db: dict(RECORD, qid="q-test-happy")
        retrieve.search = lambda q, k=None, kind=None: PASSAGES
        llm.configured = lambda cfg=None: True
        llm.complete = lambda messages, cfg=None, max_tokens=None: json.dumps(PAYLOAD)
        card = concept_card.card_for_request({"qid": "q-test-happy"}, cfg={})
        self.assertEqual(card["qid"], "q-test-happy")
        self.assertEqual(card["title"], PAYLOAD["title"])


if __name__ == "__main__":
    unittest.main()
