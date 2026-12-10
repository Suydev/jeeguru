"""Vercel adapter for jeeguru (JEE notes RAG web app).

Why this shape: Vercel's current Python handling treats the project as a
backend framework app. vercel.json rewrites into an /api function arrive
at the handler with the *rewritten* path (``/api/index``) and the original
path is not recoverable, so instead this module is loaded as the project
entrypoint (``app.py`` re-exports ``app``) and Vercel routes every request
to it with the original path intact.

``app`` is a thin WSGI bridge around jeeguru's own
``BaseHTTPRequestHandler``: each WSGI request is serialised back into a
raw HTTP request, fed to an unmodified ``jeeguru.webapp.Handler`` over an
in-memory connection, and the raw response is parsed back into WSGI.
All application logic stays in the ``jeeguru`` package.

Bootstrap (cold start, before jeeguru is imported):

* jeeguru reads its config from the JSON file named by ``JEEGURU_CONFIG``
  (see ``jeeguru/config.py``). The bundle filesystem is read-only, so the
  config is generated in /tmp from environment variables.
* jeeguru's data dir must be writable (SQLite index reads + querylog.db
  writes via ``jeeguru/tracker.py``), so it also lives in /tmp. The search
  index (data/index.db, ~22 MB) is copied from the bundle when present,
  otherwise downloaded once per instance from ``JEEGURU_INDEX_URL``
  (default: the copy committed in the public Suydev/jeeguru repo).
* The LLM API key comes only from the ``JEEGURU_LLM_API_KEY`` project
  environment variable and is written solely into the /tmp config.

Diagram PNGs and the source PDFs are not bundled in v1: /diagrams/* and
/pdfpage/* return jeeguru's normal 404s, which the frontend handles
gracefully (diagram chips open a page viewer with an error toast).

TTS fast path: Vercel routes every request to this one entrypoint, so
/api/tts.py never becomes its own function here. The split the voice
study asked for is therefore done at this layer instead: POST /api/tts
is served by the lightweight handler in api/tts.py (loaded by path —
it imports only jeeguru.speech and the cloud store), and the heavy
bootstrap below (index copy, full jeeguru.webapp import, warm-up search)
runs lazily on the first NON-TTS request. A fresh instance whose first
request is a Listen press never pays for the search stack.
"""
import io
import json
import os
import queue
import shutil
import sys
import threading
import urllib.request
import envcompat  # noqa: F401  (JEERAG_* -> JEEGURU_* env shim)
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

_WORK = Path("/tmp/jeeguru")
_DATA_DIR = _WORK / "data"
_CONFIG_PATH = _WORK / "config.json"
_INDEX_URL = os.environ.get(
    "JEEGURU_INDEX_URL",
    "https://raw.githubusercontent.com/Suydev/jeeguru/master/data/index.db",
)
_INDEX_MIN_BYTES = 1_000_000  # a real index is ~22 MB; reject error pages


def _fetch_index(dst: Path) -> bool:
    """Download the search index to ``dst`` (atomic-ish via a temp file)."""
    tmp = dst.with_suffix(".db.part")
    try:
        req = urllib.request.Request(_INDEX_URL, headers={"User-Agent": "jeeguru-vercel"})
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
            "JEEGURU_LLM_BASE_URL", "https://opencode2api-peach.vercel.app/v1"),
        "llm_model": os.environ.get(
            "JEEGURU_LLM_MODEL", "deepseek-v4.1-flash-free"),
        "llm_api_key": os.environ.get("JEEGURU_LLM_API_KEY", ""),
        # Shared Revise Concept cards (concept-cards branch). The token is
        # read only here, into the server-side /tmp config — it never
        # reaches the client bundle. Without it, cards still generate and
        # serve from memory/spool; branch pushes queue until it is set.
        "concept_cards_github_token": os.environ.get("JEEGURU_GITHUB_TOKEN", ""),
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
    # jeeguru.config resolves CONFIG_PATH from this env var at import time,
    # so it must be set before the package is first imported.
    os.environ["JEEGURU_CONFIG"] = str(_CONFIG_PATH)


def _warm_up() -> None:
    """Move one-time search setup off the first real request.

    First /api/search lazily pays for domain-expansion regex compilation plus
    opening and querying the SQLite FTS index.  Do a tiny no-LLM search during
    bootstrap instead; failures must never take the instance down.
    """
    try:
        from jeeguru import advanced_retrieve, config  # noqa: E402
        # Local work only: with no LLM configured the HyDE/expansion steps
        # short-circuit, so this never spends a model call at cold start.
        cfg = dict(config.load())
        cfg["llm_base_url"] = ""
        advanced_retrieve.advanced_search(
            "wave optics interference", k=1, mode="auto", cfg=cfg,
            use_loop=False)
    except Exception as e:  # noqa: BLE001
        print(f"jeeguru warm-up skipped: {type(e).__name__}: {e}", file=sys.stderr)


# --- lazy full-app bootstrap -------------------------------------------------
# Importing jeeguru.webapp pulls in the whole search stack, and _bootstrap
# copies/downloads the ~22 MB index; both used to run at module import,
# so even a bare Listen press on a fresh instance waited behind them.
# They now run once, on the first non-TTS request (see the docstring).

_full_ready = False
_full_lock = threading.Lock()
_Handler = None
_SECURITY_HEADERS: list = []


