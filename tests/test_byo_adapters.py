"""Recorded wire-shape fixtures for all three BYO provider formats.

Run: python tests/test_byo_adapters.py
"""
import json
import unittest
from unittest.mock import patch

from jeeguru.llm.providers.anthropic import AnthropicProvider
from jeeguru.llm.providers.openai_compat import OpenAICompatibleProvider
from jeeguru.llm.providers.openai_responses import OpenAIResponsesProvider

MESSAGES = [
    {"role": "system", "content": "You are the teacher."},
    {"role": "user", "content": "Say hello."},
    {"role": "assistant", "content": "Earlier."},
]
EXPECTED = ["Hello ", "world"]


class FakeResponse:
    def __init__(self, lines, status=200, body=b""):
        self.lines = [x.encode() if isinstance(x, str) else x for x in lines]
        self.status = status
        self.body = body
        self.fp = type("FP", (), {"sock": None, "raw": None})()

    def __iter__(self):
        return iter(self.lines)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def read(self):
        return self.body

    def close(self):
        pass


class FakeConnection:
    def __init__(self, response):
        self.response = response
        self.requests = []
        self.sock = None

    def request(self, method, path, body=None, headers=None):
        self.requests.append((method, path, body, dict(headers or {})))

    def getresponse(self):
        return self.response

    def close(self):
        pass


def body_of(conn):
    return json.loads(conn.requests[0][2])


class BYOAdapterFixtures(unittest.TestCase):
    def test_openai_chat_request_and_stream(self):
        response = FakeResponse([
            'data: {"choices":[{"delta":{"content":"Hello "}}]}\n',
            'data: {"choices":[{"delta":{"content":"world"}}]}\n',
            'data: [DONE]\n',
        ])
        conn = FakeConnection(response)
        captured = {}

        def post(url, headers, payload, *timeouts):
            captured.update(url=url, headers=headers, payload=payload)
            return response, conn

        provider = OpenAICompatibleProvider({
            "base_url": "https://gateway.test/v1", "model": "chat-model",
            "key": "browser-key", "llm_retries": 0,
        })
        with patch("jeeguru.llm.providers.openai_compat._post_streaming", post):
            got = list(provider.stream_chat(MESSAGES, 0.3, 128))

        self.assertEqual(got, EXPECTED)
        self.assertEqual(captured["url"],
                         "https://gateway.test/v1/chat/completions")
        self.assertEqual(captured["headers"]["Authorization"],
                         "Bearer browser-key")
        self.assertEqual(captured["payload"]["messages"], MESSAGES)
        self.assertEqual(captured["payload"]["model"], "chat-model")
        self.assertTrue(captured["payload"]["stream"])

    def test_openai_responses_translation_and_stream(self):
        response = FakeResponse([
            'data: {"type":"response.output_text.delta","delta":"Hello "}\n',
            'data: {"type":"response.output_text.delta","delta":"world"}\n',
            'data: {"type":"response.completed","response":{}}\n',
        ])
        conn = FakeConnection(response)
        provider = OpenAIResponsesProvider({
            "base_url": "https://gateway.test/v1", "model": "response-model",
            "key": "browser-key",
        })
        with patch("jeeguru.llm.providers.openai_responses._open_connection",
                   return_value=(conn, "/v1/responses", {})):
            got = list(provider.stream_chat(MESSAGES, 0.3, 128))

        self.assertEqual(got, EXPECTED)
        method, path, _, headers = conn.requests[0]
        payload = body_of(conn)
        self.assertEqual((method, path), ("POST", "/v1/responses"))
        self.assertEqual(headers["Authorization"], "Bearer browser-key")
        self.assertEqual(payload["instructions"], "You are the teacher.")
        self.assertEqual(payload["input"], [
            {"role": "user", "content": [
                {"type": "input_text", "text": "Say hello."}]},
            {"role": "assistant", "content": [
                {"type": "output_text", "text": "Earlier."}]},
        ])
        self.assertEqual(payload["max_output_tokens"], 128)
        self.assertTrue(payload["stream"])

    def test_anthropic_top_level_system_headers_and_stream(self):
        response = FakeResponse([
            'data: {"type":"message_start","message":{}}\n',
            'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello "}}\n',
            'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"world"}}\n',
            'data: {"type":"message_stop"}\n',
        ])
        conn = FakeConnection(response)
        provider = AnthropicProvider({
            "base_url": "https://gateway.test/v1", "model": "claude-model",
            "key": "browser-key", "byo_paths": True,
        })
        with patch.object(provider, "_connect", return_value=conn):
            got = list(provider.stream_chat(MESSAGES, 0.3, 128))

        self.assertEqual(got, EXPECTED)
        method, path, _, headers = conn.requests[0]
        payload = body_of(conn)
        self.assertEqual((method, path), ("POST", "/v1/messages"))
        self.assertEqual(headers["x-api-key"], "browser-key")
        self.assertEqual(headers["anthropic-version"], "2023-06-01")
        self.assertEqual(payload["system"], "You are the teacher.")
        self.assertEqual(payload["messages"], [
            {"role": "user", "content": "Say hello."},
            {"role": "assistant", "content": "Earlier."},
        ])
        self.assertTrue(payload["stream"])


if __name__ == "__main__":
    unittest.main()
