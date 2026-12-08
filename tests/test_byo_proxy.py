"""BYO /models proxy parsing and key-safety checks.

Run: python tests/test_byo_proxy.py
"""
import io
import json
import logging
import unittest

from jeerag.llm import byo

KEYVAL = "sk-browser-fixture-123"


class FakeResp:
    def __init__(self, body, status=200):
        self.status = status
        self._body = json.dumps(body).encode()
    def read(self):
        return self._body


class FakeConn:
    def __init__(self, body):
        self.body = body
        self.requests = []
    def request(self, method, path, headers=None):
        self.requests.append((method, path, dict(headers or {})))
    def getresponse(self):
        return FakeResp(self.body)
    def close(self):
        pass


class BYOModelsProxyTests(unittest.TestCase):
    def capture_logs(self):
        stream = io.StringIO()
        handler = logging.StreamHandler(stream)
        root = logging.getLogger()
        old = list(root.handlers)
        root.handlers[:] = [handler]
        root.setLevel(logging.DEBUG)
        return root, old, stream

    def test_openai_style_models_and_key_absent_from_logs(self):
        conn = FakeConn({"data": [{"id": "gpt-a"}, {"id": "gpt-b"}]})
        root, old, stream = self.capture_logs()
        try:
            models = byo.fetch_models({
                "baseUrl": "https://gateway.test/v1",
                "apiKey": KEYVAL,
                "format": "openai-chat",
            }, opener=lambda url, timeout: (conn, "/v1/models", {}))
        finally:
            root.handlers[:] = old
        self.assertEqual(models, ["gpt-a", "gpt-b"])
        self.assertEqual(conn.requests[0][0:2], ("GET", "/v1/models"))
        self.assertEqual(conn.requests[0][2]["Authorization"], f"Bearer {KEYVAL}")
        self.assertNotIn(KEYVAL, stream.getvalue())

    def test_models_fetch_uses_a_patient_timeout(self):
        # A cold or slow provider must not fail Fetch models: the opener
        # must be given at least 30s (a 10s budget timed out against a
        # real cold-starting gateway).
        seen = {}
        conn = FakeConn({"data": [{"id": "gpt-a"}]})

        def opener(url, timeout):
            seen["timeout"] = timeout
            return conn, "/v1/models", {}

        models = byo.fetch_models({
            "baseUrl": "https://gateway.test/v1",
            "apiKey": KEYVAL,
            "format": "openai-chat",
        }, opener=opener)
        self.assertEqual(models, ["gpt-a"])
        self.assertGreaterEqual(seen["timeout"], 30)

    def test_anthropic_style_models_and_key_absent_from_logs(self):
        conn = FakeConn({
            "data": [
                {"type": "model", "id": "claude-a", "display_name": "Claude A"},
                {"type": "model", "id": "claude-b", "display_name": "Claude B"},
            ],
            "has_more": False,
        })
        root, old, stream = self.capture_logs()
        try:
            models = byo.fetch_models({
                "baseUrl": "https://api.anthropic.test/v1",
                "apiKey": KEYVAL,
                "format": "anthropic",
            }, opener=lambda url, timeout: (conn, "/v1/models", {}))
        finally:
            root.handlers[:] = old
        self.assertEqual(models, ["claude-a", "claude-b"])
        headers = conn.requests[0][2]
        self.assertEqual(headers["x-api-key"], KEYVAL)
        self.assertEqual(headers["anthropic-version"], "2023-06-01")
        self.assertNotIn(KEYVAL, stream.getvalue())


if __name__ == "__main__":
    unittest.main()
