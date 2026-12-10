"""Provider-pluggable web search + fetch for the agent teacher.

Two stdlib-only tools the agent can call when the notes/PYQ corpus does not
cover a question:

* ``web_search(query, k)``  — provider chosen by env ``SEARCH_PROVIDER``
  (``searxng`` | ``brave`` | ``ddg``).  Unset or unknown -> honest
  "not configured" no-op, never an exception.
* ``web_fetch(url, max_chars)`` — plain GET + crude text extraction.

Providers:

* searxng: ``{SEARXNG_BASE_URL}/search?q=..&format=json``
* brave:   ``api.search.brave.com/res/v1/web/search`` with
  ``X-Subscription-Token: $BRAVE_SEARCH_API_KEY``
* ddg:     ``html.duckduckgo.com/html/?q=..`` scraped with regex

Metered providers (TinyFish, Firecrawl) are deliberately NOT adapted.
Every HTTP call has a timeout <= 6 s so a tool run fits the 8 s budget.
``_urlopen`` is a module-level indirection so tests can stub it.
"""
from __future__ import annotations

import html
import ipaddress
import json
import os
import re
import socket
from urllib.parse import parse_qs, quote_plus, urlparse
from urllib.request import (HTTPRedirectHandler, Request, build_opener,
                            urlopen)

TIMEOUT_S = 6.0
PROVIDERS = ("searxng", "brave", "ddg")
UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")

# Indirection for deterministic tests; callers may replace this with a stub.
_urlopen = urlopen


def _assert_public_host(url: str) -> None:
    """SSRF guard (audit B): web_fetch takes model/student-chosen URLs,
    so the server must never fetch private, loopback, link-local or
    reserved addresses (cloud metadata included). Hostnames are
    resolved and EVERY answer must be public. A local install may
    point SearXNG at localhost — JEEGURU_ALLOW_PRIVATE_WEBFETCH=1 is
    that deliberate opt-in, never set on the hosted build. Residual:
    DNS can change between this check and the connect (rebinding);
    closing that needs connect-to-checked-IP, noted in REPORT-B."""
    if os.environ.get("JEEGURU_ALLOW_PRIVATE_WEBFETCH") == "1":
        return
    host = urlparse(url).hostname or ""
    if not host:
        raise ValueError("URL has no host")
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError as e:
        raise ValueError(f"cannot resolve host: {host}") from e
    if not infos:
        raise ValueError(f"cannot resolve host: {host}")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if (ip.is_private or ip.is_loopback or ip.is_link_local
                or ip.is_reserved or ip.is_multicast
                or ip.is_unspecified):
            raise ValueError("that address is not a public web page")


