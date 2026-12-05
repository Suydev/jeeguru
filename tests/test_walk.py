"""Tests for jeerag.walk — the Interactive Solution walk generator.

Covers the honest-rules layer (normalise_walk), the plain-text citation
extraction, request validation, and generate_walk with a stubbed LLM.
No network and no real LLM are touched.
"""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jeerag import llm, walk  # noqa: E402

PASSAGES = [
    {"file": "NOTES.pdf", "page": 4, "text": "friction excerpt"},
    {"file": "NOTES.pdf", "page": 7, "text": "normal reaction excerpt"},
]
DIAGRAMS = [
    {"file": "NOTES.pdf", "page": 4, "path": "data/diagrams/d1.png",
     "url": "/diagrams/d1.png"},
]

PAYLOAD = {
    "totalSteps": 2,
    "steps": [
        {"id": "s1",
         "statement": "Draw the free-body diagram first (NOTES.pdf, p.4).",
         "equations": ["N = mg"],
         "diagram": {"file": "NOTES.pdf", "page": 4,
                     "caption": "Block on incline"}},
        {"id": "s2",
         "statement": "Now resolve along the plane (OTHER.pdf, p.1).",
         "equations": [],
         "diagram": {"file": "NOTES.pdf", "page": 99}},
        {"id": "s3", "statement": "   ", "equations": []},
    ],
    "insight": "Always draw the FBD before writing equations.",
    "stuckSuggestions": ["Why do we resolve forces?",
                         "What is a free-body diagram?"],
    "stuckBranches": {
        "Why do we resolve forces?": {"body": "Because friction acts "
                                      "along the plane."},
        "An unrelated question": {"body": "must be dropped"},
    },
    "mcq": {"afterStepId": "s1",
            "step": {"prompt": "What balances the normal reaction?",
                     "options": ["mg cos θ", "mg sin θ", "μN"],
                     "correctIndex": 0,
                     "explanation": "Perpendicular to the plane."}},
}


class CiteReTests(unittest.TestCase):
    def test_plain_text_citations_extracted(self):
        text = ("See (11 FRICTION NOTES T25J1-min.pdf, p.4) and then "
                "(ROTATION.pdf, p. 12) for this.")
        found = walk._CITE_RE.findall(text)
        self.assertEqual(found, [("11 FRICTION NOTES T25J1-min.pdf", "4"),
                                 ("ROTATION.pdf", "12")])

    def test_non_citations_ignored(self):
        self.assertEqual(walk._CITE_RE.findall("f(x) is (roughly) p.4-ish"),
                         [])


class NormaliseWalkTests(unittest.TestCase):
    def test_full_payload_normalised(self):
        w = walk.normalise_walk(PAYLOAD, "Why does the block slip?",
                                PASSAGES, DIAGRAMS, "wid1")
        self.assertEqual(w["walkId"], "wid1")
        # the blank-statement step is dropped, never padded
        self.assertEqual([s["id"] for s in w["steps"]], ["s1", "s2"])
        # real diagram resolved to its URL; invented page dropped
        self.assertEqual(w["steps"][0]["diagram"]["src"], "/diagrams/d1.png")
        self.assertEqual(w["steps"][0]["diagram"]["caption"],
                         "Block on incline")
        self.assertNotIn("diagram", w["steps"][1])
        # evidence only from pages really in the passages: (OTHER.pdf, p.1)
        # is cited in a statement but was never retrieved, so it is excluded
        self.assertEqual(w["evidence"], [{"file": "NOTES.pdf", "page": 4}])
        # valid MCQ survives with a derived id
        self.assertEqual(w["mcq"]["afterStepId"], "s1")
        self.assertEqual(w["mcq"]["step"]["id"], "s1-check")
        self.assertEqual(w["mcq"]["step"]["correctIndex"], 0)
        # branches keyed by exact suggestion text only
        self.assertEqual(list(w["stuckBranches"].keys()),
                         ["Why do we resolve forces?"])

    def test_bad_mcq_dropped(self):
        payload = json.loads(json.dumps(PAYLOAD))
        payload["mcq"]["step"]["correctIndex"] = 7
        w = walk.normalise_walk(payload, "q", PASSAGES, DIAGRAMS, "wid2")
        self.assertNotIn("mcq", w)
        payload["mcq"]["step"]["correctIndex"] = 0
        payload["mcq"]["step"]["options"] = ["only one"]
        w = walk.normalise_walk(payload, "q", PASSAGES, DIAGRAMS, "wid3")
        self.assertNotIn("mcq", w)
        payload["mcq"]["afterStepId"] = "nope"
        payload["mcq"]["step"]["options"] = ["a", "b"]
        w = walk.normalise_walk(payload, "q", PASSAGES, DIAGRAMS, "wid4")
        self.assertNotIn("mcq", w)

    def test_evidence_fallback_to_passage_pages(self):
        payload = {"steps": [{"id": "s1", "statement": "No cites here.",
                              "equations": []}]}
        w = walk.normalise_walk(payload, "q", PASSAGES, DIAGRAMS, "wid5")
        self.assertEqual(w["evidence"],
                         [{"file": "NOTES.pdf", "page": 4},
                          {"file": "NOTES.pdf", "page": 7}])

    def test_no_steps_raises(self):
        with self.assertRaises(ValueError):
            walk.normalise_walk({"steps": []}, "q", PASSAGES, DIAGRAMS, "w")
        with self.assertRaises(ValueError):
            walk.normalise_walk({"steps": [{"statement": " "}]}, "q",
                                PASSAGES, DIAGRAMS, "w")
        with self.assertRaises(ValueError):
            walk.normalise_walk(None, "q", PASSAGES, DIAGRAMS, "w")


