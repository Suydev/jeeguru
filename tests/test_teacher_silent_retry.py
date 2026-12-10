"""Teacher first-try fail fix (2026-12-10 live: empty reasoning turn
~31 s, student saw failure, manual Retry worked). The provider must
retry silently when nothing was yielded, and never return an empty
answer as success.

    python tests/test_teacher_silent_retry.py
"""
import json
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

EMPTY_SSE = b"data: [DONE]\n\n"
ERROR_SSE = b'data: {"error": {"message": "lane busy"}}\n\n'
GOOD_SSE = (b'data: {"choices": [{"delta": {"content": "Friction '
            b'provides the torque."}}]}\n\ndata: [DONE]\n\n')


class _Stub(BaseHTTPRequestHandler):
    plan = []
    calls = 0

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        _Stub.calls += 1
        payload = _Stub.plan[min(_Stub.calls - 1, len(_Stub.plan) - 1)]
        if json.loads(body).get("stream") is False:
            data = json.dumps({"choices": [{"message": {"content": ""}}]}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *a):
        pass


class SilentRetryTests(unittest.TestCase):
    def setUp(self):
        _Stub.calls = 0
        self.server = HTTPServer(("127.0.0.1", 0), _Stub)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        from jeeguru.llm.providers.openai_compat import OpenAICompatibleProvider
        self.provider = OpenAICompatibleProvider({
            "base_url": f"http://127.0.0.1:{self.server.server_port}/v1",
            "model": "m", "key": "k", "llm_retries": 3})

    def tearDown(self):
        self.server.shutdown()

    def test_empty_turns_retry_silently_then_answer(self):
        _Stub.plan = [EMPTY_SSE, EMPTY_SSE, GOOD_SSE]
        out = "".join(self.provider.stream_chat(
            [{"role": "user", "content": "q"}], 0.2, 100))
        self.assertIn("Friction", out)
        self.assertEqual(_Stub.calls, 3)

    def test_sse_error_retries_silently(self):
        _Stub.plan = [ERROR_SSE, GOOD_SSE]
        out = "".join(self.provider.stream_chat(
            [{"role": "user", "content": "q"}], 0.2, 100))
        self.assertIn("Friction", out)
        self.assertEqual(_Stub.calls, 2)

    def test_all_empty_raises_never_empty_success(self):
        from jeeguru.llm.base import LLMProviderError
        _Stub.plan = [EMPTY_SSE]
        with self.assertRaises(LLMProviderError):
            "".join(self.provider.stream_chat(
                [{"role": "user", "content": "q"}], 0.2, 100))

    def test_walk_single_attempt_budget_unchanged(self):
        from jeeguru.llm.base import LLMProviderError
        from jeeguru.llm.providers.openai_compat import OpenAICompatibleProvider
        walk = OpenAICompatibleProvider({
            "base_url": f"http://127.0.0.1:{self.server.server_port}/v1",
            "model": "m", "key": "k", "llm_retries": 0,
            "llm_no_complete_fallback": True})
        _Stub.plan = [EMPTY_SSE, GOOD_SSE]
        with self.assertRaises(LLMProviderError):
            "".join(walk.stream_chat(
                [{"role": "user", "content": "q"}], 0.2, 100))
        self.assertEqual(_Stub.calls, 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
