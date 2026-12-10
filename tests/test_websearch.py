"""Offline tests for jeeguru.websearch.

No network: provider HTTP is exercised through local/stubbed responses only.
Run: python tests/test_websearch.py
"""
from __future__ import annotations

import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.error import HTTPError

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jeeguru import websearch  # noqa: E402


_ENV_KEYS = ("SEARCH_PROVIDER", "SEARXNG_BASE_URL", "BRAVE_SEARCH_API_KEY",
             "JEEGURU_ALLOW_PRIVATE_WEBFETCH")


def _reset_env():
    for key in _ENV_KEYS:
        os.environ.pop(key, None)
    # Stub server is on 127.0.0.1 (local-install case); the SSRF test
    # removes this opt-in itself.
    os.environ["JEEGURU_ALLOW_PRIVATE_WEBFETCH"] = "1"


class _StubHandler(BaseHTTPRequestHandler):
    routes: dict[str, tuple[int, str, str]] = {}

    def do_GET(self):  # noqa: N802 — BaseHTTPRequestHandler API
        status, ctype, body = self.routes.get(
            self.path, (404, "text/plain", "not found"))
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.end_headers()
        self.wfile.write(body.encode("utf-8"))

    def log_message(self, fmt, *args):  # noqa: A003 — silence test server
        return


class StubServer:
    def __init__(self, routes: dict[str, tuple[int, str, str]]):
        self.routes = routes
        self.server = None
        self.thread = None
        self.base_url = ""

    def __enter__(self):
        handler = type("Handler", (_StubHandler,), {"routes": self.routes})
        self.server = HTTPServer(("127.0.0.1", 0), handler)
        port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        return self

    def __exit__(self, exc_type, exc, tb):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)


class FakeResponse:
    def __init__(self, body: str, content_type: str = "text/html", status: int = 200):
        self.body = body.encode("utf-8")
        self.headers = {"Content-Type": content_type}
        self.status = status

    def __enter__(self):
        if self.status >= 400:
            raise HTTPError("http://stub", self.status, "boom", {}, None)
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def read(self, limit=-1):
        return self.body if limit < 0 else self.body[:limit]


def test_unset_provider():
    _reset_env()
    out = websearch.web_search("capacitors")
    assert out["ok"] is False, out
    assert out["provider"] == "none", out
    assert "not configured" in out["note"], out
    print("unset provider: PASS")


def test_brave_no_key():
    _reset_env()
    os.environ["SEARCH_PROVIDER"] = "brave"
    out = websearch.web_search("capacitors")
    assert out["ok"] is False, out
    assert out["provider"] == "brave", out
    assert "not configured" in out["note"], out
    print("brave no key: PASS")


def test_searxng_local_stub():
    _reset_env()
    body = json.dumps({"results": [
        {"title": "Alpha", "url": "https://a.example/", "content": "first"},
        {"title": "Beta", "url": "https://b.example/", "content": "second"},
    ]})
    with StubServer({"/search?q=jee+physics&format=json": (200, "application/json", body)}) as srv:
        os.environ["SEARCH_PROVIDER"] = "searxng"
        os.environ["SEARXNG_BASE_URL"] = srv.base_url
        out = websearch.web_search("jee physics", k=5)
    assert out["ok"] is True, out
    assert out["provider"] == "searxng", out
    assert out["source"] == "web", out
    assert out["results"] == [
        {"title": "Alpha", "url": "https://a.example/", "snippet": "first"},
        {"title": "Beta", "url": "https://b.example/", "snippet": "second"},
    ], out
    print("searxng local stub: PASS")


def test_ddg_parser_fixture():
    page = """
    <html><body>
      <div class="result">
        <a rel="nofollow" class="result__a" href="/l/?kh=-1&uddg=https%3A%2F%2Fexample.com%2Fa%3Fx%3D1%26y%3D2">First &amp; Result</a>
        <a class="result__snippet">Snippet <b>one</b></a>
      </div>
      <div class="result">
        <a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fb">Second</a>
        <div class="result__snippet">Snippet two</div>
      </div>
    </body></html>
    """
    out = websearch.parse_ddg_html(page, k=5)
    assert len(out) == 2, out
    assert out[0] == {"title": "First & Result",
                      "url": "https://example.com/a?x=1&y=2",
                      "snippet": "Snippet one"}, out
    assert out[1] == {"title": "Second",
                      "url": "https://example.org/b",
                      "snippet": "Snippet two"}, out
    print("ddg parser fixture: PASS")


def test_web_fetch_local_stub():
    _reset_env()
    html = """
    <html><head><title>Fetch Me</title><script>SECRET_SCRIPT()</script></head>
    <body><h1>Hello</h1><p>Useful &amp; visible text.</p><style>.x{}</style></body></html>
    """
    with StubServer({"/page": (200, "text/html; charset=utf-8", html)}) as srv:
        out = websearch.web_fetch(srv.base_url + "/page", max_chars=4000)
    assert out["ok"] is True, out
    assert out["title"] == "Fetch Me", out
    assert "Hello" in out["text"], out
    assert "Useful & visible text" in out["text"], out
    assert "SECRET_SCRIPT" not in out["text"], out
    print("web_fetch local stub: PASS")


def test_provider_error_no_exception():
    _reset_env()
    with StubServer({"/search?q=bad&format=json": (500, "text/plain", "boom")}) as srv:
        os.environ["SEARCH_PROVIDER"] = "searxng"
        os.environ["SEARXNG_BASE_URL"] = srv.base_url
        out = websearch.web_search("bad", k=5)
    assert out["ok"] is False, out
    assert out["provider"] == "searxng", out
    assert out["results"] == [], out
    assert out["note"].startswith("web search unavailable"), out
    print("provider error: PASS")


def test_web_fetch_refuses_private_addresses():
    # Audit B SSRF guard: without the local-install opt-in, loopback /
    # private / metadata addresses are refused before any fetch.
    os.environ.pop("JEEGURU_ALLOW_PRIVATE_WEBFETCH", None)
    for url in ("http://127.0.0.1:9/x", "http://10.0.0.1/x",
                "http://169.254.169.254/latest/meta-data/",
                "http://[::1]/x"):
        out = websearch.web_fetch(url)
        assert out["ok"] is False, (url, out)
    print("web_fetch SSRF guard: PASS")


def main():
    # The stub server is on 127.0.0.1: that is the local-install case
    # the opt-in exists for. The SSRF test turns it off itself.
    os.environ["JEEGURU_ALLOW_PRIVATE_WEBFETCH"] = "1"
    orig_env = {key: os.environ.get(key) for key in _ENV_KEYS}
    orig_urlopen = websearch._urlopen
    try:
        test_unset_provider()
        test_brave_no_key()
        test_searxng_local_stub()
        test_ddg_parser_fixture()
        test_web_fetch_local_stub()
        test_provider_error_no_exception()
        test_web_fetch_refuses_private_addresses()
    finally:
        _reset_env()
        for key, value in orig_env.items():
            if value is not None:
                os.environ[key] = value
        websearch._urlopen = orig_urlopen
    print("\nALL WEBSEARCH TESTS PASS")


if __name__ == "__main__":
    main()
