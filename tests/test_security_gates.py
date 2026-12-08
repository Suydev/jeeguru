"""Session gates + security headers (2026-12-08 audit fixes).

The teacher-lane and server-state routes must require a live session on
a cloud-configured (hosted) server, and stand down on a local install
(no account system exists there). These tests drive Handler's gate
helpers with the cloud modules stubbed — no database needed.

Run: python tests/test_security_gates.py
"""
import sys
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import auth as cloud_auth  # noqa: E402
import cloud_store  # noqa: E402
from jeerag import webapp  # noqa: E402


@contextmanager
def _fake_connect():
    yield object()


def make_handler():
    h = webapp.Handler.__new__(webapp.Handler)
    h.written = []
    h._json = lambda obj, code=200, headers=None, cache_control=None: \
        h.written.append((code, obj))
    h._cloud_request = lambda body=None: cloud_auth.Request({}, {}, "1.2.3.4")
    return h


class GateTests(unittest.TestCase):
    def gate(self, configured, account):
        h = make_handler()
        with mock.patch.object(cloud_store, "configured",
                               lambda: configured), \
             mock.patch.object(cloud_store, "connect", _fake_connect), \
             mock.patch.object(cloud_auth, "current_account",
                               lambda con, cookies: account):
            return h, h._session_gate(), h._has_session()

    def test_local_install_stands_down(self):
        h, gate, has = self.gate(False, None)
        self.assertTrue(gate)
        self.assertTrue(has)
        self.assertEqual(h.written, [])

    def test_hosted_without_session_is_401(self):
        h, gate, has = self.gate(True, None)
        self.assertFalse(gate)
        self.assertFalse(has)
        self.assertEqual([c for c, _ in h.written], [401])

    def test_hosted_with_session_passes(self):
        h, gate, has = self.gate(True, {"id": "acc_1", "name": "A"})
        self.assertTrue(gate)
        self.assertTrue(has)
        self.assertEqual(h.written, [])


class HeaderTests(unittest.TestCase):
    def test_security_header_set(self):
        names = {k for k, _ in webapp.SECURITY_HEADERS}
        self.assertIn("X-Content-Type-Options", names)
        self.assertIn("X-Frame-Options", names)
        self.assertIn("Referrer-Policy", names)
        csp = dict(webapp.SECURITY_HEADERS)["Content-Security-Policy"]
        self.assertIn("frame-ancestors 'none'", csp)
        self.assertIn("default-src 'self'", csp)

    def test_teacher_routes_are_gated(self):
        for route in ("/api/chat", "/api/answer", "/api/tts",
                      "/api/solution-walk", "/api/pyq/concept-card",
                      "/api/models", "/api/contextualize_index",
                      "/api/explain-page", "/api/pyq/concept-card/promote"):
            self.assertIn(route, webapp._SESSION_POST_ROUTES)

    def test_hosted_config_forbidden_keys(self):
        for key in ("llm_api_key", "llm_keys", "llm_base_url",
                    "llm_system_prompt"):
            self.assertIn(key, webapp._HOSTED_CONFIG_FORBIDDEN)

    def test_config_post_response_scrubs_secrets(self):
        # The POST /api/config response previously echoed the saved
        # config verbatim — lane key included. It must pop the secret
        # values and report presence only, like GET does.
        import inspect
        src = inspect.getsource(webapp.Handler.do_POST)
        self.assertIn('resp.pop("llm_api_key"', src)
        self.assertIn('resp.pop("llm_keys"', src)
        self.assertIn('resp.pop("concept_cards_github_token"', src)


if __name__ == "__main__":
    unittest.main()
