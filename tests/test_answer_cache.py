"""Answer cache: a repeated first-turn question skips retrieval + generation.

Covers the normalised key, the in-memory LRU, TTL expiry, disk persistence
across a cold memory (a fresh serverless instance), and the route-level
contract for /api/answer and /api/chat: the second identical request is
served from the cache with an X-Jeeguru-Cache: hit header and never touches
retrieval or the LLM. History-shaped requests are never cached.

Run: python -m unittest discover -s tests -p test_answer_cache.py -v
"""
import io
import json
import time
import unittest
from unittest.mock import Mock, patch  # noqa: F401  (patch used via run_patched)

from jeeguru import webapp, tracker  # noqa: F401  (tracker imported unmocked)
import jeeguru.llm.manager  # noqa: F401  (import before config.load is patched)

CFG = {"llm_base_url": "http://example.invalid/v1", "top_k": 4}
HITS = [{"file": "notes.pdf", "page": 3, "text": "Evidence on friction."}]
RESULT = {"passages": HITS, "diagrams": [], "method": "rag_fusion_rrf",
          "loops": 1, "query_variants": ["friction"], "trace": [],
          "evidence": {"label": "RELEVANT", "grades": []}}


class KeyTests(unittest.TestCase):
    def test_wording_variants_share_a_key(self):
        a = webapp.answer_cache_key("What is limiting friction?", "auto", None)
        b = webapp.answer_cache_key("  what  is   limiting friction ", "auto", None)
        self.assertEqual(a, b)

    def test_mode_and_scope_change_the_key(self):
        base = webapp.answer_cache_key("friction", "auto", None)
        self.assertNotEqual(base, webapp.answer_cache_key("friction", "deep", None))
        self.assertNotEqual(base, webapp.answer_cache_key("friction", "auto", "pyq"))
        self.assertNotEqual(base, webapp.answer_cache_key("torque", "auto", None))


class StoreTests(unittest.TestCase):
    def setUp(self):
        webapp._answer_cache_clear()

    def tearDown(self):
        webapp._answer_cache_clear()

    def payload(self, text="answer"):
        return {"ctx": {"passages": HITS, "method": "m"}, "answer": text}

    def test_put_get_roundtrip(self):
        key = webapp.answer_cache_key("friction", "auto", None)
        self.assertIsNone(webapp._answer_cache_get(key))
        webapp._answer_cache_put(key, self.payload())
        self.assertEqual(webapp._answer_cache_get(key)["answer"], "answer")

    def test_disk_copy_survives_a_cold_memory(self):
        key = webapp.answer_cache_key("friction", "auto", None)
        webapp._answer_cache_put(key, self.payload("persisted"))
        webapp._answer_cache.clear()  # a fresh instance's empty memory
        hit = webapp._answer_cache_get(key)
        self.assertIsNotNone(hit)
        self.assertEqual(hit["answer"], "persisted")

    def test_expired_entries_miss_and_are_dropped(self):
        key = webapp.answer_cache_key("friction", "auto", None)
        webapp._answer_cache_put(key, self.payload())
        # age BOTH layers past the TTL (they are written together in life)
        old = time.time() - webapp.ANSWER_CACHE_TTL - 1
        with webapp._answer_cache_lock:
            _, payload = webapp._answer_cache[key]
            webapp._answer_cache[key] = (old, payload)
        fpath = webapp._answer_cache_dir() / f"{key}.json"
        doc = json.loads(fpath.read_text())
        doc["ts"] = old
        fpath.write_text(json.dumps(doc))
        self.assertIsNone(webapp._answer_cache_get(key))
        self.assertFalse(fpath.exists())  # expired disk copy is dropped

    def test_memory_is_lru_bounded(self):
        for i in range(webapp.ANSWER_CACHE_MAX + 5):
            webapp._answer_cache_put(f"k{i}", self.payload(str(i)))
        self.assertEqual(len(webapp._answer_cache), webapp.ANSWER_CACHE_MAX)
        self.assertNotIn("k0", webapp._answer_cache)  # oldest evicted from memory
        self.assertIn(f"k{webapp.ANSWER_CACHE_MAX + 4}", webapp._answer_cache)

    def test_cached_ctx_marks_method_and_zeroes_elapsed(self):
        ctx = webapp._cached_ctx({"ctx": {"method": "rag_fusion_rrf",
                                          "elapsed_ms": 4200, "passages": []},
                                  "answer": "x"})
        self.assertEqual(ctx["method"], "rag_fusion_rrf (cached)")
        self.assertEqual(ctx["elapsed_ms"], 0)


