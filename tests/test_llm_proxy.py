"""OpenAI-compatible provider: connections honour the *_PROXY environment.

http.client ignores proxy env vars on its own, so hosts behind an egress
proxy (CI sandboxes, campus networks) got raw connection failures. The
provider must tunnel via CONNECT for HTTPS, use absolute-URI form for
plain HTTP, respect no_proxy, and stay a plain direct connection when
no proxy is configured.

No network: connections are constructed but never opened.

    python -m unittest discover -s tests -p test_llm_proxy.py -v
"""
import os
import unittest
from http.client import HTTPConnection, HTTPSConnection
from unittest.mock import patch

from jeeguru.llm.providers import openai_compat as oc

HTTPS_URL = "https://api.example.com/v1/chat/completions"
HTTP_URL = "http://api.example.com:8080/v1/chat/completions"


def clean_env(**overrides):
    """patch.dict with a proxy-free environment plus the given overrides."""
    env = {k: v for k, v in os.environ.items() if "proxy" not in k.lower()}
    env.update(overrides)
    return patch.dict(os.environ, env, clear=True)


class ProxyConnectionTests(unittest.TestCase):
    def test_direct_https_without_proxy(self):
        with clean_env():
            conn, target, extra = oc._open_connection(HTTPS_URL, 5)
        self.assertIsInstance(conn, HTTPSConnection)
        self.assertEqual((conn.host, conn.port), ("api.example.com", 443))
        self.assertIsNone(conn._tunnel_host)
        self.assertEqual(target, "/v1/chat/completions")
        self.assertEqual(extra, {})

    def test_direct_http_without_proxy(self):
        with clean_env():
            conn, target, extra = oc._open_connection(HTTP_URL, 5)
        self.assertIsInstance(conn, HTTPConnection)
        self.assertNotIsInstance(conn, HTTPSConnection)
        self.assertEqual((conn.host, conn.port), ("api.example.com", 8080))
        self.assertEqual(target, "/v1/chat/completions")
        self.assertEqual(extra, {})

    def test_https_tunnels_through_https_proxy(self):
        with clean_env(HTTPS_PROXY="http://proxy.local:3128"):
            conn, target, extra = oc._open_connection(HTTPS_URL, 5)
        self.assertEqual((conn.host, conn.port), ("proxy.local", 3128))
        self.assertEqual(conn._tunnel_host, "api.example.com")
        self.assertEqual(conn._tunnel_port, 443)
        # origin-form target — the origin sees a normal request
        self.assertEqual(target, "/v1/chat/completions")
        self.assertEqual(extra, {})

    def test_lowercase_proxy_var_is_honoured(self):
        with clean_env(https_proxy="http://proxy.local:3128"):
            conn, _, _ = oc._open_connection(HTTPS_URL, 5)
        self.assertEqual(conn._tunnel_host, "api.example.com")

    def test_http_via_proxy_uses_absolute_uri_and_auth_header(self):
        with clean_env(HTTP_PROXY="http://user:secret@proxy.local:3128"):
            conn, target, extra = oc._open_connection(HTTP_URL, 5)
        self.assertEqual((conn.host, conn.port), ("proxy.local", 3128))
        self.assertEqual(target, HTTP_URL)  # absolute-form for the proxy
        self.assertIn("Proxy-Authorization", extra)
        self.assertTrue(extra["Proxy-Authorization"].startswith("Basic "))

    def test_https_proxy_credentials_go_to_tunnel_headers(self):
        with clean_env(HTTPS_PROXY="http://user:secret@proxy.local:3128"):
            conn, _, _ = oc._open_connection(HTTPS_URL, 5)
        self.assertIn("Proxy-Authorization", conn._tunnel_headers)

    def test_no_proxy_bypasses_proxy(self):
        with clean_env(HTTPS_PROXY="http://proxy.local:3128",
                       NO_PROXY="api.example.com"):
            conn, target, extra = oc._open_connection(HTTPS_URL, 5)
        self.assertEqual((conn.host, conn.port), ("api.example.com", 443))
        self.assertIsNone(conn._tunnel_host)
        self.assertEqual(extra, {})

    def test_schemeless_proxy_value(self):
        with clean_env(HTTPS_PROXY="proxy.local:3128"):
            conn, _, _ = oc._open_connection(HTTPS_URL, 5)
        self.assertEqual((conn.host, conn.port), ("proxy.local", 3128))
        self.assertEqual(conn._tunnel_host, "api.example.com")


if __name__ == "__main__":
    unittest.main()
