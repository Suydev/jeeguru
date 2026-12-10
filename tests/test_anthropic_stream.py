"""Anthropic BYO provider: stream errors + stream lifetime (R10 fix round).

Bug 2 — provider HTTP errors were swallowed: stream_chat never checked
resp.status, and its non-streaming fallback was dead code (a `return`
inside the `with resp:` block exits the generator before the fallback
can run). A 401/404/429 therefore produced zero deltas and no raise,
so the student got "no provider produced output" instead of the real
error. The sibling providers surface the truth; Anthropic must too.

Bug 3 — the first-event timeout was enforced as a TOTAL stream
deadline: first_event_time was set on the first `data:` line and never
updated, so any line arriving more than first_event_timeout after the
first event raised "no SSE data event within Ns (upstream accepted but
streamed nothing)" while events were flowing. A BYO Anthropic walk
that streams past 20 s died mid-walk with a lie. The fix follows the
sibling pattern: socket timeout min(read, first_event) before the
first event, read_timeout after it, no wall-clock check.

Run: python tests/test_anthropic_stream.py
"""
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jeeguru.llm.base import LLMProviderError  # noqa: E402
from jeeguru.llm.providers import anthropic  # noqa: E402


class FakeSSEResp:
    """An SSE response: iterable lines, a status, a read() body, fp.sock."""

    def __init__(self, lines, status=200, body=b"", tick=None):
        self._lines = [l if isinstance(l, bytes) else l.encode()
                       for l in lines]
        self.status = status
        self._body = body
        self._pos = 0
        self._tick = tick  # called before every line after the first
        self.fp = type("FP", (), {
            "sock": None,
            "raw": type("Raw", (), {"_sock": None})(),
        })()

    def __iter__(self):
        for i, line in enumerate(self._lines):
            if i and self._tick is not None:
                self._tick()
            yield line

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self, n=-1):
        if n is None or n < 0:
            chunk, self._pos = self._body[self._pos:], len(self._body)
            return chunk
        chunk = self._body[self._pos:self._pos + n]
        self._pos = min(len(self._body), self._pos + n)
        return chunk


class FakeConn:
    def __init__(self, resp):
        self._resp = resp
        self.sock = None

    def request(self, method, path, body=None, headers=None):
        pass

    def getresponse(self):
        return self._resp

    def close(self):
        pass


def _delta(text):
    return "data: " + json.dumps({
        "type": "content_block_delta",
        "delta": {"type": "text_delta", "text": text}})


def _provider(**over):
    cfg = {"base_url": "https://api.anthropic.com", "model": "m1",
           "key": "k", "max_tokens": 64}
    cfg.update(over)
    return anthropic.AnthropicProvider(cfg)


class FakeClock:
    """time module stand-in: time() returns a controllable clock."""

    def __init__(self):
        self.now = 1000.0

    def time(self):
        return self.now


class AnthropicStreamErrorTests(unittest.TestCase):
    def test_401_raises_honest_http_error(self):
        body = json.dumps({"type": "error", "error": {
            "type": "authentication_error",
            "message": "invalid x-api-key"}}).encode()
        resp = FakeSSEResp([body], status=401, body=body)
        prov = _provider()
        with mock.patch.object(anthropic.AnthropicProvider, "_connect",
                               return_value=FakeConn(resp)):
            with self.assertRaises(LLMProviderError) as ctx:
                list(prov.stream_chat([{"role": "user", "content": "hi"}]))
        self.assertEqual(ctx.exception.status, 401)
        self.assertIn("401", str(ctx.exception))
        self.assertIn("invalid x-api-key", str(ctx.exception))

    def test_429_raises_honest_http_error(self):
        body = b'{"type": "error", "error": {"message": "slow down"}}'
        resp = FakeSSEResp([body], status=429, body=body)
        prov = _provider()
        with mock.patch.object(anthropic.AnthropicProvider, "_connect",
                               return_value=FakeConn(resp)):
            with self.assertRaises(LLMProviderError) as ctx:
                list(prov.stream_chat([{"role": "user", "content": "hi"}]))
        self.assertEqual(ctx.exception.status, 429)

    def test_empty_200_stream_falls_back_to_non_streaming(self):
        # Upstream accepted but streamed nothing: one non-streaming
        # retry with the same key, then the text — the fallback the
        # dead `return` used to make unreachable.
        complete = json.dumps(
            {"content": [{"type": "text", "text": "fallback answer"}]}).encode()
        resp = FakeSSEResp([], status=200, body=complete)
        prov = _provider()
        with mock.patch.object(anthropic.AnthropicProvider, "_connect",
                               return_value=FakeConn(resp)):
            out = list(prov.stream_chat([{"role": "user", "content": "hi"}]))
        self.assertEqual("".join(out), "fallback answer")


class AnthropicStreamLifetimeTests(unittest.TestCase):
    def _drive(self, lines, first_event_timeout=20, step=25.0):
        clock = FakeClock()

        def tick():
            clock.now += step

        resp = FakeSSEResp(lines, status=200, tick=tick)
        prov = _provider(first_event_timeout=first_event_timeout)
        with mock.patch.object(anthropic.AnthropicProvider, "_connect",
                               return_value=FakeConn(resp)), \
             mock.patch.object(anthropic, "time", clock):
            return list(prov.stream_chat(
                [{"role": "user", "content": "hi"}]))

    def test_events_spaced_past_first_event_timeout_still_arrive(self):
        # A stream whose events are 25 s apart with a 20 s first-event
        # timeout: the old code killed it after the second event with
        # "streamed nothing" while events were flowing.
        out = self._drive([_delta("one"), _delta(" two")])
        self.assertEqual("".join(out), "one two")

    def test_fast_stream_still_arrives(self):
        out = self._drive([_delta("one"), _delta(" two")],
                          first_event_timeout=20, step=1.0)
        self.assertEqual("".join(out), "one two")


if __name__ == "__main__":
    unittest.main()