class RouteTests(unittest.TestCase):
    def setUp(self):
        webapp._answer_cache_clear()

    def tearDown(self):
        webapp._answer_cache_clear()

    def handler(self):
        h = webapp.Handler.__new__(webapp.Handler)
        h.json_calls = []
        h._json = lambda obj, code=200, **kw: h.json_calls.append((obj, code, kw))
        h.headers_sent = {}
        h.send_response = Mock()
        h.send_header = lambda k, v: h.headers_sent.update({k: v})
        h.end_headers = Mock()
        h.wfile = io.BytesIO()
        return h

    def run_patched(self, manager, fn):
        """Run fn(search_mock) with config/retrieval/LLM patched out."""
        search = Mock(return_value=dict(RESULT))
        with patch.object(webapp.config, "load", return_value=CFG), \
             patch.object(webapp.advanced_retrieve, "advanced_search", search), \
             patch.object(webapp, "_related_pyq", return_value=[]), \
             patch("jeeguru.tracker.log_query"), \
             patch("jeeguru.llm.manager.llm_manager", return_value=manager):
            fn(search)

    def test_answer_json_second_call_is_a_cache_hit(self):
        manager = Mock()
        manager.chat.return_value = iter(["The answer."])
        body = {"question": "What is limiting friction?",
                "mode": "auto", "kind": None}
        h1, h2 = self.handler(), self.handler()

        def go(search):
            h1.answer_json(dict(body))
            manager.chat.return_value = iter(["The answer."])
            h2.answer_json(dict(body))
            self.assertEqual(search.call_count, 1)  # retrieved once only

        self.run_patched(manager, go)
        self.assertEqual(h1.json_calls[0][0]["answer"], "The answer.")
        self.assertNotIn("headers", h1.json_calls[0][2])
        obj, _, kw = h2.json_calls[0]
        self.assertEqual(obj["answer"], "The answer.")
        self.assertEqual(kw["headers"], {"X-Jeeguru-Cache": "hit"})
        self.assertTrue(obj["method"].endswith("(cached)"))
        self.assertEqual(manager.chat.call_count, 1)  # generated once only

    def test_answer_json_with_history_is_never_cached(self):
        manager = Mock()
        manager.chat.side_effect = lambda *a, **k: iter(["Follow-up answer."])
        body = {"question": "and why?", "mode": "auto", "kind": None,
                "history": [{"role": "user", "content": "friction?"},
                            {"role": "assistant", "content": "yes"}]}

        def go(search):
            self.handler().answer_json(dict(body))
            self.handler().answer_json(dict(body))
            self.assertEqual(search.call_count, 2)  # retrieved both times

        self.run_patched(manager, go)
        key = webapp.answer_cache_key("and why?", "auto", None)
        self.assertIsNone(webapp._answer_cache_get(key))
        self.assertEqual(manager.chat.call_count, 2)  # generated both times

    def test_chat_stream_replays_a_cached_answer(self):
        manager = Mock()
        manager.chat.return_value = iter(["Streamed answer."])
        body = {"question": "What is limiting friction?",
                "mode": "auto", "kind": None}
        h2 = self.handler()

        def go(search):
            self.handler().chat_stream(dict(body))  # fills the cache
            h2.chat_stream(dict(body))              # replays it
            self.assertEqual(search.call_count, 1)  # retrieved once only

        self.run_patched(manager, go)
        self.assertEqual(h2.headers_sent.get("X-Jeeguru-Cache"), "hit")
        stream = h2.wfile.getvalue().decode()
        self.assertIn("event: context", stream)
        self.assertIn("Streamed answer.", stream)
        self.assertIn("event: done", stream)
        self.assertEqual(manager.chat.call_count, 1)  # no second generation


