"""Provider response reads are capped (jeeguru.llm.base.read_capped).

A completion is bounded by the model's own max_tokens and a /models
listing is a few KB of ids, so a body past the caps can only come from
a broken or hostile endpoint — and a BYO base URL is student-controlled.
Every non-streaming provider read goes through read_capped(); these
tests pin that a huge body fails fast instead of being buffered, that
a short-reading response still parses, and that normal bodies pass
through untouched.

Run: python tests/test_provider_read_caps.py
"""
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jeeguru.llm.base import (  # noqa: E402
    LLMProviderError, MAX_COMPLETION_BODY_BYTES, MAX_ERROR_BODY_BYTES,
    read_capped)
from jeeguru.llm.providers import anthropic, openai_compat, openai_responses  # noqa: E402

BIG = "x" * 5_000_000


class CountingResp:
    """A response body that records how much any read() was asked for."""

    def __init__(self, body: bytes, status=200):
        self._body = body
        self._pos = 0  # a real response returns b"" once exhausted
        self.status = status
        self.asked_unbounded = False
        self.max_asked = 0
        # _set_read_timeout walks resp.fp.raw._sock; a real response has it.
        self.fp = type("FP", (), {"raw": type("Raw", (), {"_sock": None})()})()

    def read(self, n=-1):
        if n is None or n < 0:
            self.asked_unbounded = True
            chunk, self._pos = self._body[self._pos:], len(self._body)
            return chunk
        self.max_asked = max(self.max_asked, n)
        chunk, self._pos = (self._body[self._pos:self._pos + n],
                            min(len(self._body), self._pos + n))
        return chunk


class FakeConn:
    def __init__(self, resp):
        self._resp = resp

    def request(self, method, path, body=None, headers=None):
        pass

    def getresponse(self):
        return self._resp

    def close(self):
        pass


class ReadCappedTests(unittest.TestCase):
    def test_short_reads_are_looped_until_done(self):
        class Dribbler:
            def __init__(self, body):
                self._body = body
            def read(self, n=-1):
                # Never more than 10 bytes per call, like a chunked body.
                chunk, self._body = self._body[:10], self._body[10:]
                return chunk
        self.assertEqual(read_capped(Dribbler(b"hello world"), 100),
                         b"hello world")

    def test_exactly_at_the_cap_passes(self):
        self.assertEqual(len(read_capped(CountingResp(b"y" * 100), 100)), 100)

    def test_one_byte_over_the_cap_raises(self):
        with self.assertRaises(LLMProviderError):
            read_capped(CountingResp(b"y" * 101), 100)


class PostCompleteTests(unittest.TestCase):
    def _drive(self, body: bytes):
        resp = CountingResp(body)
        with mock.patch.object(
                openai_compat, "_open_connection",
                return_value=(FakeConn(resp), "/v1/chat", {})):
            try:
                return ("ok", openai_compat._post_complete(
                    "https://gateway.test/v1/chat/completions", {}, {}, 5, 5), resp)
            except LLMProviderError as e:
                return ("err", str(e), resp)

    def test_huge_completion_body_is_refused_without_buffering_it(self):
        comp = json.dumps({"choices": [{"message": {"content": BIG}}]}).encode()
        kind, out, resp = self._drive(comp)
        self.assertEqual(kind, "err")
        self.assertIn("larger than", out)
        self.assertFalse(resp.asked_unbounded)
        self.assertLessEqual(resp.max_asked, MAX_COMPLETION_BODY_BYTES + 1)

    def test_normal_completion_body_still_passes(self):
        comp = json.dumps({"choices": [{"message": {"content": "hi"}}]}).encode()
        kind, out, _ = self._drive(comp)
        self.assertEqual(kind, "ok")
        self.assertEqual(out[0], 200)
        self.assertIn("hi", out[1])


class AnthropicPostTests(unittest.TestCase):
    def _drive(self, body: bytes):
        resp = CountingResp(body)
        prov = anthropic.AnthropicProvider({
            "base_url": "https://gateway.test/v1", "model": "m1",
            "key": "k", "max_tokens": 8})
        with mock.patch.object(anthropic.AnthropicProvider, "_connect",
                               return_value=FakeConn(resp)):
            try:
                return ("ok", prov._post({"model": "m1", "max_tokens": 8,
                                          "messages": []}), resp)
            except LLMProviderError as e:
                return ("err", str(e), resp)

    def test_huge_body_is_refused_without_buffering_it(self):
        kind, out, resp = self._drive(
            json.dumps({"content": [{"text": BIG}]}).encode())
        self.assertEqual(kind, "err")
        self.assertIn("larger than", out)
        self.assertFalse(resp.asked_unbounded)
        self.assertLessEqual(resp.max_asked, MAX_COMPLETION_BODY_BYTES + 1)

    def test_normal_body_still_passes(self):
        kind, out, _ = self._drive(
            json.dumps({"content": [{"text": "OK"}]}).encode())
        self.assertEqual(kind, "ok")
        self.assertEqual(out[0], 200)


class ResponsesErrorDetailTests(unittest.TestCase):
    def test_huge_error_body_is_refused_without_buffering_it(self):
        resp = CountingResp(b"E" * 5_000_000, status=500)
        prov = openai_responses.OpenAIResponsesProvider({
            "base_url": "https://gateway.test/v1", "model": "m1", "key": "k"})
        with mock.patch.object(
                openai_responses, "_open_connection",
                return_value=(FakeConn(resp), "/v1/responses", {})):
            with self.assertRaises(LLMProviderError) as ctx:
                list(prov.stream_chat([{"role": "user", "content": "hi"}]))
        self.assertIn("larger than", str(ctx.exception))
        self.assertFalse(resp.asked_unbounded)
        self.assertLessEqual(resp.max_asked, MAX_ERROR_BODY_BYTES + 1)


if __name__ == "__main__":
    unittest.main()