class _GuardedRedirect(HTTPRedirectHandler):
    """A public URL must not redirect the server somewhere private."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _assert_public_host(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_guarded_opener = build_opener(_GuardedRedirect)


def _open(req, timeout):
    if _urlopen is not urlopen:
        return _urlopen(req, timeout=timeout)
    return _guarded_opener.open(req, timeout=timeout)


def _get(url: str, headers: dict | None = None, limit: int = 1_000_000) -> tuple[str, str]:
    """GET -> (text, content_type).  Raises on HTTP/transport errors."""
    scheme = urlparse(url).scheme.lower()
    if scheme not in ("http", "https"):
        raise ValueError(f"unsupported scheme: {scheme or 'none'}")
    _assert_public_host(url)
    hdrs = {"User-Agent": UA}
    hdrs.update(headers or {})
    req = Request(url, headers=hdrs)
    with _open(req, timeout=TIMEOUT_S) as resp:  # noqa: S310
        raw = resp.read(limit)
        ctype = ""
        try:
            ctype = resp.headers.get("Content-Type", "") or ""
        except Exception:  # noqa: BLE001 — stubs may lack headers
            pass
    m = re.search(r"charset=([\w\-]+)", ctype, re.I)
    enc = m.group(1) if m else "utf-8"
    try:
        return raw.decode(enc, errors="replace"), ctype
    except LookupError:
        return raw.decode("utf-8", errors="replace"), ctype


def _provider() -> str:
    return (os.environ.get("SEARCH_PROVIDER") or "").strip().lower()


def _fail(provider: str, note: str) -> dict:
    return {"ok": False, "provider": provider, "results": [],
            "source": "web", "note": note}


def _result(title, url, snippet) -> dict:
    return {"title": html.unescape(str(title or "")).strip(),
            "url": str(url or "").strip(),
            "snippet": html.unescape(str(snippet or "")).strip()}


# --- providers ---------------------------------------------------------------

def _searxng(query: str, k: int) -> list[dict] | None:
    base = (os.environ.get("SEARXNG_BASE_URL") or "").strip().rstrip("/")
    if not base:
        return None  # not configured
    text, _ = _get(f"{base}/search?q={quote_plus(query)}&format=json",
                   {"Accept": "application/json"})
    data = json.loads(text)
    out = [_result(r.get("title"), r.get("url"), r.get("content"))
           for r in (data.get("results") or []) if r.get("url")]
    return out[:k]


def _brave(query: str, k: int) -> list[dict] | None:
    key = (os.environ.get("BRAVE_SEARCH_API_KEY") or "").strip()
    if not key:
        return None  # not configured
    text, _ = _get(
        "https://api.search.brave.com/res/v1/web/search"
        f"?q={quote_plus(query)}&count={int(k)}",
        {"Accept": "application/json", "X-Subscription-Token": key})
    data = json.loads(text)
    rows = ((data.get("web") or {}).get("results")) or []
    out = [_result(r.get("title"), r.get("url"), r.get("description"))
           for r in rows if r.get("url")]
    return out[:k]


_DDG_A = re.compile(
    r'<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>(.*?)</a>',
    re.S | re.I)
_DDG_SNIP = re.compile(
    r'<(?:a|div)[^>]*class="[^"]*result__snippet[^"]*"[^>]*>(.*?)</(?:a|div)>',
    re.S | re.I)
_TAG = re.compile(r"<[^>]+>")


def _ddg_href(href: str) -> str:
    """Decode the ``/l/?uddg=<url>`` redirect DDG wraps results in."""
    href = html.unescape(href)
    if href.startswith("//"):
        href = "https:" + href
    p = urlparse(href)
    q = parse_qs(p.query)
    if "uddg" in q and q["uddg"]:
        return q["uddg"][0]
    return href


def parse_ddg_html(page: str, k: int = 5) -> list[dict]:
    """Parse the html.duckduckgo.com results page into result dicts."""
    anchors = _DDG_A.findall(page)
    snippets = [_TAG.sub("", s) for s in _DDG_SNIP.findall(page)]
    out = []
    for i, (href, title_html) in enumerate(anchors):
        url = _ddg_href(href)
        if not url.startswith(("http://", "https://")):
            continue
        out.append(_result(_TAG.sub("", title_html), url,
                           snippets[i] if i < len(snippets) else ""))
        if len(out) >= k:
            break
    return out


def _ddg(query: str, k: int) -> list[dict] | None:
    text, _ = _get(f"https://html.duckduckgo.com/html/?q={quote_plus(query)}",
                   {"Accept": "text/html"})
    if "anomaly" in text.lower() or "challenge-form" in text.lower():
        raise RuntimeError("bot wall")
    return parse_ddg_html(text, k)


_PROVIDER_FN = {"searxng": _searxng, "brave": _brave, "ddg": _ddg}


# --- public API --------------------------------------------------------------

def web_search(query: str, k: int = 5) -> dict:
    """Search the web via the configured provider.  Never raises, never invents."""
    provider = _provider()
    query = str(query or "").strip()
    k = max(1, min(int(k or 5), 10))
    fn = _PROVIDER_FN.get(provider)
    if not fn:
        return _fail(provider or "none", "web search not configured")
    if not query:
        return _fail(provider, "web search unavailable: empty query")
    try:
        results = fn(query, k)
    except Exception as e:  # noqa: BLE001 — tool boundary must not raise
        return _fail(provider, f"web search unavailable: {type(e).__name__}: {e}")
    if results is None:
        return _fail(provider, "web search not configured")
    if not results:
        return _fail(provider, "web search unavailable: no results")
    return {"ok": True, "provider": provider, "results": results, "source": "web"}


_DROP = re.compile(r"<(script|style|noscript|svg|head)\b.*?</\1\s*>", re.S | re.I)
_TITLE = re.compile(r"<title[^>]*>(.*?)</title>", re.S | re.I)
_BLOCK = re.compile(r"</?(p|div|br|li|h[1-6]|tr|section|article|td|th)\b[^>]*>", re.I)


def html_to_text(page: str) -> tuple[str, str]:
    """(title, text) from an HTML string: scripts/styles stripped, tags removed,
    whitespace collapsed, entities unescaped."""
    m = _TITLE.search(page)
    title = html.unescape(_TAG.sub("", m.group(1))).strip() if m else ""
    body = _DROP.sub(" ", page)
    body = _BLOCK.sub("\n", body)
    body = _TAG.sub(" ", body)
    body = html.unescape(body)
    body = re.sub(r"[ \t\r\f\v]+", " ", body)
    body = re.sub(r"\s*\n\s*", "\n", body).strip()
    return title, body


def web_fetch(url: str, max_chars: int = 4000) -> dict:
    """Plain GET of a public http/https page -> extracted text.  Never raises."""
    url = str(url or "").strip()
    max_chars = max(200, min(int(max_chars or 4000), 20_000))
    base = {"ok": False, "url": url, "title": "", "text": "", "source": "web"}
    if not url.lower().startswith(("http://", "https://")):
        return dict(base, note="web fetch unavailable: http/https URLs only")
    try:
        page, ctype = _get(url, {"Accept": "text/html,application/xhtml+xml,text/plain,*/*"},
                           limit=max(64_000, max_chars * 8))
    except Exception as e:  # noqa: BLE001 — tool boundary must not raise
        return dict(base, note=f"web fetch unavailable: {type(e).__name__}: {e}")
    if "html" in ctype.lower() or "<html" in page[:2000].lower() or "<" in page[:200]:
        title, text = html_to_text(page)
    else:
        title, text = "", re.sub(r"\s+", " ", page).strip()
    if not text:
        return dict(base, title=title, note="web fetch unavailable: no text content")
    if len(text) > max_chars:
        text = text[:max_chars] + "…"
    return {"ok": True, "url": url, "title": title, "text": text, "source": "web"}