class LoadsTests(unittest.TestCase):
    def test_fenced_and_prose_wrapped_json(self):
        self.assertEqual(walk._loads('```json\n{"a": 1}\n```'), {"a": 1})
        self.assertEqual(walk._loads('Here you go: {"a": 2} done'),
                         {"a": 2})
        self.assertIsNone(walk._loads("no json at all"))
        self.assertIsNone(walk._loads(""))


class WalkForRequestValidationTests(unittest.TestCase):
    def test_missing_question_and_answer(self):
        with self.assertRaises(ValueError):
            walk.walk_for_request({}, cfg={})
        with self.assertRaises(ValueError):
            walk.walk_for_request({"question": "q"}, cfg={})
        with self.assertRaises(ValueError):
            walk.walk_for_request({"answer": "a"}, cfg={})


class GenerateWalkStubbedTests(unittest.TestCase):
    def setUp(self):
        self._configured = llm.configured
        self._complete = llm.complete
        self.addCleanup(self._restore)

    def _restore(self):
        llm.configured = self._configured
        llm.complete = self._complete

    def test_no_llm_raises_sentinel(self):
        llm.configured = lambda cfg=None: False
        with self.assertRaises(RuntimeError) as cm:
            walk.generate_walk("unique q no-llm", "ans", PASSAGES, DIAGRAMS,
                               cfg={})
        self.assertEqual(str(cm.exception), "no_llm")

    def test_truncation_flagged(self):
        llm.configured = lambda cfg=None: True
        payload = {"totalSteps": 5,
                   "steps": [{"id": "s1", "statement": "Step one.",
                              "equations": []},
                             {"id": "s2", "statement": "Step two.",
                              "equations": []}],
                   "insight": "i"}
        llm.complete = lambda messages, cfg=None, max_tokens=None: \
            json.dumps(payload)
        w = walk.generate_walk("unique q trunc", "ans", PASSAGES, DIAGRAMS,
                               cfg={})
        self.assertEqual(len(w["steps"]), 2)
        self.assertTrue(w["truncated"])
        self.assertEqual(w["expectedSteps"], 5)
        self.assertIn("stopped", w["truncatedMessage"])

    def test_unreadable_output_raises_plain_message(self):
        llm.configured = lambda cfg=None: True
        llm.complete = lambda messages, cfg=None, max_tokens=None: \
            "I cannot help with that."
        with self.assertRaises(RuntimeError) as cm:
            walk.generate_walk("unique q garbage", "ans", PASSAGES, DIAGRAMS,
                               cfg={})
        self.assertIn("could not read", str(cm.exception))

    def test_walk_for_request_with_supplied_passages(self):
        llm.configured = lambda cfg=None: True
        llm.complete = lambda messages, cfg=None, max_tokens=None: \
            json.dumps(PAYLOAD)
        w = walk.walk_for_request(
            {"question": "unique q supplied passages",
             "answer": "a worked answer",
             "passages": PASSAGES}, cfg={})
        self.assertEqual([s["id"] for s in w["steps"]], ["s1", "s2"])
        self.assertEqual(w["question"], "unique q supplied passages")


if __name__ == "__main__":
    unittest.main()
