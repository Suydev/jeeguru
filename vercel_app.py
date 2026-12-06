"""Vercel adapter for jeerag (JEE notes RAG web app).

Why this shape: Vercel's current Python handling treats the project as a
backend framework app. vercel.json rewrites into an /api function arrive
at the handler with the *rewritten* path (``/api/index``) and the original
path is not recoverable, so instead this module is loaded as the project
entrypoint (``app.py`` re-exports ``app``) and Vercel routes every request
to it with the original path intact.

``app`` is a thin WSGI bridge around jeerag's own
``BaseHTTPRequestHandler``: each WSGI request is serialised back into a
raw HTTP request, fed to an unmodified ``jeerag.webapp.Handler`` over an
in-memory connection, and the raw response is parsed back into WSGI.
All application logic stays in the ``jeerag`` package.

Bootstrap (cold start, before jeerag is imported):

* jeerag reads its config from the JSON file named by ``JEERAG_CONFIG``
  (see ``jeerag/config.py``). The bundle filesystem is read-only, so the
  config is generated in /tmp from environment variables.
* jeerag's data dir must be writable (SQLite index reads + querylog.db
  writes via ``jeerag/tracker.py``), so it also lives in /tmp. The search
  index (data/index.db, ~22 MB) is copied from the bundle when present,
  otherwise downloaded once per instance from ``JEERAG_INDEX_URL``
  (default: the copy committed in the public Suydev/jeerag repo).
* The LLM API key comes only from the ``JEERAG_LLM_API_KEY`` project
  environment variable and is written solely into the /tmp config.

Diagram PNGs and the source PDFs are not bundled in v1: /diagrams/* and
/pdfpage/* return jeerag's normal 404s, which the frontend handles
gracefully (diagram chips open a page viewer with an error toast).
"""
import io
import json
import os
import shutil
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

_WORK = Path("/tmp/jeerag")
_DATA_DIR = _WORK / "data"
_CONFIG_PATH = _WORK / "config.json"
_INDEX_URL = os.environ.get(
    "JEERAG_INDEX_URL",
    "https://raw.githubusercontent.com/Suydev/jeerag/master/data/index.db",
)
_INDEX_MIN_BYTES = 1_000_000  # a real index is ~22 MB; reject error pages


def _fetch_index(dst: Path) -> bool:
    """Download the search index to ``dst`` (atomic-ish via a temp file)."""
    tmp = dst.with_suffix(".db.part")
    try:
        req = urllib.request.Request(_INDEX_URL, headers={"User-Agent": "jeerag-vercel"})
        with urllib.request.urlopen(req, timeout=120) as resp, open(tmp, "wb") as fh:
            shutil.copyfileobj(resp, fh, length=1024 * 1024)
        if tmp.stat().st_size < _INDEX_MIN_BYTES:
            tmp.unlink(missing_ok=True)
            return False
        with open(tmp, "rb") as fh:
            if fh.read(16) != b"SQLite format 3\x00":
                tmp.unlink(missing_ok=True)
                return False
        tmp.replace(dst)
        return True
    except Exception:
        tmp.unlink(missing_ok=True)
        return False


def _bootstrap() -> None:
    _DATA_DIR.mkdir(parents=True, exist_ok=True)
    dst = _DATA_DIR / "index.db"
    bundled = ROOT / "data" / "index.db"
    if bundled.exists() and (not dst.exists()
                             or dst.stat().st_size != bundled.stat().st_size):
        shutil.copyfile(bundled, dst)
    if not dst.exists():
        for _ in range(3):
            if _fetch_index(dst):
                break
    cfg = {
        # PDFs are not bundled in v1; notes_dir points at an empty /tmp dir
        # so path lookups simply miss (graceful 404s) instead of erroring.
        "notes_dir": str(_WORK / "notes"),
        "data_dir": str(_DATA_DIR),
        "top_k": 5,
        "llm_base_url": os.environ.get(
            "JEERAG_LLM_BASE_URL", "https://opencode2api-peach.vercel.app/v1"),
        "llm_model": os.environ.get(
            "JEERAG_LLM_MODEL", "deepseek-v4.1-flash-free"),
        "llm_api_key": os.environ.get("JEERAG_LLM_API_KEY", ""),
        "llm_max_tokens": 16384,
        "llm_temperature": 0.7,
        "llm_first_event_timeout": 120,
        "llm_read_timeout": 300,
        "llm_connect_timeout": 30,
        "llm_timeout": 600,
        "rerank_enabled": False,
        "contextual_retrieval": False,
        "fusion_method": "rrf",
        "crag_enabled": False,
        "spaced_repeat": True,
    }
    _CONFIG_PATH.write_text(json.dumps(cfg, indent=2))
    # jeerag.config resolves CONFIG_PATH from this env var at import time,
    # so it must be set before the package is first imported.
    os.environ["JEERAG_CONFIG"] = str(_CONFIG_PATH)


_bootstrap()

from jeerag.webapp import Handler as _JeeragHandler  # noqa: E402


class _Handler(_JeeragHandler):
    """jeerag's request handler with a deployment marker header."""

    def end_headers(self):
        self.send_header("X-Jeerag-Adapter", "wsgi1")
        super().end_headers()


# ---------------------------------------------------------------------------
# React PWA (web/dist) — the Phase 5 swap the web build always assumed
# ("Phase 5's vercel.json routes the same paths in production" —
# web/vite.config.ts). vercel.json's buildCommand builds web/ during the
# deployment build, so web/dist sits in the function bundle next to this
# file. GET/HEAD requests for pages and built assets are served from it
# here; every backend path (/api/*, /pdfpage/*, /diagrams/*, /static/*)
# and all non-GET traffic still goes to jeerag's handler through the
# bridge below. If web/dist is absent, _serve_dist returns None for
# everything and the deployment behaves exactly as it did pre-swap.
# ---------------------------------------------------------------------------

