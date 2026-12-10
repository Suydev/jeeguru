"""Effort levels reach the model call (composer effort chip).

Shared lane (OpenRouter) gets reasoning.effort, other OpenAI-style
providers reasoning_effort, Responses reasoning.effort, Anthropic a
thinking budget. Auto/absent sends nothing. The manager and BYO
manager must pass llm_effort through (the dropped-key trap).

Run: python tests/test_effort.py
"""
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jeeguru.llm import byo  # noqa: E402
from jeeguru.llm.base import LLMProviderError  # noqa: E402
from jeeguru.llm.manager import LLMManager  # noqa: E402
from jeeguru.llm.providers import anthropic, openai_compat, openai_responses  # noqa: E402
from jeeguru.webapp import _apply_effort  # noqa: E402

MSGS = [{"role": "user", "content": "hi"}]


def compat_payload(base_url, effort):
    prov = openai_compat.OpenAICompatibleProvider({
        "base_url": base_url, "model": "m", "key": "k",
        "llm_effort": effort, "llm_retries": 0,
    })
    seen = {}

    def fake_post(url, headers, payload, *a):
        seen.update(payload)
        raise LLMProviderError("stop after capture")

    with mock.patch.object(openai_compat, "_post_streaming", fake_post):
        try:
            list(prov.stream_chat(MSGS, 0.2, 100))
        except LLMProviderError:
            pass
    return seen


class EffortTest(unittest.TestCase):
    def test_openrouter_reasoning_effort(self):
        p = compat_payload("https://openrouter.ai/api/v1", "high")
        self.assertEqual(p["reasoning"], {"effort": "high"})
        self.assertNotIn("reasoning_effort", p)

    def test_openai_style_reasoning_effort(self):
        p = compat_payload("https://api.example.com/v1", "low")
        self.assertEqual(p["reasoning_effort"], "low")

    def test_auto_sends_nothing(self):
        for effort in (None, "auto", "bogus"):
            p = compat_payload("https://openrouter.ai/api/v1", effort)
            self.assertNotIn("reasoning", p)
            self.assertNotIn("reasoning_effort", p)

    def test_responses_reasoning_effort(self):
        prov = openai_responses.OpenAIResponsesProvider({
            "base_url": "https://api.openai.com/v1", "model": "m",
            "key": "k", "llm_effort": "medium",
        })
        body = prov.payload(MSGS, 0.2, 100, True)
        self.assertEqual(body["reasoning"], {"effort": "medium"})

    def test_anthropic_thinking_budget(self):
        prov = anthropic.AnthropicProvider({
            "base_url": "https://api.anthropic.com", "model": "m",
            "key": "k", "llm_effort": "low",
        })
        seen = {}

        class Conn:
            def request(self, method, path, body=None, headers=None):
                seen.update(json.loads(body))

            def getresponse(self):
                raise LLMProviderError("stop after capture")

        with mock.patch.object(prov, "_connect", lambda parsed, t: Conn()):
            try:
                list(prov.stream_chat(MSGS, 0.2, 100))
            except Exception:
                pass
        self.assertEqual(seen["thinking"],
                         {"type": "enabled", "budget_tokens": 2048})
        self.assertEqual(seen["temperature"], 1)
        self.assertGreater(seen["max_tokens"], 2048)

    def test_manager_passthrough(self):
        m = LLMManager.from_config({
            "llm_provider": "openai",
            "llm_base_url": "https://openrouter.ai/api/v1",
            "llm_model": "meta/muse-ember-1.1:free",
            "llm_api_key": "x", "llm_effort": "high",
        })
        self.assertEqual(m.providers[0].cfg["llm_effort"], "high")
        m2 = byo.manager(
            {"base_url": "https://api.anthropic.com", "model": "m",
             "api_key": "k", "format": "anthropic"},
            {"llm_effort": "low"})
        self.assertEqual(m2.providers[0].cfg["llm_effort"], "low")

    def test_apply_effort(self):
        self.assertEqual(_apply_effort({}, {"effort": "medium"}),
                         {"llm_effort": "medium"})
        self.assertEqual(_apply_effort({}, {"effort": "auto"}), {})
        self.assertEqual(_apply_effort({}, {"effort": "bogus"}), {})
        self.assertEqual(_apply_effort({}, {}), {})


if __name__ == "__main__":
    unittest.main(verbosity=2)
