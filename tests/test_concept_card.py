"""Contract tests for the AI Revise Concept card (jeeguru/concept_card.py).

Covers the validation layer (normalise_card), generate_card with a stubbed
LLM (no_llm sentinel, unreadable output, cache), and card_for_request's
request/record rules (qid required, unknown qid, unscored exclusion).
No network and no real LLM are touched.
"""
import base64
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jeeguru import concept_card, concept_card_store, llm, pyq_drill, retrieve  # noqa: E402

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


class FakeGitHub:
    """In-memory stand-in for the GitHub Git Data API surface the shared
    card store uses (refs, commits, trees, blobs, contents)."""

    def __init__(self):
        self.snapshots = {"c0": {}}            # commit sha -> {path: bytes}
        self.commit_tree = {"c0": "t0-root"}   # commit sha -> root tree sha
        self.trees = {}                        # tree sha -> {path: bytes}
        self.blobs = {}                        # blob sha -> bytes
        self.head = "c0"
        self.n = 0

    def _next(self, prefix):
        self.n += 1
        return f"{prefix}{self.n}"

    def __call__(self, settings, method, path, payload=None, timeout=20.0):
        if method == "GET" and path.endswith("/git/ref/heads/concept-cards"):
            return 200, {"object": {"sha": self.head}}
        if method == "GET" and "/git/commits/" in path:
            sha = path.rsplit("/", 1)[-1]
            return 200, {"tree": {"sha": self.commit_tree[sha]}}
        if method == "GET" and "/git/trees/" in path:
            tsha = path.rsplit("/", 1)[-1].split("?")[0]
            root = tsha[:-len("-cards")] if tsha.endswith("-cards") else tsha
            commit = next(c for c, t in self.commit_tree.items() if t == root)
            files = self.snapshots[commit]
            if tsha.endswith("-root"):
                entries = ([{"path": "cards", "type": "tree",
                             "sha": tsha + "-cards"}] if files else [])
                return 200, {"tree": entries}
            entries = [{"path": p[len("cards/"):], "type": "blob"}
                       for p in files if p.startswith("cards/")]
            return 200, {"tree": entries}
        if method == "GET" and "/contents/" in path:
            rel = path.split("/contents/", 1)[-1].split("?")[0]
            data = self.snapshots[self.head].get(rel)
            if data is None:
                return 404, {}
            return 200, {"content": base64.b64encode(data).decode()}
        if method == "POST" and path.endswith("/git/blobs"):
            sha = self._next("b")
            self.blobs[sha] = base64.b64decode(payload["content"])
            return 201, {"sha": sha}
        if method == "POST" and path.endswith("/git/trees"):
            base_commit = next(
                c for c, t in self.commit_tree.items() if t == payload["base_tree"])
            files = dict(self.snapshots[base_commit])
            for entry in payload["tree"]:
                files[entry["path"]] = self.blobs[entry["sha"]]
            sha = self._next("t") + "-root"
            self.trees[sha] = files
            return 201, {"sha": sha}
        if method == "POST" and path.endswith("/git/commits"):
            sha = self._next("c")
            self.commit_tree[sha] = payload["tree"]
            self.snapshots[sha] = self.trees[payload["tree"]]
            return 201, {"sha": sha}
        if method == "PATCH" and "/git/refs/" in path:
            self.head = payload["sha"]
            return 200, {"object": {"sha": self.head}}
        return 404, {}


def isolate_store(testcase):
    """Point the shared store at a fresh FakeGitHub + temp spool dir."""
    fake = FakeGitHub()
    original_request = concept_card_store._request
    original_dir = os.environ.get("JEEGURU_CONCEPT_CARDS_DIR")
    concept_card_store._request = fake
    os.environ["JEEGURU_CONCEPT_CARDS_DIR"] = tempfile.mkdtemp()
    concept_card_store._reset_for_tests()

    def cleanup():
        concept_card_store._request = original_request
        concept_card_store._reset_for_tests()
        if original_dir is None:
            os.environ.pop("JEEGURU_CONCEPT_CARDS_DIR", None)
        else:
            os.environ["JEEGURU_CONCEPT_CARDS_DIR"] = original_dir
    testcase.addCleanup(cleanup)
    return fake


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
        isolate_store(self)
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
        isolate_store(self)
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
        self.assertEqual(card["source"], "generated")

    def test_second_request_is_shared_and_failure_stays_an_error(self):
        # "No card stored yet" (this request generates, source=generated),
        # "card stored" (served, source=shared, no AI call) and "generation
        # failed" (raises; nothing cached) are three separate states.
        pyq_drill.get_question = lambda qid, db: dict(RECORD, qid="q-req-states")
        retrieve.search = lambda q, k=None, kind=None: PASSAGES
        llm.configured = lambda cfg=None: True
        calls = []
        llm.complete = lambda messages, cfg=None, max_tokens=None: (
            calls.append(1) or json.dumps(PAYLOAD))
        cfg = {"concept_cards_github_token": "test-token"}
        first = concept_card.card_for_request({"qid": "q-req-states"}, cfg=cfg)
        self.assertEqual(first["source"], "generated")
        second = concept_card.card_for_request({"qid": "q-req-states"}, cfg=cfg)
        self.assertEqual(second["source"], "shared")
        self.assertEqual(len(calls), 1)

        pyq_drill.get_question = lambda qid, db: dict(RECORD, qid="q-req-fail")

        def boom(messages, cfg=None, max_tokens=None):
            raise RuntimeError("provider exploded")
        llm.complete = boom
        with self.assertRaises(RuntimeError):
            concept_card.card_for_request({"qid": "q-req-fail"}, cfg=cfg)
        rec = dict(RECORD, qid="q-req-fail")
        self.assertIsNone(concept_card_store.get_card(rec, cfg))