class WalkCacheTests(unittest.TestCase):
    """Walk memory beats the answer cache, in both directions.

    A walk that matches only by the PYQ the question resolves to is
    invisible to the first walk check (it runs before retrieval, with
    no PYQs yet). The cache must still lose to it on a hit, and a
    walk-aware answer must never be stored under the plain question
    key — the cache is shared across chats and accounts on a warm
    instance, so a later ask without that walk would be served an
    answer about a walk it never took.
    """

    def setUp(self):
        webapp._answer_cache_clear()

    def tearDown(self):
        webapp._answer_cache_clear()

    def handler(self):
        h = webapp.Handler.__new__(webapp.Handler)
        h.json_calls = []
        h._json = lambda obj, code=200, **kw: h.json_calls.append((obj, code, kw))
        h.headers_sent = {}
        h.send_response = Mock()
        h.send_header = lambda k, v: h.headers_sent.update({k: v})
        h.end_headers = Mock()
        h.wfile = io.BytesIO()
        return h

    def run_patched(self, manager, related_side_effect, walk_state, fn):
        """Like RouteTests.run_patched, plus walk + account mocks.

        ``related_side_effect`` feeds _related_pyq call by call.
        ``walk_state`` is {"walk": bool}: when True, a walk check that
        carries PYQs matches (a walk on the resolved PYQ); a check
        without PYQs never matches — the wording differs and the chat
        differs, so only the PYQ ties the walk to this ask.
        """
        search = Mock(return_value=dict(RESULT))

        def _walk(handler, body, question, pyq=None, account_id=None):
            if walk_state.get("walk") and pyq:
                return "WALK MEMORY: the student walked this PYQ."
            return ""

        with patch.object(webapp.config, "load", return_value=CFG), \
             patch.object(webapp.advanced_retrieve, "advanced_search", search), \
             patch.object(webapp, "_related_pyq",
                          side_effect=related_side_effect), \
             patch.object(webapp, "_silent_account_id",
                          return_value="acct-1"), \
             patch.object(webapp, "_walk_context_for", side_effect=_walk), \
             patch("jeeguru.tracker.log_query"), \
             patch("jeeguru.llm.manager.llm_manager", return_value=manager):
            fn(search)

    def test_answer_json_pyq_walk_bypasses_a_cache_hit(self):
        manager = Mock()
        manager.chat.side_effect = [iter(["First answer."]),
                                    iter(["Walk-aware answer."])]
        body = {"question": "What is limiting friction?",
                "mode": "auto", "kind": None}
        h1, h2 = self.handler(), self.handler()
        walk_state = {"walk": True}

        def go(search):
            h1.answer_json(dict(body))  # fills the cache, no walk yet
            h2.answer_json(dict(body))  # walk now matches, via PYQ only
            self.assertEqual(search.call_count, 2)  # retrieved twice

        # Call 1 retrieval: no PYQ. Call 2 recheck: the walked PYQ.
        # Call 2 retrieval: no PYQ (the walk check already matched).
        self.run_patched(manager, [[], [{"qid": "X"}], []], walk_state, go)
        self.assertEqual(h1.json_calls[0][0]["answer"], "First answer.")
        obj, _, kw = h2.json_calls[0]
        self.assertEqual(obj["answer"], "Walk-aware answer.")
        self.assertNotIn("headers", kw)  # no cache-hit header
        self.assertEqual(manager.chat.call_count, 2)  # generated twice

    def test_answer_json_walk_aware_answer_is_never_cached(self):
        manager = Mock()
        manager.chat.side_effect = [iter(["Walk-aware answer."]),
                                    iter(["Fresh answer."])]
        body = {"question": "What is limiting friction?",
                "mode": "auto", "kind": None}
        h1, h2 = self.handler(), self.handler()
        walk_state = {"walk": True}
        key = webapp.answer_cache_key("What is limiting friction?",
                                      "auto", None)

        def go(search):
            h1.answer_json(dict(body))  # walk matches via PYQ
            self.assertIsNone(webapp._answer_cache_get(key))
            walk_state["walk"] = False  # the walk is gone for call 2
            h2.answer_json(dict(body))
            self.assertEqual(search.call_count, 2)  # retrieved twice

        # Call 1 retrieval resolves the walked PYQ; call 2, none.
        self.run_patched(manager, [[{"qid": "X"}], []], walk_state, go)
        self.assertEqual(h1.json_calls[0][0]["answer"], "Walk-aware answer.")
        self.assertEqual(h2.json_calls[0][0]["answer"], "Fresh answer.")
        self.assertEqual(manager.chat.call_count, 2)  # generated twice

    def test_chat_stream_pyq_walk_bypasses_a_cache_hit(self):
        manager = Mock()
        manager.chat.side_effect = [iter(["First answer."]),
                                    iter(["Walk-aware answer."])]
        body = {"question": "What is limiting friction?",
                "mode": "auto", "kind": None}
        h1, h2 = self.handler(), self.handler()
        walk_state = {"walk": True}

        def go(search):
            h1.chat_stream(dict(body))  # fills the cache, no walk yet
            h2.chat_stream(dict(body))  # walk now matches, via PYQ only
            self.assertEqual(search.call_count, 2)  # retrieved twice

        self.run_patched(manager, [[], [{"qid": "X"}], []], walk_state, go)
        self.assertNotIn("X-Jeeguru-Cache", h2.headers_sent)
        stream = h2.wfile.getvalue().decode()
        self.assertIn("Walk-aware answer.", stream)
        self.assertNotIn("First answer.", stream)
        self.assertEqual(manager.chat.call_count, 2)  # generated twice


if __name__ == "__main__":
    unittest.main()
