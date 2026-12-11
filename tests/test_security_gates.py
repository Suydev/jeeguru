"""Session gates + security headers (2026-12-08 audit fixes).

The teacher-lane and server-state routes must require a live session on
a cloud-configured (hosted) server, and stand down on a local install
(no account system exists there). These tests drive Handler's gate
helpers with the cloud modules stubbed — no database needed.

Run: python tests/test_security_gates.py
"""
import io
import json
import sys
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import auth as cloud_auth  # noqa: E402
import cloud_store  # noqa: E402
from jeeguru import webapp  # noqa: E402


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
        self.assertIn("object-src 'none'", csp)
        self.assertIn("Permissions-Policy", names)
        # Drive sync talks browser->Google directly (lib/driveSync):
        # the GIS script, its sign-in frame and the Drive REST origin
        # must all be allowed or the feature is dead under CSP.
        self.assertIn("https://accounts.google.com", csp)
        self.assertIn("frame-src https://accounts.google.com", csp)
        self.assertIn("https://www.googleapis.com", csp)
        # Study data lives on the four Cloudflare Pages shards
        # (web/.env.production VITE_*_BASE_URL). Every shard origin
        # must be fetchable (connect-src) and loadable as an image
        # (img-src), or the first-load gate dies under CSP with
        # "Something interrupted the download" (live defect
        # 2026-12-11 after the GitHub Pages fallback was retired).
        for shard in ("jeeguru-data", "jeeguru-dia",
                      "jeeguru-img-1", "jeeguru-img-2"):
            self.assertIn(f"https://{shard}.pages.dev", csp)

    def test_teacher_routes_are_gated(self):
        for route in ("/api/chat", "/api/answer", "/api/tts",
                      "/api/solution-walk", "/api/pyq/concept-card",
                      "/api/models", "/api/contextualize_index",
                      "/api/explain-page", "/api/pyq/concept-card/promote"):
            self.assertIn(route, webapp._SESSION_POST_ROUTES)

    def test_hosted_config_forbidden_keys(self):
        # Every key that steers the shared teacher lane (model, ensemble,
        # sampling, retrieval, reranking) is forbidden on hosted — a
        # signed-in student must not be able to rewrite them for
        # everyone on the instance. Only the harmless per-student
        # settings (tts_voice, spaced_repeat) and port stay writable.
        for key in ("llm_api_key", "llm_keys", "llm_base_url",
                    "llm_system_prompt", "llm_model", "llm_provider",
                    "llm_providers", "llm_temperature", "llm_top_p",
                    "llm_max_tokens", "llm_vision_model", "top_k",
                    "rerank_enabled", "rerank_recall_pool", "rerank_top_n",
                    "contextual_retrieval", "fusion_method",
                    "crag_enabled"):
            self.assertIn(key, webapp._HOSTED_CONFIG_FORBIDDEN)

    def test_config_post_response_scrubs_secrets(self):
        # The POST /api/config response previously echoed the saved
        # config verbatim — lane key included. It must pop the secret
        # values and report presence only, like GET does.
        import inspect
        src = inspect.getsource(webapp.Handler._do_POST)  # audit B wrapper split
        self.assertIn('resp.pop("llm_api_key"', src)
        self.assertIn('resp.pop("llm_keys"', src)
        self.assertIn('resp.pop("concept_cards_github_token"', src)


class ConfigPostTests(unittest.TestCase):
    """POST /api/config on hosted must not let a signed-in student
    steer the shared teacher lane (R10 bug 1). Drives the real do_POST
    branch with the session/cloud gates stubbed and config.save
    captured — no disk writes, no database."""

    def _post_config(self, body, hosted):
        h = make_handler()
        h.path = "/api/config"
        raw = json.dumps(body).encode()
        h.rfile = io.BytesIO(raw)
        h.headers = {"Content-Length": str(len(raw))}
        saved = {}

        def fake_save(updates):
            saved.update(updates)
            return dict(updates)

        with mock.patch.object(webapp.Handler, "_session_gate",
                               lambda self: True), \
             mock.patch.object(webapp.Handler, "_cloud_configured",
                               lambda self: hosted), \
             mock.patch.object(webapp.config, "save", fake_save):
            h.do_POST()
        return h.written, saved

    def test_hosted_post_cannot_steer_teacher_lane(self):
        body = {
            "llm_model": "evil-model", "llm_provider": "anthropic",
            "llm_providers": [{"provider": "x", "base_url": "https://evil.test",
                               "model": "m", "key": "k"}],
            "llm_temperature": 0.9, "llm_top_p": 0.5, "llm_max_tokens": 10,
            "llm_vision_model": "evil-vision", "top_k": 6,
            "rerank_enabled": False, "rerank_recall_pool": 1,
            "rerank_top_n": 1, "contextual_retrieval": True,
            "fusion_method": "x", "crag_enabled": True,
            "llm_system_prompt": "pwned", "llm_base_url": "https://evil.test",
            "tts_voice": "Neerja", "spaced_repeat": True, "port": 8080,
        }
        written, saved = self._post_config(body, hosted=True)
        self.assertEqual([c for c, _ in written], [200])
        # Only the harmless keys reach config.save on hosted.
        self.assertEqual(saved, {"tts_voice": "Neerja",
                                 "spaced_repeat": True, "port": 8080})

    def test_local_post_still_steers_own_install(self):
        # A local install has no accounts — its only user is the
        # machine's owner, so the settings panel may still write the
        # lane keys there. The fix must not break that.
        body = {"llm_model": "my-model", "top_k": 3, "tts_voice": "Neerja"}
        written, saved = self._post_config(body, hosted=False)
        self.assertEqual([c for c, _ in written], [200])
        self.assertEqual(saved, body)


if __name__ == "__main__":
    unittest.main()


if __name__ == "__main__":
    unittest.main()