class SharedStoreTests(unittest.TestCase):
    """The shared concept-cards store: hit/miss, dedupe, promotion,
    malformed-card refusal, version eviction, branch push + reload."""

    CFG = {"concept_cards_github_token": "test-token"}

    def setUp(self):
        self.fake = isolate_store(self)
        self._configured = llm.configured
        self._complete = llm.complete
        self.addCleanup(self._restore)

    def _restore(self):
        llm.configured = self._configured
        llm.complete = self._complete

    def _stub_llm(self, payload=None, delay=0.0):
        calls = []
        llm.configured = lambda cfg=None: True

        def fake_complete(messages, cfg=None, max_tokens=None):
            calls.append(1)
            if delay:
                time.sleep(delay)
            return json.dumps(payload if payload is not None else PAYLOAD)
        llm.complete = fake_complete
        return calls

    def test_miss_generates_then_hit_serves_without_llm(self):
        calls = self._stub_llm()
        rec = dict(RECORD, qid="q-shared-1")
        card = concept_card.generate_card(rec, PASSAGES, cfg=dict(self.CFG))
        self.assertEqual(len(calls), 1)
        self.assertTrue(concept_card_store.flush_pushes(timeout=10))
        # A fresh process view: clear the in-process cache and the store's
        # memory AND point the spool at an empty dir; the card must now
        # come from the branch alone.
        concept_card._cache.clear()
        concept_card_store._reset_for_tests()
        os.environ["JEEGURU_CONCEPT_CARDS_DIR"] = tempfile.mkdtemp()
        again = concept_card.generate_card(rec, PASSAGES, cfg=dict(self.CFG))
        self.assertEqual(again["title"], card["title"])
        self.assertEqual(len(calls), 1)          # no second generation
        self.assertGreaterEqual(concept_card_store.stats()["hits"], 1)

    def test_concurrent_misses_generate_once(self):
        calls = self._stub_llm(delay=0.3)
        rec = dict(RECORD, qid="q-shared-race")
        results = []
        threads = [threading.Thread(
            target=lambda: results.append(
                concept_card.generate_card(rec, PASSAGES, cfg=dict(self.CFG))))
            for _ in range(2)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=30)
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0], results[1])
        self.assertEqual(len(calls), 1)

    def test_malformed_generation_is_never_stored(self):
        bad = _copy()
        bad["asks"] = [{"pattern": "a", "move": "b"}]
        self._stub_llm(payload=bad)
        rec = dict(RECORD, qid="q-shared-bad")
        with self.assertRaises(RuntimeError):
            concept_card.generate_card(rec, PASSAGES, cfg=dict(self.CFG))
        self.assertIsNone(concept_card_store.get_card(rec, dict(self.CFG)))
        self.assertEqual(self.fake.snapshots[self.fake.head], {})

    def test_store_card_refuses_malformed_card(self):
        bad = _copy()
        bad["remember"] = ["only one"]
        rec = dict(RECORD, qid="q-shared-bad2")
        card = concept_card.normalise_card(_copy(), rec)
        card["remember"] = ["only one"]
        self.assertIsNone(
            concept_card_store.store_card(rec, card, dict(self.CFG)))
        self.assertIsNone(concept_card_store.get_card(rec, dict(self.CFG)))

    def test_promotion_first_good_card_wins(self):
        rec = dict(RECORD, qid="q-shared-promo")
        card = concept_card.normalise_card(_copy(), rec)
        self.assertTrue(
            concept_card_store.promote_card(rec, card, dict(self.CFG)))
        other = dict(card, title="A Different Title")
        self.assertFalse(
            concept_card_store.promote_card(rec, other, dict(self.CFG)))
        served = concept_card_store.get_card(rec, dict(self.CFG))
        self.assertEqual(served["title"], card["title"])

    def test_old_generation_version_is_evicted(self):
        envelope = {"generationVersion": "concept-card-v0", "qid": "q-old",
                    "card": concept_card.normalise_card(
                        _copy(), dict(RECORD, qid="q-old"))}
        self.assertIsNone(concept_card_store._valid_envelope(envelope))
        envelope["generationVersion"] = concept_card_store.GENERATION_VERSION
        self.assertIsNotNone(concept_card_store._valid_envelope(envelope))

    def test_push_writes_card_file_to_branch(self):
        rec = dict(RECORD, qid="q-shared-push")
        card = concept_card.normalise_card(_copy(), rec)
        envelope = concept_card_store.store_card(
            rec, card, dict(self.CFG), model="stub-model")
        self.assertIsNotNone(envelope)
        self.assertTrue(concept_card_store.flush_pushes(timeout=10))
        path = concept_card_store.card_path(rec)
        self.assertEqual(
            path, "cards/mathematics/complex-numbers/q-shared-push.json")
        files = self.fake.snapshots[self.fake.head]
        self.assertIn(path, files)
        stored = json.loads(files[path])
        self.assertEqual(stored["qid"], "q-shared-push")
        self.assertEqual(stored["card"]["title"], PAYLOAD["title"])
        self.assertEqual(stored["model"], "stub-model")


if __name__ == "__main__":
    unittest.main()
