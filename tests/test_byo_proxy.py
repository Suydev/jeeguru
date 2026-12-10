"""BYO /models proxy parsing and key-safety checks.

Run: python tests/test_byo_proxy.py
"""
import io
import json
import logging
import os
import socket
import unittest
from unittest import mock

from jeeguru.llm import byo
from jeeguru.llm.base import LLMProviderError

KEYVAL = "sk-browser-fixture-123"

# The fake provider hosts used below (*.test) do not resolve; the URL
# safety check resolves hostnames, so tests give them a public answer.
_PUBLIC_ADDR = (socket.AF_INET, socket.SOCK_STREAM, 6, "",
                ("93.184.216.34", 443))


def _fake_getaddrinfo(host, *args, **kwargs):
    return [_PUBLIC_ADDR]


class BYOBase(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.object(byo.socket, "getaddrinfo",
                                    _fake_getaddrinfo)
        patcher.start()
        self.addCleanup(patcher.stop)


class FakeResp:
    def __init__(self, body, status=200):
        self.status = status
        self._body = json.dumps(body).encode()
        self._pos = 0  # a real response returns b"" once exhausted
        self.asked = 0  # most bytes any single read() was asked for

    def read(self, n=-1):
        if n is None or n < 0:
            self.asked = max(self.asked, len(self._body) - self._pos)
            chunk, self._pos = self._body[self._pos:], len(self._body)
            return chunk
        self.asked = max(self.asked, n)
        chunk, self._pos = (self._body[self._pos:self._pos + n],
                            min(len(self._body), self._pos + n))
        return chunk


class FakeConn:
    def __init__(self, body):
        self.body = body
        self.requests = []
        self._resp = FakeResp(body)
    def request(self, method, path, headers=None):
        self.requests.append((method, path, dict(headers or {})))
    def getresponse(self):
        return self._resp
    def close(self):
        pass


class BYOModelsProxyTests(BYOBase):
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

    def test_oversized_model_list_is_refused_without_buffering_it(self):
        # A /models body past the cap must fail fast: the server never
        # buffers a multi-MB listing from a student-controlled URL.
        big = {"data": [{"id": "x" * 2_000_000}]}
        conn = FakeConn(big)
        with self.assertRaises(LLMProviderError) as ctx:
            byo.fetch_models({
                "baseUrl": "https://gateway.test/v1",
                "apiKey": KEYVAL,
                "format": "openai-chat",
            }, opener=lambda url, timeout: (conn, "/v1/models", {}))
        self.assertIn("larger than", str(ctx.exception))
        self.assertLessEqual(conn.getresponse().asked,
                             byo.MAX_MODELS_BODY_BYTES + 1)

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


class BYOUrlSafetyTests(BYOBase):
    """The server-side fetch behind BYO must never land on the server's
    own network: loopback, private and link-local targets are refused
    before any connection, public providers must use https, and error
    messages never quote the fetched body back."""

    def assert_blocked(self, base_url):
        with self.assertRaises(byo.BYOConfigError):
            byo.fetch_models({"baseUrl": base_url, "apiKey": KEYVAL,
                              "format": "openai-chat"},
                             opener=lambda url, timeout: (_ for _ in ()).throw(
                                 AssertionError("opener must not be called")))

    def test_loopback_literal_blocked(self):
        self.assert_blocked("http://127.0.0.1:11434/v1")

    def test_localhost_blocked(self):
        def loopback_dns(host, *a, **k):
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "",
                     ("127.0.0.1", 443))]
        with mock.patch.object(byo.socket, "getaddrinfo", loopback_dns):
            self.assert_blocked("http://localhost:11434/v1")

    def test_link_local_metadata_blocked(self):
        self.assert_blocked("http://169.254.169.254/latest/meta-data")

    def test_private_range_blocked(self):
        self.assert_blocked("https://192.168.1.10/v1")
        self.assert_blocked("https://10.0.0.5/v1")

    def test_public_http_blocked(self):
        self.assert_blocked("http://93.184.216.34/v1")

    def test_hostname_resolving_private_blocked(self):
        def private_dns(host, *a, **k):
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "",
                     ("172.16.4.9", 443))]
        with mock.patch.object(byo.socket, "getaddrinfo", private_dns):
            self.assert_blocked("https://sneaky.test/v1")

    def test_error_body_is_not_quoted_back(self):
        class ErrResp:
            status = 500
            _sent = False
            def read(self, n=-1):
                if ErrResp._sent:
                    return b""
                ErrResp._sent = True
                return b"SECRET-MARKER-BODY"
        class ErrConn:
            def request(self, method, path, headers=None):
                pass
            def getresponse(self):
                return ErrResp()
            def close(self):
                pass
        with self.assertRaises(LLMProviderError) as ctx:
            byo.fetch_models({"baseUrl": "https://gateway.test/v1",
                              "apiKey": KEYVAL, "format": "openai-chat"},
                             opener=lambda url, timeout: (ErrConn(), "/v1/models", {}))
        self.assertNotIn("SECRET-MARKER-BODY", str(ctx.exception))
        self.assertNotIn(KEYVAL, str(ctx.exception))

    def test_private_opt_in_allows_local_provider(self):
        # A single-owner local install may point BYO at its own machine
        # (Ollama): the opt-in is explicit and off by default.
        with mock.patch.dict(os.environ, {"JEEGURU_BYO_ALLOW_PRIVATE": "1"}):
            cfg = byo.parse({"baseUrl": "http://127.0.0.1:11434/v1",
                             "apiKey": KEYVAL, "format": "openai-chat",
                             "model": "llama3"})
        self.assertEqual(cfg["base_url"], "http://127.0.0.1:11434/v1")


if __name__ == "__main__":
    unittest.main()
