"""chat_stream in-stream tool loop: TOOL markers never reach the student.

The model may still emit a TOOL marker on its final turn, after the
round budget is spent. That line must be suppressed, not streamed as
answer text — and when the model produces no answer text at all, the
turn must end on the honest fallback line, not on silence.

Run: python -m unittest discover -s tests -p test_chat_tools.py -v
"""
import io
import unittest
from unittest.mock import Mock, patch

from jeeguru import webapp, tracker  # noqa: F401  (tracker imported unmocked)
import jeeguru.llm.manager  # noqa: F401  (import before config.load is patched)

CFG = {"llm_base_url": "http://example.invalid/v1", "top_k": 4}
HITS = [{"file": "notes.pdf", "page": 3, "text": "Evidence on friction."}]
RESULT = {"passages": HITS, "diagrams": [], "method": "rag_fusion_rrf",
          "loops": 1, "query_variants": ["friction"], "trace": [],
          "evidence": {"label": "RELEVANT", "grades": []}}


def _marker(query):
    return f'TOOL search_notes {{"query": "{query}"}}\n'


class ToolLoopTests(unittest.TestCase):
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

    def test_final_turn_marker_is_suppressed_and_fallback_shown(self):
        """Four tool rounds, then a marker-only final turn.

        The final marker must not appear in the stream, the four tool
        calls must still have run, and the honest fallback line must be
        the answer instead of an empty turn.
        """
        manager = Mock()
        manager.chat.side_effect = [
            iter([_marker("friction")]),
            iter([_marker("torque")]),
            iter([_marker("rotation")]),
            iter([_marker("momentum")]),
            iter([_marker("again")]),  # final turn: marker only, no text
        ]
        body = {"question": "What is limiting friction?",
                "mode": "auto", "kind": None, "tools": True}
        h = self.handler()
        search = Mock(return_value=dict(RESULT))
        with patch.object(webapp.config, "load", return_value=CFG), \
             patch.object(webapp.advanced_retrieve, "advanced_search", search), \
             patch.object(webapp, "_related_pyq", return_value=[]), \
             patch("jeeguru.tracker.log_query"), \
             patch("jeeguru.tools.execute",
                   return_value={"ok": True, "passages": []}), \
             patch("jeeguru.llm.manager.llm_manager", return_value=manager):
            h.chat_stream(dict(body))
        stream = h.wfile.getvalue().decode()
        self.assertEqual(stream.count("event: tool\n"), 4)  # all rounds ran
        self.assertNotIn("TOOL search_notes", stream)  # no marker leaked
        self.assertIn("tool results could not be turned into an answer",
                      stream)
        self.assertIn("event: done", stream)
        self.assertEqual(manager.chat.call_count, 5)  # 4 rounds + final turn

    def test_final_turn_text_streams_normally(self):
        """A final turn with real text is unaffected by suppression."""
        manager = Mock()
        manager.chat.side_effect = [
            iter([_marker("friction")]),
            iter(["The answer is friction.\n"]),
        ]
        body = {"question": "What is limiting friction?",
                "mode": "auto", "kind": None, "tools": True}
        h = self.handler()
        search = Mock(return_value=dict(RESULT))
        with patch.object(webapp.config, "load", return_value=CFG), \
             patch.object(webapp.advanced_retrieve, "advanced_search", search), \
             patch.object(webapp, "_related_pyq", return_value=[]), \
             patch("jeeguru.tracker.log_query"), \
             patch("jeeguru.tools.execute",
                   return_value={"ok": True, "passages": []}), \
             patch("jeeguru.llm.manager.llm_manager", return_value=manager):
            h.chat_stream(dict(body))
        stream = h.wfile.getvalue().decode()
        self.assertEqual(stream.count("The answer is friction."), 1)
        self.assertNotIn("could not be turned into an answer", stream)
        self.assertEqual(manager.chat.call_count, 2)  # marker + answer

    def test_plain_text_answer_is_generated_once(self):
        """A marker-free turn IS the answer: no second generation.

        The loop used to need two marker-free turns to stop, so the
        model was called again on the same messages and the same
        answer streamed twice.
        """
        manager = Mock()
        # A real model answers the same way on identical messages.
        manager.chat.side_effect = lambda *a, **k: iter(["Answer text.\n"])
        body = {"question": "What is limiting friction?",
                "mode": "auto", "kind": None, "tools": True}
        h = self.handler()
        search = Mock(return_value=dict(RESULT))
        with patch.object(webapp.config, "load", return_value=CFG), \
             patch.object(webapp.advanced_retrieve, "advanced_search", search), \
             patch.object(webapp, "_related_pyq", return_value=[]), \
             patch("jeeguru.tracker.log_query"), \
             patch("jeeguru.tools.execute",
                   return_value={"ok": True, "passages": []}), \
             patch("jeeguru.llm.manager.llm_manager", return_value=manager):
            h.chat_stream(dict(body))
        stream = h.wfile.getvalue().decode()
        self.assertEqual(manager.chat.call_count, 1)
        self.assertEqual(stream.count("Answer text."), 1)


if __name__ == "__main__":
    unittest.main()