def _ensure_full_app() -> None:
    global _full_ready, _Handler, _SECURITY_HEADERS
    if _full_ready:
        return
    with _full_lock:
        if _full_ready:
            return
        _bootstrap()
        from jeeguru.webapp import Handler as _JeeguruHandler
        from jeeguru.webapp import SECURITY_HEADERS

        class _H(_JeeguruHandler):
            """jeeguru's request handler with a deployment marker header."""

            def end_headers(self):
                self.send_header("X-Jeeguru-Adapter", "wsgi1")
                super().end_headers()

        _Handler = _H
        _SECURITY_HEADERS = SECURITY_HEADERS
        _full_ready = True
        # Warm-up was meant to move search setup OFF the first request,
        # but running it here, inside the lock, did the opposite: the
        # first request on a cold instance — and every request queued
        # behind it, sign-ups included — waited for a full search
        # before answering (2026-12-10: POSTs to the new domain hung
        # for minutes while GETs on warm instances answered). Run it
        # beside the traffic instead; a search that arrives first
        # simply pays the setup itself, as before.
        threading.Thread(target=_warm_up, daemon=True).start()


# --- the TTS fast path ---------------------------------------------------------

_tts_app = None
_tts_lock = threading.Lock()


def _serve_tts(environ, start_response):
    """POST /api/tts via api/tts.py's lightweight WSGI handler."""
    global _tts_app
    if _tts_app is None:
        with _tts_lock:
            if _tts_app is None:
                import importlib.util

                spec = importlib.util.spec_from_file_location(
                    "jeeguru_tts_lite", ROOT / "api" / "tts.py")
                mod = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(mod)
                _tts_app = mod.app
    return _tts_app(environ, start_response)


# ---------------------------------------------------------------------------
# React PWA (web/dist) — the Phase 5 swap the web build always assumed
# ("Phase 5's vercel.json routes the same paths in production" —
# web/vite.config.ts). vercel.json's buildCommand builds web/ during the
# deployment build, so web/dist sits in the function bundle next to this
# file. GET/HEAD requests for pages and built assets are served from it
# here; every backend path (/api/*, /pdfpage/*, /diagrams/*, /static/*)
# and all non-GET traffic still goes to jeeguru's handler through the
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
               ("X-Jeeguru-Adapter", "wsgi1-react")]
    # Same browser security headers the API handler sends (webapp.py);
    # the app shell is the response clickjacking would target.
    headers.extend(_SECURITY_HEADERS)
    start_response("200 OK", headers)
    return [b"" if environ.get("REQUEST_METHOD") == "HEAD" else data]


# ---------------------------------------------------------------------------
# WSGI bridge: environ -> raw HTTP -> _Handler -> raw HTTP -> WSGI response
# ---------------------------------------------------------------------------

class _QueueWriter(io.RawIOBase):
    """Write side of the bridge: every write lands on a queue at once."""

    def __init__(self, conn):
        self._conn = conn

    def writable(self):
        return True

    def write(self, data):
        self._conn.sendall(data)
        return len(data)


class _MemConn:
    """Stand-in socket: request bytes in, response bytes out via a queue.

    The handler runs in a worker thread; whatever it writes (and flushes)
    is put on ``self.q`` immediately so ``app`` can yield it to the client
    while the handler is still working. Once the client goes away
    (``closed``), writes raise BrokenPipeError, which jeeguru's SSE writer
    already turns into SystemExit, ending the worker cleanly.
    """

    def __init__(self, raw_request: bytes):
        self._in = io.BytesIO(raw_request)
        self.q = queue.Queue()
        self.closed = False

    def makefile(self, mode, *args, **kwargs):
        return self._in if "r" in mode else _QueueWriter(self)

    # socket-ish surface http.server touches beyond makefile
    def sendall(self, data, flags=0):
        if self.closed:
            raise BrokenPipeError("client disconnected")
        if data:
            self.q.put(bytes(data))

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
    try:
        length = int(environ.get("CONTENT_LENGTH") or 0)
    except (TypeError, ValueError):
        # A garbage length is a broken request, not a crash: the handler
        # sees an empty body and answers its own 400.
        length = 0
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


_DONE = object()


def _run_handler(conn, failure):
    """Worker thread: run the unmodified handler, then mark end of stream."""
    try:
        _Handler(conn, ("127.0.0.1", 0), _FakeServer())
    except SystemExit:
        pass  # handler's own signal for a broken pipe (client gone)
    except BaseException as e:  # reported by app() if no headers went out
        failure.append(e)
    finally:
        conn.q.put(_DONE)


def _stream(conn, rest):
    """Yield body bytes as the handler writes them; stop when it finishes."""
    try:
        if rest:
            yield rest
        while True:
            item = conn.q.get()
            if item is _DONE:
                return
            yield item
    finally:
        conn.closed = True  # client disconnect / normal end: unblock writer


def app(environ, start_response):
    """WSGI entrypoint Vercel loads from app.py."""
    if environ.get("PATH_INFO") == "/api/tts":
        return _serve_tts(environ, start_response)
    _ensure_full_app()
    if environ.get("REQUEST_METHOD", "GET") in ("GET", "HEAD"):
        served = _serve_dist(environ, start_response)
        if served is not None:
            return served
    try:
        conn = _MemConn(_raw_request(environ))
        failure = []
        threading.Thread(target=_run_handler, args=(conn, failure),
                         daemon=True).start()
        # Status line + headers are flushed by the handler before any body
        # byte, so read until the blank line, then hand the rest over.
        head = b""
        while b"\r\n\r\n" not in head:
            item = conn.q.get()
            if item is _DONE:
                if failure:
                    raise failure[0]
                raise RuntimeError("handler wrote no complete response head")
            head += item
        status, headers, rest = _parse_response(head)
    except Exception as e:  # never leak a bare bridge crash to the client
        status = "500 Internal Server Error"
        headers = [("Content-Type", "text/plain")]
        start_response(status, headers)
        return [f"adapter error: {type(e).__name__}: {e}".encode()]
    start_response(status, headers)
    return _stream(conn, rest)