_DIST = ROOT / "web" / "dist"
_BACKEND_PREFIXES = ("/api/", "/pdfpage/", "/diagrams/", "/static/")
_BACKEND_EXACT = {"/api", "/pdfpage", "/diagrams", "/static"}


def _dist_file(rel: str):
    """Resolve a dist-relative path to a file inside web/dist, or None."""
    if not rel or not _DIST.is_dir():
        return None
    p = (_DIST / rel).resolve()
    if not str(p).startswith(str(_DIST.resolve())) or not p.is_file():
        return None
    return p


def _serve_dist(environ, start_response):
    """Serve the React build for a GET/HEAD request; None = not ours."""
    import mimetypes

    path = environ.get("PATH_INFO", "/") or "/"
    if path in _BACKEND_EXACT or path.startswith(_BACKEND_PREFIXES):
        return None
    target = _dist_file(path.lstrip("/"))
    if target is None and "." not in path.rsplit("/", 1)[-1]:
        # SPA route (including /): the app shell handles it client-side.
        target = _dist_file("index.html")
    if target is None:
        return None
    ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
    if target.suffix in (".js", ".mjs"):
        ctype = "text/javascript; charset=utf-8"
    elif target.suffix == ".html":
        ctype = "text/html; charset=utf-8"
    elif target.suffix == ".css":
        ctype = "text/css; charset=utf-8"
    elif target.suffix == ".webmanifest":
        ctype = "application/manifest+json"
    data = target.read_bytes()
    if target.name in ("index.html", "sw.js", "registerSW.js"):
        cache = "no-cache"
    elif "/assets/" in path:
        cache = "public, max-age=31536000, immutable"
    else:
        cache = "public, max-age=3600"
    headers = [("Content-Type", ctype),
               ("Content-Length", str(len(data))),
               ("Cache-Control", cache),
               ("X-Jeerag-Adapter", "wsgi1-react")]
    start_response("200 OK", headers)
    return [b"" if environ.get("REQUEST_METHOD") == "HEAD" else data]


# ---------------------------------------------------------------------------
# WSGI bridge: environ -> raw HTTP -> _Handler -> raw HTTP -> WSGI response
# ---------------------------------------------------------------------------

class _MemConn:
    """In-memory stand-in for a socket connection (makefile only)."""

    def __init__(self, raw_request: bytes):
        self._in = io.BytesIO(raw_request)
        self.out = io.BytesIO()

    def makefile(self, mode, *args, **kwargs):
        return self._in if "r" in mode else self.out

    # socket-ish surface http.server touches beyond makefile
    def sendall(self, data, flags=0):
        self.out.write(data)

    def recv(self, n, flags=0):
        return self._in.read(n)

    def settimeout(self, timeout):
        pass

    def shutdown(self, how):
        pass

    def close(self):
        pass


class _FakeServer:
    server_name = "vercel"
    server_port = 443
    daemon_threads = True


def _raw_request(environ) -> bytes:
    method = environ.get("REQUEST_METHOD", "GET")
    path = environ.get("PATH_INFO", "/") or "/"
    query = environ.get("QUERY_STRING", "")
    if query:
        path += "?" + query
    lines = [f"{method} {path} HTTP/1.1"]
    host = environ.get("HTTP_HOST") or environ.get("SERVER_NAME", "localhost")
    lines.append(f"Host: {host}")
    length = int(environ.get("CONTENT_LENGTH") or 0)
    body = environ["wsgi.input"].read(length) if length else b""
    if environ.get("CONTENT_TYPE"):
        lines.append(f"Content-Type: {environ['CONTENT_TYPE']}")
    if length:
        lines.append(f"Content-Length: {length}")
    for key, value in environ.items():
        if key.startswith("HTTP_") and key != "HTTP_HOST":
            name = key[5:].replace("_", "-").title()
            lines.append(f"{name}: {value}")
    lines.append("Connection: close")
    return ("\r\n".join(lines) + "\r\n\r\n").encode("latin-1") + body


def _parse_response(raw: bytes):
    head, _, body = raw.partition(b"\r\n\r\n")
    lines = head.decode("latin-1").split("\r\n")
    status = lines[0].split(" ", 1)[1] if " " in lines[0] else "500 Internal Server Error"
    headers = []
    hop_by_hop = {"connection", "keep-alive", "transfer-encoding", "te",
                  "trailer", "trailers", "upgrade", "proxy-authenticate",
                  "proxy-authorization"}
    for line in lines[1:]:
        name, _, value = line.partition(":")
        if name.strip() and name.strip().lower() not in hop_by_hop:
            headers.append((name.strip(), value.strip()))
    return status, headers, body


def app(environ, start_response):
    """WSGI entrypoint Vercel loads from app.py."""
    if environ.get("REQUEST_METHOD", "GET") in ("GET", "HEAD"):
        served = _serve_dist(environ, start_response)
        if served is not None:
            return served
    try:
        conn = _MemConn(_raw_request(environ))
        _Handler(conn, ("127.0.0.1", 0), _FakeServer())
        status, headers, body = _parse_response(conn.out.getvalue())
    except Exception as e:  # never leak a bare bridge crash to the client
        status = "500 Internal Server Error"
        headers = [("Content-Type", "text/plain")]
        body = f"adapter error: {type(e).__name__}: {e}".encode()
    start_response(status, headers)
    return [body]
