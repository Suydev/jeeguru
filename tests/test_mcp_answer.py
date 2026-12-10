"""MCP rag_answer: answer must be built from the evidence returned to the agent.

No endpoint, index, or PDF dependencies:

    python -m unittest discover -s tests -p test_mcp_answer.py -v
"""
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from jeeguru import mcp_server

CFG = {"llm_base_url": "http://example.invalid/v1", "llm_model": "test"}
HITS = [{"file": "selected.pdf", "page": 3, "topic": "Friction",
         "text": "Selected evidence on limiting friction."}]
RESULT = {"passages": HITS, "diagrams": [], "method": "deep_fusion_rerank",
          "loops": 2, "query_variants": ["friction"], "trace": [{"loop": 1}],
          "evidence": {"label": "RELEVANT", "grades": []}}


class McpRagAnswerTests(unittest.TestCase):
    def test_answer_uses_returned_passages_without_second_search(self):
        manager = Mock()
        manager.chat.return_value = iter(["Grounded answer (selected.pdf, p.3)."])
        with patch.object(mcp_server.retrieve.config, "load", return_value=CFG), \
             patch.object(mcp_server.advanced_retrieve, "advanced_search",
                          return_value=dict(RESULT)) as search, \
             patch.object(mcp_server.advanced_retrieve, "build_advanced_context",
                          side_effect=AssertionError("second retrieval")) as extra, \
             patch("jeeguru.llm.manager.llm_manager", return_value=manager):
            out = mcp_server.t_rag_answer("friction", k=4)
        search.assert_called_once()
        extra.assert_not_called()
        self.assertEqual(out["passages"], HITS)
        self.assertEqual(out["evidence"], RESULT["evidence"])
        self.assertEqual(out["loops"], 2)
        prompt = manager.chat.call_args.args[0][-1]["content"]
        self.assertIn("Selected evidence on limiting friction.", prompt)
        self.assertIn("selected.pdf", prompt)

    def test_answer_degrades_to_passages_when_generation_fails(self):
        manager = Mock()
        manager.chat.side_effect = RuntimeError("no provider produced output")
        with patch.object(mcp_server.retrieve.config, "load", return_value=CFG), \
             patch.object(mcp_server.advanced_retrieve, "advanced_search",
                          return_value=dict(RESULT)), \
             patch("jeeguru.llm.manager.llm_manager", return_value=manager):
            out = mcp_server.t_rag_answer("friction", k=4)
        self.assertEqual(out["passages"], HITS)
        self.assertIsNone(out["answer"])
        self.assertTrue(out["generation_failed"])
        self.assertIn("answer generation unavailable", out["note"])
        self.assertNotIn("error", out)

    def test_offline_answer_has_no_llm_note_and_evidence(self):
        with patch.object(mcp_server.retrieve.config, "load", return_value={}), \
             patch.object(mcp_server.advanced_retrieve, "advanced_search",
                          return_value=dict(RESULT)):
            out = mcp_server.t_rag_answer("friction")
        self.assertIsNone(out["answer"])
        self.assertIn("no LLM", out["note"])
        self.assertEqual(out["passages"], HITS)

    def test_provider_subpackage_is_packaged(self):
        root = Path(__file__).resolve().parent.parent
        pyproject = (root / "pyproject.toml").read_text()
        self.assertIn("jeeguru.llm.providers", pyproject)
        # The provider registry must import from a source checkout too.
        from jeeguru.llm.providers import list_providers
        self.assertIn("openai", list_providers())


if __name__ == "__main__":
    unittest.main()
