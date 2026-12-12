"""Rate limits, body caps, origin brake (security audit B, 2026-12-10).

Per-instance token buckets: generous for a student, a wall for a
script. Handler helpers are driven directly — no database, no network.

Run: python tests/test_rate_limits.py
"""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jeeguru import ratelimit, webapp  # noqa: E402


def make_handler(headers=None):
    h = webapp.Handler.__new__(webapp.Handler)
    h.written = []
    h.headers = headers or {}
    h.client_address = ("9.9.9.9", 1234)
    h._json = lambda obj, code=200, headers=None, cache_control=None: \
        h.written.append((code, obj, headers))
    return h


class BucketTests(unittest.TestCase):
    def setUp(self):
        ratelimit.reset()

    def test_burst_then_refill(self):
        for _ in range(3):
            ok, _ = ratelimit.allow("k", 3, 1.0, now=100.0)
            self.assertTrue(ok)
        ok, retry = ratelimit.allow("k", 3, 1.0, now=100.0)
        self.assertFalse(ok)
        self.assertGreaterEqual(retry, 1)
        ok, _ = ratelimit.allow("k", 3, 1.0, now=101.5)
        self.assertTrue(ok)

    def test_keys_are_separate(self):
        ratelimit.allow("a", 1, 0.01, now=0.0)
        self.assertFalse(ratelimit.allow("a", 1, 0.01, now=0.0)[0])
        self.assertTrue(ratelimit.allow("b", 1, 0.01, now=0.0)[0])

    def test_concurrency_cap(self):
        self.assertTrue(ratelimit.acquire("lane:x", 2))
        self.assertTrue(ratelimit.acquire("lane:x", 2))
        self.assertFalse(ratelimit.acquire("lane:x", 2))
        ratelimit.release("lane:x")
        self.assertTrue(ratelimit.acquire("lane:x", 2))


class HandlerBrakeTests(unittest.TestCase):
    def setUp(self):
        ratelimit.reset()

    def test_studio_run_is_session_gated(self):
        self.assertIn("/api/studio/run", webapp._SESSION_POST_ROUTES)

    def test_teacher_limit_is_generous_then_plain_429(self):
        h = make_handler({"Cookie": "jeeguru_session=abc"})
        for _ in range(30):
            self.assertTrue(h._rate_ok("/api/chat"))
        self.assertFalse(h._rate_ok("/api/chat"))
        code, obj, headers = h.written[-1]
        self.assertEqual(code, 429)
        self.assertIn("wait a few seconds", obj["error"])
        self.assertIn("Retry-After", headers)

    def test_students_do_not_share_a_bucket(self):
        a = make_handler({"Cookie": "jeeguru_session=aaa"})
        b = make_handler({"Cookie": "jeeguru_session=bbb"})
        for _ in range(30):
            a._rate_ok("/api/chat")
        self.assertFalse(a._rate_ok("/api/chat"))
        self.assertTrue(b._rate_ok("/api/chat"))

    def test_admin_panel_routes_are_rate_limited_by_ip(self):
        # Every /api/admin-panel/* shape shares one per-IP bucket:
        # rotating sessions must not reset the probing budget.
        h = make_handler({"Cookie": "jeeguru_session=aaa"})
        for _ in range(60):
            self.assertTrue(h._rate_ok("/api/admin-panel/students"))
        other = make_handler({"Cookie": "jeeguru_session=bbb"})
        self.assertFalse(other._rate_ok("/api/admin-panel/chats/c1"))
        code, obj, headers = other.written[-1]
        self.assertEqual(code, 429)
        self.assertIn("Retry-After", headers)

    def test_auth_routes_not_bucket_limited(self):
        # Login/signup/reset keep their database-backed lockouts.
        h = make_handler()
        for _ in range(100):
            self.assertTrue(h._rate_ok("/api/auth/login"))

    def test_body_caps(self):
        h = make_handler()
        self.assertFalse(h._body_too_large("/api/chat", 6_000_000))
        self.assertTrue(h._body_too_large("/api/chat", 7_000_000))
        self.assertEqual(h.written[-1][0], 413)
        self.assertTrue(h._body_too_large("/api/auth/login", 100_000))
        self.assertFalse(h._body_too_large("/api/sync/chats", 10_000_000))
        self.assertTrue(h._body_too_large("/api/tts", 300_000))

    def test_origin_brake(self):
        same = make_handler({"Origin": "https://jeeguru.vercel.app",
                             "Host": "jeeguru.vercel.app"})
        self.assertTrue(same._origin_ok())
        cross = make_handler({"Origin": "https://evil.example",
                              "Host": "jeeguru.vercel.app"})
        self.assertFalse(cross._origin_ok())
        self.assertEqual(cross.written[-1][0], 403)
        none = make_handler({"Host": "jeeguru.vercel.app"})
        self.assertTrue(none._origin_ok())


if __name__ == "__main__":
    unittest.main()
